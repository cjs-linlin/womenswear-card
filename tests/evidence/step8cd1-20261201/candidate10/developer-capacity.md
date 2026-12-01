# 开发 P：容量补修第 10 迁移交接

## 冻结与范围

- 当前候选 freeze271。P 已按主控要求停止修改 source/SQL/test，仅继续执行检查与记录。
- 新迁移：`cloudbase/migrations/20261201093000_card_runtime_capacity.sql`。
- SHA256：`56c3fd083909d92bbffa5e29f6d367c8288b931d8372dc3d7dc7d77a4013f1ca`。
- 已落云第 8/9 迁移保持原字节：P `07a0b87facd1c39787ffd9e118bbe95091e66119e934728171a79013ff3c6a31`，M `b9d5972a4fd9815136c40488c7cdf70e6dc6646a3c8e59eaea95ebe34dc97d61`。更早 7 迁移与旧 v1 函数没有修改。
- 不增业务表、字段、RPC 或调用参数；当前目录仍 76 public、106 private、21 业务表，仅 ledger 增为 10。
- P 未读 `.private`、真实 SQLite、真实资料，未做云写入、发送或 Git commit/push/merge；全部诊断是新进程纯内存 PGlite 与合成数据。

## 原始错误与模拟器边界

绕过分页和 masked HTTP 的 fresh PGlite，直接运行正式 `capacitySeedSql` 的 20,000 满字段有效商品、181,520 独立媒体 metadata，并 ANALYZE：

1. 原 `cards_v2_snapshot`：SQLSTATE **53200 / out of memory**；`Failed on request of size 268435456 in memory context "ExprContext"`；RSS 约 3.39 GiB。未到 canonical/revision，不能误记为 55 秒 timeout。
2. 拆分聚合后可得到 20,000 products 和 181,520 assets，再接成完整 snapshot。原 canonical 随后在整 JSONB 数组物化时报 53200，申请 218,819,043 字节于 `SPI Exec`。
3. 临时按 key/ordinal 与固定四元组路径序列化后，完整 canonical 输出 **212,998,164 UTF8 字节**，digest `v2:4b1846af73696e68151b7346fe53fc18a9951539ae4d1b917e5bf7568af5bc66`；早期非 C 叶子优化原型约 41–46 秒（PGlite，不是 native）。
4. 原 `cards_v1_revision` INSERT 仍可能在 WASM 约 4 GiB 地址空间内报 53200，位置 `CachedPlan`/`ExprContext`。`force_generic_plan` 避免 CachedPlan 巨大参数复制，但不应被描述为已消除模拟器所有内存限制。

保留 `.tmp/step8cd1-20261201/publication-commit-{diagnostic,parts-diagnostic,stream-diagnostic,generic-diagnostic}.jsonl` 的原始 SQL code/message/phase/RSS。每步有父进程 watchdog，工具等待始终 ≤10 秒；只诊断 SQL 计算，未重跑 1,000 次来源分页。

主控另有真实 native 旧候选 `DATABASE_57014` 约 8.19 秒取消、recover 仍 prepared 的证据。它与上述 WASM 53200 不同；P 不宣称新 10 已通过 native 8 秒或 CloudRun 60 秒门槛。

## 第 10 迁移实现

精确覆盖 6 个已有同签名函数；`SECURITY INVOKER`、首检 service role、原写锁/锁后刷新、ACL 和返回 DTO 保持。函数级 `plan_cache_mode=force_generic_plan` 自动随返回或异常恢复，不修改旧函数或全局数据库设置。

- `cards_v2_snapshot`：三个独立 SPI 语句分别聚合 products、assets 和小根资料；资产来源使用筛选后的商品键/媒体数组，避免为取 asset 再物化完整商品 JSON。逐步 `jsonb_set` 合并后释放大变量，减少同一 ExprContext 的并存副本。类别顺序/cap/QR-only 过滤、模块资格规则、首次资产次序、private contact/questions/cardName 保持。
- `runtime_v1_canonical_value`：按 ordinal/key 事件流聚合，避免全大数组 `jsonb_array_elements`/全值 `jsonb_each`。字符串使用经逐字节测试的 PostgreSQL C `to_json(text)`，parent 直接处理 string/bool/null，避免约百万次叶子递归；数字继续安全整数验证和 bigint 十进制输出。固定 ASCII key 域仍严格拒绝域外键。
- `cards_v2_canonical`：按冻结 snapshot 的 ASCII key 顺序与四元组路径聚合一次；不把整个 snapshot 再包成巨大 JSONB 四元组；不使用整体 `jsonb::text` 充当 canonical。384 MiB 有限 canonical 预算不变。
- `runtime_v1_rows`：候选行上限 16,384，公开 immutable 数组沿 ordinal 窗口读取；大商品仍是惰性 refcursor，达到字节上限立即停。
- `card_runtime_v1_query`：完整 SQL page **≤4 MiB**，每 row 只取一次 text/UTF8 字节数；每 32 行一个小 text batch，最后一次 flatten 为 JSONB。实际 meta 与当前末 cursor 独立计字节，包含分隔符，最后再核完整响应；不逐行复制整个累计 JSONB。readiness 精确检查 10 条 ledger 和新函数配置，public 仍 76。
- `card_cards_v2_commit`：业务正文保持，只加函数级 generic plan，覆盖原 `cards_v1_revision` 调用，旧 revision 逻辑/定义继续原样使用。

Node 新 query descriptor 为 **8 MiB 接收**、4 MiB page、16,384 candidate，request 仍 8 MiB。原业务容量、选择上限、模板 cap、DTO、指纹、幂等与恢复协议没有收窄。

## 目录与正式接线

`runtime-schema-contract.mjs` 导出：

- `RUNTIME_CAPACITY_VERSION='20261201093000'`、`RUNTIME_CAPACITY_NAME='card_runtime_capacity'`。
- `RUNTIME_MIGRATION_CONTRACT`：精确 10 条最终合同。
- `RUNTIME_BASE_MIGRATION_CONTRACT`：精确旧 9 合同，仅旧夹具/兼容验证用。
- `RUNTIME_CAPACITY_FUNCTION_NAMES` 与实际 PostgreSQL 冻结的 6 个 `RUNTIME_CAPACITY_DEFINITION_HASHES`。

validator 根据精确 ledger 决定 base 或 overlay；逐个验证函数正文 SHA/配置/ACL/角色/锁，不能混用旧正文与新 marker。未知版本/函数/重载仍失败。验证完整增量后才交原 7 迁移 business validator。

`createRuntimeDatabase/createRuntimeHarness({includeCapacity:true})` 应用第 10 条；旧夹具默认保持其既有版本。主控已把正式 production harness 与 production-runtime 接到**只接受精确 10**的 readiness，旧 9 在 administrator initialization 前拒启；registry 的 9 行支持只用于旧 fixture。

## 自检结果

1. 新 `tests/server/cloudbase-pg-runtime-capacity.test.mjs` **4/4 pass，12879.2671 ms**。
   - 精确 9/10 catalog、6 overlay SHA/配置、未知/漂移拒绝、旧 revision 未变。
   - 45 类标量/控制字符/emoji/PUA/U+2028/29、安全整数；2 scene×3 questionnaire mode，与原 Node canonical 逐字节相同。
   - 20,001 terms 的 16,384+3,617 两页，顺序/无重复/完整/readiness10。
   - **1,000 有效满字段商品、10,520 资产 metadata**：正式 store 保存→来源分页→原 Node canonical/SHA→prepare/commit→未改旧 revision 持久→公开完整页→原结果重放。实际页 >1 MiB 且 ≤4 MiB，事务后 GUC 仍 auto。
2. freeze271 组合命令：

   `node --test --test-concurrency=1 tests/server/cloudbase-pg-runtime-sql.test.mjs tests/server/cloudbase-pg-runtime-query.test.mjs tests/server/cloudbase-pg-runtime-publication.test.mjs tests/server/cloudbase-pg-runtime-capacity.test.mjs tests/server/cloudbase-pg-production-factory.test.mjs`

   **35/35 pass，0 fail，0 skip，80774.1202 ms**。包括原 P 27、新容量4、正式 factory4。原业务断言未放宽；唯一旧技术预算断言经主控明确授权由 query 接收2 MiB更新为8 MiB。

## 剩余硬门槛

- 独立审查/独立全量由主控执行，本报告不是独立结论。
- 主控 fresh native client 对 >1 MiB/4 MiB 完整单包、全 20k/181520 的 save/refresh/selected/prepare/commit/public、每 RPC 与每 logical method 时限/内存、失败状态和精确清场验收。
- 旧 native prepare 约225 RPC/160.55秒说明单 RPC 55秒不能证明整方法满足 CloudRun60秒；4 MiB减少往返仍须实际验证。未通过前不能宣称已可部署，不能用本机15分钟或内部1小时读取预算代替验收。
- 若 native 新 10 仍被固定 SQL 8秒取消或整请求超55秒，保持 PG 上线阻断，返回证据再决定修复；不降字段、条数、资产或使用虚假 SHA。
