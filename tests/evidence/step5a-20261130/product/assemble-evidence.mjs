import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = dirname(fileURLToPath(import.meta.url));
const root = resolve(directory, '../../../..');
const result = JSON.parse(await readFile(join(directory, 'snapshot-results.json'), 'utf8'));
const http = JSON.parse(await readFile(join(directory, 'http-log.json'), 'utf8'));
const sourceRanges = {
  'src/server/local-cards.mjs': [[6, 40], [141, 164], [201, 255], [273, 345], [349, 429]],
  'src/server/local-leads.mjs': [[42, 49], [85, 93], [134, 153], [180, 197]],
  'src/server/local-merchant-store.mjs': [[35, 53], [183, 201]],
  'src/server/local-merchant-content.mjs': [[208, 214], [217, 248], [350, 383]],
  'src/server/local-server.mjs': [[120, 137]],
  'src/miniprogram/lib/ui-config.js': [[52, 73]],
  'src/miniprogram/pages/card/index.js': [[81, 102], [192, 204]],
  'src/miniprogram/pages/card/contact.js': [[239, 268]],
  'docs/PRD.md': [[47, 49], [131, 139], [197, 201]],
  'tests/server/local-scene-config.test.mjs': [[9, 14], [195, 216], [279, 285]],
};
const sources = [];
for (const [file, ranges] of Object.entries(sourceRanges)) {
  const content = await readFile(join(root, file), 'utf8');
  const lines = content.split(/\r?\n/);
  sources.push({ file, sha256: createHash('sha256').update(content).digest('hex'),
    excerpts: ranges.map(([start, end]) => ({ start, end, text: lines.slice(start - 1, end).map((line, index) => `${start + index}: ${line}`).join('\n') })) });
}
await writeFile(join(directory, 'source-evidence.json'), JSON.stringify({ baseline: '5377924f9763c24d02db00a92715a71c493a90c1', branch: 'feat/miniprogram-scenes', reviewedUncommittedWorkspace: true, sources }, null, 2), 'utf8');
const configuration = data => data.uiConfig;
const stage = (id, name, value, extra = {}) => ({ id, name, configuration: configuration(value), company: value.company, products: value.products, contact: value.contact, revision: value.revision ?? null, ...extra });
const matrix = [
  { id: 'workbench', name: '工作台（账号配置V2、资料V1）', configuration: result.configOnly.workbench.uiConfig, company: result.configOnly.workbench, revision: null },
  { id: 'template', name: '模板（仅保存选择范围）', row: result.contentNoRefresh.templateRow, storesContentSnapshot: false, storesConfigurationSnapshot: false },
  stage('preview', '模板预览（资料V2，未refresh）', result.contentNoRefresh.preview),
  stage('new-publish', '新发布C（资料V2，未refresh）', result.newPublish.card, { questions: result.newPublish.contact.questions }),
  stage('old-A-no-sync', '旧A（资料V2、未sync）', result.contentNoRefresh.card, { questions: result.contentNoRefresh.contact.questions }),
  stage('refresh', '同步到当前名片后旧A', result.contentRefresh.card, { refresh: result.contentRefresh.result, templateRow: result.contentRefresh.templateRow }),
  stage('sync', '同步到已发名片后旧A', result.contentSync.card, { sync: result.contentSync.result, questions: result.contentSync.contact.questions }),
];
const mainRequests = http.requests.filter(request => [14, 16, 17, 22, 23, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 45, 46, 47, 48, 49, 50, 51, 54, 55, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 73, 76, 78, 79, 80, 83, 84, 85].includes(request.sequence));
await writeFile(join(directory, 'behavior-matrix.json'), JSON.stringify({
  version: 1, totalCompletedHttpRequestsPerSuccessfulRun: http.requests.length, independentSuccessfulRuns: 2,
  sourceEvidence: 'source-evidence.json', allRequests: 'http-log.json', states: 'snapshot-results.json',
  counts: { P0: 0, P1: 1, P2: 0, P3: 0, policyDecisions: 2 },
  findings: [{ id: 'PRODUCT-SNAPSHOT-01', priority: 'P1', status: '已确认/待用户安排修复',
    observed: '仅修改账号配置后，旧A在revision不变且未sync时改变导航、默认模块标题、编号开关及问卷模式；required转optional后匿名得到发布时完整联系方式和二维码。',
    evidenceSequences: [16, 17, 22, 26, 27, 28, 29, 32],
    coreCause: ['uiConfig excluded from publication snapshot and fingerprint', 'read-time uiConfig taken from current merchant'],
    minimalFix: 'Publication snapshots include resolved UI configuration and schema version; shared-card display, contact and submission resolve the same per-card configuration plus explicitly separated live safety restrictions.' }],
  policyDecisions: [
    { id: 'POLICY-01', state: '待确认', observed: '停用/到期即时阻止工作台；已发名片仍可读，符合旧兼容规则。', question: '新实时安全原则是否要求停用/到期同时撤销旧分享、已解锁联系及媒体？' },
    { id: 'POLICY-02', state: '待确认', observed: '模板只保存选择范围，预览/新发布自动取最新内容；refresh只执行updated_at更新。', question: '是否继续现有PRD“新转发当前可发布内容”，或另要求模板内容也冻结直到refresh？' },
  ],
  matrix, mainRequests,
  limitations: ['API/DB与实际小程序纯数据解析函数取证，无原生或真机UI验证', '真实旧库与真实分享未访问', '兼容无配置的发布快照已用本轮实际无uiConfig发布行验证；历史配置无法从现有表重建', '问卷严格实时安全策略需用户确认后方能定稿', '固定业务时钟下refresh的updated_at数值相同；仅更新时间的结论由实际SQL和不存在快照列共同确认'],
}, null, 2), 'utf8');
console.log(JSON.stringify({ sourceFiles: sources.length, stages: matrix.length, findings: 1, completedRequests: http.requests.length }, null, 2));
