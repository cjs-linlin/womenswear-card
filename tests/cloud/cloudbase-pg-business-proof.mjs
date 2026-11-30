// Generates bounded proof SQL only. No credentials, network, DDL or database IO.
const q = value => `'${value.replaceAll("'", "''")}'`;
export function businessWitnessHoldSql(m) {
  if (!/^b56_[a-f0-9]{18}$/.test(m.prefix) || !/^[a-f0-9-]{36}$/.test(m.primaryMerchantId)
    || !/^[a-f0-9-]{36}$/.test(m.waiterProbeRequestId) || !/^[a-f0-9]{64}$/.test(m.waiterProbeRequestHash)) throw new Error('Invalid witness manifest.');
  return `DO $business_lock_witness$
DECLARE snapshots jsonb:='[]'::jsonb; snapshot jsonb; idx integer;
BEGIN
 PERFORM set_config('request.jwt.claim.role','service_role',true);
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 PERFORM card_app.assert_service_role();
 PERFORM pg_advisory_xact_lock(8042026113001::bigint);
 UPDATE card_app.merchants SET enabled=false WHERE id=${q(m.primaryMerchantId)} AND left(name,${m.prefix.length})=${q(m.prefix)};
 IF NOT FOUND THEN RAISE EXCEPTION 'CARD_BUSINESS_WAITER_OWNER_MISSING'; END IF;
 FOR idx IN 1..8 LOOP
  PERFORM pg_sleep(1);
  SELECT jsonb_build_object('second',idx,'granted',count(*) FILTER(WHERE granted),'waiting',count(*) FILTER(WHERE NOT granted),
    'selfHeld',COALESCE(bool_or(pid=pg_backend_pid() AND granted),false)) INTO snapshot
   FROM pg_catalog.pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_catalog.pg_database WHERE datname=current_database())
    AND ((classid::bigint<<32)+objid::bigint)=8042026113001::bigint AND objsubid=1;
  snapshots:=snapshots||jsonb_build_array(snapshot);
 END LOOP;
 INSERT INTO card_app.operation_requests(scope,operation,request_id,request_hash,result,created_at,expires_at)
 VALUES('business:service:notifications','card_business_waiter_proof',${q(m.waiterProbeRequestId)},${q(m.waiterProbeRequestHash)},jsonb_build_object('samples',snapshots),clock_timestamp(),clock_timestamp()+INTERVAL '1 hour');
END
$business_lock_witness$;`;
}
export function businessWaiterHoldSql(m, restore = false) {
  if (!/^b56_[a-f0-9]{18}$/.test(m.prefix) || !/^[a-f0-9-]{36}$/.test(m.primaryMerchantId)) throw new Error('Invalid waiter manifest.');
  return `DO $business_queued_writer$
BEGIN
 PERFORM set_config('request.jwt.claim.role','service_role',true);
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 PERFORM card_app.assert_service_role();
 PERFORM pg_advisory_xact_lock(8042026113001::bigint);
 UPDATE card_app.merchants SET enabled=${restore ? 'true' : 'false'} WHERE id=${q(m.primaryMerchantId)} AND left(name,${m.prefix.length})=${q(m.prefix)};
 IF NOT FOUND THEN RAISE EXCEPTION 'CARD_BUSINESS_WAITER_OWNER_MISSING'; END IF;
 ${restore ? '-- Restore only the synthetic account.' : 'PERFORM pg_sleep(8);'}
END
$business_queued_writer$;`;
}
export function businessProofSql(m) {
  if (!/^b56_[a-f0-9]{18}$/.test(m.prefix) || ![m.primaryMerchantId, m.proofLeadId, m.proofRequestId,
    m.legacyTemplateId, m.legacyRevisionId, m.legacyRequestId, m.legacyUnusedRevisionId].every(v => /^[a-f0-9-]{36}$/.test(v))
    || ![m.proofVisitorDigest, m.proofCardDigest, m.primaryVisitorDigest].every(v => /^[a-f0-9]{64}$/.test(v))) throw new Error('Invalid proof manifest.');
  return `-- Actual deployed RPCs; late controlled failures roll back whole subtransactions.
DO $business_transaction_proof$
DECLARE ctx jsonb; args jsonb; req jsonb; txt text; result jsonb; old_expiry timestamptz;
 card_value text; now_ms bigint; seen boolean; message_value text; template_value card_app.card_templates%ROWTYPE;
 publication_value card_app.card_publications%ROWTYPE; merchant_version bigint; legacy_card text; denied integer:=0;
BEGIN
 PERFORM set_config('request.jwt.claim.role','service_role',true);
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 PERFORM card_app.assert_service_role();
 PERFORM pg_advisory_xact_lock(8042026113001::bigint);
 IF (SELECT count(*) FROM card_app.card_leads WHERE visitor_digest=${q(m.primaryVisitorDigest)})<>1
 OR (SELECT count(*) FROM card_app.notification_outbox o JOIN card_app.card_leads l ON l.id=o.lead_id WHERE l.visitor_digest=${q(m.primaryVisitorDigest)})<>1
 OR (SELECT jsonb_array_length(selection->'categories'->0->'productIds') FROM card_app.card_templates WHERE id=${q(m.largeTemplateId)})<>20000 THEN
  RAISE EXCEPTION 'CARD_BUSINESS_CLOUD_CONCURRENCY_OR_PACKET_PROOF_FAILED';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM card_app.card_leads WHERE visitor_digest=${q(m.primaryVisitorDigest)} AND question_snapshot->0->>'id'='message') THEN
  RAISE EXCEPTION 'CARD_BUSINESS_HISTORICAL_QUESTION_LOST';
 END IF;
 SELECT card INTO card_value FROM card_app.shared_cards WHERE encode(sha256(convert_to(card,'UTF8')),'hex')=${q(m.proofCardDigest)};
 SELECT expires_at INTO old_expiry FROM card_app.card_visitors WHERE token_digest=${q(m.proofVisitorDigest)} AND card=card_value;
 IF card_value IS NULL OR old_expiry IS NULL THEN RAISE EXCEPTION 'CARD_BUSINESS_PROOF_CANDIDATE_MISSING'; END IF;
 now_ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint+${m.proofClockOffsetMs}+1000;
 ctx:=jsonb_build_object('actor',jsonb_build_object('kind','public'),'nowMs',now_ms,'clockSampleMs',floor(extract(epoch FROM clock_timestamp())*1000)::bigint);
 args:=jsonb_build_object('card',card_value,'visitor',jsonb_build_object('present',true,'digest',${q(m.proofVisitorDigest)}),'revision',${q(m.proofRevision)},'submissionKey','late-rollback-synthetic-key','answers',jsonb_build_object('new_question','回滚观察'),'leadId',${q(m.proofLeadId)});
 txt:=jsonb_build_object('v',1,'operation','card_engagement_v1_contact_submit','actor',ctx->'actor','args',args,'issuedAtMs',now_ms)::text;
 req:=jsonb_build_object('requestId',${q(m.proofRequestId)},'issuedAtMs',now_ms,'canonicalText',txt,'requestHash',encode(sha256(convert_to(txt,'UTF8')),'hex'));
 seen:=false;
 BEGIN
  result:=public.card_engagement_v1_contact_submit(ctx,args,req);
  IF NOT EXISTS(SELECT 1 FROM card_app.card_leads WHERE id=${q(m.proofLeadId)} AND grant_expires_at IS NOT NULL AND question_snapshot->0->>'id'='new_question')
  OR NOT EXISTS(SELECT 1 FROM card_app.notification_outbox WHERE lead_id=${q(m.proofLeadId)})
  OR NOT EXISTS(SELECT 1 FROM card_app.card_visitors WHERE token_digest=${q(m.proofVisitorDigest)} AND expires_at>old_expiry)
  OR NOT EXISTS(SELECT 1 FROM card_app.operation_requests WHERE operation='card_engagement_v1_contact_submit' AND request_id=${q(m.proofRequestId)}) THEN
   RAISE EXCEPTION 'CARD_BUSINESS_LATE_WRITES_NOT_OBSERVED';
  END IF;
  seen:=true;
  PERFORM card_app.business_v1_raise_error('business_source_changed','default');
 EXCEPTION WHEN SQLSTATE 'PT409' THEN
  GET STACKED DIAGNOSTICS message_value=MESSAGE_TEXT;
  IF NOT seen OR substring(message_value FROM 15)::jsonb<>jsonb_build_object('code','business_source_changed','messageKey','default') THEN RAISE EXCEPTION 'CARD_BUSINESS_UNEXPECTED_ROLLBACK_ERROR'; END IF;
 END;
 IF EXISTS(SELECT 1 FROM card_app.card_leads WHERE id=${q(m.proofLeadId)})
 OR EXISTS(SELECT 1 FROM card_app.notification_outbox WHERE lead_id=${q(m.proofLeadId)})
 OR EXISTS(SELECT 1 FROM card_app.operation_requests WHERE request_id=${q(m.proofRequestId)})
 OR (SELECT expires_at FROM card_app.card_visitors WHERE token_digest=${q(m.proofVisitorDigest)}) IS DISTINCT FROM old_expiry THEN
  RAISE EXCEPTION 'CARD_BUSINESS_LATE_ROLLBACK_INCOMPLETE';
 END IF;
 -- Legacy fingerprint/revision/share remain intact and are reused, without a
 -- new v2 row. Everything introduced for this proof rolls back together.
 SELECT * INTO template_value FROM card_app.card_templates WHERE id=${q(m.primaryTemplateId)};
 SELECT * INTO publication_value FROM card_app.card_publications WHERE id=${q(m.proofRevision)};
 SELECT data_version INTO merchant_version FROM card_app.merchants WHERE id=${q(m.primaryMerchantId)};
 SELECT jsonb_build_object('actor',jsonb_build_object('kind','owner','appId',s.app_id,'tokenDigest',s.token_digest),'nowMs',now_ms,'clockSampleMs',floor(extract(epoch FROM clock_timestamp())*1000)::bigint)
 INTO ctx FROM card_app.wechat_sessions s JOIN card_app.wechat_identities i USING(app_id,open_id)
 WHERE i.merchant_id=${q(m.primaryMerchantId)} AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() ORDER BY s.created_at DESC LIMIT 1;
 IF ctx IS NULL OR template_value.id IS NULL OR publication_value.id IS NULL THEN RAISE EXCEPTION 'CARD_BUSINESS_LEGACY_CANDIDATE_MISSING'; END IF;
 legacy_card:=left(encode(sha256(convert_to(${q(m.runId)}||':legacy','UTF8')),'hex'),43);
 seen:=false;
 BEGIN
  INSERT INTO card_app.card_templates(id,merchant_id,name,selection,version,updated_at) VALUES(${q(m.legacyTemplateId)},template_value.merchant_id,template_value.name,template_value.selection,template_value.version,clock_timestamp());
  INSERT INTO card_app.card_publications(id,merchant_id,template_id,fingerprint,snapshot,private_snapshot,canonical_text,canonical_fingerprint)
   VALUES(${q(m.legacyRevisionId)},template_value.merchant_id,${q(m.legacyTemplateId)},'legacy:'||${q(m.runId)},publication_value.snapshot,publication_value.private_snapshot,publication_value.canonical_text,publication_value.canonical_fingerprint);
  INSERT INTO card_app.shared_cards(card,merchant_id,template_id,revision_id,active,created_at) VALUES(legacy_card,template_value.merchant_id,${q(m.legacyTemplateId)},${q(m.legacyRevisionId)},true,clock_timestamp());
  args:=jsonb_build_object('merchantId',template_value.merchant_id,'templateId',${q(m.legacyTemplateId)},'expectedDataVersion',merchant_version,'expectedTemplateVersion',template_value.version,
   'canonicalText',publication_value.canonical_text,'fingerprint',publication_value.canonical_fingerprint,'revisionId',${q(m.legacyUnusedRevisionId)},'card',repeat('z',43));
  txt:=jsonb_build_object('v',1,'operation','card_cards_v1_publish','actor',ctx->'actor','args',args,'issuedAtMs',now_ms)::text;
  req:=jsonb_build_object('requestId',${q(m.legacyRequestId)},'issuedAtMs',now_ms,'canonicalText',txt,'requestHash',encode(sha256(convert_to(txt,'UTF8')),'hex'));
  result:=public.card_cards_v1_publish(ctx,args,req);
  IF result->>'card'<>legacy_card OR result->>'revision'<>${q(m.legacyRevisionId)} OR (SELECT count(*) FROM card_app.card_publications WHERE template_id=${q(m.legacyTemplateId)})<>1 THEN RAISE EXCEPTION 'CARD_BUSINESS_LEGACY_REUSE_FAILED'; END IF;
  seen:=true; PERFORM card_app.business_v1_raise_error('business_source_changed','default');
 EXCEPTION WHEN SQLSTATE 'PT409' THEN
  IF NOT seen THEN RAISE EXCEPTION 'CARD_BUSINESS_LEGACY_FAILED_EARLY'; END IF;
 END;
 IF EXISTS(SELECT 1 FROM card_app.card_templates WHERE id=${q(m.legacyTemplateId)}) OR EXISTS(SELECT 1 FROM card_app.operation_requests WHERE request_id=${q(m.legacyRequestId)}) THEN RAISE EXCEPTION 'CARD_BUSINESS_LEGACY_ROLLBACK_FAILED'; END IF;
 PERFORM set_config('request.jwt.claim.role','anon',true); PERFORM set_config('request.jwt.claims','{"role":"anon"}',true);
 BEGIN PERFORM public.card_content_v1_company_get(NULL,NULL); EXCEPTION WHEN insufficient_privilege THEN denied:=denied+1; END;
 PERFORM set_config('request.jwt.claim.role','authenticated',true); PERFORM set_config('request.jwt.claims','{"role":"authenticated"}',true);
 BEGIN PERFORM public.card_engagement_v1_contact_get(NULL,NULL); EXCEPTION WHEN insufficient_privilege THEN denied:=denied+1; END;
 IF denied<>2 THEN RAISE EXCEPTION 'CARD_BUSINESS_LOW_ROLE_NOT_DENIED'; END IF;
END
$business_transaction_proof$;
`;
}
