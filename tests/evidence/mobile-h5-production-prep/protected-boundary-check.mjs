import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const root = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const outputDir = fileURLToPath(new URL('./', import.meta.url));
const reportFile = join(outputDir, 'protected-boundary-check.json');
const sha256 = buffer => createHash('sha256').update(buffer).digest('hex');
const rel = path => relative(root, path).replaceAll('\\', '/');
const walk = async dir => (await Promise.all((await readdir(dir, { withFileTypes: true })).map(entry =>
  entry.isDirectory() ? walk(join(dir, entry.name)) : join(dir, entry.name)))).flat();
const git = (...args) => {
  const allowed = new Set(['diff', 'status', 'hash-object', 'rev-parse', 'ls-files', 'config']);
  if (!allowed.has(args[0])) throw new Error(`Refusing non-read-only git command: ${args.join(' ')}`);
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  return { status: result.status, stdout: (result.stdout ?? '').trim(), stderr: (result.stderr ?? '').trim() };
};

// Frozen 29 legacy migrations, identical to tests/server/cloudbase-pg-mobile-sql.test.mjs.
const LEGACY_MIGRATION_HASHES = Object.freeze([
  ['20261130093226_card_foundation.sql', 'e734375e771a7c35abe4da46a9b85fc4bf99cd93a349adf55400214ff4edb580'],
  ['20261130113000_card_identity.sql', '99391673e0466017aa07d9b42ab5d5e9f21e2eda5aad0256bf0b570ffc0fe0c6'],
  ['20261130120000_card_business_shared.sql', '995e31e8fba7c370469b0f7d9ce3dfc966a8b96670d615e8dc16d5c96f1cee90'],
  ['20261130121000_card_content.sql', '0bcfa9409515fa2c9dc91fffd5a2ff926a6479b5a13c9f452e5bd7a7683a3629'],
  ['20261130122000_card_cards.sql', '4ebcd440915f40cb6cd0921ea0e8d7951abd3b8f86e3bcb9d5f77104ee136934'],
  ['20261130123000_card_engagement.sql', '491a42f520a10a62ab2f97e841ad1f6f6df8df9de1a3d5b296d19285eca6da53'],
  ['20261130124000_card_media_interfaces.sql', '8908894a9e5913c26754e891de32b210bea94c96aa0452250d11842a4acc3de3'],
  ['20261201090000_card_publication_runtime.sql', '07a0b87facd1c39787ffd9e118bbe95091e66119e934728171a79013ff3c6a31'],
  ['20261201091000_card_media_runtime.sql', 'b9d5972a4fd9815136c40488c7cdf70e6dc6646a3c8e59eaea95ebe34dc97d61'],
  ['20261201093000_card_runtime_capacity.sql', '56c3fd083909d92bbffa5e29f6d367c8288b931d8372dc3d7dc7d77a4013f1ca'],
  ['20261201100000_card_rpc_timeout_probe.sql', '8f70e26803531efa4cd2eaf6864c4cf2dea628ddb5468875a5bac9d5ba7b2f74'],
  ['20261201100100_card_rpc_timeout_probe_cleanup.sql', 'c58bd331b3aa8dbac6fc687a1df3b86345326dd95e5f23ec7b8c0bc49b12ec98'],
  ['20261201120000_card_runtime_linear.sql', '5e4a75f831b7f7bb24da2e7fb357f2266a6f9875895b8d1556f2b1c76bfcb6a0'],
  ['20261201123000_card_template_projection.sql', '882a472152b1f73febc5a2f383a4a6b68e1582beff20d6f4ef8b63bd261284b8'],
  ['20261201130000_card_runtime_read_budget.sql', '72cd1a5a18675dbca9d168f3bc84dcff54feb0827a4b60a855e3407a9b61356a'],
  ['20261201133000_card_runtime_commit_slots.sql', 'ab7de06cc2cb40c89a9a63e3af8361dd0f1b2e112305e472fff6cb6c9d8c26e6'],
  ['20261201140000_card_gateway_write_budget.sql', 'cfb0dcff64a66434adae435bce287b7977c74651eb188b9660999089b047275e'],
  ['20261201143000_card_gateway_lock_budget.sql', '7cbd9ba386a87696894e9f552df26b6d0dd52250a891f222590f2347f5f7b6c1'],
  ['20261201150000_card_template_visibility.sql', '17b3aac54ad01ab512e5e1eda7ecf0f6e8856b8eabfa22e27c3f4f7c2565823b'],
  ['20261201153000_card_public_read.sql', 'a89f83c2a27eeafc233bd079d8cb01b303638d4ae3034f36ecf97e179fb2a183'],
  ['20261211100000_card_ui2_content.sql', '0fc1bbc8a385cf3ca2385a6e80e939d17d5174fa02d43109e0df0f5ae17f70d1'],
  ['20261211101000_card_ui2_cards.sql', '24f2f3cb84fc6483ad6448124e07f6ebb9a398d8ec7c42f3d02732678246fa69'],
  ['20261211102000_card_ui2_media.sql', '4841e7d145bd7fd532b929e6f7dbe508487a44e25d0836162b595b2056de38cf'],
  ['20261211103000_card_ui2_admin.sql', '36c7dff19aa150cc0996cf884fb3df97ecae6c0f8b9ce81653448950df51aaa4'],
  ['20261211104000_card_ui2_runtime.sql', '086af6f278fbe9e61040b8d0bb43c4301359404dffcc0dbfaa3162d2adac1773'],
  ['20261211110000_card_ui3_owner_bridge.sql', 'd6a09c350a3a2ccbc0167cc085565992aa3e1a204cfb72d509d1a666512cbf96'],
  ['20261211112000_card_ui3_media_formats.sql', '784f722aca020575a50119763133ce085c47e05bc4ad3ef29e56e9c545d1e734'],
  ['20261212010000_card_ui4_admin_catalog.sql', '45200e8384cb2947c8d3374f63ee75e407a0dae6fdb3eebe5b82102d633088fb'],
  ['20261212020000_card_ui4_brand_header.sql', '3785df879400c2fcee71bebed048ff60177a8818e430f166fde3f157caf2779d'],
]);
const MOBILE_MIGRATION_HASHES = Object.freeze([
  ['20261214010000_card_mobile_identity.sql', 'bb023c3cc3ca2d3830959e8d59eebfa8a4d43b07635c40a68e22482c7ecda34a'],
  ['20261214011000_card_mobile_content_media.sql', 'e4a396ecaea803390338db5b94ae0c0ff1e9bed17da0cb8a6166188d8e5991c8'],
  ['20261214012000_card_mobile_runtime.sql', '5f4c95610054235362b15a7c021020d799fa193e03b6cb0c3e2db299820c21c7'],
  ['20261215010000_card_visitor_h5.sql', 'f50dfd8a064394aa46542de13b841060f9ed75e51492ba91b3a825ea302ba6ef'],
  ['20261216010000_card_visitor_showcase.sql', '381c1e52214bd34cc11f1cfde87d7a32641d5399d8b366f1192ea08437c3c940'],
  ['20261217010000_card_visitor_merchant_columns.sql', 'c9b10ab92476b7969023d54610534a5f2cdaa1bda1e93174e4d0aa4d9edf699a'],
]);
const SCHEMA_CONTRACT_EXPECTATIONS = Object.freeze({
  'src/server/storage/cloudbase-pg/schema-contract.mjs': 'e46082f0ccf60d738d4b489b838606b97bc186da444a6bc6b49f7a612b7b35e3',
  'src/server/storage/cloudbase-pg/identity-schema-contract.mjs': 'd062ae058e6bab372b4d44afe45db4ef8cc0bb2b1e8f865d84c8a4a16ef9518b',
});
const PROTECTED_ZERO_DRIFT_PATHS = Object.freeze([
  'src/server/storage/cloudbase-pg/ui4-admin-bridge.mjs',
  'src/server/storage/cloudbase-pg/ui3-owner-bridge.mjs',
  '.gitattributes',
  'package.json',
  'tests/support/offline-network.mjs',
]);
const BASELINE_REL = '.tmp/mobile-merchant-h5/protected-baseline.json';
const MINI_FORMAL_REL = '.tmp/v2-phase4-release/mini-formal';
const inconclusive = [];
const failures = [];

const migrationDir = join(root, 'cloudbase/migrations');
const migrationFiles = (await readdir(migrationDir, { withFileTypes: true }))
  .filter(entry => entry.isFile() && entry.name.endsWith('.sql')).map(entry => entry.name).sort();
const legacyResults = [];
for (const [file, expected] of LEGACY_MIGRATION_HASHES) {
  const actual = sha256(await readFile(join(migrationDir, file)));
  const matched = actual === expected;
  legacyResults.push({ file, expected, actual, matched });
  if (!matched) failures.push(`legacy migration changed: ${file}`);
}
const mobileResults = [];
for (const [file, expected] of MOBILE_MIGRATION_HASHES) {
  const actual = sha256(await readFile(join(migrationDir, file)));
  const matched = actual === expected;
  mobileResults.push({ file, expected, actual, matched });
  if (!matched) failures.push(`mobile migration changed: ${file}`);
}
const migrationsGit = {
  diffExitCode: git('diff', '--exit-code', '--', 'cloudbase/migrations').status,
  statusPorcelain: git('status', '--porcelain', '--', 'cloudbase/migrations').stdout,
};
const migrationsDirectory = {
  totalSqlFiles: migrationFiles.length,
  expectedTotalSqlFiles: 35,
  files: migrationFiles,
  legacyMatched: legacyResults.filter(item => item.matched).length,
  legacyExpected: LEGACY_MIGRATION_HASHES.length,
  mobileMatched: mobileResults.filter(item => item.matched).length,
  mobileExpected: MOBILE_MIGRATION_HASHES.length,
  gitDiffExitCode: migrationsGit.diffExitCode,
  gitStatusPorcelain: migrationsGit.statusPorcelain,
  passed: migrationFiles.length === 35 && legacyResults.every(item => item.matched)
    && mobileResults.every(item => item.matched)
    && migrationsGit.diffExitCode === 0 && migrationsGit.statusPorcelain === '',
};
if (!migrationsDirectory.passed) failures.push('migrations directory check failed');

const coreAutocrlf = git('config', '--show-origin', '--get', 'core.autocrlf').stdout;
const schemaContracts = [];
for (const [path, expectedLfSha256] of Object.entries(SCHEMA_CONTRACT_EXPECTATIONS)) {
  const absolute = join(root, path);
  const raw = await readFile(absolute);
  const text = raw.toString('utf8');
  const lf = Buffer.from(text.replace(/\r\n/g, '\n'));
  const rawSha256 = sha256(raw);
  const lfSha256 = sha256(lf);
  const crlfCount = (text.match(/\r\n/g) ?? []).length;
  const loneCrCount = (text.match(/\r(?!\n)/g) ?? []).length;
  const classification = rawSha256 === expectedLfSha256 ? 'ok'
    : lfSha256 === expectedLfSha256 && crlfCount > 0 && loneCrCount === 0 ? 'crlf_checkout_only'
      : 'content_drift';
  const hashObject = git('hash-object', `--path=${path}`, path).stdout;
  const headObject = git('rev-parse', `HEAD:${path}`).stdout;
  const diffExitCode = git('diff', '--exit-code', '--', path).status;
  const statusPorcelain = git('status', '--porcelain', '--', path).stdout;
  const lsFilesEol = git('ls-files', '--eol', '--', path).stdout;
  const passed = ['ok', 'crlf_checkout_only'].includes(classification)
    && diffExitCode === 0 && statusPorcelain === '' && hashObject === headObject;
  if (!passed) failures.push(`schema contract drift: ${path} (${classification})`);
  schemaContracts.push({
    path, expectedLfSha256, rawSha256, lfSha256, crlfCount, loneCrCount, classification,
    gitDiffExitCode: diffExitCode, gitStatusPorcelain: statusPorcelain,
    gitHashObject: hashObject, gitHeadObject: headObject, blobMatchesHead: hashObject === headObject,
    lsFilesEol, coreAutocrlf, passed,
  });
}

const protectedFiles = [];
for (const path of PROTECTED_ZERO_DRIFT_PATHS) {
  const absolute = join(root, path);
  const present = existsSync(absolute);
  const headResult = git('rev-parse', `HEAD:${path}`);
  const headPresent = headResult.status === 0;
  const diffExitCode = git('diff', '--exit-code', '--', path).status;
  const statusPorcelain = git('status', '--porcelain', '--', path).stdout;
  if (!present) {
    const passed = !headPresent && diffExitCode === 0 && statusPorcelain === '';
    if (!passed) failures.push(`protected file missing or removed: ${path}`);
    protectedFiles.push({ path, present: false, headPresent, rawSha256: null, gitDiffExitCode: diffExitCode,
      gitStatusPorcelain: statusPorcelain, gitHashObject: null, gitHeadObject: headPresent ? headResult.stdout : null,
      blobMatchesHead: false, status: passed ? 'absent_in_both_head_and_worktree' : 'missing_or_removed', passed });
    continue;
  }
  const rawSha256 = sha256(await readFile(absolute));
  const hashObject = git('hash-object', `--path=${path}`, path).stdout;
  const headObject = headResult.stdout;
  const passed = headPresent && diffExitCode === 0 && statusPorcelain === '' && hashObject === headObject;
  if (!passed) failures.push(`protected file drift: ${path}`);
  protectedFiles.push({ path, present: true, headPresent, rawSha256, gitDiffExitCode: diffExitCode, gitStatusPorcelain: statusPorcelain,
    gitHashObject: hashObject, gitHeadObject: headObject, blobMatchesHead: hashObject === headObject, passed });
}

let protectedBaseline = null;
let baselineError = null;
if (existsSync(join(root, BASELINE_REL))) {
  try { protectedBaseline = JSON.parse(await readFile(join(root, BASELINE_REL), 'utf8')); }
  catch (error) { baselineError = String(error.message ?? error); }
}
const directoryCheck = async ({ folder, oldCount, kind }) => {
  const absolute = join(root, folder);
  const present = existsSync(absolute);
  const info = { folder, kind, present, baselineExists: protectedBaseline !== null, baselineError };
  if (!present) {
    info.status = 'absent';
    info.inconclusive = true;
    info.reason = 'directory_missing';
    inconclusive.push({ folder, reason: 'directory_missing' });
    return info;
  }
  const files = await walk(absolute);
  const hashes = {};
  for (const file of files) hashes[rel(file).slice(folder.length + 1)] = sha256(await readFile(file));
  const entries = Object.entries(hashes).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const aggregateSha256 = sha256(Buffer.from(entries.map(([name, hash]) => `${name}:${hash}\n`).join(''), 'utf8'));
  const diffExitCode = git('diff', '--exit-code', '--', folder).status;
  const statusPorcelain = git('status', '--porcelain', '--', folder).stdout;
  info.fileCount = files.length;
  info.oldReportedFileCount = oldCount;
  info.aggregateSha256 = aggregateSha256;
  info.gitDiffExitCode = diffExitCode;
  info.gitStatusPorcelain = statusPorcelain;
  info.gitClean = diffExitCode === 0 && statusPorcelain === '';
  if (protectedBaseline && protectedBaseline[folder]) {
    const before = protectedBaseline[folder];
    const after = hashes;
    const mismatch = [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter(name => before[name] !== after[name]).sort();
    info.baselineCompared = true;
    info.baselineFileCount = Object.keys(before).length;
    info.mismatchCount = mismatch.length;
    info.mismatches = mismatch;
    info.status = mismatch.length === 0 ? 'baseline_match' : 'baseline_mismatch';
    info.inconclusive = false;
    info.passed = mismatch.length === 0;
    if (mismatch.length) failures.push(`protected baseline mismatch: ${folder} (${mismatch.length} files)`);
  } else {
    info.baselineCompared = false;
    info.status = info.gitClean ? `${kind === 'git_tracked' ? 'baseline_missing_worktree_git_clean' : 'baseline_missing_worktree_git_dirty'}` : 'baseline_missing_worktree_git_dirty';
    info.inconclusive = true;
    info.passed = false;
    info.reason = baselineError ? `baseline_invalid: ${baselineError}` : 'baseline_missing_or_entry_missing';
    inconclusive.push({ folder, reason: info.reason });
    if (!info.gitClean) failures.push(`protected directory dirty without baseline: ${folder}`);
  }
  return info;
};

const srcMiniprogram = await directoryCheck({ folder: 'src/miniprogram', oldCount: 146, kind: 'git_tracked' });
const miniFormal = await directoryCheck({ folder: MINI_FORMAL_REL, oldCount: 147, kind: 'external_snapshot' });

const realFailure = failures.length > 0;
const allCheckablePassed = migrationsDirectory.passed
  && schemaContracts.every(item => item.passed)
  && protectedFiles.every(item => item.passed)
  && (!srcMiniprogram.baselineCompared || srcMiniprogram.passed)
  && (!miniFormal.baselineCompared || miniFormal.passed);
const passed = allCheckablePassed && !realFailure && inconclusive.length === 0 && srcMiniprogram.inconclusive !== true && miniFormal.inconclusive !== true;
const exitCode = realFailure ? 1 : inconclusive.length > 0 || srcMiniprogram.inconclusive === true || miniFormal.inconclusive === true ? 2 : 0;
const report = {
  generatedAt: new Date().toISOString(),
  root,
  baselinePath: BASELINE_REL,
  baselineExists: protectedBaseline !== null,
  legacyMigrations: { count: legacyResults.length, matched: legacyResults.filter(item => item.matched).length, items: legacyResults },
  mobileMigrations: { count: mobileResults.length, matched: mobileResults.filter(item => item.matched).length, items: mobileResults },
  migrationsDirectory,
  schemaContracts,
  protectedFiles,
  srcMiniprogram,
  miniFormal,
  inconclusive,
  failures,
  passed,
  exitCode,
};
await writeFile(reportFile, JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  report: rel(reportFile),
  passed: report.passed,
  exitCode: report.exitCode,
  legacyMatched: `${report.migrationsDirectory.legacyMatched}/${report.migrationsDirectory.legacyExpected}`,
  mobileMatched: `${report.migrationsDirectory.mobileMatched}/${report.migrationsDirectory.mobileExpected}`,
  migrationsTotal: report.migrationsDirectory.totalSqlFiles,
  migrationsGit: { diffExitCode: report.migrationsDirectory.gitDiffExitCode, statusPorcelain: report.migrationsDirectory.gitStatusPorcelain },
  schemaContracts: report.schemaContracts.map(item => ({ path: item.path, classification: item.classification,
    rawSha256: item.rawSha256, lfSha256: item.lfSha256, crlfCount: item.crlfCount, loneCrCount: item.loneCrCount,
    blobMatchesHead: item.blobMatchesHead, passed: item.passed })),
  protectedFiles: report.protectedFiles.map(item => ({ path: item.path, rawSha256: item.rawSha256, blobMatchesHead: item.blobMatchesHead, passed: item.passed })),
  srcMiniprogram: { status: report.srcMiniprogram.status, fileCount: report.srcMiniprogram.fileCount,
    aggregateSha256: report.srcMiniprogram.aggregateSha256, gitClean: report.srcMiniprogram.gitClean, inconclusive: report.srcMiniprogram.inconclusive },
  miniFormal: { status: report.miniFormal.status, present: report.miniFormal.present, inconclusive: report.miniFormal.inconclusive },
  inconclusive: report.inconclusive,
  failures: report.failures,
}, null, 2));
process.exitCode = exitCode;
