import { createUi2ContentRules, projectHome, homeMediaIds } from './storage/cloudbase-pg/ui2-content-rules.mjs';
import { resolveUiConfigV2, validateUiConfigV2 } from './local-ui-config.mjs';
import { randomUUID } from 'node:crypto';
import { CONTENT_MODULES, DEFAULT_QUESTIONS, initialProfile, createContentRules } from './storage/domain/content.mjs';

export const IMAGE_BYTES = 5 * 1024 * 1024;
const VIDEO_BYTES = 16 * 1024 * 1024;
export const MEDIA_REQUEST_BYTES = Math.ceil(VIDEO_BYTES / 3) * 4 + 2 * 1024 * 1024 + 4096;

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
  const merchantColumns = new Set(database.prepare('PRAGMA table_info(merchants)').all().map(row=>row.name));
  if(!merchantColumns.has('data_version'))database.exec('ALTER TABLE merchants ADD COLUMN data_version INTEGER NOT NULL DEFAULT 0');
  const productColumns = new Set(database.prepare('PRAGMA table_info(catalog_products)').all().map(row=>row.name));
  if(!productColumns.has('deleted_at'))database.exec('ALTER TABLE catalog_products ADD COLUMN deleted_at INTEGER');
  database.exec('CREATE TABLE IF NOT EXISTS ui2_public_group_ids(merchant_id TEXT NOT NULL,id TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(merchant_id,id))');
  for(const table of ['company_profiles','company_details','company_contacts','company_questionnaires','catalog_products','catalog_categories','catalog_tags','catalog_product_tags']) {
    for(const action of ['INSERT','UPDATE','DELETE'])database.exec(`CREATE TRIGGER IF NOT EXISTS ui2_version_${table}_${action} AFTER ${action} ON ${table} BEGIN UPDATE merchants SET data_version=data_version+1 WHERE id=${action==='DELETE'?'OLD':'NEW'}.merchant_id; END`);
  }

}

export function detectMedia(data) {
  const ascii = (start, end) => data.toString('ascii', start, end);
  if (data.length >= 24 && data.subarray(0, 8).equals(PNG_SIGNATURE) && ascii(12, 16) === 'IHDR') return 'image/png';
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.length >= 13 && ['GIF87a', 'GIF89a'].includes(ascii(0, 6))) return 'image/gif';
  if (data.length >= 16 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (data.length >= 16 && ascii(4, 8) === 'ftyp' && data.readUInt32BE(0) >= 16 && data.readUInt32BE(0) <= data.length) {
    if (ascii(8, 12) === 'qt  ') return 'video/quicktime';
    return 'video/mp4';
  }
  return null;
}

export function localMerchantContent(database, { transaction, getCompany, getMerchant, StoreError, now }) {
  const rules = createContentRules({ StoreError, makeId: () => randomUUID() });
  const { invalid, text, id } = rules;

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

  function profileAssets(merchantId, profile) {
    const intro = mediaAssets(merchantId, profile.intro.mediaIds);
    const details = Object.keys(CONTENT_MODULES).flatMap((key) => profile[key].items.flatMap((item) => item.mediaIds));
    const photos = mediaAssets(merchantId, details, 'image');
    return [...new Map([...intro, ...photos].map((asset) => [asset.id, asset])).values()];
  }

  function getProfile(merchantId) {
    const company = getCompany(merchantId);
    const details = readDocument('company_details', merchantId) ?? initialProfile();
    const { home: ignoredHome, ...legacyDetails } = details;
    return { ...company, ...legacyDetails, assets: profileAssets(merchantId, details), uiConfig: getMerchant(merchantId).uiConfig };
  }

  function saveProfile(merchantId, body) {
    const { name, description, ...details } = rules.profile(body);
    return transaction(() => {
      getCompany(merchantId);
      const assets = profileAssets(merchantId, details);
      const entries = new Map(assets.map((asset) => [asset.id, asset]));
      details.intro.mediaIds.sort((a, b) => Number(entries.get(a).kind === 'video') - Number(entries.get(b).kind === 'video'));
      const orderedAssets = [...new Set([...details.intro.mediaIds, ...entries.keys()])].map((mediaId) => entries.get(mediaId));
      database.prepare('UPDATE company_profiles SET name = ?, description = ? WHERE merchant_id = ?').run(name, description, merchantId);
      const previous = readDocument('company_details', merchantId);
      writeDocument('company_details', merchantId, { ...previous, ...details, ...(previous?.home ? {home:previous.home}: {}) });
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
      throw new StoreError('unsupported_media', 415, '请上传 JPEG、PNG、WebP、GIF 图片或 MP4、MOV 视频。');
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
    const stored = readDocument('company_contacts', merchantId) ?? { name: '', phone: '', address: '', qrMediaId: '' };
    const {schemaVersion, wechatId, ...contact} = stored;
    return { ...contact, assets: mediaAssets(merchantId, contact.qrMediaId ? [contact.qrMediaId] : [], 'image') };
  }

  function saveContact(merchantId, body) {
    const contact = rules.contact(body);
    return transaction(() => {
      getCompany(merchantId);
      const assets = mediaAssets(merchantId, contact.qrMediaId ? [contact.qrMediaId] : [], 'image');
      const previous = readDocument('company_contacts',merchantId);
      writeDocument('company_contacts', merchantId, body.schemaVersion === 2 ? contact : {...previous,...contact});
      return { ...contact, assets };
    });
  }

  function getQuestionnaire(merchantId) {
    return readDocument('company_questionnaires', merchantId) ?? { questions: DEFAULT_QUESTIONS };
  }

  function saveQuestionnaire(merchantId, body) {
    const questionnaire = rules.questionnaire(body);
    return transaction(() => {
      getCompany(merchantId);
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
    const name = rules.termName(type, value);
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
    const row = database.prepare('SELECT * FROM catalog_products WHERE merchant_id = ? AND id = ? AND deleted_at IS NULL').get(merchantId, productId);
    if (!row) throw new StoreError('product_not_found', 404, '内容不存在。');
    return productResult(merchantId, row);
  }

  const { queryNumber } = rules;

  function productFilter(merchantId, query, { exactCategory = false, productIds } = {}) {
    const keyword = text(query.q, 100, '关键词');
    const category = id(query.categoryId, '分类', false);
    const tag = id(query.tagId, '标签', false);
    const filter = `
      FROM catalog_products AS product
      WHERE product.merchant_id = ?
        AND product.deleted_at IS NULL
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
        AND product.category_id = category.id AND product.archived = 0 AND product.deleted_at IS NULL
      WHERE category.merchant_id = ?
      GROUP BY category.id, category.name
      ORDER BY category.name, category.id
    `).all(merchantId);
  }

  function countUncategorizedProducts(merchantId) {
    return database.prepare(`
      SELECT COUNT(*) AS total FROM catalog_products
      WHERE merchant_id = ? AND category_id IS NULL AND archived = 0 AND deleted_at IS NULL
    `).get(merchantId).total;
  }

  function saveProduct(merchantId, productId, body) {
    const { name, sku, description, tagIds, mediaIds, categoryId: suppliedCategory } = rules.product(body);
    let categoryId = suppliedCategory;
    const resultId = productId || randomUUID();
    return transaction(() => {
      getCompany(merchantId);
      if(productId && !Object.hasOwn(body,'categoryId')) categoryId = database.prepare('SELECT category_id FROM catalog_products WHERE merchant_id=? AND id=? AND deleted_at IS NULL').get(merchantId,productId)?.category_id ?? null;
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
          WHERE merchant_id = ? AND id = ? AND deleted_at IS NULL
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
      const result = database.prepare('UPDATE catalog_products SET archived = ? WHERE merchant_id = ? AND id = ? AND deleted_at IS NULL')
        .run(Number(archived), merchantId, productId);
      if (!result.changes) throw new StoreError('product_not_found', 404, '内容不存在。');
      return getProduct(merchantId, productId);
    });
  }

  const ui2Rules = createUi2ContentRules({StoreError,makeId:()=>randomUUID()});
  const mobileHomeRules = createUi2ContentRules({StoreError,makeId:()=>randomUUID(),allowHeroHidden:true});
  const dataVersion = merchantId => Number(database.prepare('SELECT data_version FROM merchants WHERE id=?').get(merchantId)?.data_version ?? 0);
  function assertVersion(merchantId, expected) {
    ui2Rules.version(expected);
    if(dataVersion(merchantId)!==expected)throw new StoreError('business_source_changed',409,'资料已更新，请重试当前操作。');
  }
  function getUiConfigV2(merchantId) {
    const merchant=getMerchant(merchantId);
    const raw=database.prepare('SELECT * FROM merchants WHERE id=?').get(merchantId);
    return {schemaVersion:2,dataVersion:dataVersion(merchantId),config:resolveUiConfigV2(raw.scene_type||merchant.sceneType,raw.ui_config||merchant.uiConfig)};
  }
  function getHome(merchantId, options = {}) {
    const profile={...getCompany(merchantId),...initialProfile(),...readDocument('company_details',merchantId)};
    const home=projectHome(profile,getUiConfigV2(merchantId).config,options);
    const current=mediaAssets(merchantId,homeMediaIds(home));
    const legacy=profileAssets(merchantId,profile);
    return {schemaVersion:2,dataVersion:dataVersion(merchantId),home,assets:[...new Map([...current,...legacy].map(row=>[row.id,row])).values()]};
  }
  function saveHomeModule(merchantId,moduleId,body, options = {}) {
    const currentRules=options.allowHeroHidden ? mobileHomeRules : ui2Rules;
    const input=currentRules.moduleSave(body);const module=currentRules.module(moduleId,input.module);
    return transaction(()=>{
      getCompany(merchantId);assertVersion(merchantId,input.expectedDataVersion);
      const raw=readDocument('company_details',merchantId)||initialProfile();
      // Persistence keeps a mobile-hidden hero even when a legacy caller edits another module.
      const home=projectHome({...getCompany(merchantId),...raw},getUiConfigV2(merchantId).config,{allowHeroHidden:true});delete home.legacy;
      home.modules[moduleId]=module;
      const media=mediaAssets(merchantId,homeMediaIds(home));
      if(['categories','featured'].includes(moduleId)&&media.some(row=>homeMediaIds({modules:{[moduleId]:module}}).includes(row.id)&&row.kind!=='image'))invalid('图文项只支持图片。');
      if(moduleId==='hero'&&media.some(row=>module.mediaIds.includes(row.id)&&row.kind!=='image'))invalid('品牌门面只支持图片。');
      if(moduleId==='factory') {const selected=media.filter(row=>module.mediaIds.includes(row.id));if(selected.some(row=>row.kind==='video')&&selected.length!==1)invalid('工厂实力仅支持一个视频或至多三张图片。');}
      if(moduleId==='hero') {database.prepare('UPDATE company_profiles SET name=?,description=? WHERE merchant_id=?').run(module.name,module.description,merchantId);raw.englishName=module.englishName;raw.slogan=module.slogan;}
      // Brand text is projected from the authoritative profile; never persist a second copy.
      for(const key of ['name','englishName','slogan','description'])delete home.modules.hero[key];
      writeDocument('company_details',merchantId,{...raw,home});return getHome(merchantId,options);
    });
  }
  function saveHomeLayout(merchantId,body, options = {}) {
    const input=(options.allowHeroHidden ? mobileHomeRules : ui2Rules).layout(body);
    return transaction(()=>{getCompany(merchantId);assertVersion(merchantId,input.expectedDataVersion);const raw=readDocument('company_details',merchantId)||initialProfile();const home=projectHome({...getCompany(merchantId),...raw},getUiConfigV2(merchantId).config,{allowHeroHidden:true});delete home.legacy;home.moduleOrder=input.moduleOrder;for(const key of Object.keys(input.visibility))home.modules[key].enabled=input.visibility[key];for(const key of ['name','englishName','slogan','description'])delete home.modules.hero[key];writeDocument('company_details',merchantId,{...raw,home});return getHome(merchantId,options);});
  }
  function getContactV2(merchantId) {getCompany(merchantId);const stored=readDocument('company_contacts',merchantId)||{};return {...getContact(merchantId),schemaVersion:2,wechatId:stored.wechatId||''};}
  function saveUiConfigV2(merchantId,body,{administrator=false}={}) {
    ui2Rules.shape(body,['expectedDataVersion','config']);const config=validateUiConfigV2(body.config);
    return transaction(()=>{if(administrator)getMerchant(merchantId);else getCompany(merchantId);assertVersion(merchantId,body.expectedDataVersion);const current=getUiConfigV2(merchantId).config;const groups=config.catalogPublicGroups||current.catalogPublicGroups;for(const group of groups){const old=database.prepare('SELECT active FROM ui2_public_group_ids WHERE merchant_id=? AND id=?').get(merchantId,group.id);if(old?.active===0)invalid('已删除的分组ID不能复用。');}
      database.prepare('UPDATE ui2_public_group_ids SET active=0 WHERE merchant_id=?').run(merchantId);for(const group of groups)database.prepare('INSERT INTO ui2_public_group_ids(merchant_id,id,active) VALUES(?,?,1) ON CONFLICT(merchant_id,id) DO UPDATE SET active=1').run(merchantId,group.id);
      const homeModules={...current.homeModules};for(const [key,value] of Object.entries(config.homeModules||{}))homeModules[key]={...homeModules[key],...value};const merged={...current,...config,homeModules};database.prepare('UPDATE merchants SET ui_config=?,data_version=data_version+1 WHERE id=?').run(JSON.stringify(merged),merchantId);return getUiConfigV2(merchantId);});
  }
  function deleteProduct(merchantId,productId) {return transaction(()=>{getCompany(merchantId);const result=database.prepare('UPDATE catalog_products SET deleted_at=? WHERE merchant_id=? AND id=? AND deleted_at IS NULL').run(now(),merchantId,productId);if(!result.changes)throw new StoreError('product_not_found',404,'内容不存在。');return {id:productId};});}

  return {
    getHome, saveHomeModule, saveHomeLayout, getContactV2, getUiConfigV2, saveUiConfigV2, deleteProduct,
    getProfile, saveProfile, uploadMedia, getMedia, getMediaPoster, getContact, saveContact, getQuestionnaire, saveQuestionnaire,
    listTerms, saveTerm, deleteTerm, listProducts, getProduct, saveProduct, setProductArchived,
    listProductIds, listSelectedProducts, listCategoryCounts, countUncategorizedProducts,
  };
}
