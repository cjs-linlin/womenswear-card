import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { LOCAL_CONTACT_LIFETIME_MS, contactProjection, createLeadRules, freezeIntentProducts } from './storage/domain/leads.mjs';

export function initializeLocalLeads(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS card_visitors (
      token_digest TEXT PRIMARY KEY NOT NULL,
      card TEXT NOT NULL REFERENCES shared_cards(card),
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS card_leads (
      id TEXT PRIMARY KEY NOT NULL,
      visitor_digest TEXT NOT NULL REFERENCES card_visitors(token_digest),
      card TEXT NOT NULL REFERENCES shared_cards(card),
      revision_id TEXT NOT NULL REFERENCES card_publications(id),
      merchant_id TEXT NOT NULL REFERENCES merchants(id),
      submission_key TEXT NOT NULL,
      answers TEXT NOT NULL,
      question_snapshot TEXT NOT NULL,
      submitted_at INTEGER NOT NULL,
      UNIQUE (visitor_digest, card, revision_id)
    );

    CREATE TABLE IF NOT EXISTS card_contact_grants (
      visitor_digest TEXT NOT NULL REFERENCES card_visitors(token_digest),
      card TEXT NOT NULL REFERENCES shared_cards(card),
      revision_id TEXT NOT NULL REFERENCES card_publications(id),
      lead_id TEXT NOT NULL REFERENCES card_leads(id),
      expires_at INTEGER NOT NULL,
      PRIMARY KEY (visitor_digest, card, revision_id)
    );
  `);
  const columns = new Set(database.prepare('PRAGMA table_info(card_leads)').all().map(row=>row.name));
  if(!columns.has('questionnaire_schema_version'))database.exec('ALTER TABLE card_leads ADD COLUMN questionnaire_schema_version INTEGER NOT NULL DEFAULT 1');
  if(!columns.has('intent_products'))database.exec("ALTER TABLE card_leads ADD COLUMN intent_products TEXT NOT NULL DEFAULT '[]'");
}

function digest(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function localLeads(database, { transaction, cards, content, enqueueLeadNotification, StoreError, now }) {
  function invalidVisitor() {
    return new StoreError('card_visitor_required', 401, '访客会话无效或已过期，请重新提交。');
  }

  function requireVisitor(card, token, time) {
    if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) throw invalidVisitor();
    const tokenDigest = digest(token);
    const visitor = database.prepare(`
      SELECT expires_at FROM card_visitors WHERE token_digest = ? AND card = ?
    `).get(tokenDigest, card);
    if (!visitor || visitor.expires_at <= time) throw invalidVisitor();
    return tokenDigest;
  }

  function hasGrant(card, revision, tokenDigest, time) {
    return Boolean(database.prepare(`
      SELECT 1 FROM card_contact_grants
      WHERE visitor_digest = ? AND card = ? AND revision_id = ? AND expires_at > ?
    `).get(tokenDigest, card, revision, time));
  }

  function createCardVisitor(card) {
    return transaction(() => {
      cards.getPublishedLeadContext(card);
      const token = randomBytes(32).toString('base64url');
      database.prepare(`
        INSERT INTO card_visitors (token_digest, card, expires_at) VALUES (?, ?, ?)
      `).run(digest(token), card, now() + LOCAL_CONTACT_LIFETIME_MS);
      return { token };
    });
  }

  function getCardContact(card, token, expectedRevision = null) {
    return transaction(() => {
      const context = cards.getPublishedLeadContext(card, expectedRevision);
      if (context.uiConfig.contact.questionnaireMode !== 'required') return contactProjection(context, true);
      if (token === undefined) return contactProjection(context, false);
      const time = now();
      const tokenDigest = requireVisitor(card, token, time);
      return contactProjection(context, hasGrant(card, context.revision, tokenDigest, time));
    });
  }

  const { readAnswers } = createLeadRules({ StoreError });

  function submitCardContact(card, token, { revision, submissionKey, answers, intentProductIds = [] }) {
    return transaction(() => {
      // Check the submitted publication before mode checks, including a new off version.
      const context = cards.getPublishedLeadContext(card, revision);
      if (context.revision !== revision) {
        throw new StoreError('card_revision_changed', 409, '问卷已更新，请核对后再提交。');
      }
      if (context.uiConfig.contact.questionnaireMode === 'off') {
        throw new StoreError('card_questionnaire_disabled', 409, '问卷已关闭。');
      }
      const time = now();
      const tokenDigest = requireVisitor(card, token, time);
      if (typeof submissionKey !== 'string' || !/^[\w-]{16,128}$/.test(submissionKey)) {
        throw new StoreError('invalid_submission_key', 400, '当前提交无效，请重新打开问卷。');
      }
      const normalized = readAnswers(context.questions, answers, context.questionnaireSchemaVersion);
      const intentProducts = freezeIntentProducts(context.products,intentProductIds);
      const answerJson = JSON.stringify(normalized);
      const existing = database.prepare(`
        SELECT answers, submission_key, intent_products FROM card_leads
        WHERE visitor_digest = ? AND card = ? AND revision_id = ?
      `).get(tokenDigest, card, revision);
      if (existing) {
        if (!hasGrant(card, revision, tokenDigest, time)) throw invalidVisitor();
        if (existing.submission_key === submissionKey && (existing.answers !== answerJson || existing.intent_products !== JSON.stringify(intentProducts))) {
          throw new StoreError('submission_key_reused', 409, '留言已经提交，请重新打开联系方式。');
        }
        return contactProjection(context, true);
      }

      const leadId = randomUUID();
      const expiry = time + LOCAL_CONTACT_LIFETIME_MS;
      database.prepare(`
        INSERT INTO card_leads (
          id, visitor_digest, card, revision_id, merchant_id, submission_key, answers, question_snapshot, submitted_at, questionnaire_schema_version, intent_products
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(leadId, tokenDigest, card, revision, context.merchantId, submissionKey, answerJson, JSON.stringify(context.questions), time, context.questionnaireSchemaVersion ?? 1, JSON.stringify(intentProducts));
      database.prepare(`
        INSERT INTO card_contact_grants (visitor_digest, card, revision_id, lead_id, expires_at) VALUES (?, ?, ?, ?, ?)
      `).run(tokenDigest, card, revision, leadId, expiry);
      database.prepare('UPDATE card_visitors SET expires_at = ? WHERE token_digest = ?').run(expiry, tokenDigest);
      enqueueLeadNotification?.(context.merchantId, {
        id: leadId, card, revision, cardName: context.cardName, merchantName: context.merchantName,
        submittedAt: time, questions: context.questions, answers: normalized, questionnaireSchemaVersion:context.questionnaireSchemaVersion ?? 1, intentProducts,
      });
      return contactProjection(context, true);
    });
  }

  function readCardContactQr(card, token, expectedRevision = null) {
    return transaction(() => {
      const { merchantId, revision, contact, uiConfig } = cards.getPublishedLeadContext(card, expectedRevision);
      if (uiConfig.contact.questionnaireMode === 'required') {
        const time = now();
        const tokenDigest = requireVisitor(card, token, time);
        if (!hasGrant(card, revision, tokenDigest, time)) {
          throw new StoreError('card_contact_locked', 403, '提交问卷后可查看联系二维码。');
        }
      }
      if (!contact.qrMediaId) throw new StoreError('contact_qr_missing', 404, '这张名片没有联系二维码。');
      return content.getMedia(merchantId, contact.qrMediaId);
    });
  }

  return { createCardVisitor, getCardContact, submitCardContact, readCardContactQr };
}
