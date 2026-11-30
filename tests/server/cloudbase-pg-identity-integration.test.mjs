import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { createIdentityHarness } from '../support/cloudbase-pg-identity-harness.mjs';
import { runCloudIdentityFixture } from '../cloud/cloudbase-pg-identity.mjs';
import { prepareIdentityProof } from '../cloud/cloudbase-pg-identity-proof.mjs';
import { FOUNDATION_COUNTS_SQL, FOUNDATION_LEDGER_SQL } from '../../src/server/storage/cloudbase-pg/schema-contract.mjs';

test('the exact cloud identity scenario runs offline through real SQL, decoder and adapter; late failures and cleanup are atomic', async t => {
  const harness = await createIdentityHarness(t);
  const outputDirectory = await mkdtemp(join(tmpdir(), 'card-b4-memory-scenario-'));
  t.after(async () => {
    const resolved = resolve(outputDirectory);
    assert.ok(resolved.startsWith(resolve(tmpdir()) + sep) && basename(resolved).startsWith('card-b4-memory-scenario-'));
    await rm(resolved, { recursive: true, force: true });
  });
  let cleanup;
  try {
    const report = await runCloudIdentityFixture({ environment: harness.environment, transport: harness.client, fetchImpl: harness.fetchImpl, outputDirectory });
    cleanup = await readFile(join(outputDirectory, 'cloud-fixture-cleanup.sql'), 'utf8');
    assert.equal(report.mode, 'offline_memory_fixture');
    assert.deepEqual(report.failed, null, JSON.stringify(report.failed));
    assert.equal(report.passed.length, 10);
    assert.deepEqual([report.concurrency.success, report.concurrency.rejected], [1, 7]);
    assert.equal(report.concurrency.rejection.status, 400);
    assert.equal(report.sameIdentityConcurrency.rejection.status, 409);
    const manifest = JSON.parse(await readFile(join(outputDirectory, 'cloud-fixture-manifest.json'), 'utf8'));
    const proof = prepareIdentityProof(manifest);
    cleanup = proof.cleanup;
    const before = (await harness.db.query(proof.verification)).rows[0].evidence;
    assert.equal(before.raceBoundCount, 1);
    assert.equal(before.raceUsed, true);
    assert.equal(before.sameIdentityLoserUnused, true);
    assert.equal(before.merchantCount, 3);
    assert.equal(before.creationAudits, 3);
    assert.equal(before.disableAudits, 1);
    assert.equal(before.allInvitesWechat, true);
    assert.equal(before.forbiddenTopLevelResultKeys, 0);
    assert.equal(before.savedEmptyContact, true);
    await harness.db.exec(proof.proof);
    assert.deepEqual((await harness.db.query(proof.verification)).rows[0].evidence, before, 'both late failures leave every observed business/audit/idempotency row unchanged');
    assert.equal(JSON.stringify(report).includes(harness.environment.CLOUDBASE_APIKEY), false);
  } finally {
    cleanup ??= await readFile(join(outputDirectory, 'cloud-fixture-cleanup.sql'), 'utf8').catch(() => null);
    if (cleanup) await harness.db.exec(cleanup);
  }
  const counts = (await harness.db.query(FOUNDATION_COUNTS_SQL)).rows;
  assert.equal(counts.length, 21);
  assert.ok(counts.every(row => row.row_count === '0'));
  assert.deepEqual((await harness.db.query(FOUNDATION_LEDGER_SQL)).rows.map(row => row.version), ['20261130093226', '20261130113000']);
});
