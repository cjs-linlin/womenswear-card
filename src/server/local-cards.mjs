import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { resolveUiConfig } from './local-ui-config.mjs';

const DETAIL_SECTIONS = ['services', 'series', 'cases', 'qualifications'];
const MAX_PRODUCT_SELECTION = 20000;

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
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function maskPhone(phone) {
  const digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  return digits.length > 7 ? digits.slice(0, 3) + '****' + digits.slice(-4) : '****';
}

// Object key order is not a version change; display/question/option array order is.
function canonicalJson(value) {
  const ordered = item => Array.isArray(item) ? item.map(ordered)
    : isObject(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, ordered(item[key])])) : item;
  return JSON.stringify(ordered(value));
}

const publicationIdentity = (snapshot, contact, questions, name) => canonicalJson([snapshot, contact, questions, name]);
const publicationFingerprint = identity => 'v2:' + createHash('sha256').update(identity).digest('hex');

export function localCards(database, { transaction, content, getMerchant, StoreError, now }) {
  function invalid(message) {
    throw new StoreError('invalid_card_selection', 400, message);
  }

  function ids(value, maximum, label) {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > maximum
      || value.some((id) => typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id))) {
      invalid(label + '选择不正确。');
    }
    return [...new Set(value)];
  }

  function limit(value) {
    if (value === undefined || value === null) return null;
    if (!Number.isSafeInteger(value) || value < 1) invalid('展示上限必须为正整数。');
    return value;
  }

  function normalizeTemplate(body, { draft = false } = {}) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if ((!draft && !name) || name.length > 100 || (body.name !== undefined && typeof body.name !== 'string')) {
      invalid('模板名称必填，且不能超过 100 个字符。');
    }
    const rawSections = body.sections === undefined ? {} : body.sections;
    if (!isObject(rawSections)) invalid('介绍页内容配置不正确。');
    const intro = rawSections.intro === undefined ? {} : rawSections.intro;
    if (!isObject(intro) || (intro.selected !== undefined && typeof intro.selected !== 'boolean')) {
      invalid('简介选择不正确。');
    }
    const sections = { intro: { selected: intro.selected === true } };
    for (const section of DETAIL_SECTIONS) {
      const group = rawSections[section] === undefined ? {} : rawSections[section];
      if (!isObject(group)) invalid('介绍页内容选择不正确。');
      sections[section] = { itemIds: ids(group.itemIds, 30, '介绍页'), limit: limit(group.limit) };
    }
    const rawCategories = body.categories === undefined ? [] : body.categories;
    if (!Array.isArray(rawCategories) || rawCategories.length > 2000) invalid('内容分类选择不正确。');
    const categories = rawCategories.map((group) => {
      if (!isObject(group) || typeof group.categoryId !== 'string' || !/^[\w-]{0,128}$/.test(group.categoryId)) {
        invalid('内容分类选择不正确。');
      }
      return { categoryId: group.categoryId, productIds: ids(group.productIds, MAX_PRODUCT_SELECTION, '内容'), limit: limit(group.limit) };
    });
    if (new Set(categories.map((group) => group.categoryId)).size !== categories.length) invalid('内容分类出现重复。');
    if (categories.reduce((sum, group) => sum + group.productIds.length, 0) > MAX_PRODUCT_SELECTION) {
      invalid('每张本地测试名片最多勾选 20000 项内容。');
    }
    return { name, sections, categories };
  }

  function getSelection(row) {
    return { id: row.id, name: row.name, ...JSON.parse(row.selection) };
  }

  function loadTemplate(merchantId, templateId) {
    const row = database.prepare('SELECT id, name, selection FROM card_templates WHERE merchant_id = ? AND id = ?')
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

  function pickerSearch(query) {
    return { categoryId: query.categoryId ?? '', q: query.q, page: query.page, limit: query.limit };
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
      sceneType, uiConfig: resolveUiConfig(sceneType, uiConfig),
      profile,
      contact,
      privateContact,
      categories: [...categories, { id: '', name: '未分类' }],
      tagNames: new Map(tags.map((tag) => [tag.id, tag.name])),
    };
  }

  function readPrivateContact(merchantId) {
    const { name, phone, address, qrMediaId } = content.getContact(merchantId);
    return { name, phone, address, qrMediaId };
  }

  function savePrivateRevision(revision, profile, questions, cardName) {
    database.prepare(`
      INSERT INTO card_contact_revisions (revision_id, profile, questions, card_name)
      VALUES (?, ?, ?, ?)
      ON CONFLICT (revision_id) DO NOTHING
    `).run(revision, JSON.stringify(profile), JSON.stringify(questions), cardName);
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
          ({ questions } = content.getQuestionnaire(merchantId));
        }
        savePrivateRevision(row.revision, profile, questions, row.cardName);
      }
    });
  }

  function backfillPublicConfiguration() {
    // Startup-only compatibility freeze. Unknown original configuration cannot be reconstructed.
    // Keep every revision, original fingerprint and non-configuration snapshot field intact.
    transaction(() => {
      const rows = database.prepare(`
        SELECT publication.id, publication.snapshot, template.merchant_id AS merchantId,
          details.profile, details.questions, details.card_name AS cardName
        FROM card_publications publication JOIN card_templates template ON template.id = publication.template_id
        LEFT JOIN card_contact_revisions details ON details.revision_id = publication.id
      `).all();
      const accounts = new Map();
      for (const row of rows) {
        const snapshot = validateHistoricalPublication(row);
        const knownScene = snapshot.sceneType === 'merchant' || snapshot.sceneType === 'personal';
        const resolved = resolveUiConfig(snapshot.sceneType, snapshot.uiConfig);
        if (knownScene && canonicalJson(snapshot.uiConfig) === canonicalJson(resolved)) continue;
        if (!accounts.has(row.merchantId)) accounts.set(row.merchantId, getMerchant(row.merchantId));
        const current = accounts.get(row.merchantId);
        const sceneType = knownScene ? snapshot.sceneType : current.sceneType;
        // Preserve reliably recorded fields; fill missing legacy fields at this migration point.
        const combined = Object.fromEntries(Object.entries(current.uiConfig).map(([group, values]) => [group, {
          ...values, ...(isObject(snapshot.uiConfig?.[group]) ? snapshot.uiConfig[group] : {}),
        }]));
        const uiConfig = resolveUiConfig(sceneType, combined);
        database.prepare('UPDATE card_publications SET snapshot = ? WHERE id = ?')
          .run(JSON.stringify({ ...snapshot, sceneType, uiConfig }), row.id);
      }
    });
  }

  function validateHistoricalPublication(row) {
    // Configuration backfill must never make malformed historical content look migrated.
    const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string');
    const contentItem = item => isObject(item) && typeof item.id === 'string' && typeof item.title === 'string' && strings(item.mediaIds);
    try {
      const snapshot = JSON.parse(row.snapshot), contact = JSON.parse(row.profile), questions = JSON.parse(row.questions);
      const company = snapshot?.company;
      const valid = isObject(snapshot) && isObject(company) && typeof company.name === 'string'
        && typeof company.description === 'string' && isObject(company.intro) && typeof company.intro.enabled === 'boolean'
        && strings(company.intro.mediaIds) && DETAIL_SECTIONS.every(section => isObject(company[section])
          && typeof company[section].enabled === 'boolean' && Array.isArray(company[section].items) && company[section].items.every(contentItem))
        && Array.isArray(snapshot.products) && snapshot.products.every(item => isObject(item)
          && typeof item.id === 'string' && typeof item.name === 'string' && strings(item.mediaIds))
        && Array.isArray(snapshot.assets) && snapshot.assets.every(item => isObject(item) && typeof item.id === 'string'
          && ['image', 'video'].includes(item.kind))
        && isObject(snapshot.contact) && snapshot.contact.locked === true && typeof snapshot.contact.maskedPhone === 'string'
        && Number.isSafeInteger(snapshot.productCount) && snapshot.productCount >= 0
        && Number.isSafeInteger(snapshot.moduleCount) && snapshot.moduleCount >= 0
        && isObject(contact) && ['name', 'phone', 'address', 'qrMediaId'].every(key => typeof contact[key] === 'string')
        && Array.isArray(questions) && questions.every(question => isObject(question) && typeof question.id === 'string'
          && typeof question.title === 'string' && ['text', 'textarea', 'select', 'multiple'].includes(question.type)
          && typeof question.required === 'boolean' && strings(question.options)) && typeof row.cardName === 'string';
      if (!valid) throw new Error('Malformed publication');
      return snapshot;
    } catch {
      throw new StoreError('invalid_card_snapshot', 500, '名片历史版本数据不完整，配置迁移已停止。');
    }
  }

  function availableSectionItems(profile, section) {
    if (!profile[section].enabled) return [];
    return profile[section].items.filter((item) => section !== 'qualifications' || item.mediaIds.length > 0);
  }

  function canShowIntro(profile, privateQr) {
    return profile.intro.enabled && (Boolean(profile.description) || profile.intro.mediaIds.some((id) => id !== privateQr));
  }

  function resolvePublication(merchantId, template, { profile, contact, privateContact, categories, tagNames, sceneType, uiConfig }) {
    const { name, englishName, slogan } = profile;
    const privateQr = privateContact.qrMediaId;
    const publicMedia = (ids) => ids.filter((id) => id !== privateQr);
    const showIntro = template.sections.intro.selected && canShowIntro(profile, privateQr);
    const company = {
      name, englishName, slogan,
      description: showIntro ? profile.description : '',
      intro: { enabled: showIntro, mediaIds: showIntro ? publicMedia(profile.intro.mediaIds) : [],
        ...(profile.intro.title === undefined ? {} : { title: profile.intro.title }) },
    };
    const usedMedia = new Set(company.intro.mediaIds);
    let moduleCount = 2 + Number(showIntro);
    for (const section of DETAIL_SECTIONS) {
      const { itemIds, limit: cap } = template.sections[section];
      const selected = new Set(itemIds);
      const available = availableSectionItems(profile, section)
        .filter((item) => selected.has(item.id))
        .map((item) => ({ ...item, mediaIds: publicMedia(item.mediaIds) }))
        .filter((item) => section !== 'qualifications' || item.mediaIds.length);
      const items = available.slice(0, cap ?? available.length);
      company[section] = { enabled: items.length > 0, items,
        ...(profile[section].title === undefined ? {} : { title: profile[section].title }) };
      moduleCount += Number(items.length > 0);
      for (const item of items) for (const id of item.mediaIds) usedMedia.add(id);
    }

    const assetMap = new Map(profile.assets.map((asset) => [asset.id, asset]));
    const products = [];
    const selections = new Map(template.categories.map((group) => [group.categoryId, group]));
    for (const category of categories) {
      const selection = selections.get(category.id);
      if (!selection?.productIds.length) continue;
      const selected = content.listSelectedProducts(merchantId, category.id, selection.productIds, selection.limit);
      for (const product of selected) {
        const { id, name, sku, description, categoryId, tagIds, assets } = product;
        const mediaIds = publicMedia(product.mediaIds);
        if (!mediaIds.length) continue;
        for (const asset of assets) {
          if (asset.id === privateQr) continue;
          assetMap.set(asset.id, asset);
          usedMedia.add(asset.id);
        }
        products.push({
          id, name, sku, description, categoryId, categoryName: category.name, mediaIds,
          tagNames: tagIds.map((tagId) => tagNames.get(tagId)).filter(Boolean),
        });
      }
    }
    const assets = [...usedMedia].map((id) => {
      const { sourceMediaId, ...asset } = assetMap.get(id);
      return asset;
    });
    return { company, products, contact, assets, productCount: products.length, moduleCount, sceneType, uiConfig };
  }

  function sentCount(templateId) {
    return database.prepare('SELECT COUNT(*) AS total FROM shared_cards WHERE template_id = ? AND active = 1')
      .get(templateId).total;
  }

  function templateSummary(template, snapshot) {
    const { name, id } = template;
    const { company, products, assets, productCount, moduleCount } = snapshot;
    const preferredImage = company.series.items[0]?.mediaIds[0] || company.cases.items[0]?.mediaIds[0] || products[0]?.mediaIds[0];
    return {
      id, name, companyName: company.name, productCount, moduleCount,
      coverMediaId: preferredImage || assets.find((asset) => asset.kind === 'image')?.id || '',
      sentCount: sentCount(id),
    };
  }

  function templateDetail(merchantId, template) {
    const context = publicationContext(merchantId);
    const snapshot = resolvePublication(merchantId, template, context);
    const sections = { intro: { selected: template.sections.intro.selected && canShowIntro(context.profile, context.privateContact.qrMediaId) } };
    for (const section of DETAIL_SECTIONS) {
      const selected = new Set(template.sections[section].itemIds);
      const itemIds = availableSectionItems(context.profile, section).filter((item) => selected.has(item.id)).map((item) => item.id);
      sections[section] = { itemIds, limit: template.sections[section].limit };
    }
    const categoryIds = new Set(context.categories.map((item) => item.id));
    const categories = template.categories.filter((entry) => categoryIds.has(entry.categoryId)).map((entry) => ({
      ...entry,
      productIds: entry.productIds.length
        ? content.listProductIds(merchantId, { categoryId: entry.categoryId }, { exactCategory: true, productIds: entry.productIds })
        : [],
    }));
    return { ...templateSummary(template, snapshot), sections, categories };
  }

  function getTemplate(merchantId, templateId) {
    return templateDetail(merchantId, loadTemplate(merchantId, templateId));
  }

  function listTemplates(merchantId) {
    const rows = database.prepare('SELECT id, name, selection FROM card_templates WHERE merchant_id = ? ORDER BY updated_at DESC, id')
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
    const { name, sections, categories } = normalizeTemplate(body);
    const selection = JSON.stringify({ sections, categories });
    const id = templateId || randomUUID();
    return transaction(() => {
      if (templateId) {
        const result = database.prepare(
          'UPDATE card_templates SET name = ?, selection = ?, updated_at = ? WHERE merchant_id = ? AND id = ?',
        ).run(name, selection, now(), merchantId, id);
        if (!result.changes) throw new StoreError('template_not_found', 404, '该名片模板不存在。');
      } else {
        database.prepare('INSERT INTO card_templates (id, merchant_id, name, selection, updated_at) VALUES (?, ?, ?, ?, ?)')
          .run(id, merchantId, name, selection, now());
      }
      return templateDetail(merchantId, { id, name, sections, categories });
    });
  }

  function previewCard(merchantId, body) {
    const context = publicationContext(merchantId);
    const snapshot = resolvePublication(merchantId, normalizeTemplate(body, { draft: true }), context);
    return publicProjection(snapshot, context.privateContact);
  }

  // Preview snapshots are built live; publications carry their complete effective configuration.
  function publicProjection(snapshot, privateContact) {
    return { ...snapshot, contact: snapshot.uiConfig.contact.questionnaireMode === 'required'
      ? snapshot.contact : { ...privateContact, maskedPhone: maskPhone(privateContact.phone), locked: false } };
  }

  function refreshTemplate(merchantId, templateId) {
    return transaction(() => {
      const template = loadTemplate(merchantId, templateId);
      const current = templateDetail(merchantId, template);
      // Refresh current content without changing even temporarily unavailable selections.
      database.prepare('UPDATE card_templates SET updated_at = ? WHERE merchant_id = ? AND id = ?')
        .run(now(), merchantId, templateId);
      return current;
    });
  }

  function getOrCreateRevision(templateId, snapshot, privateContact, questions, cardName) {
    const contents = JSON.stringify(snapshot);
    const identity = publicationIdentity(snapshot, privateContact, questions, cardName);
    const fingerprint = publicationFingerprint(identity);
    const existing = database.prepare(`
      SELECT publication.id, publication.snapshot, details.profile, details.questions, details.card_name AS cardName
      FROM card_publications publication JOIN card_contact_revisions details ON details.revision_id = publication.id
      WHERE publication.template_id = ? AND publication.fingerprint = ?
    `)
      .get(templateId, fingerprint);
    const matches = row => publicationIdentity(JSON.parse(row.snapshot), JSON.parse(row.profile), JSON.parse(row.questions), row.cardName) === identity;
    if (existing) {
      if (!matches(existing)) throw new StoreError('card_revision_conflict', 500, '名片版本校验失败，请联系管理员。');
      return existing.id;
    }
    // Legacy hashes predate configuration and canonical JSON. Do not rewrite their UNIQUE keys
    // or merge IDs referenced by old links, leads and grants. Prefer the original active link.
    const legacy = database.prepare(`
      SELECT publication.id, publication.snapshot, details.profile, details.questions, details.card_name AS cardName
      FROM card_publications publication JOIN card_contact_revisions details ON details.revision_id = publication.id
      LEFT JOIN shared_cards shared ON shared.revision_id = publication.id AND shared.active = 1
      WHERE publication.template_id = ? AND publication.fingerprint NOT LIKE 'v2:%'
      ORDER BY shared.card IS NULL, shared.created_at, shared.card, publication.id
    `).all(templateId).find(matches);
    if (legacy) return legacy.id;
    const revision = randomUUID();
    database.prepare('INSERT INTO card_publications (id, template_id, fingerprint, snapshot) VALUES (?, ?, ?, ?)')
      .run(revision, templateId, fingerprint, contents);
    savePrivateRevision(revision, privateContact, questions, cardName);
    return revision;
  }

  function publishCard(merchantId, templateId) {
    return transaction(() => {
      const template = loadTemplate(merchantId, templateId);
      const context = publicationContext(merchantId);
      const snapshot = resolvePublication(merchantId, template, context);
      const { questions } = content.getQuestionnaire(merchantId);
      const revision = getOrCreateRevision(templateId, snapshot, context.privateContact, questions, template.name);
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
      const { questions } = content.getQuestionnaire(merchantId);
      const revision = getOrCreateRevision(templateId, snapshot, context.privateContact, questions, template.name);
      const { changes } = database.prepare(
        'UPDATE shared_cards SET revision_id = ? WHERE template_id = ? AND active = 1 AND revision_id <> ?',
      ).run(revision, templateId, revision);
      return { updated: changes, revision };
    });
  }

  function loadPublishedCard(card, version = null) {
    const row = database.prepare(
      'SELECT card_templates.merchant_id AS merchantId, shared_cards.revision_id AS revision, card_publications.snapshot '
      + 'FROM shared_cards JOIN card_templates ON card_templates.id = shared_cards.template_id '
      + 'JOIN card_publications ON card_publications.template_id = shared_cards.template_id '
      + 'AND card_publications.id = shared_cards.revision_id WHERE shared_cards.card = ? AND shared_cards.active = 1',
    ).get(card);
    if (!row || (version !== null && version !== row.revision)) {
      throw new StoreError('card_not_found', 404, '这张名片已失效或已更新，请重新打开。');
    }
    return { merchantId: row.merchantId, revision: row.revision, snapshot: JSON.parse(row.snapshot) };
  }

  function readPublishedCard(card, version) {
    const { merchantId, revision, snapshot } = loadPublishedCard(card, version);
    const { contact } = publishedLeadContext(merchantId, revision, snapshot);
    return { card, revision, ...publicProjection(snapshot, contact) };
  }

  function getPublishedLeadContext(card, expectedRevision = null) {
    const { merchantId, revision, snapshot } = loadPublishedCard(card, null);
    if (expectedRevision !== null && expectedRevision !== revision) {
      throw new StoreError('card_revision_changed', 409, '名片已更新，请核对后再继续。');
    }
    return publishedLeadContext(merchantId, revision, snapshot);
  }

  function publishedLeadContext(merchantId, revision, snapshot) {
    const row = database.prepare(`
      SELECT profile, questions, card_name AS cardName FROM card_contact_revisions WHERE revision_id = ?
    `).get(revision);
    if (!row) throw new StoreError('card_not_found', 404, '这张名片的联系资料不可用。');
    const contact = JSON.parse(row.profile);
    return {
      merchantId, revision, contact, questions: JSON.parse(row.questions), uiConfig: snapshot.uiConfig,
      maskedPhone: maskPhone(contact.phone), cardName: row.cardName, merchantName: snapshot.company.name,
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
    const item = snapshot.company[section].items.find((item) => item.id === itemId);
    if (!item) throw new StoreError('company_item_not_found', 404, '当前名片未展示该内容。');
    return item;
  }

  function readPublishedMedia(card, mediaId, version, poster = false) {
    const { merchantId, revision, snapshot } = loadPublishedCard(card, version);
    const row = database.prepare('SELECT profile FROM card_contact_revisions WHERE revision_id = ?').get(revision);
    const privateQr = row && JSON.parse(row.profile).qrMediaId;
    if (privateQr === mediaId || !snapshot.assets.some((asset) => asset.id === mediaId)) {
      throw new StoreError('media_not_found', 404, '当前名片未展示该媒体。');
    }
    return poster ? content.getMediaPoster(merchantId, mediaId) : content.getMedia(merchantId, mediaId);
  }

  backfillPrivateRevisions();
  backfillPublicConfiguration();

  return {
    listTemplates, getTemplate, saveTemplate, refreshTemplate, previewCard, publishCard, syncCards,
    listPickerCategories, listPickerProducts, listPickerProductIds,
    readPublishedCard, findPublishedProduct, findPublishedSectionItem, readPublishedMedia, getPublishedLeadContext,
  };
}
