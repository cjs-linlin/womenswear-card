const AUDIT_VISIBLE = 20;
const LEGACY_ACTIONS = ['merchant_created', 'invite_issued', 'merchant_disabled', 'merchant_reactivated'];
const ACTIONS = [...LEGACY_ACTIONS, 'content_saved', 'merchant_unbound', 'preview_created', 'preview_revoked'];

export function initializeLocalOperations(database) {
  const existing = database.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='local_admin_audit'").get();
  if (existing && !existing.sql.includes("'content_saved'")) {
    database.exec('BEGIN IMMEDIATE');
    try {
      database.exec(`ALTER TABLE local_admin_audit RENAME TO local_admin_audit_v1;
        CREATE TABLE local_admin_audit (id INTEGER PRIMARY KEY NOT NULL,
          action TEXT NOT NULL CHECK(action IN (${ACTIONS.map(action => `'${action}'`).join(',')})),
          merchant_id TEXT NOT NULL REFERENCES merchants(id), occurred_at INTEGER NOT NULL);
        INSERT INTO local_admin_audit SELECT * FROM local_admin_audit_v1;
        DROP TABLE local_admin_audit_v1;`);
      database.exec('COMMIT');
    } catch (error) { database.exec('ROLLBACK'); throw error; }
  }
  database.exec(`
    CREATE TABLE IF NOT EXISTS local_admin_audit (
      id INTEGER PRIMARY KEY NOT NULL,
      action TEXT NOT NULL CHECK (action IN (
        'merchant_created', 'invite_issued', 'merchant_disabled', 'merchant_reactivated',
        'content_saved', 'merchant_unbound', 'preview_created', 'preview_revoked'
      )),
      merchant_id TEXT NOT NULL REFERENCES merchants(id),
      occurred_at INTEGER NOT NULL
    );
  `);
}

export function localOperations(database, now) {
  const addAudit = database.prepare(`
    INSERT INTO local_admin_audit (action, merchant_id, occurred_at) VALUES (?, ?, ?)
  `);
  const recentAudit = database.prepare(`
    SELECT action, merchant_id AS merchantId, occurred_at AS occurredAt
    FROM local_admin_audit WHERE action IN ('merchant_created','invite_issued','merchant_disabled','merchant_reactivated')
    ORDER BY id DESC LIMIT ?
  `);
  const mediaTotals = database.prepare(`
    SELECT count(*) AS mediaCount, coalesce(sum(bytes), 0)
      + (SELECT coalesce(sum(bytes), 0) FROM merchant_media_posters) AS mediaBytes,
      count(*) FILTER (WHERE kind = 'image') AS imageCount,
      count(*) FILTER (WHERE kind = 'video') AS videoCount
    FROM merchant_media
  `);
  const pageCount = database.prepare('PRAGMA page_count');
  const pageSize = database.prepare('PRAGMA page_size');
  const notificationTotals = database.prepare(`
    SELECT count(*) FILTER (WHERE state = 'pending' AND attempts = 0) AS pending,
      count(*) FILTER (WHERE state = 'pending' AND attempts > 0) AS retrying,
      count(*) FILTER (WHERE state = 'sending') AS sending,
      count(*) FILTER (WHERE state = 'delivered') AS delivered,
      count(*) FILTER (WHERE state = 'failed') AS failed,
      count(*) FILTER (WHERE state = 'unknown') AS unknown,
      count(*) FILTER (WHERE state = 'cancelled') AS cancelled,
      min(available_at) FILTER (WHERE state = 'pending') AS nextAttempt
    FROM notification_outbox WHERE kind = 'lead' AND (? IS NULL OR mode = ?)
  `);
  const wecomConfigured = database.prepare(`
    SELECT EXISTS(SELECT 1 FROM notification_settings WHERE mode = 'wecom')
      OR EXISTS(SELECT 1 FROM notification_outbox WHERE mode = 'wecom' AND kind = 'lead') AS visible
  `);
  function queueCounts(mode = null) {
    const { nextAttempt, ...counts } = notificationTotals.get(mode, mode);
    return { ...counts, nextAttemptAt: nextAttempt === null ? null : new Date(nextAttempt).toISOString() };
  }

  return {
    recordAdminOperation(action, merchantId) {
      addAudit.run(action, merchantId, now());
    },

    listAdminAudit({ merchantId = null, before = null, limit = 20 } = {}) {
      const total = database.prepare('SELECT count(*) AS count FROM local_admin_audit WHERE (? IS NULL OR merchant_id=?)').get(merchantId, merchantId).count;
      const rows = database.prepare(`SELECT id,action,merchant_id AS merchantId,occurred_at AS occurredAt
        FROM local_admin_audit WHERE (? IS NULL OR merchant_id=?) AND (? IS NULL OR id<?)
        ORDER BY id DESC LIMIT ?`).all(merchantId, merchantId, before, before, limit + 1);
      return { items: rows.slice(0, limit).map(({ occurredAt, ...row }) => ({ ...row, at: new Date(occurredAt).toISOString() })),
        total: Number(total), nextCursor: rows.length > limit ? rows[limit - 1].id : null };
    },

    getAdminOperations() {
      const databaseBytes = pageCount.get().page_count * pageSize.get().page_size;
      const notificationChannels = { simulated: queueCounts('simulated') };
      if (wecomConfigured.get().visible) notificationChannels.wecom = queueCounts('wecom');
      return {
        storage: { databaseBytes, ...mediaTotals.get() },
        notifications: queueCounts(),
        notificationChannels,
        audit: recentAudit.all(AUDIT_VISIBLE).map(({ action, merchantId, occurredAt }) => ({
          action, merchantId, at: new Date(occurredAt).toISOString(),
        })),
      };
    },
  };
}
