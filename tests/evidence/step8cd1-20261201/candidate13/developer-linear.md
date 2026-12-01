# P：第 13 迁移关系编码与有界读取交付

当前是离线开发候选，交独立审查及主控 Native 验证；不宣称 20k 最大容量、35s Data API 事务或 CloudRun 60s 已通过。

## 范围与冻结

- 已完整读取 `.tmp/capacity-redecision.md`（SHA256 `7c694341724f08891acde5dc0e7781dcc4d85bb65f5f4ff2055d0dfc373a94db`）、独立 A/B 及开发角色说明，按唯一 B 关系字段编码方案实施。
- 新 SQL：`cloudbase/migrations/20261201120000_card_runtime_linear.sql`，SHA256 **`5e4a75f831b7f7bb24da2e7fb357f2266a6f9875895b8d1556f2b1c76bfcb6a0`**。
- 仅本候选新增 SQL；原 10 迁移、主控两份探针 create/cleanup 均未改。第 8/9/10 SHA 仍为 `07a0b87f…c6a31` / `b9d5972a…d61` / `56c3fd08…f1ca`。对前轮独立 baseline，53 原测试及 7 原 SQL 共 60 文件 SHA 全同，见 `linear-original-bytes.json`。
- 真实本地 PG catalog：**78 public / 109 private / 13 ledger / 21 业务表**；两个 probe signature 均已由 cleanup 迁移移除。`validateRuntimeCatalog` 返回 `[]`。
- 未读取 `.private`、真实 SQLite 或真实资料；无云端操作、真实发送、Git commit/push/merge；实验仅新建 PGlite 内存库及合成资料。
- 本人 10 个正式文件及逐文件 SHA 见 `linear-developer-freeze.json`；没有写主控 production-runtime/production-harness、云 fixture、媒体/GC 修复文件。

## SQL 与原子性

新增 3 个私有 helper：`cards_v3_identity(text,jsonb)`、`cards_v3_template_projection(text,jsonb)`、`runtime_v2_rows(text,jsonb,jsonb,jsonb,jsonb)`；新增两个 `(p_context jsonb,p_args jsonb) RETURNS jsonb` 的 service-only RPC：`card_runtime_v2_query`、`card_cards_v3_prepare`。新增函数均 INVOKER、首检服务角色、固定 search_path、精确 ACL。

同签名 overlay 5 个函数：`cards_v2_products`、`runtime_v1_rows`、`card_runtime_v1_query`、`card_cards_v2_commit`、`cards_v1_revision`。最后一项只给 legacy 候选加原已有索引可用的 `canonical_fingerprint` 等值条件，保留完整内容比较和 active/最早 link/card/revision 排序。没有创建重复索引，没有改两个原单行 CHECK、压缩策略、表或列。

`cards_v3_identity` 从关系字段直接编码固定 products/assets 字段，原 `to_json(text)` / `array_to_json(text[])` 产生原 UTF8 字节；小模块走空 categories 的原快照路径，小对象沿原 canonical。保留全 owner 来源媒体检查、归属/ready/wrong-kind、模板 shape、小型 profile/contact/questions 输入校验和安全整数防线。原 publication identity 仍为 `[snapshot,contact,questions,cardName]`，原全串 SHA256 和 `v2:` 未改，没有 hash-of-hashes。

prepare 服务输入精确为 `{merchantId,templateId,operation,operationId,issuedAtMs,revisionId,card}`，后两值仍由 Node envelope 生成。先查已有同 operation；没有才以单条 SELECT 的 STABLE 来源快照捕获 data/template 版本及 fingerprint。昂贵构造不占全局写锁。取得原 `8042026113001` 全局锁后重新 fresh_context、scope/owner/期限，重查原 intent、来源版本和 sync active 状态，再复用原 v2 小 intent 写入与 hash/TTL。返回原 opaque handle。

commit 仍先核原 handle/intent；锁外按固定来源版本做直接 identity/hash/一次解析。所有可见写仍严格 **global advisory lock → 原 revision/唯一键 → 全部 share 指针 → committed 小回执**。锁后重新 fresh_context/auth/scope/期限/intent/hash/action/版本；首次 committed 回执及已封存状态优先。锁外构造中的业务错误暂存，锁后先核首次状态再按原 SQLSTATE/消息抛出；`query_canceled` 不被 `OTHERS` 捕获。任何晚失败全事务回滚。旧 handle、recover、abort、sweep 名称及状态机不变。operation_requests 仍 ≤8192B 小 intent/首次回执，没有正文、canonical、分片或进度。

仅新 prepare 与优化 commit 具 `statement_timeout=35s`；普通 query/helper 未加时，不动 role/global。35s 是裁决候选上限，尚待主控真实最大验证。原 revision 内全 CHECK/TOAST 仍在全局锁内，不把锁外计算优化冒充锁持有成本已解决。

## 接线 API

- `linear-runtime-query.mjs`：`createLinearRuntimeQuery({bus,timeoutMs=50000,concurrency=2})`，显式 `capability:'linear-v2'`。并发最大 4；一个逻辑读取共用一个队列和一个截止信号，全部页、排队、client 重试/backoff 共用预算。遇到错版、坏协议、截止或外层取消立即停止派发并取消其余；用 allSettled 收口，不返回半份内容。即使注入的假 RPC 忽略 signal，调用方仍按读取预算失败。
- 提供 `templateDetail(merchantId,templateId)`、`templateSummaries(merchantId)`、`ownerInput`、`content`、`publicView`、`page`、`read`、`checkReadiness`。窄模板 DTO 与原 templateSummary/templateDetail 深相等；save/refresh/get/list 不读完整商品正文，prepare 不再走 ownerInput。
- `linear-runtime-registry.mjs`：`LINEAR_RUNTIME_RPC_DESCRIPTORS` 仅上述两个新增 RPC，普通 query 接收 8MiB、SQL page 4MiB、请求仍 8MiB。旧 RUNTIME_RPC_DESCRIPTORS 保留原 7 项供 9/10 fixture；主控显式拼加两项，禁止 RPC 失败后回退。
- `runtime-schema-contract.mjs` 导出 `RUNTIME_LINEAR_VERSION='20261201120000'`、`RUNTIME_LINEAR_NAME='card_runtime_linear'`、`RUNTIME_LINEAR_MIGRATION_CONTRACT` 精确 13 条。原 RUNTIME_MIGRATION_CONTRACT 保留严格 10 条。新 body/config/ACL/hash 先独立精确验证，只有已验证的 revision overlay 才替换为原冻结 definition 交原 base validator；未放宽旧 validator/ignore。
- readiness 单行仍 `{ready:true,migrations:[精确13版本],rpcCount:78}`。包括两条 probe 账，不忽略任何额外版本。主控 production 已显式改用 linear facade/13 合同/78，并在管理员 configure 前拒绝旧 9/10/12 状态。
- `business-bus.callRuntime(name,args,{envelope?,signal?})` 只为固定新增两名扩大 allowlist。可选 signal 严格为 AbortSignal；与原请求 scope signal 合并，不覆盖外层取消。已取消后不发新写。p_request 仍唯一 template_write 三参，其余 compact 两参不变。
- `tests/support/cloudbase-pg-runtime-harness.mjs` 增 `includeLinear:true`，顺序应用 10 + probe create + cleanup + 本候选；原 9/10 选项保留。

## 窗口语义

selected/owner 完整商品按一次去重后的 ID 小窗（128）请求，只带该窗 IDs。category/limit 提前绑定，有类型 text[] 只展开一次；每窗 local topN，结果包装 `{key:[createdAt,id],value:原DTO}` 后按原时间/字节 ID 做全局合并取 global topN。不直接拼窗，重复/无效 IDs、同时间、交错时间、0/null、大 limit、21000+ 内容 selector 均有回归。owner 完整源不套 publication cap，最后再核 owner templateVersion。

普通 product_ids 的可选 filter.productIds 同样一次 text[] 展开与 MATERIALIZED ID join，区分 null（全部）和 []（空），其余短标量只提一次。没有按行复制大 selector/filter。

public manifest 窄构造，不再 SELECT * 取 canonical/private 大行再 snapshot 连续减数组；完整 public products（128）/assets（8192）按固定 revision 的独立 ordinal 窗提取，只遍历本窗，窗内必要时继续页。每页重新验证 active/current revision，合并核连续 ordinal/总数/唯一 ID/完整原 DTO。商品/模块详情只返回目标项。合成 source 的合法 ASCII ID 与最坏六字节 JSON 转义包络证明在新测试中，实际 SQL 始终另核 4MiB 硬界。旧 inline revision 读取仍可能逐 RPC 解 TOAST 整列，其真实最大成本尚待 Native。

## 已执行验证

1. 原 runtime SQL/query/publication/第 10 容量 + 新 14 项 + 正式 production factory 合跑：**50/50 pass**，约 94.28s。原断言与旧测试文件未变。
2. 收口新增 sync 无 active/损坏 source、legacy active-earliest/full v2 conflict、完整取消及构造失败配置检查后，新 linear 16 项 + production factory 5 项：**21/21 pass**，约 33.32s，记录 `linear-final-selftest.log`。
3. 两项 production-bus（compact actor/cancellation、range）与 8 项原 business-runtime 初次补跑：9 pass，唯一原 isolated HTTP bridge 的真实回环 fetch 报 `connect EACCES 127.0.0.1:47360`，未到业务断言。按主控明确要求，仅该原失败测试通过 `require_escalated` 在同一受控随机临时回环端口重跑：**1/1 pass，exit0，约2.17s**；没有修改/跳过原断言。未触真实 SQLite/外网/微信/发送，测试后服务关闭。见 `linear-loopback-recheck.json`。
4. 两场景 × 三问卷模式 × 三选择配置，原 Node identity 与新 SQL 逐字节相等，窄 detail/list 原 DTO 深相等；包含控制字符、引号、反斜线、astral/U+2028/U+2029、title 空值、QR-only 先 cap 后剔除、qualification 原 ID 规则、大 cap。
5. 新 PGlite 1000 满字段有效商品、10520 独立资产：save/refresh/get/list/prepare 无完整 owner_products RPC；之后完整 owner source→原 Node canonical→新 commit→原 CHECK 落盘→完整 public/目标商品详情同内容。没有把这项中样当 20k native max。
6. 同 intent/首次回执、丢响应、新会话/进程重建、来源变动/封存/到期、sync 多指针晚失败回滚、构造期间注入 source/owner/abort 变化后的锁后栅栏、整体并发 2、队列取消均执行。离线注入证明门禁路径，不替代真实多连接全局锁竞争。

主要命令：

```powershell
node --test --test-concurrency=1 tests/server/cloudbase-pg-runtime-sql.test.mjs tests/server/cloudbase-pg-runtime-query.test.mjs tests/server/cloudbase-pg-runtime-publication.test.mjs tests/server/cloudbase-pg-runtime-capacity.test.mjs tests/server/cloudbase-pg-runtime-linear.test.mjs tests/server/cloudbase-pg-production-factory.test.mjs
node --test --test-concurrency=1 tests/server/cloudbase-pg-runtime-linear.test.mjs tests/server/cloudbase-pg-production-factory.test.mjs
node --test --test-concurrency=1 tests/server/cloudbase-pg-production-bus.test.mjs tests/server/cloudbase-pg-business-runtime.test.mjs
node --test --test-name-pattern="isolated HTTP bridge" tests/server/cloudbase-pg-business-runtime.test.mjs
```

## 仍需独立门禁与回滚

主控/独立角色继续：DDL 及十个函数 overlay 精确审查；真实 1000 Data API 接线；原 20000 满字段/181520 媒体 max 的 identity/SHA/parse/完整 CHECK/TOAST/legacy/v2 分段及 prepare/commit 真实 HTTP；每个读回阶段与最终 JSON 序列化/传输 <55s；真实并发 owner 写的取锁等待与持锁耗时、普通写原约 8s 预算，abort/到期抢先、双 publish、同 intent、sync 晚失败；完整 53 原测试/媒体/GC/默认 SQLite 回归。候选函数 35s hoist 能力和最大持锁余量均不能从小样推断。

失败继续 fail-closed，不自动退旧巨包查询，不调 role/global、不降容量、不放宽原 CHECK/断言、不存大包到 operation_requests。需要回退时由主控新前向迁移恢复旧同签名定义与严格上一合同，保留所有 13 迁移账及已成功业务行；不能编辑/删除已应用历史。
