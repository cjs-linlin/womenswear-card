import { randomBytes, randomUUID } from 'node:crypto';
import { resolveUiConfig, resolveUiConfigV2, validateUiConfig } from './local-ui-config.mjs';

import { isUi2CardSnapshot } from './storage/cloudbase-pg/ui2-cards-adapter.mjs';
import { isEngagementQuestions } from './storage/cloudbase-pg/engagement-registry.mjs';

import { DETAIL_SECTIONS, MAX_PRODUCT_SELECTION, isObject, maskPhone, canonicalJson, publicationIdentity,
  publicationFingerprint, createCardRules, resolvePublication as resolveCardPublication,
  publicProjection, pickerSearch, templateSummary as summarizeTemplate, templateDetail as describeTemplate } from './storage/domain/cards.mjs';

export function initializeLocalCards(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS card_templates (
      id TEXT PRIMARY KEY NOT NULL,
      merchant_id TEXT NOT NULL REFERENCES merchants(id),
      name TEXT NOT NULL,
      selection TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS card_templates_owner ON card_templates (merchant_id, updated_at DESC, id);

    CREATE TABLE IF NOT EXISTS card_publications (
      id TEXT PRIMARY KEY NOT NULL,
      template_id TEXT NOT NULL REFERENCES card_templates(id),
      fingerprint TEXT NOT NULL,
      snapshot TEXT NOT NULL,
      UNIQUE (template_id, fingerprint),
      UNIQUE (template_id, id)
    );

    CREATE TABLE IF NOT EXISTS shared_cards (
      card TEXT PRIMARY KEY NOT NULL,
      template_id TEXT NOT NULL REFERENCES card_templates(id),
      revision_id TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
      created_at INTEGER NOT NULL,
      FOREIGN KEY (template_id, revision_id) REFERENCES card_publications(template_id, id)
    );
    CREATE INDEX IF NOT EXISTS shared_cards_template ON shared_cards (template_id, active, revision_id);

    CREATE TABLE IF NOT EXISTS card_contact_revisions (
      revision_id TEXT PRIMARY KEY NOT NULL REFERENCES card_publications(id),
      profile TEXT NOT NULL,
      questions TEXT NOT NULL,
      card_name TEXT NOT NULL
    );
  `);
  const columns = table => new Set(database.prepare('PRAGMA table_info('+table+')').all().map(row=>row.name));
  if(!columns('card_templates').has('deleted_at')) database.exec('ALTER TABLE card_templates ADD COLUMN deleted_at INTEGER');
  if(!columns('card_contact_revisions').has('questionnaire_schema_version')) database.exec('ALTER TABLE card_contact_revisions ADD COLUMN questionnaire_schema_version INTEGER NOT NULL DEFAULT 1');
}


export function localCards(database, { transaction, content, getMerchant, StoreError, now }) {
  const { ids, normalizeTemplate } = createCardRules(StoreError);

  function getSelection(row) {
    return { id: row.id, name: row.name, ...JSON.parse(row.selection) };
  }

  function loadTemplate(merchantId, templateId) {
    const row = database.prepare('SELECT id, name, selection FROM card_templates WHERE merchant_id = ? AND id = ? AND deleted_at IS NULL')
      .get(merchantId, templateId);
    if (!row) throw new StoreError('template_not_found', 404, '该名片模板不存在。');
    return getSelection(row);
  }

  function listPickerCategories(merchantId) {
    const items = content.listCategoryCounts(merchantId);
    const total = content.countUncategorizedProducts(merchantId);
    if (total) items.push({ id: '', name: '未分类', total });
    return { items };
  }

  function listPickerProducts(merchantId, query, body = {}) {
    const productIds = body.productIds === undefined ? undefined : ids(body.productIds, MAX_PRODUCT_SELECTION, '内容');
    return content.listProducts(merchantId, pickerSearch(query), { exactCategory: true, productIds });
  }

  function listPickerProductIds(merchantId, query) {
    const selected = content.listProductIds(merchantId, pickerSearch(query), { exactCategory: true });
    return { ids: selected };
  }

  function publicationContext(merchantId) {
    const { sceneType, uiConfig } = getMerchant(merchantId);
    const profile = content.getProfile(merchantId);
    const privateContact = readPrivateContact(merchantId);
    const contact = { maskedPhone: maskPhone(privateContact.phone), locked: true };
    const { items: categories } = content.listTerms(merchantId, 'categories');
    const { items: tags } = content.listTerms(merchantId, 'tags');
    return {
      ...(typeof content.getHome === 'function' ? {home:content.getHome(merchantId).home,homeAssets:content.getHome(merchantId).assets} : {}),
      sceneType, uiConfig: typeof content.getUiConfigV2 === 'function' ? content.getUiConfigV2(merchantId).config : resolveUiConfig(sceneType, uiConfig),
      profile,
      contact,
      privateContact,
      categories: [...categories, { id: '', name: '未分类' }],
      tagNames: new Map(tags.map((tag) => [tag.id, tag.name])),
    };
  }

  function readPrivateContact(merchantId) {
    const { name, phone, address, qrMediaId, wechatId } = (typeof content.getContactV2 === 'function' ? content.getContactV2(merchantId) : content.getContact(merchantId));
    return { name, phone, address, qrMediaId, ...(wechatId === undefined ? {} : {wechatId}) };
  }

  function savePrivateRevision(revision, profile, questions, cardName, questionnaireSchemaVersion = 1) {
    database.prepare(`
      INSERT INTO card_contact_revisions (revision_id, profile, questions, card_name, questionnaire_schema_version)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (revision_id) DO NOTHING
    `).run(revision, JSON.stringify(profile), JSON.stringify(questions), cardName, questionnaireSchemaVersion);
  }

  function backfillPrivateRevisions() {
    const missing = database.prepare(`
      SELECT publication.id AS revision, template.merchant_id AS merchantId, template.name AS cardName
      FROM card_publications publication
      JOIN card_templates template ON template.id = publication.template_id
      LEFT JOIN card_contact_revisions details ON details.revision_id = publication.id
      WHERE details.revision_id IS NULL
      ORDER BY template.merchant_id
    `).all();
    if (!missing.length) return;
    transaction(() => {
      let merchantId;
      let profile;
      let questions;
      for (const row of missing) {
        if (merchantId !== row.merchantId) {
          merchantId = row.merchantId;
          profile = readPrivateContact(merchantId);
          const questionnaire = content.getQuestionnaire(merchantId);
          questions = questionnaire.schemaVersion === 2 ? [] : questionnaire.questions;
        }
        savePrivateRevision(row.revision, profile, questions, row.cardName);
      }
    });
  }

  function validateHistoricalPublication(row) {
    // Validate the frozen tuple on every read. Startup neither repairs a damaged
    // revision nor lets it prevent other, healthy cards from being served.
    const text = (value, maximum) => typeof value === 'string' && value.length <= maximum;
    const keys = (value, required, optional = []) => isObject(value) && required.every(key => Object.hasOwn(value, key))
      && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
    try {
      const rawSnapshot = JSON.parse(row.snapshot);
      const contact = JSON.parse(row.profile);
      const questions = JSON.parse(row.questions);
      const questionnaireSchemaVersion = row.questionnaireSchemaVersion;
      if (!isObject(rawSnapshot) || rawSnapshot.schemaVersion !== undefined && rawSnapshot.schemaVersion !== 2
        || !keys(contact, ['name','phone','address','qrMediaId'], ['wechatId'])
        || !text(contact.name,100) || !text(contact.phone,40) || !text(contact.address,240) || !text(contact.qrMediaId,128)
        || Object.hasOwn(contact,'wechatId') && !text(contact.wechatId,80)
        || ![1,2].includes(questionnaireSchemaVersion) || !text(row.cardName,100) || !row.cardName.trim()) throw new Error('Malformed private revision');
      if (questionnaireSchemaVersion === 2) {
        if (!Array.isArray(questions) || !questions.every(question => isObject(question) && typeof question.visible === 'boolean')
          || !isEngagementQuestions(questions.map(({visible,...question})=>question))
          || !questions.some(question => question.id === 'contact' && question.type === 'text' && question.required && question.visible)) throw new Error('Malformed v2 questionnaire');
      } else if (!isEngagementQuestions(questions)) throw new Error('Malformed v1 questionnaire');
      // Missing configuration is a legitimate v1 shape. Existing malformed
      // configuration and any malformed v2 snapshot must never be normalized.
      if (rawSnapshot.schemaVersion !== 2) {
        if (rawSnapshot.sceneType !== undefined && !['merchant','personal'].includes(rawSnapshot.sceneType)) throw new Error('Malformed scene');
        validateUiConfig(rawSnapshot.uiConfig);
      }
      const snapshot = rawSnapshot.schemaVersion === 2 ? rawSnapshot : projectHistoricalSnapshot(rawSnapshot);
      if (!isUi2CardSnapshot(snapshot) || !keys(snapshot.contact,['maskedPhone','locked']) || snapshot.contact.locked !== true) throw new Error('Malformed public snapshot');
      return {snapshot,contact,questions,cardName:row.cardName,questionnaireSchemaVersion};
    } catch {
      throw new StoreError('card_not_found',404,'这张名片的历史版本不可用，请重新打开。');
    }
  }

  function resolvePublication(merchantId, template, context) {
    return resolveCardPublication(merchantId, template, template.schemaVersion === 2 ? context : {...context,uiConfig:resolveUiConfig(context.sceneType,context.uiConfig)}, (id,category,productIds,cap)=> template.schemaVersion === 2 ? productIds.map(productId=>{ try { const product = content.getProduct(id,productId); return product.archived ? null : product; } catch(error) {if(error.status===404)return null;throw error;} }).filter(Boolean) : content.listSelectedProducts(id,category,productIds,cap));
  }

  function sentCount(templateId) {
    return database.prepare('SELECT COUNT(*) AS total FROM shared_cards WHERE template_id = ? AND active = 1')
      .get(templateId).total;
  }

  function templateSummary(template, snapshot) {
    return summarizeTemplate(template, snapshot, sentCount(template.id));
  }

  function templateDetail(merchantId, template) {
    const context = publicationContext(merchantId);
    const snapshot = resolvePublication(merchantId, template, context);
    if(template.schemaVersion === 2) return describeTemplate(template,{},snapshot,sentCount(template.id));
    const categoryIds = new Set(context.categories.map(item => item.id));
    const products = template.categories.filter(entry => categoryIds.has(entry.categoryId)).flatMap(entry =>
      entry.productIds.length ? content.listProductIds(merchantId, { categoryId: entry.categoryId },
        { exactCategory: true, productIds: entry.productIds }).map(id => ({ id, categoryId: entry.categoryId })) : []);
    return describeTemplate(template, { profile: context.profile, contact: context.privateContact,
      categories: context.categories, products }, snapshot, sentCount(template.id));
  }

  function getTemplate(merchantId, templateId) {
    return templateDetail(merchantId, loadTemplate(merchantId, templateId));
  }

  function listTemplates(merchantId) {
    const rows = database.prepare('SELECT id, name, selection FROM card_templates WHERE merchant_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC, id')
      .all(merchantId);
    if (!rows.length) return { items: [] };
    const context = publicationContext(merchantId);
    const items = rows.map((row) => {
      const template = getSelection(row);
      return templateSummary(template, resolvePublication(merchantId, template, context));
    });
    return { items };
  }

  function saveTemplate(merchantId, templateId, body) {
    const normalized = normalizeTemplate(body);
    const { name, ...fields } = normalized;
    const selection = JSON.stringify(fields);
    const id = templateId || randomUUID();
    return transaction(() => {
      if (templateId) {
        const result = database.prepare(
          'UPDATE card_templates SET name = ?, selection = ?, updated_at = ? WHERE merchant_id = ? AND id = ? AND deleted_at IS NULL',
        ).run(name, selection, now(), merchantId, id);
        if (!result.changes) throw new StoreError('template_not_found', 404, '该名片模板不存在。');
      } else {
        database.prepare('INSERT INTO card_templates (id, merchant_id, name, selection, updated_at) VALUES (?, ?, ?, ?, ?)')
          .run(id, merchantId, name, selection, now());
      }
      return templateDetail(merchantId, { id, ...normalized });
    });
  }

  function previewCard(merchantId, body) {
    const context = publicationContext(merchantId);
    const snapshot = resolvePublication(merchantId, normalizeTemplate(body, { draft: true }), context);
    return snapshot;
  }

  function refreshTemplate(merchantId, templateId) {
    return transaction(() => {
      const template = loadTemplate(merchantId, templateId);
      const current = templateDetail(merchantId, template);
      // Refresh current content without changing even temporarily unavailable selections.
      database.prepare('UPDATE card_templates SET updated_at = ? WHERE merchant_id = ? AND id = ? AND deleted_at IS NULL')
        .run(now(), merchantId, templateId);
      return current;
    });
  }

  function getOrCreateRevision(templateId, snapshot, privateContact, questions, cardName, questionnaireSchemaVersion = 1) {
    const contents = JSON.stringify(snapshot);
    const identity = publicationIdentity(snapshot, privateContact, questions, cardName, snapshot.schemaVersion === 2 || questionnaireSchemaVersion === 2 ? questionnaireSchemaVersion : undefined);
    const fingerprint = publicationFingerprint(identity);
    const existing = database.prepare(`
      SELECT publication.id, publication.snapshot, details.profile, details.questions, details.card_name AS cardName, details.questionnaire_schema_version AS questionnaireSchemaVersion
      FROM card_publications publication JOIN card_contact_revisions details ON details.revision_id = publication.id
      WHERE publication.template_id = ? AND publication.fingerprint = ?
    `)
      .get(templateId, fingerprint);
    const matches = row => publicationIdentity(JSON.parse(row.snapshot), JSON.parse(row.profile), JSON.parse(row.questions), row.cardName, JSON.parse(row.snapshot).schemaVersion === 2 || row.questionnaireSchemaVersion === 2 ? row.questionnaireSchemaVersion : undefined) === identity;
    if (existing) {
      if (!matches(existing)) throw new StoreError('card_revision_conflict', 500, '名片版本校验失败，请联系管理员。');
      return existing.id;
    }
    // Legacy hashes predate configuration and canonical JSON. Do not rewrite their UNIQUE keys
    // or merge IDs referenced by old links, leads and grants. Prefer the original active link.
    const legacy = database.prepare(`
      SELECT publication.id, publication.snapshot, details.profile, details.questions, details.card_name AS cardName, details.questionnaire_schema_version AS questionnaireSchemaVersion
      FROM card_publications publication JOIN card_contact_revisions details ON details.revision_id = publication.id
      LEFT JOIN shared_cards shared ON shared.revision_id = publication.id AND shared.active = 1
      WHERE publication.template_id = ? AND publication.fingerprint NOT LIKE 'v2:%'
      ORDER BY shared.card IS NULL, shared.created_at, shared.card, publication.id
    `).all(templateId).find(matches);
    if (legacy) return legacy.id;
    const revision = randomUUID();
    database.prepare('INSERT INTO card_publications (id, template_id, fingerprint, snapshot) VALUES (?, ?, ?, ?)')
      .run(revision, templateId, fingerprint, contents);
    savePrivateRevision(revision, privateContact, questions, cardName, questionnaireSchemaVersion);
    return revision;
  }

  function publishCard(merchantId, templateId) {
    return transaction(() => {
      const template = loadTemplate(merchantId, templateId);
      const context = publicationContext(merchantId);
      const snapshot = resolvePublication(merchantId, template, context);
      const { questions, schemaVersion:questionnaireSchemaVersion = 1 } = content.getQuestionnaire(merchantId);
      const revision = getOrCreateRevision(templateId, snapshot, context.privateContact, questions, template.name, questionnaireSchemaVersion);
      const existing = database.prepare(
        'SELECT card FROM shared_cards WHERE template_id = ? AND revision_id = ? AND active = 1 ORDER BY created_at, card LIMIT 1',
      ).get(templateId, revision);
      const card = existing?.card || randomBytes(32).toString('base64url');
      if (!existing) {
        database.prepare('INSERT INTO shared_cards (card, template_id, revision_id, created_at) VALUES (?, ?, ?, ?)')
          .run(card, templateId, revision, now());
      }
      return { card, revision, path: '/pages/card/index?card=' + card, title: snapshot.company.name };
    });
  }

  function syncCards(merchantId, templateId) {
    return transaction(() => {
      const template = loadTemplate(merchantId, templateId);
      if (!sentCount(templateId)) return { updated: 0, revision: null };
      const context = publicationContext(merchantId);
      const snapshot = resolvePublication(merchantId, template, context);
      const { questions, schemaVersion:questionnaireSchemaVersion = 1 } = content.getQuestionnaire(merchantId);
      const revision = getOrCreateRevision(templateId, snapshot, context.privateContact, questions, template.name, questionnaireSchemaVersion);
      const { changes } = database.prepare(
        'UPDATE shared_cards SET revision_id = ? WHERE template_id = ? AND active = 1 AND revision_id <> ?',
      ).run(revision, templateId, revision);
      return { updated: changes, revision };
    });
  }

  function loadPublishedCard(card, version = null) {
    const row = database.prepare(
      'SELECT card_templates.merchant_id AS merchantId, shared_cards.revision_id AS revision, card_publications.snapshot, '
      + 'details.profile, details.questions, details.card_name AS cardName, details.questionnaire_schema_version AS questionnaireSchemaVersion '
      + 'FROM shared_cards JOIN card_templates ON card_templates.id = shared_cards.template_id '
      + 'JOIN card_publications ON card_publications.template_id = shared_cards.template_id '
      + 'AND card_publications.id = shared_cards.revision_id '
      + 'LEFT JOIN card_contact_revisions details ON details.revision_id = card_publications.id '
      + 'WHERE shared_cards.card = ? AND shared_cards.active = 1',
    ).get(card);
    if (!row || (version !== null && version !== row.revision)) {
      throw new StoreError('card_not_found', 404, '这张名片已失效或已更新，请重新打开。');
    }
    const details = validateHistoricalPublication(row);
    return { merchantId: row.merchantId, revision: row.revision, snapshot:details.snapshot, details };
  }

  function readPublishedCard(card, version) {
    const { merchantId, revision, snapshot, details } = loadPublishedCard(card, version);
    const { contact } = publishedLeadContext(merchantId, revision, snapshot, details);
    return { card, revision, ...publicProjection(snapshot, contact) };
  }

  function getPublishedLeadContext(card, expectedRevision = null) {
    const { merchantId, revision, snapshot, details } = loadPublishedCard(card, null);
    if (expectedRevision !== null && expectedRevision !== revision) {
      throw new StoreError('card_revision_changed', 409, '名片已更新，请核对后再继续。');
    }
    return publishedLeadContext(merchantId, revision, snapshot, details);
  }

  function publishedLeadContext(merchantId, revision, snapshot, details) {
    const {questions,cardName,questionnaireSchemaVersion} = details;
    const contact = {...details.contact};
    const versioned = snapshot.schemaVersion === 2 || questionnaireSchemaVersion === 2;
    if (!versioned && contact.wechatId === '') delete contact.wechatId;
    return {
      merchantId, revision, contact, ...(versioned ? {questionnaireSchemaVersion} : {}), products:snapshot.products, questions, uiConfig:snapshot.uiConfig,
      maskedPhone:maskPhone(contact.phone),cardName,merchantName:snapshot.company.name,
    };
  }

  function findPublishedProduct(card, productId, version) {
    const { snapshot } = loadPublishedCard(card, version);
    const product = snapshot.products.find((item) => item.id === productId);
    if (!product) throw new StoreError('product_not_found', 404, '当前名片未展示该内容。');
    return product;
  }

  function findPublishedSectionItem(card, section, itemId, version) {
    const { snapshot } = loadPublishedCard(card, version);
    const item = (snapshot.company[section]?.items ?? snapshot.company.home?.modules[section]?.items ?? []).find((item) => item.id === itemId);
    if (!item) throw new StoreError('company_item_not_found', 404, '当前名片未展示该内容。');
    return item;
  }

  function readPublishedMedia(card, mediaId, version, poster = false) {
    const { merchantId, snapshot, details } = loadPublishedCard(card, version);
    const privateQr = details.contact.qrMediaId;
    if (privateQr === mediaId || !snapshot.assets.some((asset) => asset.id === mediaId)) {
      throw new StoreError('media_not_found', 404, '当前名片未展示该媒体。');
    }
    return poster ? content.getMediaPoster(merchantId, mediaId) : content.getMedia(merchantId, mediaId);
  }

  function projectHistoricalSnapshot(snapshot) {
    const sceneType = ['merchant','personal'].includes(snapshot.sceneType) ? snapshot.sceneType : 'merchant';
    // Early v1 media DTOs omitted the poster flag. Supply the safe read-only
    // default for that absent field; present invalid values still fail validation.
    const assets = snapshot.schemaVersion !== 2 && Array.isArray(snapshot.assets)
      ? snapshot.assets.map(asset => isObject(asset) && !Object.hasOwn(asset,'hasPoster') ? {...asset,hasPoster:false} : asset)
      : snapshot.assets;
    return {...snapshot,assets,sceneType,uiConfig:snapshot.schemaVersion === 2 ? resolveUiConfigV2(sceneType,snapshot.uiConfig) : resolveUiConfig(sceneType,snapshot.uiConfig)};
  }
  function deleteTemplate(merchantId,templateId) {
    return transaction(()=>{loadTemplate(merchantId,templateId);database.prepare('UPDATE card_templates SET deleted_at=?,updated_at=? WHERE merchant_id=? AND id=? AND deleted_at IS NULL').run(now(),now(),merchantId,templateId);return {id:templateId,deleted:true};});
  }
  backfillPrivateRevisions();

  return {
    deleteTemplate, listTemplates, getTemplate, saveTemplate, refreshTemplate, previewCard, publishCard, syncCards,
    listPickerCategories, listPickerProducts, listPickerProductIds,
    readPublishedCard, findPublishedProduct, findPublishedSectionItem, readPublishedMedia, getPublishedLeadContext,
  };
}
