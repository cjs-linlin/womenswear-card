import { randomUUID } from 'node:crypto';

export const IMAGE_BYTES = 5 * 1024 * 1024;
const VIDEO_BYTES = 16 * 1024 * 1024;
export const MEDIA_REQUEST_BYTES = Math.ceil(VIDEO_BYTES / 3) * 4 + 2 * 1024 * 1024 + 4096;

const CONTENT_MODULES = {
  services: 9,
  series: 20,
  cases: 20,
  qualifications: 1,
};

const QUESTION_TYPES = new Set(['select', 'multiple', 'textarea', 'text']);
const DEFAULT_QUESTIONS = [
  { id: 'businessType', title: '来访目的', type: 'select', required: true, placeholder: '请选择来访目的', options: ['了解资料', '交流沟通', '分享建议', '其他'] },
  { id: 'requirement', title: '留言内容', type: 'textarea', required: true, placeholder: '写下想交流的内容', options: [] },
  { id: 'quantity', title: '补充信息', type: 'text', required: false, placeholder: '选填', options: [] },
  { id: 'contact', title: '联系方式', type: 'text', required: false, placeholder: '手机号或微信号', options: [] },
];

const TERM_TABLES = { categories: 'catalog_categories', tags: 'catalog_tags' };
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function initializeLocalMerchantContent(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS company_details (
      merchant_id TEXT PRIMARY KEY REFERENCES merchants(id),
      contents TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS company_contacts (
      merchant_id TEXT PRIMARY KEY REFERENCES merchants(id),
      contents TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS company_questionnaires (
      merchant_id TEXT PRIMARY KEY REFERENCES merchants(id),
      contents TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS merchant_media (
      id TEXT PRIMARY KEY,
      merchant_id TEXT NOT NULL REFERENCES merchants(id),
      kind TEXT NOT NULL CHECK (kind IN ('image', 'video')),
      content_type TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      content BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS merchant_media_owner ON merchant_media (merchant_id, id);
    CREATE TABLE IF NOT EXISTS merchant_image_sources (
      media_id TEXT PRIMARY KEY REFERENCES merchant_media(id),
      source_id TEXT NOT NULL REFERENCES merchant_media(id)
    );
    CREATE TABLE IF NOT EXISTS merchant_media_posters (
      media_id TEXT PRIMARY KEY REFERENCES merchant_media(id),
      merchant_id TEXT NOT NULL REFERENCES merchants(id),
      content_type TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      content BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS catalog_categories (
      id TEXT PRIMARY KEY,
      merchant_id TEXT NOT NULL REFERENCES merchants(id),
      name TEXT NOT NULL COLLATE NOCASE,
      UNIQUE (merchant_id, name),
      UNIQUE (merchant_id, id)
    );
    CREATE TABLE IF NOT EXISTS catalog_tags (
      id TEXT PRIMARY KEY,
      merchant_id TEXT NOT NULL REFERENCES merchants(id),
      name TEXT NOT NULL COLLATE NOCASE,
      UNIQUE (merchant_id, name),
      UNIQUE (merchant_id, id)
    );
    CREATE TABLE IF NOT EXISTS catalog_products (
      id TEXT PRIMARY KEY,
      merchant_id TEXT NOT NULL REFERENCES merchants(id),
      name TEXT NOT NULL,
      sku TEXT NOT NULL,
      description TEXT NOT NULL,
      category_id TEXT,
      media_ids TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
      created_at INTEGER NOT NULL,
      UNIQUE (merchant_id, id),
      FOREIGN KEY (merchant_id, category_id) REFERENCES catalog_categories(merchant_id, id)
    );
    CREATE INDEX IF NOT EXISTS catalog_products_list ON catalog_products (merchant_id, archived, created_at DESC, id DESC);
    CREATE TABLE IF NOT EXISTS catalog_product_tags (
      merchant_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      tag_id TEXT NOT NULL,
      PRIMARY KEY (product_id, tag_id),
      FOREIGN KEY (merchant_id, product_id) REFERENCES catalog_products(merchant_id, id) ON DELETE CASCADE,
      FOREIGN KEY (merchant_id, tag_id) REFERENCES catalog_tags(merchant_id, id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS catalog_product_tags_by_tag ON catalog_product_tags (merchant_id, tag_id);
  `);
}

export function detectMedia(data) {
  const ascii = (start, end) => data.toString('ascii', start, end);
  if (data.length >= 24 && data.subarray(0, 8).equals(PNG_SIGNATURE) && ascii(12, 16) === 'IHDR') return 'image/png';
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.length >= 13 && ['GIF87a', 'GIF89a'].includes(ascii(0, 6))) return 'image/gif';
  if (data.length >= 16 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (data.length >= 16 && ascii(4, 8) === 'ftyp' && data.readUInt32BE(0) >= 16 && data.readUInt32BE(0) <= data.length) return 'video/mp4';
  return null;
}

function initialProfile() {
  return {
    englishName: '',
    slogan: '',
    intro: { enabled: true, mediaIds: [] },
    services: { enabled: true, items: [] },
    series: { enabled: true, items: [] },
    cases: { enabled: false, items: [] },
    qualifications: { enabled: false, items: [] },
  };
}

export function localMerchantContent(database, { transaction, getCompany, getMerchant, StoreError, now }) {
  function invalid(message) {
    throw new StoreError('invalid_input', 400, message);
  }

  function text(value, maximum, label, required = false) {
    if (value === undefined || value === null) value = '';
    if (typeof value !== 'string') invalid(`${label}需要是文字。`);
    const trimmed = value.trim();
    if (required && !trimmed) invalid(`请输入${label}。`);
    if (trimmed.length > maximum) invalid(`${label}不能超过 ${maximum} 字。`);
    return trimmed;
  }

  function flag(value, label, fallback) {
    if (value === undefined) return fallback;
    if (typeof value !== 'boolean') invalid(`${label}状态不正确。`);
    return value;
  }

  function inputObject(value, fallback, label) {
    if (value === undefined || value === null) return fallback;
    if (typeof value !== 'object' || Array.isArray(value)) invalid(`${label}格式不正确。`);
    return value;
  }

  function id(value, label, required = true) {
    const normalized = text(value, 128, label, required);
    if (normalized && !/^[\w-]+$/.test(normalized)) invalid(`${label}不正确。`);
    return normalized;
  }

  function ids(value = [], maximum, label, required = false) {
    if (!Array.isArray(value) || value.length > maximum || (required && !value.length)) {
      invalid(required ? `请选择 1 至 ${maximum} 项${label}。` : `${label}最多可选 ${maximum} 项。`);
    }
    const entries = value.map((valueId) => id(valueId, label));
    if (new Set(entries).size !== entries.length) invalid(`${label}存在重复项。`);
    return entries;
  }

  function readDocument(table, merchantId) {
    const row = database.prepare(`SELECT contents FROM ${table} WHERE merchant_id = ?`).get(merchantId);
    return row ? JSON.parse(row.contents) : null;
  }

  function writeDocument(table, merchantId, contents) {
    database.prepare(`
      INSERT INTO ${table} (merchant_id, contents) VALUES (?, ?)
      ON CONFLICT(merchant_id) DO UPDATE SET contents = excluded.contents
    `).run(merchantId, JSON.stringify(contents));
  }

  function mediaAssets(merchantId, mediaIds, kind) {
    if (!mediaIds.length) return [];
    const unique = [...new Set(mediaIds)];
    const asset = database.prepare(`
      SELECT id, kind, content_type AS contentType, bytes,
        (SELECT source_id FROM merchant_image_sources WHERE media_id = merchant_media.id) AS sourceMediaId,
        EXISTS (SELECT 1 FROM merchant_media_posters WHERE media_id = merchant_media.id) AS hasPoster
      FROM merchant_media WHERE merchant_id = ? AND id = ?
    `);
    return unique.map((mediaId) => {
      const row = asset.get(merchantId, mediaId);
      if (!row || (kind && row.kind !== kind)) invalid('有媒体文件不存在或类型不符合要求，请重新选择。');
      const { sourceMediaId, ...publicFields } = row;
      return { ...publicFields, hasPoster: Boolean(row.hasPoster), ...(sourceMediaId ? { sourceMediaId } : {}) };
    });
  }

  function contentItems(module, maximumImages) {
    const { items = [] } = module;
    if (!Array.isArray(items) || items.length > 30) invalid('每个模块最多保存 30 个条目。');
    const result = items.map((item) => ({
      id: id(item?.id, '条目', false) || randomUUID(),
      title: text(item?.title, 100, '条目名称', true),
      description: text(item?.description, 1000, '条目说明'),
      mediaIds: ids(item?.mediaIds, maximumImages, '图片'),
    }));
    if (new Set(result.map((item) => item.id)).size !== result.length) invalid('模块条目存在重复项。');
    return result;
  }

  function profileAssets(merchantId, profile) {
    const intro = mediaAssets(merchantId, profile.intro.mediaIds);
    const details = Object.keys(CONTENT_MODULES).flatMap((key) => profile[key].items.flatMap((item) => item.mediaIds));
    const photos = mediaAssets(merchantId, details, 'image');
    return [...new Map([...intro, ...photos].map((asset) => [asset.id, asset])).values()];
  }

  function getProfile(merchantId) {
    const company = getCompany(merchantId);
    const details = readDocument('company_details', merchantId) ?? initialProfile();
    return { ...company, ...details, assets: profileAssets(merchantId, details), uiConfig: getMerchant(merchantId).uiConfig };
  }

  function moduleTitle(module) {
    if (module.title === undefined) return {};
    if (typeof module.title !== 'string') invalid('栏目标题需要是文字。');
    const title = module.title.trim();
    if (Array.from(title).length > 20) invalid('栏目标题不能超过 20 字。');
    return { title };
  }

  function saveProfile(merchantId, body) {
    const defaults = initialProfile();
    const name = text(body.name, 100, '名称', true);
    const description = text(body.description, 1000, '简介');
    const intro = inputObject(body.intro, defaults.intro, '简介');
    const details = {
      englishName: text(body.englishName, 100, '英文名称'),
      slogan: text(body.slogan, 160, '简短介绍'),
      intro: { enabled: flag(intro.enabled, '简介', true), mediaIds: ids(intro.mediaIds, 20, '简介媒体'), ...moduleTitle(intro) },
    };
    for (const [key, maxImages] of Object.entries(CONTENT_MODULES)) {
      const module = inputObject(body[key], defaults[key], '栏目');
      details[key] = { enabled: flag(module.enabled, '栏目启用', defaults[key].enabled), items: contentItems(module, maxImages), ...moduleTitle(module) };
    }
    return transaction(() => {
      getCompany(merchantId);
      const assets = profileAssets(merchantId, details);
      const entries = new Map(assets.map((asset) => [asset.id, asset]));
      details.intro.mediaIds.sort((a, b) => Number(entries.get(a).kind === 'video') - Number(entries.get(b).kind === 'video'));
      const orderedAssets = [...new Set([...details.intro.mediaIds, ...entries.keys()])].map((mediaId) => entries.get(mediaId));
      database.prepare('UPDATE company_profiles SET name = ?, description = ? WHERE merchant_id = ?').run(name, description, merchantId);
      writeDocument('company_details', merchantId, details);
      return { merchantId, name, description, ...details, assets: orderedAssets, uiConfig: getMerchant(merchantId).uiConfig };
    });
  }

  function uploadMedia(merchantId, { data, bytes, kind, contentType, posterBytes, posterData, sourceMediaId }) {
    const maximum = kind === 'image' ? IMAGE_BYTES : VIDEO_BYTES;
    if (!['image', 'video', undefined].includes(kind)) {
      invalid('请选择有效的图片或视频。');
    }
    let raw;
    if (Buffer.isBuffer(bytes)) {
      raw = bytes;
    } else {
      if (typeof data !== 'string' || !data) invalid('请选择有效的图片或视频。');
      if (data.length > Math.ceil(maximum / 3) * 4) {
        throw new StoreError('media_too_large', 413, `文件大小不能超过 ${maximum / 1024 / 1024} MB。`);
      }
      if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) invalid('文件数据格式不正确。');
      raw = Buffer.from(data, 'base64');
      if (raw.toString('base64') !== data) invalid('文件数据格式不正确。');
    }
    const detected = detectMedia(raw);
    if (!detected || (kind && !detected.startsWith(`${kind}/`)) || (contentType && detected !== contentType)) {
      throw new StoreError('unsupported_media', 415, '请上传 JPEG、PNG、WebP、GIF 图片或 MP4 视频。');
    }
    const [actualKind] = detected.split('/');
    if (posterData !== undefined) {
      if (typeof posterData !== 'string' || posterData.length > 2 * 1024 * 1024
        || posterData.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(posterData)) invalid('视频封面无效。');
      posterBytes = Buffer.from(posterData, 'base64');
      if (posterBytes.toString('base64') !== posterData) invalid('视频封面无效。');
    }
    const posterType = posterBytes && detectMedia(posterBytes);
    if (posterBytes && (actualKind !== 'video' || !Buffer.isBuffer(posterBytes)
      || !posterType?.startsWith('image/') || posterBytes.length > IMAGE_BYTES)) {
      invalid('视频封面无效，请重新选择视频。');
    }
    const actualMaximum = actualKind === 'image' ? IMAGE_BYTES : VIDEO_BYTES;
    if (raw.length > actualMaximum) {
      throw new StoreError('media_too_large', 413, `文件大小不能超过 ${actualMaximum / 1024 / 1024} MB。`);
    }
    return transaction(() => {
      getCompany(merchantId);
      if (sourceMediaId !== undefined) {
        sourceMediaId = id(sourceMediaId, '原始图片');
        const source = database.prepare('SELECT kind FROM merchant_media WHERE merchant_id = ? AND id = ?').get(merchantId, sourceMediaId);
        if (actualKind !== 'image' || source?.kind !== 'image') invalid('原始图片无法读取，请重新选择。');
        sourceMediaId = database.prepare('SELECT source_id FROM merchant_image_sources WHERE media_id = ?').get(sourceMediaId)?.source_id || sourceMediaId;
      }
      const mediaId = randomUUID();
      database.prepare(`
        INSERT INTO merchant_media (id, merchant_id, kind, content_type, bytes, content)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(mediaId, merchantId, actualKind, detected, raw.length, raw);
      if (posterBytes) {
        database.prepare('INSERT INTO merchant_media_posters (media_id, merchant_id, content_type, bytes, content) VALUES (?, ?, ?, ?, ?)')
          .run(mediaId, merchantId, posterType, posterBytes.length, posterBytes);
      }
      if (sourceMediaId) database.prepare('INSERT INTO merchant_image_sources (media_id, source_id) VALUES (?, ?)').run(mediaId, sourceMediaId);
      return { id: mediaId, kind: actualKind, contentType: detected, bytes: raw.length, hasPoster: Boolean(posterBytes), ...(sourceMediaId ? { sourceMediaId } : {}) };
    });
  }

  function getMedia(merchantId, mediaId) {
    const row = database.prepare(`
      SELECT content_type AS contentType, bytes, content FROM merchant_media
      WHERE merchant_id = ? AND id = ?
    `).get(merchantId, mediaId);
    if (!row) throw new StoreError('media_not_found', 404, '媒体文件不存在。');
    return row;
  }

  function getMediaPoster(merchantId, mediaId) {
    const row = database.prepare('SELECT content_type AS contentType, bytes, content FROM merchant_media_posters WHERE merchant_id = ? AND media_id = ?')
      .get(merchantId, mediaId);
    if (!row) throw new StoreError('media_not_found', 404, '视频封面不存在。');
    return row;
  }

  function getContact(merchantId) {
    const contact = readDocument('company_contacts', merchantId) ?? { name: '', phone: '', address: '', qrMediaId: '' };
    return { ...contact, assets: mediaAssets(merchantId, contact.qrMediaId ? [contact.qrMediaId] : [], 'image') };
  }

  function saveContact(merchantId, body) {
    const contact = {
      name: text(body.name, 100, '联系人'),
      phone: text(body.phone, 40, '联系电话', true),
      address: text(body.address, 240, '地址'),
      qrMediaId: id(body.qrMediaId, '联系二维码', false),
    };
    if (!/^(?=.*\d)[0-9+()\-\s]+$/.test(contact.phone)) invalid('请输入有效的联系电话。');
    return transaction(() => {
      getCompany(merchantId);
      const assets = mediaAssets(merchantId, contact.qrMediaId ? [contact.qrMediaId] : [], 'image');
      writeDocument('company_contacts', merchantId, contact);
      return { ...contact, assets };
    });
  }

  function getQuestionnaire(merchantId) {
    return readDocument('company_questionnaires', merchantId) ?? { questions: DEFAULT_QUESTIONS };
  }

  function saveQuestionnaire(merchantId, body) {
    if (!Array.isArray(body.questions) || !body.questions.length || body.questions.length > 20) {
      invalid('问卷需要 1 至 20 道题目。');
    }
    const questions = body.questions.map((question) => {
      const questionId = id(question?.id, '题目 ID', false) || randomUUID();
      const type = question?.type;
      if (!QUESTION_TYPES.has(type)) invalid('请选择有效的题型。');
      let options = [];
      if (type === 'select' || type === 'multiple') {
        if (!Array.isArray(question.options) || !question.options.length || question.options.length > 30) {
          invalid('选择题需要 1 至 30 个选项。');
        }
        options = question.options.map((option) => text(option, 80, '选项', true));
        if (new Set(options).size !== options.length) invalid('选择题选项存在重复。');
      }
      return {
        id: questionId,
        title: text(question.title, 100, '题目名称', true),
        type,
        required: questionId === 'contact' ? false : flag(question.required, '必填', false),
        placeholder: text(question.placeholder, 160, '输入提示'),
        options,
      };
    });
    if (new Set(questions.map((question) => question.id)).size !== questions.length) invalid('题目 ID 存在重复。');
    return transaction(() => {
      getCompany(merchantId);
      const questionnaire = { questions };
      writeDocument('company_questionnaires', merchantId, questionnaire);
      return questionnaire;
    });
  }

  function listTerms(merchantId, type) {
    const table = TERM_TABLES[type];
    const rows = database.prepare(`SELECT id, name FROM ${table} WHERE merchant_id = ? ORDER BY name, id`).all(merchantId);
    return { items: rows };
  }

  function saveTerm(merchantId, type, termId, value) {
    const table = TERM_TABLES[type];
    const label = type === 'categories' ? '分类' : '标签';
    const name = text(value, 40, `${label}名称`, true);
    const resultId = termId || randomUUID();
    return transaction(() => {
      getCompany(merchantId);
      const duplicate = database.prepare(`SELECT id FROM ${table} WHERE merchant_id = ? AND name = ? AND id <> ?`)
        .get(merchantId, name, resultId);
      if (duplicate) throw new StoreError('duplicate_term', 409, `已有同名${label}。`);
      if (termId) {
        const result = database.prepare(`UPDATE ${table} SET name = ? WHERE merchant_id = ? AND id = ?`)
          .run(name, merchantId, termId);
        if (!result.changes) throw new StoreError('term_not_found', 404, `${label}不存在。`);
      } else {
        database.prepare(`INSERT INTO ${table} (id, merchant_id, name) VALUES (?, ?, ?)`).run(resultId, merchantId, name);
      }
      return { id: resultId, name };
    });
  }

  function deleteTerm(merchantId, type, termId) {
    const table = TERM_TABLES[type];
    return transaction(() => {
      getCompany(merchantId);
      if (type === 'categories') {
        const used = database.prepare('SELECT 1 FROM catalog_products WHERE merchant_id = ? AND category_id = ? LIMIT 1').get(merchantId, termId);
        if (used) throw new StoreError('category_in_use', 409, '这个分类仍有内容使用，请先调整内容分类。');
      }
      const result = database.prepare(`DELETE FROM ${table} WHERE merchant_id = ? AND id = ?`).run(merchantId, termId);
      if (!result.changes) throw new StoreError('term_not_found', 404, '该分类或标签不存在。');
      return { id: termId };
    });
  }

  function productResult(merchantId, row) {
    const tags = database.prepare(`
      SELECT catalog_tags.id FROM catalog_product_tags
      JOIN catalog_tags ON catalog_tags.id = catalog_product_tags.tag_id
      WHERE catalog_product_tags.merchant_id = ? AND product_id = ?
      ORDER BY catalog_tags.name, catalog_tags.id
    `).all(merchantId, row.id);
    const mediaIds = JSON.parse(row.media_ids);
    return {
      id: row.id,
      name: row.name,
      sku: row.sku,
      description: row.description,
      categoryId: row.category_id ?? '',
      tagIds: tags.map((tag) => tag.id),
      mediaIds,
      archived: row.archived === 1,
      assets: mediaAssets(merchantId, mediaIds, 'image'),
    };
  }

  function getProduct(merchantId, productId) {
    const row = database.prepare('SELECT * FROM catalog_products WHERE merchant_id = ? AND id = ?').get(merchantId, productId);
    if (!row) throw new StoreError('product_not_found', 404, '内容不存在。');
    return productResult(merchantId, row);
  }

  function queryNumber(value, fallback, maximum, label) {
    if (value === undefined || value === null || value === '') return fallback;
    const number = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < 1 || number > maximum) invalid(`${label}不正确。`);
    return number;
  }

  function productFilter(merchantId, query, { exactCategory = false, productIds } = {}) {
    const keyword = text(query.q, 100, '关键词');
    const category = id(query.categoryId, '分类', false);
    const tag = id(query.tagId, '标签', false);
    const filter = `
      FROM catalog_products AS product
      WHERE product.merchant_id = ?
        AND product.archived = ?
        AND ${exactCategory ? "COALESCE(product.category_id, '') = ?" : "(? = '' OR product.category_id = ?)"}
        AND (? = '' OR EXISTS (
          SELECT 1 FROM catalog_product_tags AS link
          WHERE link.product_id = product.id AND link.tag_id = ?
        ))
        AND (? = '' OR instr(lower(product.name), lower(?)) > 0 OR instr(lower(product.sku), lower(?)) > 0
          OR EXISTS (
            SELECT 1 FROM catalog_product_tags AS link
            JOIN catalog_tags AS tag ON tag.id = link.tag_id
            WHERE link.product_id = product.id AND instr(lower(tag.name), lower(?)) > 0
          )
        )
        ${productIds === undefined ? '' : 'AND product.id IN (SELECT value FROM json_each(?))'}
    `;
    const categories = exactCategory ? [category] : [category, category];
    const values = [merchantId, Number(query.archived === '1'), ...categories, tag, tag, keyword, keyword, keyword, keyword];
    if (productIds !== undefined) values.push(JSON.stringify(productIds));
    return { filter, values };
  }

  function listProducts(merchantId, query, options) {
    const page = queryNumber(query.page, 1, 1000000, '页码');
    const limit = queryNumber(query.limit, 20, 100, '每页数量');
    const { filter, values } = productFilter(merchantId, query, options);
    const { total } = database.prepare(`SELECT COUNT(*) AS total ${filter}`).get(...values);
    const rows = database.prepare(`SELECT product.* ${filter} ORDER BY product.created_at DESC, product.id DESC LIMIT ? OFFSET ?`)
      .all(...values, limit, (page - 1) * limit);
    return { items: rows.map((row) => productResult(merchantId, row)), total, page, limit };
  }

  function listProductIds(merchantId, query, options) {
    const { filter, values } = productFilter(merchantId, query, options);
    return database.prepare(`SELECT product.id ${filter} ORDER BY product.created_at DESC, product.id DESC`)
      .all(...values).map((row) => row.id);
  }

  function listSelectedProducts(merchantId, categoryId, productIds, limit) {
    if (!productIds.length) return [];
    const { filter, values } = productFilter(merchantId, { categoryId }, { exactCategory: true, productIds });
    const rows = database.prepare(`SELECT product.* ${filter} ORDER BY product.created_at DESC, product.id DESC LIMIT ?`)
      .all(...values, Math.min(limit ?? productIds.length, productIds.length));
    return rows.map((row) => productResult(merchantId, row));
  }

  function listCategoryCounts(merchantId) {
    return database.prepare(`
      SELECT category.id, category.name, COUNT(product.id) AS total
      FROM catalog_categories AS category
      LEFT JOIN catalog_products AS product ON product.merchant_id = category.merchant_id
        AND product.category_id = category.id AND product.archived = 0
      WHERE category.merchant_id = ?
      GROUP BY category.id, category.name
      ORDER BY category.name, category.id
    `).all(merchantId);
  }

  function countUncategorizedProducts(merchantId) {
    return database.prepare(`
      SELECT COUNT(*) AS total FROM catalog_products
      WHERE merchant_id = ? AND category_id IS NULL AND archived = 0
    `).get(merchantId).total;
  }

  function saveProduct(merchantId, productId, body) {
    const name = text(body.name, 100, '内容名称', true);
    const sku = text(body.sku, 80, '编号');
    const description = text(body.description, 1000, '内容说明');
    const categoryId = id(body.categoryId, '分类', false) || null;
    const tagIds = ids(body.tagIds, 30, '标签');
    const mediaIds = ids(body.mediaIds, 9, '内容图片', true);
    const resultId = productId || randomUUID();
    return transaction(() => {
      getCompany(merchantId);
      mediaAssets(merchantId, mediaIds, 'image');
      if (categoryId && !database.prepare('SELECT 1 FROM catalog_categories WHERE merchant_id = ? AND id = ?').get(merchantId, categoryId)) {
        invalid('分类不存在，请重新选择。');
      }
      const hasTag = database.prepare('SELECT 1 FROM catalog_tags WHERE merchant_id = ? AND id = ?');
      if (tagIds.some((tagId) => !hasTag.get(merchantId, tagId))) invalid('有标签不存在，请重新选择。');
      const fields = [name, sku, description, categoryId, JSON.stringify(mediaIds)];
      if (productId) {
        const result = database.prepare(`
          UPDATE catalog_products SET name = ?, sku = ?, description = ?, category_id = ?, media_ids = ?
          WHERE merchant_id = ? AND id = ?
        `).run(...fields, merchantId, productId);
        if (!result.changes) throw new StoreError('product_not_found', 404, '内容不存在。');
        database.prepare('DELETE FROM catalog_product_tags WHERE merchant_id = ? AND product_id = ?').run(merchantId, productId);
      } else {
        database.prepare(`
          INSERT INTO catalog_products (name, sku, description, category_id, media_ids, merchant_id, id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(...fields, merchantId, resultId, now());
      }
      const link = database.prepare('INSERT INTO catalog_product_tags (merchant_id, product_id, tag_id) VALUES (?, ?, ?)');
      for (const tagId of tagIds) link.run(merchantId, resultId, tagId);
      return getProduct(merchantId, resultId);
    });
  }

  function setProductArchived(merchantId, productId, archived) {
    if (typeof archived !== 'boolean') invalid('内容状态不正确。');
    return transaction(() => {
      getCompany(merchantId);
      const result = database.prepare('UPDATE catalog_products SET archived = ? WHERE merchant_id = ? AND id = ?')
        .run(Number(archived), merchantId, productId);
      if (!result.changes) throw new StoreError('product_not_found', 404, '内容不存在。');
      return getProduct(merchantId, productId);
    });
  }

  return {
    getProfile, saveProfile, uploadMedia, getMedia, getMediaPoster, getContact, saveContact, getQuestionnaire, saveQuestionnaire,
    listTerms, saveTerm, deleteTerm, listProducts, getProduct, saveProduct, setProductArchived,
    listProductIds, listSelectedProducts, listCategoryCounts, countUncategorizedProducts,
  };
}
