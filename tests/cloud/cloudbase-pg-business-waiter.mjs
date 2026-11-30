// Explicit read-only HTTP half of a two-connection cloud snapshot proof.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { createCloudbasePgBusinessClient } from '../../src/server/storage/cloudbase-pg/business-runtime.mjs';

export async function checkBusinessWaiter({ environment, manifest, phase, outputDirectory, fetchImpl } = {}) {
  assert.ok(['before', 'during', 'restored'].includes(phase));
  assert.equal(environment.CARD_CLOUDBASE_ENV_ID, 'ethnic-takin-d0ggi8k3n6caca438');
  const client = createCloudbasePgBusinessClient({ environment, timeoutMs: 30_000, ...(fetchImpl ? { fetchImpl } : {}) });
  const started = performance.now();
  try {
    let value, lastRpcMilliseconds, calls = 0;
    do {
      const oneStarted = performance.now();
      value = await client.rpc('card_engagement_v1_notification_check', {
        // Explicit logical clock; fresh_context still adds actual queue time.
        p_context: { actor: { kind: 'service' }, nowMs: manifest.waiterNowMs, clockSampleMs: Date.now() }, p_args: manifest.waiterJob,
      });
      lastRpcMilliseconds = +(performance.now() - oneStarted).toFixed(2); calls++;
      if (phase !== 'during' || !value.allowed) break;
      await new Promise(resolve => setTimeout(resolve, 150));
    } while (performance.now() - started < 20_000);
    const record = { runId: manifest.runId, phase, allowed: value.allowed, milliseconds: +(performance.now() - started).toFixed(2),
      lastRpcMilliseconds, calls, injectedLogicalClock: true };
    if (outputDirectory) writeFileSync(resolve(outputDirectory, `waiter-${phase}.json`), JSON.stringify(record, null, 2) + '\n');
    assert.equal(value.allowed, phase !== 'during');
    if (phase === 'during') assert.ok(lastRpcMilliseconds >= 1000, 'The denied request must actually have queued behind the writer.');
    return record;
  } finally { await client.close?.(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..'), output = resolve(root, '.tmp/step8b56-complete-20261130/live');
  try {
    const environment = JSON.parse(readFileSync(resolve(root, '.private/cloudbase-pg-verification.json'), 'utf8'));
    const manifest = JSON.parse(readFileSync(resolve(output, 'manifest.json'), 'utf8'));
    console.log(JSON.stringify(await checkBusinessWaiter({ environment, manifest, phase: process.argv[2], outputDirectory: output })));
  } catch (error) {
    console.log(JSON.stringify({ passed: false, stage: 'queued_read', ...(Number.isInteger(error?.status) ? { status: error.status } : {}) }));
    process.exitCode = 1;
  }
}
