#!/bin/bash
# Runs once on a fresh postgres:17 data directory, after 00-auth.sql
# (docker-entrypoint-initdb.d executes files in filename order).
# Applies the immutable versioned migrations in lexicographic (timestamp) order.
set -e

shopt -s nullglob
files=(/migrations/*.sql)
if [ "${#files[@]}" -eq 0 ]; then
  echo "[pg-init] no migrations found under /migrations" >&2
  exit 1
fi

for file in "${files[@]}"; do
  echo "[pg-init] applying $(basename "$file")"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -q -f "$file"
done

echo "[pg-init] applied ${#files[@]} migrations"
