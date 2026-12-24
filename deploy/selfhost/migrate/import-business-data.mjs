#!/usr/bin/env node
// Imports the JSON export of the card_app / card_admin business tables into the
// self-hosted postgres container. Idempotent: one transaction, rows inserted
// with ON CONFLICT DO NOTHING (re-running inserts nothing new).
//
// Usage:
//   node import-business-data.mjs [--data DIR] [--dry-run]
// Env (defaults in parentheses):
//   DATA_DIR      (/opt/apps/card/transfer/data)  one JSON array per table,
//                 file name "<schema>.<table>.json"
//   COMPOSE_FILE  (/opt/apps/card/repo/deploy/selfhost/docker-compose.yml)
//   ENV_FILE      (/opt/apps/card/.env)           used for POSTGRES_USER / POSTGRES_DB
//
// The export carries production business data: keep it outside the repo and
// delete /opt/apps/card/transfer once the migration has been verified.
// operation_requests is intentionally NOT part of the export (193k runtime
// lease rows, zero foreign keys in or out; the service recreates them).

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const MAX_BUFFER = 64 * 1024 * 1024;
const TABLE_FILE = /^(card_app|card_admin)\.([a-z_][a-z0-9_]*)\.json$/;
const SKIPPED_NOTE = 'card_app.operation_requests';

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const options = { dataDir: process.env.DATA_DIR ?? '/opt/apps/card/transfer/data', dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data') options.dataDir = argv[++i];
    else if (argv[i] === '--dry-run') options.dryRun = true;
    else fail(`unknown argument: ${argv[i]}`);
  }
  return options;
}

function parseEnvFile(path) {
  const values = {};
  let text;
  try { text = readFileSync(path, 'utf8'); }
  catch (error) { fail(`cannot read env file ${path}: ${error.message}`); }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const index = line.indexOf('=');
    if (index < 1) continue;
    let value = line.slice(index + 1).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) value = value.slice(1, -1);
    values[line.slice(0, index).trim()] = value;
  }
  return values;
}

const options = parseArgs(process.argv.slice(2));
const composeFile = process.env.COMPOSE_FILE ?? '/opt/apps/card/repo/deploy/selfhost/docker-compose.yml';
const envFile = process.env.ENV_FILE ?? '/opt/apps/card/.env';
const env = parseEnvFile(envFile);
const pgUser = env.POSTGRES_USER || 'postgres';
const pgDb = env.POSTGRES_DB || 'card';

function psql(sql, { tuples = false } = {}) {
  const args = ['compose', '--env-file', envFile, '-f', composeFile, 'exec', '-T', 'postgres',
    'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', pgUser, '-d', pgDb];
  if (tuples) args.push('-t', '-A', '-F', '|');
  const result = spawnSync('docker', args, { input: sql, encoding: 'utf8', maxBuffer: MAX_BUFFER });
  if (result.error) fail(`cannot run docker compose psql: ${result.error.message}`);
  if (result.status !== 0) {
    if (result.stdout) console.error(result.stdout.trim());
    if (result.stderr) console.error(result.stderr.trim());
    fail('psql failed');
  }
  return result.stdout;
}

// ---- load export files ------------------------------------------------------
let names;
try { names = readdirSync(options.dataDir).filter(name => TABLE_FILE.test(name)).sort(); }
catch (error) { fail(`cannot read data dir ${options.dataDir}: ${error.message}`); }
if (!names.length) fail(`no table files found in ${options.dataDir}`);

const tables = [];
for (const name of names) {
  const match = TABLE_FILE.exec(name);
  const fullName = `${match[1]}.${match[2]}`;
  if (fullName === SKIPPED_NOTE) fail(`${fullName} must not be imported (runtime lease rows)`);
  let rows;
  try { rows = JSON.parse(readFileSync(join(options.dataDir, name), 'utf8')); }
  catch (error) { fail(`invalid JSON in ${name}: ${error.message}`); }
  if (!Array.isArray(rows)) fail(`${name} must contain a JSON array`);
  tables.push({ fullName, schema: match[1], table: match[2], rows });
}

// ---- pre-import counts ------------------------------------------------------
function countSql(fullNames) {
  return fullNames.map(name => `SELECT '${name}' AS tbl, count(*)::bigint AS n FROM ${name}`).join('\nUNION ALL\n') + ';\n';
}
function readCounts(fullNames) {
  const out = psql(countSql(fullNames), { tuples: true });
  const counts = new Map();
  for (const line of out.trim().split('\n')) {
    if (!line) continue;
    const [tbl, n] = line.split('|');
    counts.set(tbl, Number(n));
  }
  return counts;
}

// Insertable columns (generated columns such as card_app.catalog_terms.name_key
// are excluded; jsonb_populate_recordset fills the rest by name).
const columnOut = psql(
  `SELECT table_schema || '.' || table_name || '|' || string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position)
     FROM information_schema.columns
    WHERE table_schema IN ('card_app', 'card_admin') AND is_generated = 'NEVER'
    GROUP BY table_schema, table_name;\n`, { tuples: true });
const insertColumns = new Map();
for (const line of columnOut.trim().split('\n')) {
  if (!line) continue;
  const [tbl, cols] = line.split('|');
  insertColumns.set(tbl, cols);
}

const allNames = tables.map(t => t.fullName);
const before = readCounts(allNames);

// ---- build transaction ------------------------------------------------------
const statements = [];
let totalRows = 0;
for (const { fullName, schema, table, rows } of tables) {
  if (!rows.length) continue;
  const cols = insertColumns.get(fullName);
  if (!cols) fail(`table ${fullName} not found in information_schema.columns (are all migrations applied?)`);
  const payload = JSON.stringify(rows);
  let tag = '$card_data$';
  while (payload.includes(tag)) tag = `$card_data_${randomUUID().slice(0, 8)}$`;
  statements.push(`INSERT INTO "${schema}"."${table}" (${cols}) SELECT ${cols} FROM jsonb_populate_recordset(NULL::"${schema}"."${table}", ${tag}${payload}${tag}::jsonb) ON CONFLICT DO NOTHING;`);
  totalRows += rows.length;
}
const sql = [
  'BEGIN;',
  'SET LOCAL session_replication_role = replica;',
  ...statements,
  'COMMIT;',
  '',
].join('\n');

console.log(`tables=${tables.length} rows_in_export=${totalRows} sql_bytes=${Buffer.byteLength(sql)}`);
if (options.dryRun) {
  for (const { fullName, rows } of tables) console.log(`  ${fullName} export=${rows.length} db_before=${before.get(fullName) ?? '?'}`);
  console.log('dry run: nothing executed');
  process.exit(0);
}

psql(sql);
const after = readCounts(allNames);

// ---- report -----------------------------------------------------------------
let ok = true;
console.log('table|export|before|after|inserted|status');
for (const { fullName, rows } of tables) {
  const b = before.get(fullName) ?? 0;
  const a = after.get(fullName) ?? 0;
  const status = a === b + rows.length ? 'ok' : a === b && a >= rows.length ? 'ok(already-imported)' : 'MISMATCH';
  if (status === 'MISMATCH') ok = false;
  console.log(`${fullName}|${rows.length}|${b}|${a}|${a - b}|${status}`);
}
const opCount = readCounts(['card_app.operation_requests']).get('card_app.operation_requests');
console.log(`skipped=${SKIPPED_NOTE} (kept empty; db rows now ${opCount})`);
if (!ok) fail('row count verification failed');
console.log('import complete: all tables verified');
