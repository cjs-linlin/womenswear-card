import { createServer } from 'node:http';
import pg from 'pg';
import { createPgGateway, loadRpcFunctions } from './pg-gateway.mjs';

const { Pool } = pg;
const TOKEN = /^[\x21-\x7e]{32,512}$/;
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function invalid(message) {
  console.error(`pg-gateway configuration error: ${message}`);
  process.exit(1);
}

const token = process.env.GATEWAY_TOKEN;
if (typeof token !== 'string' || !TOKEN.test(token)) invalid('GATEWAY_TOKEN must be 32-512 printable characters');
const portValue = process.env.GATEWAY_PORT === undefined ? '8080' : process.env.GATEWAY_PORT;
if (!/^[1-9]\d{0,4}$/.test(portValue) || Number(portValue) > 65535) invalid('GATEWAY_PORT invalid');
const port = Number(portValue);
if (!process.env.PGHOST || !process.env.PGUSER || !process.env.PGDATABASE) invalid('PGHOST/PGUSER/PGDATABASE are required');

const pool = new Pool({
  host: process.env.PGHOST,
  port: process.env.PGPORT === undefined ? 5432 : Number(process.env.PGPORT),
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE,
  max: 10,
  connectionTimeoutMillis: 3000,
  idleTimeoutMillis: 30_000,
});
pool.on('error', () => console.warn('pg-gateway: idle database client error'));

let functions;
for (let attempt = 1; ; attempt += 1) {
  try { functions = await loadRpcFunctions(pool); break; }
  catch (error) {
    if (attempt >= 30) { console.error('pg-gateway: database not ready'); process.exit(1); }
    await sleep(2000);
  }
}

const gateway = createPgGateway({ token, pool, functions });
const server = createServer((request, response) => { gateway.handle(request, response).catch(() => {}); });
server.requestTimeout = 60_000;
server.headersTimeout = 15_000;
server.keepAliveTimeout = 65_000;
server.listen(port, '0.0.0.0', () => {
  console.log(`pg-gateway listening on :${port} (functions=${functions.size})`);
});

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close(() => {});
  try { await pool.end(); } catch { /* ignore */ }
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
