# B4 身份切片独立代码审查

## 结论

**代码审查通过。当前冻结差异无未关闭的 P0、P1、P2 问题。** 审查期间确认并推动关闭 P2 一项：正常请求排队跨过会话到期后仍可提交写入；修正已通过同一独立复现及新增回归。

本结论覆盖 B4 代码、契约及离线执行证据。独立全量回归、真实云迁移/并发/回滚/精确清场、正式运行时启用分别按本轮交付门槛办理。

## 角色与审查版本

- 角色：独立审查者，未参与本轮分析、裁决或正式实现。仅写本报告与自己的内存 probe，未改正式业务或测试文件。
- 根目录：`D:/AI-Workspace/Projects/服装平台`；分支：`chore/cloudbase-pg-foundation`；基线：`7d3027dc08d207c7ba01aeb25bf7f7cb262e4b97`。
- 冻结清单：`.tmp/step8b4-identity-20261130/candidate.json`，创建于 `2026-11-30T11:49:48.936Z`。独立重新读取并 SHA256 核对全部 **156 文件，0 个不一致**；下方完整记录本轮 17 个实现/测试文件。
- 输入：根/项目 AGENTS、项目索引与项目记忆、软件开发技能及 reviewer/review-rules、任务说明与最终裁决、SQLite 调用方、当前差异和新增测试。

## 需求与工程核对

- 19 个 public RPC、23 个 private helper（含修正后新增 fresh_context），使用原 21 业务表。所有函数先 service guard，SECURITY INVOKER、固定 search_path 与显式最小 EXECUTE ACL。读 STABLE；12 个写 RPC 在任何业务表访问前持有 `8042026113001` 事务锁，并在锁后校正当前逻辑时间。
- 增量 catalog 只剥离精确允许新增 helper 签名，继续调用原 foundation 验证器；校验新旧函数完整规范定义 hash、未知私有函数/重载、public 精确签名、ACL、首句 guard 及写锁/锁后 freshness。原 201 tuple、原 2 helper、已应用基础 SQL 和既有测试断言未放宽。
- 显式 fixture 提供全部 66 方法，其中15项已接通、51项逐名受控503。dev 身份方法及无 appId 分支、平台媒体命令明确未实现。正式 `createStore/createAdminAuth` 的 cloudbase-pg 仍在加载 provider 前拒启；其文件字节不变，未引入 SQLite 回退或私密配置自动加载。
- Node 复用同一 AdminAuthError、UiConfigError 及原商户错误语义；管理员 KDF 参数、epoch CAS、KDF 中轮换复核、Origin/Cookie/重复 Cookie、每进程 Map 限流及最多2个并行 KDF 均有对应实际执行。关闭等待已接纳任务，client只关一次，admin关闭/传输错误受控映射。
- 严格 context/args/request 与 SQL SHA256 复核，actor 由会话摘要及可信上下文确定；operation scope 由 SQL 导出。持久结果无原 token/开通码/密码/校验器/canonicalText。重放重新鉴当前 session/epoch、商户状态、签发/核销后态，撤销/停用不被缓存绕过。
- 同码异身份保持1成功、其余400；同身份异码保持1成功、其余409且败方码未用。绑定、核销、审计、幂等与全局会话清理失败均在同一事务回滚。审计按ID倒序显示20、保留500；平台联系方式替换保存、空保存不回退、公开投影及真实运营统计符合裁决。
- 云脚本使用独立合成清单并在 finally 等待活动结束，生成有界精确清理；无 TRUNCATE/CASCADE、故障 RPC/trigger/GUC 后门。两次晚失败通过真实 RPC 后的 DO 子事务固定错误触发并严格检查回滚。

## 已关闭问题

| 编号 | 问题与影响 | 优先级 | 复现证据 | 修正与复审 |
| --- | --- | --- | --- | --- |
| R1 | SQL 取得写锁后仍以 Node dispatch 时的 nowMs 检查时限，正常排队跨过会话过期后仍可写。 | P2 | 真实 Date.now + 原 client/adapter + 实际 PGlite：管理员 TTL=100ms，正常 merchant_create 排队250ms后仍成功，SQL观测 merchant_count=1且admin_expired=true；owner TTL=50ms会话创建排队200ms后仍签发过期会话。 | Node 每次 invoke 发送独立真实 clockSampleMs；读以 statement_timestamp 累计耗时；写在全局锁后用 VOLATILE fresh_context/clock_timestamp 校正逻辑时间。独立四组复验均过，R1关闭。 |

修正位置：`src/server/storage/cloudbase-pg/identity-adapter.mjs:179`、`cloudbase/migrations/20261130113000_card_identity.sql:220` 及12个写 RPC 的锁后 fresh_context 调用。逻辑 now 与真实墙钟分离，保留注入逻辑时间和原 request canonical/hash；新 helper 已加入精确 catalog 与 ACL 合同。

## 实际执行的独立检查

### 排队与到期边界

独立脚本：`.tmp/step8b4-identity-20261130/reviewer-queue-probe.mjs`。全部使用真实 Date.now，先在 PGlite 事务中取得实际 advisory 锁并占用单后端队列，再发出正常适配器请求，250ms后释放。未删锁、未模拟 SQL。结果：

| 场景 | 结果 | 落库观察 |
| --- | --- | --- |
| TTL50ms owner会话创建排队250ms | MerchantStoreError / merchant_session_required / 401 | session数量0 |
| TTL100ms admin授权建档排队250ms | 同一AdminAuthError / admin_session_required / 401 | merchant数量0 |
| TTL100ms owner核销排队250ms | MerchantStoreError / merchant_session_required / 401 | binding数量0、usedInvite数量0 |
| TTL100ms owner读取排队250ms | 返回null | 未产生写入 |

该证据为真实 PGlite 单后端事务排队；真实云多连接的锁等待与并发结果由主控云验证记录。

### Catalog 严格性

独立从实际内存 PG 读取完整 catalog：基线通过；25个私有函数包含原2个和新增23个，另19个public函数。独立变异未知私有 helper、public重载、PUBLIC EXECUTE ACL、新public函数体、旧业务错误函数体、旧service guard函数体，6项全部被拒绝。另实测合法1970年前ISO到期时间可保存，早期负毫秒疑点未成立。

### 新增离线测试

执行：`node --test --test-concurrency=1 tests/server/cloudbase-pg-admin-core.test.mjs tests/server/cloudbase-pg-identity-adapter.test.mjs tests/server/cloudbase-pg-identity-sql.test.mjs tests/server/cloudbase-pg-identity-integration.test.mjs`。

结果：**37项通过，0失败，0取消，0跳过，31284.1508ms**。包括纯规则、全部能力、上下文隔离、错误白名单/构造器、关闭、epoch/KDF轮换、锁后时间、所有实际SQL函数低角色guard与ACL、迁移末尾DDL故障全回滚、稀疏UI/负毫秒、当前权限重放、审计500/20及实际统计。

共享云场景在本次独立内存运行中完成10组；真实 RPC 的建档与核销两次晚失败 DO 均全回滚；精确清理后21业务表逐表0，应用迁移账保留2条。

## 验证边界与后续门槛

- 本角色未读取 `.private`，未执行云写入，未打开真实 SQLite、既有服务、浏览器或桌面；未推送、合并或修改正式文件。
- 本角色执行了上述37项新增离线测试和独立探针。原有264项及最终全量结果以独立测试角色报告为准。
- 本角色未执行目标云迁移或真实HTTP并发/回滚/清场。真实云目录完整性、迁移账与逐表归零须由主控后续证据证明。
- 有效低权限云JWT仍未提供时，保持“未live验证”；缺失/错误Key的401及内存角色检查不替代该项。
- 本片全部逻辑冻结，原运行时拒启门槛保持。若云验证导致任何实现/测试变化，需对变化和受影响证据复审。

## 本轮17文件完整SHA256

以下映射的JSON序列（按表内顺序、无额外空白）SHA256为 `b350fece72576199d5127208406026b1d66b9b4fdc9ed9d205f026f489aa4f35`。

| 文件 | SHA256 |
| --- | --- |
| cloudbase/migrations/20261130113000_card_identity.sql | 99391673e0466017aa07d9b42ab5d5e9f21e2eda5aad0256bf0b570ffc0fe0c6 |
| cloudbase/verify/identity.sql | 4d937da2130703cd941f98c705448c0ffeccde7e3699308f85887eeb46e15711 |
| src/server/local-admin-auth.mjs | 5aabf0ddbe6b0ed57005997fbb0fe9893d676894b9a99d4e7f380af016dee2f2 |
| src/server/storage/cloudbase-pg/client.mjs | 9da87714a06a138fcd786243a6981674a00c4b9501ffa0712f4e1253acf3bd5b |
| src/server/storage/cloudbase-pg/identity-adapter.mjs | 1723e9d83a719ca893ce5a771872cd47e94eb31f2c2a38f61b87ee685702a0a4 |
| src/server/storage/cloudbase-pg/identity-errors.mjs | 95c17a29030afeeb1857412005a53c6d40a4230ff7f83a11f5859da475382966 |
| src/server/storage/cloudbase-pg/identity-registry.mjs | f06044a20369518329bb760f78d17fd8b63589a04cfb6948949b99e6325cacb1 |
| src/server/storage/cloudbase-pg/identity-schema-contract.mjs | d062ae058e6bab372b4d44afe45db4ef8cc0bb2b1e8f865d84c8a4a16ef9518b |
| src/server/storage/domain/admin-auth.mjs | 23fc7b5675688f47c0dff45d43ab69321f895c03d840c4d764778a0788fd1d64 |
| src/server/storage/domain/platform-contact.mjs | 953b91daee65137a44f24a4accdbc556aa958a8108021097af68b9650b834f61 |
| tests/cloud/cloudbase-pg-identity.mjs | 223ae9c096db199dccfbb2eb4d68faba8651b399ca06064c5b7593f884b7e94a |
| tests/cloud/cloudbase-pg-identity-proof.mjs | 4041eba89573b73bdff4ee604ca35c3868534661163e4da4e7bdbc2d0edacd07 |
| tests/server/cloudbase-pg-admin-core.test.mjs | a92c8a35d5c6327f5395655ea9539024c5b3bad49ca893f336da47c4d110a6a0 |
| tests/server/cloudbase-pg-identity-adapter.test.mjs | a48ce61816812991318719478c07d211f2537f19044d51b3cd26fd8a916d3cd3 |
| tests/server/cloudbase-pg-identity-sql.test.mjs | c806521696c2dbc78dd5d0ffa569da107674d50280eab16ba6815f81621c2e40 |
| tests/server/cloudbase-pg-identity-integration.test.mjs | fb81dd7a60a390bfb83c43405ee86905a17dc5a2fba1dc7434627aca87659389 |
| tests/support/cloudbase-pg-identity-harness.mjs | b451f94434be31e375196fcdbd3e68ae7a808da91d77917519ebe96b0ae9286c |

## 提交前格式增量复审

**格式增量通过，原代码审查结论保持；无新增阻断。** 本节明确更新上表该单文件的最终交付 SHA；上表和 aggregate 保留冻结审查时的历史映射。

| 检查 | 独立实际观察 | 结论 |
| --- | --- | --- |
| admin-auth.mjs EOF | 对当前精确路径 `src/server/storage/domain/admin-auth.mjs` 读取原始 Buffer，补回且仅补回一个 LF 后 SHA256 为原审查值 `23fc7b5675688f47c0dff45d43ab69321f895c03d840c4d764778a0788fd1d64`；当前仍保留一个结尾 LF。当前文件 SHA256 为 `93e6b894047d7434f46d30515256696a40a3a90ee22345be5054f84b27db709f`，与 format-only-delta.json、公开 source-manifest 的增量记录完全一致。 | 严格证明只删除一个多余末尾 LF，无行为代码差异。 |
| test-files.txt 换行 | 公开 `tests/evidence/step8b4-identity-20261130/test-files.txt` 与原 `.tmp/step8b4-identity-20261130/test-files.txt` 仅执行 CRLF→LF 的 Buffer 完全一致；46条路径保持。原 SHA `037faacf99961a4834b7c98e069b2f84f8028f0b423cb34b07175a6fce305887`，当前 SHA `05d72e735ee272445ae36ce1cf76511a30a0e17f57bc857982c2118b263ad4ed`。 | 仅文本清单换行变化，不涉及测试或断言修改。 |
| 已部署 SQL 不可变 | 当前 migration SHA256 仍为 `99391673e0466017aa07d9b42ab5d5e9f21e2eda5aad0256bf0b570ffc0fe0c6`，与本报告审查值完全相同。 | 保留既有12行空白行末空格，不改写已部署迁移。 |
| 有限检查 | `node --check src/server/storage/domain/admin-auth.mjs` 退出0；排除上述不可变SQL后，暂存与未暂存的 `git diff --check` 均退出0。 | 通过；纯格式增量无需重跑全量。 |

本次仅核对与追加审查报告，未改源码、读私密文件或操作云端。
