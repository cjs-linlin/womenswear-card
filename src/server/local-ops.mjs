const AUDIT_VISIBLE = 20;
const AUDIT_RETAINED = 500;

export function initializeLocalOperations(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS local_admin_audit (
      id INTEGER PRIMARY KEY NOT NULL,
      action TEXT NOT NULL CHECK (action IN (
        'merchant_created', 'invite_issued', 'merchant_disabled', 'merchant_reactivated'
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
  const trimAudit = database.prepare(`
    DELETE FROM local_admin_audit
    WHERE id <= (SELECT id FROM local_admin_audit ORDER BY id DESC LIMIT 1 OFFSET ?)
  `);
  const recentAudit = database.prepare(`
    SELECT action, merchant_id AS merchantId, occurred_at AS occurredAt
    FROM local_admin_audit ORDER BY id DESC LIMIT ?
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
      trimAudit.run(AUDIT_RETAINED);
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
