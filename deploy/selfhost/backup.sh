#!/usr/bin/env bash
# Daily backup for the card self-host stack on tencent-ti8h.
#   1) pg_dump | gzip  -> /opt/backups/card/db/card-db-<ts>.sql.gz
#   2) media incremental snapshot (rsync --link-dest hardlinks)
#      -> /opt/backups/card/media/snapshot-<ts>/
# Keeps the latest KEEP (default 14) of both.
# Cron example (03:15 daily):
#   15 3 * * * /opt/apps/card/repo/deploy/selfhost/backup.sh >> /var/log/card-backup.log 2>&1
set -euo pipefail

COMPOSE_FILE=${COMPOSE_FILE:-/opt/apps/card/repo/deploy/selfhost/docker-compose.yml}
ENV_FILE=${ENV_FILE:-/opt/apps/card/.env}
MEDIA_DIR=${MEDIA_DIR:-/opt/apps/card/media}
BACKUP_ROOT=${BACKUP_ROOT:-/opt/backups/card}
KEEP=${KEEP:-14}

[ -f "$COMPOSE_FILE" ] || { echo "compose file missing: $COMPOSE_FILE" >&2; exit 1; }
[ -f "$ENV_FILE" ] || { echo "env file missing: $ENV_FILE" >&2; exit 1; }
[ -d "$MEDIA_DIR" ] || { echo "media dir missing: $MEDIA_DIR" >&2; exit 1; }
command -v rsync >/dev/null 2>&1 || { echo "rsync is required (apt-get install -y rsync)" >&2; exit 1; }

# Read only the two non-secret values we need; never `source` .env — values
# such as ADMIN_PASSWORD_HASH (scrypt$...) contain `$` and would be expanded.
read_env() {
  local key="$1" default="$2" line
  line=$(grep -E "^${key}=" "$ENV_FILE" | tail -n 1 || true)
  if [ -n "$line" ]; then
    line=${line#*=}
    line=${line%\"}; line=${line#\"}
    printf '%s' "${line:-$default}"
  else
    printf '%s' "$default"
  fi
}
POSTGRES_USER=$(read_env POSTGRES_USER postgres)
POSTGRES_DB=$(read_env POSTGRES_DB card)
TS=$(date +%Y%m%d-%H%M%S)

mkdir -p "$BACKUP_ROOT/db" "$BACKUP_ROOT/media"

# --- database dump (write to .tmp then rename only after gzip integrity check) ---
DB_TARGET="$BACKUP_ROOT/db/card-db-$TS.sql.gz"
DB_TMP="$DB_TARGET.tmp"
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T postgres \
  pg_dump --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --no-owner --no-privileges \
  | gzip -c > "$DB_TMP"
if ! gzip -t "$DB_TMP" || [ ! -s "$DB_TMP" ]; then
  rm -f "$DB_TMP"
  echo "pg_dump output is empty or corrupt" >&2
  exit 1
fi
mv "$DB_TMP" "$DB_TARGET"
echo "db backup: $DB_TARGET ($(du -h "$DB_TARGET" | cut -f1))"

# --- media incremental snapshot (hardlinked against the previous snapshot) ---
MEDIA_TARGET="$BACKUP_ROOT/media/snapshot-$TS"
mkdir -p "$MEDIA_TARGET"
PREVIOUS=$(ls -1d "$BACKUP_ROOT"/media/snapshot-* 2>/dev/null | sort -r | grep -v "/snapshot-$TS$" | head -n 1 || true)
if [ -n "$PREVIOUS" ]; then
  rsync -a --delete --link-dest="$PREVIOUS" "$MEDIA_DIR"/ "$MEDIA_TARGET"/
else
  rsync -a "$MEDIA_DIR"/ "$MEDIA_TARGET"/
fi
echo "media backup: $MEDIA_TARGET"

# --- retention: keep the latest $KEEP of each ---
prune() {
  local dir="$1" pattern="$2"
  ls -1d "$dir"/$pattern 2>/dev/null | sort -r | tail -n +$((KEEP + 1)) | while read -r old; do
    rm -rf "$old"
    echo "pruned: $old"
  done
}
prune "$BACKUP_ROOT/db" 'card-db-*.sql.gz'
prune "$BACKUP_ROOT/media" 'snapshot-*'
echo "backup complete: $TS"
