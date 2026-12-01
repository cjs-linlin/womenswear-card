# CloudBase PostgreSQL 基础层与身份切片

8C / 8D-1 已采用严格私有 `card-business-private` 桶和版本化 runtime RPC，维持 21 业务表及不可变历史迁移。当前精确目录为 20 条迁移、79 个公共 RPC、111 个私有函数；正式 PG 组合已开放，SQLite 仍为默认。核心云测 6 组通过，结束后 21 表及全部存储对象归零。用户已确认将极限完整读取保留为同区域部署前门禁，尚未部署 CloudRun。最新证据与剩余边界见[私有运行时验收](../docs/cloudbase-private-runtime-verification.md)。下文是各历史阶段记录，不能用旧阶段数量核验当前增量目录。

最新增量为 `20261130113000_card_identity.sql`：在原21业务表上新增19个public RPC及23个private helper，已在目标SHARED完成版本部署、完整结构合同、真实HTTP身份/admin/商户/开通码/平台联系验证及两组真实RPC晚失败回滚。全部合成测试行已按精确清单清理，21表逐表0行、双迁移账各2条；清场前后完整catalog相同，无故障对象。见[实现与实测记录](../docs/cloudbase-pg-identity-verification.md)和[交付](../tests/evidence/step8b4-identity-20261130/delivery.md)。

本片只通过显式fixture接通15/66命令，其他51命令明确503，正式cloudbase-pg工厂继续拒启。所有12个写RPC使用同一事务锁并在取得锁后校正时钟，再检查持久会话/epoch/归属/到期及幂等；并发同码输方保持原invalid_invite/400，同身份再绑定409。新增admin错误使用独立有限tuple并恢复原AdminAuthError，原201项及基础SQL不变。管理员限流仍为原每进程Map；未取得有效低权限云JWT，不把缺/错Key401冒称低权限函数验收。

## 8B-3 基础层（冻结基线）

当前版本为 `migrations/20261130093226_card_foundation.sql`，迁移名 `card_foundation`，结构合同版本 1。范围是 `card_app` 19 张应用表、`card_admin` 2 张应用表，加 `card_meta.schema_migrations` 1 张独立元数据表。只有两个私有 helper，没有 public 业务 RPC。云业务 store 仍拒绝启用；建表不代表业务迁移、写幂等、媒体或通知已接通。

本迁移以已确认的 [V1 方案](../docs/cloudbase-pg-plan.md)及本轮裁决为输入。真实 SQLite、历史资料和现有服务不由本目录脚本读取或更改。旧 [001-card-stage.sql](../src/server/cloud/001-card-stage.sql) 是废弃的隔离原型，禁止用作当前 SHARED 环境部署脚本。

所有 schema、表、索引、两个 helper、ACL 和元数据插入位于同一个 `DO` 中。迁移先检查三个 schema 是否占用，任何碰撞均报 `CARD_FOUNDATION_OBJECT_COLLISION`，不覆盖、不吞差异。迁移无外部事务控制语句、无自动清理、无级联删除。

应用表和元数据表共 22 张均启用 RLS，没有匿名 policy。运行角色仅获得两个应用 schema 的 USAGE、21 表的 SELECT/INSERT/UPDATE/DELETE、两个 identity 序列的 USAGE 和两个 helper 的 EXECUTE；元数据 schema 不授运行权限。helper 为 SECURITY INVOKER，固定 `search_path=pg_catalog,pg_temp`，首先通过 `auth.role()` 严格核对 service_role。RLS 不限制平台已确认的 BYPASSRLS 角色，模拟角色测试也不等于有效低权限云 JWT 验收。

权限采用“当前对象显式授权，后续迁移逐次处理”。本迁移不执行 ALTER DEFAULT PRIVILEGES；schema 级默认 REVOKE 无法撤回 PostgreSQL 全局默认的函数 PUBLIC EXECUTE，全局默认权限变更又会影响当前创建者的其他 schema（见[PG17官方说明](https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html)）。两个当前 helper 已显式撤销不应有的 EXECUTE。未来每个迁移都必须在创建对象的同一原子迁移内，按对象/函数签名显式 REVOKE 与最小 GRANT，再核验有效 ACL、schema USAGE、RLS 和 guard；一次 ON ALL 处理不会覆盖将来创建的对象。更换对象创建角色也需重新核查。

JSON 约束保留 SQL NULL 与 JSON null 的区别。未保存的 contact/questionnaire/ui_config/platform_contact 允许 SQL NULL；非 NULL 必须是 object。问卷快照和管理员 session_policy 是 array。媒体 objects 必须是 object 且 main 为 object，存在 poster 时也必须为 object。对象内 bucket/objectKey/contentType/bytes/sha256 的完整值、对象真实性、主列一致性和 ready 状态留给后续 finalize，不在本轮声称已验证。

旧 fingerprint 保留原值，包括与补齐后 canonical 不同的旧 v2 值。canonical_text 必须与完整四元组 JSON 内容相等，canonical_fingerprint 是普通 NOT NULL 列并核对 UTF-8 字节 SHA256；其索引非唯一。两份相同内容的旧 revision/链接可以共存。lead 分别引用访客与卡、卡的账号模板归属、publication 的账号模板归属，不绑定分享表当前 revision。outbox/attempts 保留旧 binding，不引用当前 notification_settings。

## 错误协议

`card_app.assert_service_role()` 无 service_role claim（包括 NULL）固定报 `42501 / CARD_ROLE_REQUIRED`。`card_app.raise_business_error(code,messageKey)` 先 guard，再严格查本地冻结清单的 201 个 tuple；未知或 NULL 参数固定报 `22023 / CARD_ERROR_PROTOCOL_INVALID`，不带输入、DETAIL 或 HINT。合法项报 `PT<status>`，MESSAGE 是 `CARD_ERROR_V1:` 加仅含 code/messageKey 的 JSON。

SQL 镜像来自 [error-protocol.mjs](../src/server/storage/cloudbase-pg/error-protocol.mjs)，客户端使用同一静态中文文案。用户题目 title 形成的动态三类错误没有泛化为远端能力。每个 tuple 通过真实 PGlite helper 异常，再按目标实测 `DATABASE_PT...` 包装及原始 `PT...` 形式交给真实解码器；最终客户端链路由基础层测试覆盖。这不代表 helper 已经通过 live HTTP 逐状态回放；本步没有公开测试 RPC。

## 执行与未知结果

先固定本地 UTF-8/LF 文件与全文 SHA256，再完成同文件 PGlite、独立审查、独立测试和工具 plan/dryRun。只有主控通过 CloudBase `applyMigration` 使用精确目标、版本、名称及同一 SQL 文件执行，不使用普通 execute 绕过迁移记录。部署前只读确认目标为已授权的 SHARED 实例、三个 schema/对象/版本无碰撞、无应用数据，并核对系统基线。平台系统表不计入应用表，也不读取其内容。

异步任务返回 taskId 后须跟踪到终态；applied 状态、平台远端 SQL、元数据记录和实际 catalog 四者一致才算迁移完成。网络超时或结果未知时，先查询 task/list/detail 和 catalog，不重发、换版本或 repair。只有明确失败、无历史落账且无对象残留后才能重新准备候选；成功后有差异则停查，不能自动删表。

本环境回读约束：2026-11-30 实际 migrationDetail 的 Query 恰好省略了本地文件最后1个 LF，其他字节完全相同。本地32639字节 SHA256 为 `e734375e771a7c35abe4da46a9b85fc4bf99cd93a349adf55400214ff4edb580`，回读32638字节 SHA256 为 `81b2122c43744dd498dbb8fe4e30a8f6ae7fa5fde7633c177acdb5df0edad4b7`。核验只接受逐字节相同或这一处单个末尾LF省略；不使用一般trim/忽略空白放过其他变化，不修改已应用SQL文件。再次只读plan返回 `applied / version_matched`、无Conflicts，但Checksum为空，不能声称平台提供了checksum_matched证据。独立保存本地/回读两种哈希，并结合完整catalog比较。

全文 checksum 留在外部 evidence/manifest，不写入 SQL 自身造成自指。`card_meta.schema_migrations` 本版本应只有一行：version `20261130093226`、name `card_foundation`、schema_contract_version 1、application_table_count 21。CloudBase 迁移历史单独保留实际执行状态和 SQL。

## 只读核验

[verify/foundation.sql](verify/foundation.sql) 是一条 SELECT catalog 查询，可原样交给 PGlite 或主控 `queryPgDatabase`。它直接使用 pg_catalog，返回全部列、默认/生成/identity/排序规则、PK/UNIQUE/CHECK/FK、索引列序/方向/谓词/operator class、RLS/policy/trigger、schema/table/sequence/function ACL、完整 helper 定义和 schema 级 default ACL，不依赖可能漏列的 information_schema。

[schema-contract.mjs](../src/server/storage/cloudbase-pg/schema-contract.mjs) 无 I/O、配置或网络副作用，导出相同 `FOUNDATION_CATALOG_SQL`、明确列/FK/索引的独立 `FOUNDATION_TABLE_CONTRACT`、`validateFoundationCatalog(catalog)` 及 `normalizeFoundationCatalog(catalog)`。规范化去除 owner ACL 与 PG18 才有的独立 NOT NULL constraint 表现，逐列 attnotnull 仍严格比较；PG17/18 的 CHECK/FK、索引和文本字节不被放宽。表达式按保留优先级的有限语法树规范化；原始定义完整保留于查询证据。

对本地和云端返回的 catalog 都先验证 `validateFoundationCatalog(catalog)` 为 `[]`，再比较同一函数规范化的完整结果。不要仅按 22 张表或约束个数宣称匹配。系统 schema/public 函数清单还需主控在部署前后独立对照。

另有两个固定只读查询导出：

- `FOUNDATION_COUNTS_SQL`：显式列举全部 21 张应用表的 UNION ALL COUNT，预期每表 `row_count='0'`；不执行 helper，也不读取系统表内容。
- `FOUNDATION_LEDGER_SQL`：读取元数据的 version/name/applied_at/contract/count，预期恰一条本版本记录。

读取模块中的这些 SQL 不会建立数据库连接。实际云核验只执行 SELECT，不插入合成业务行、不调用异常 helper。

## 离线验证

使用 Node.js 和 `@electric-sql/pglite@0.5.17`（本机内核 PostgreSQL 18.7）。关键基础测试不允许因缺依赖而静默跳过：

```powershell
$env:CARD_PGLITE_MODULE = 'D:/AI-Workspace/Projects/服装平台/.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js'
node --test tests/server/cloudbase-pg-foundation.test.mjs
```

仅测试 harness 创建模拟 roles/auth.role；正式迁移不创建角色、不改 auth 或角色属性。测试覆盖精确 catalog 及漂移、跨账号/模板复合外键、JSON/NULL、旧指纹/链接/历史 lead、换 binding、RLS/最小权限、真实 tuple 异常、测试内合成原子去重，以及重复碰撞和末尾故障全回滚。合成去重函数只存在内存测试，不属于生产写幂等实现。

## 8B-5/B-6 业务增量

已依序应用 `20261130120000_card_business_shared`、`20261130121000_card_content`、`20261130122000_card_cards`、`20261130123000_card_engagement`、`20261130124000_card_media_interfaces`。历史两版不改写；当前21应用表不新增，平台/应用迁移账各7条。`verify/business.sql`与`business-schema-contract.mjs`精确覆盖63公共RPC、82私有函数和唯一配置版本触发器，再调用原校验器核原结构；不得拿早期仅基础层校验直接判定包含业务增量的目录。

仅 `createCloudbasePgBusinessFixture` 显式测试入口可用，正式PG工厂继续拒启。媒体对象只用MemoryBlob，真实桶为0；合成云验收后21表已逐表归零，结构/账本保留。完整结果与大内容传输/8C开放门槛见[业务验收](../docs/cloudbase-pg-business-verification.md)。手动云脚本在`tests/cloud/cloudbase-pg-business*.mjs`，不属于自动离线测试，运行必须保留manifest并在finally精确清场；不得盲重跑或TRUNCATE。
