-- Complete read-only business catalog; no helper calls or business-row access.
WITH identity_catalog AS (
-- Incremental identity catalog; SELECT only, no row reads or mutations.
WITH foundation_catalog AS (
-- One read-only catalog statement; use unchanged in PGlite and queryPgDatabase.
-- No information_schema, application row reads, helper invocation or mutation.
WITH owned_schemas AS (
  SELECT oid, nspname, nspowner, nspacl
  FROM pg_catalog.pg_namespace
  WHERE nspname IN ('card_app', 'card_admin', 'card_meta')
), owned_tables AS (
  SELECT c.*, n.nspname FROM pg_catalog.pg_class c
  JOIN owned_schemas n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p')
)
SELECT pg_catalog.jsonb_build_object(
  'schemas', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'name', n.nspname,
    'acl', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'grantee', CASE WHEN x.grantee = n.nspowner THEN '<owner>' WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END,
      'privilege', x.privilege_type, 'grantable', x.is_grantable
    ) ORDER BY x.grantee = n.nspowner DESC, x.grantee, x.privilege_type)
      FROM pg_catalog.aclexplode(COALESCE(n.nspacl, pg_catalog.acldefault('n', n.nspowner))) x), '[]'::jsonb)
  ) ORDER BY n.nspname) FROM owned_schemas n), '[]'::jsonb),
  'relations', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'schema', n.nspname, 'name', c.relname, 'kind', c.relkind
  ) ORDER BY n.nspname, c.relname)
    FROM pg_catalog.pg_class c JOIN owned_schemas n ON n.oid = c.relnamespace), '[]'::jsonb),
  'tables', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'schema', t.nspname, 'name', t.relname, 'kind', t.relkind,
    'rls', t.relrowsecurity, 'forceRls', t.relforcerowsecurity,
    'persistence', t.relpersistence, 'replicaIdentity', t.relreplident,
    'columns', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'position', a.attnum, 'name', a.attname, 'type', pg_catalog.format_type(a.atttypid, a.atttypmod),
      'notNull', a.attnotnull, 'default', pg_catalog.pg_get_expr(d.adbin, d.adrelid),
      'generated', a.attgenerated, 'identity', a.attidentity,
      'collation', CASE WHEN a.attcollation = 0 THEN NULL ELSE co.collname END
    ) ORDER BY a.attnum)
      FROM pg_catalog.pg_attribute a
      LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      LEFT JOIN pg_catalog.pg_collation co ON co.oid = a.attcollation
      WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped), '[]'::jsonb),
    'constraints', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'name', k.conname, 'type', k.contype, 'validated', k.convalidated,
      'deferrable', k.condeferrable, 'initiallyDeferred', k.condeferred,
      'columns', COALESCE((SELECT pg_catalog.jsonb_agg(a.attname ORDER BY v.ord)
        FROM pg_catalog.unnest(k.conkey) WITH ORDINALITY v(num, ord)
        JOIN pg_catalog.pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = v.num), '[]'::jsonb),
      'referencedSchema', rn.nspname, 'referencedTable', rc.relname,
      'referencedColumns', COALESCE((SELECT pg_catalog.jsonb_agg(a.attname ORDER BY v.ord)
        FROM pg_catalog.unnest(k.confkey) WITH ORDINALITY v(num, ord)
        JOIN pg_catalog.pg_attribute a ON a.attrelid = k.confrelid AND a.attnum = v.num), '[]'::jsonb),
      'updateAction', k.confupdtype, 'deleteAction', k.confdeltype, 'match', k.confmatchtype,
      'expression', CASE WHEN k.contype = 'c' THEN pg_catalog.pg_get_expr(k.conbin, k.conrelid) ELSE NULL END,
      'definition', pg_catalog.pg_get_constraintdef(k.oid, true)
    ) ORDER BY k.conname)
      FROM pg_catalog.pg_constraint k
      LEFT JOIN pg_catalog.pg_class rc ON rc.oid = k.confrelid
      LEFT JOIN pg_catalog.pg_namespace rn ON rn.oid = rc.relnamespace
      WHERE k.conrelid = t.oid), '[]'::jsonb),
    'indexes', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'name', ic.relname, 'method', am.amname, 'unique', i.indisunique, 'primary', i.indisprimary,
      'valid', i.indisvalid, 'ready', i.indisready, 'live', i.indislive,
      'exclusion', i.indisexclusion, 'keyCount', i.indnkeyatts, 'attributeCount', i.indnatts,
      'nullsNotDistinct', i.indnullsnotdistinct,
      'predicate', pg_catalog.pg_get_expr(i.indpred, i.indrelid),
      'definition', pg_catalog.pg_get_indexdef(i.indexrelid),
      'keys', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'position', v.pos, 'expression', pg_catalog.pg_get_indexdef(i.indexrelid, v.pos, true),
        'descending', (i.indoption[v.pos - 1]::integer & 1) = 1,
        'nullsFirst', (i.indoption[v.pos - 1]::integer & 2) = 2,
        'collation', co.collname, 'operatorClass', opc.opcname,
        'operatorClassSchema', opn.nspname
      ) ORDER BY v.pos)
        FROM pg_catalog.generate_series(1, i.indnkeyatts) v(pos)
        LEFT JOIN pg_catalog.pg_collation co ON co.oid = i.indcollation[v.pos - 1]
        JOIN pg_catalog.pg_opclass opc ON opc.oid = i.indclass[v.pos - 1]
        JOIN pg_catalog.pg_namespace opn ON opn.oid = opc.opcnamespace), '[]'::jsonb)
    ) ORDER BY ic.relname)
      FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
      JOIN pg_catalog.pg_am am ON am.oid = ic.relam
      WHERE i.indrelid = t.oid), '[]'::jsonb),
    'policies', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'name', p.polname, 'command', p.polcmd, 'permissive', p.polpermissive,
      'using', pg_catalog.pg_get_expr(p.polqual, p.polrelid),
      'withCheck', pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)
    ) ORDER BY p.polname) FROM pg_catalog.pg_policy p WHERE p.polrelid = t.oid), '[]'::jsonb),
    'triggers', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'name', tr.tgname, 'enabled', tr.tgenabled, 'definition', pg_catalog.pg_get_triggerdef(tr.oid)
    ) ORDER BY tr.tgname) FROM pg_catalog.pg_trigger tr WHERE tr.tgrelid = t.oid AND NOT tr.tgisinternal), '[]'::jsonb),
    'acl', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'grantee', CASE WHEN x.grantee = t.relowner THEN '<owner>' WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END,
      'privilege', x.privilege_type, 'grantable', x.is_grantable
    ) ORDER BY x.grantee = t.relowner DESC, x.grantee, x.privilege_type)
      FROM pg_catalog.aclexplode(COALESCE(t.relacl, pg_catalog.acldefault('r', t.relowner))) x), '[]'::jsonb)
  ) ORDER BY t.nspname, t.relname) FROM owned_tables t), '[]'::jsonb),
  'sequences', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'schema', n.nspname, 'name', c.relname,
    'type', pg_catalog.format_type(s.seqtypid, NULL), 'start', s.seqstart::text,
    'increment', s.seqincrement::text, 'minimum', s.seqmin::text, 'maximum', s.seqmax::text,
    'cache', s.seqcache::text, 'cycle', s.seqcycle,
    'ownedTable', tc.relname, 'ownedColumn', a.attname, 'dependencyType', d.deptype,
    'acl', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'grantee', CASE WHEN x.grantee = c.relowner THEN '<owner>' WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END,
      'privilege', x.privilege_type, 'grantable', x.is_grantable
    ) ORDER BY x.grantee = c.relowner DESC, x.grantee, x.privilege_type)
      FROM pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('s', c.relowner))) x), '[]'::jsonb)
  ) ORDER BY n.nspname, c.relname)
    FROM pg_catalog.pg_class c JOIN owned_schemas n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_sequence s ON s.seqrelid = c.oid
    LEFT JOIN pg_catalog.pg_depend d ON d.classid = 'pg_catalog.pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('a', 'i')
    LEFT JOIN pg_catalog.pg_class tc ON tc.oid = d.refobjid
    LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
    WHERE c.relkind = 'S'), '[]'::jsonb),
  'functions', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'schema', n.nspname, 'name', p.proname, 'arguments', pg_catalog.pg_get_function_identity_arguments(p.oid),
    'result', pg_catalog.pg_get_function_result(p.oid), 'kind', p.prokind,
    'securityDefiner', p.prosecdef, 'config', p.proconfig, 'language', l.lanname,
    'volatility', p.provolatile, 'strict', p.proisstrict, 'parallel', p.proparallel,
    'definition', pg_catalog.pg_get_functiondef(p.oid),
    'acl', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'grantee', CASE WHEN x.grantee = p.proowner THEN '<owner>' WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END,
      'privilege', x.privilege_type, 'grantable', x.is_grantable
    ) ORDER BY x.grantee = p.proowner DESC, x.grantee, x.privilege_type)
      FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) x), '[]'::jsonb)
  ) ORDER BY n.nspname, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid))
    FROM pg_catalog.pg_proc p JOIN owned_schemas n ON n.oid = p.pronamespace
    JOIN pg_catalog.pg_language l ON l.oid = p.prolang), '[]'::jsonb),
  'defaultAcl', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'schema', n.nspname, 'role', CASE WHEN d.defaclrole = n.nspowner THEN '<owner>' ELSE pg_catalog.pg_get_userbyid(d.defaclrole) END,
    'objectType', d.defaclobjtype,
    'acl', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'grantee', CASE WHEN x.grantee = d.defaclrole THEN '<owner>' WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END,
      'privilege', x.privilege_type, 'grantable', x.is_grantable
    ) ORDER BY x.grantee = d.defaclrole DESC, x.grantee, x.privilege_type)
      FROM pg_catalog.aclexplode(d.defaclacl) x), '[]'::jsonb)
  ) ORDER BY n.nspname, d.defaclobjtype, d.defaclrole)
    FROM pg_catalog.pg_default_acl d JOIN owned_schemas n ON n.oid = d.defaclnamespace), '[]'::jsonb)
) AS catalog
)
SELECT catalog || pg_catalog.jsonb_build_object('identityPublicFunctions',(SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
  'schema',n.nspname,'name',p.proname,'arguments',pg_catalog.pg_get_function_identity_arguments(p.oid),
  'result',pg_catalog.pg_get_function_result(p.oid),'kind',p.prokind,'securityDefiner',p.prosecdef,
  'config',p.proconfig,'language',l.lanname,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,
  'definition',pg_catalog.pg_get_functiondef(p.oid),
  'acl',COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'grantee',CASE WHEN x.grantee=p.proowner THEN '<owner>' WHEN x.grantee=0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END,
    'privilege',x.privilege_type,'grantable',x.is_grantable)
    ORDER BY x.grantee=p.proowner DESC,x.grantee,x.privilege_type)
    FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) x),'[]'::jsonb))
  ORDER BY p.proname,pg_catalog.pg_get_function_identity_arguments(p.oid)),'[]'::jsonb)
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
JOIN pg_catalog.pg_language l ON l.oid=p.prolang
WHERE n.nspname='public' AND p.proname ~ '^card_identity_v1_')) AS catalog
FROM foundation_catalog
)
SELECT catalog || pg_catalog.jsonb_build_object('businessPublicFunctions',(SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
  'schema',n.nspname,'name',p.proname,'arguments',pg_catalog.pg_get_function_identity_arguments(p.oid),
  'result',pg_catalog.pg_get_function_result(p.oid),'kind',p.prokind,'securityDefiner',p.prosecdef,
  'config',p.proconfig,'language',l.lanname,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,
  'definition',pg_catalog.pg_get_functiondef(p.oid),
  'acl',COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'grantee',CASE WHEN x.grantee=p.proowner THEN '<owner>' WHEN x.grantee=0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(x.grantee) END,
    'privilege',x.privilege_type,'grantable',x.is_grantable) ORDER BY x.grantee=p.proowner DESC,x.grantee,x.privilege_type)
    FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) x),'[]'::jsonb))
  ORDER BY p.proname,pg_catalog.pg_get_function_identity_arguments(p.oid)),'[]'::jsonb)
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
JOIN pg_catalog.pg_language l ON l.oid=p.prolang
WHERE n.nspname='public' AND p.proname ~ '^card_'),'ledger',(SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('version',version,'name',name,
  'applied_at',applied_at::text,'schema_contract_version',schema_contract_version,'application_table_count',application_table_count)
  ORDER BY version),'[]'::jsonb) FROM card_meta.schema_migrations)) AS catalog
FROM identity_catalog;
