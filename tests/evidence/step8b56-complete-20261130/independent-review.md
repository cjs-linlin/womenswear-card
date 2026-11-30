# 8B-5/B-6 独立代码审查与增量复审

- 角色：独立审查 `/root/b56_review`，未参与业务实现、未读取私有凭据或真实 SQLite、未云写。
- 基线：`6a15b75e4b1addef2068937f64b812496d99fc04`；当前分支 `chore/cloudbase-pg-foundation`。
- 范围：本轮未提交核心差异、Content19、Card15、Lead4/Notification5、共享 bus/错误协议、媒体元数据与隔离字节接口、组合运行时/catalog；手动云验脚本另作增量审查。
- 被审核心候选的 42 个文件 SHA256 保存在同目录 `independent-review-manifest.json`，不包含仍在完善的手动云验 runner。主控已明确冻结核心源码/迁移，独立全量另行执行。
- 已确认边界：63 方法接口与隔离契约，3 个开发身份方法明确生产策略拒绝；两个正式 PG factory 保持关闭，私有存储与 7 条真实字节链留待 8C；没有真实通知发送授权。

## 阻断项与修复复审

| 编号 | 级别 | 发现与影响 | 独立复现/位置 | 状态 |
| --- | --- | --- | --- | --- |
| R1 | P1 | 媒体 finalize 的任意明确 4xx 不能证明此前同 E 尝试未提交。响应丢失后重放若锁后会话失效，自动补偿会删除已提交元数据正在引用的对象。 | `media-adapter.mjs` 的 finalize catch；忽略目录 `review-media-reconcile.mjs` 复现：第一次模拟 committed+503 后 objects=1，第二次 401 后 committed=true、objects=0。 | 已修复且独立复审：派发后所有失败保留对象，8C 做权威回收；正式 runtime 复现测试通过。 |
| R2 | P1 | 需要锁后重验的公开只读 Engagement RPC 标为 STABLE，会固定调用语句开始的 MVCC 快照。等 advisory lock 与刷新逻辑时间不能刷新该快照；notification_check 可在停用/换绑事务提交后仍判旧绑定 allowed。 | `20261130123000_card_engagement.sql` 的 contact_get/prepare/qr_ref、notification_get/check；`review-stable-snapshot.mjs` 实测同一 SQL 更新后 STABLE 仍 true、VOLATILE false。 | 已修复且独立复审：5 个读 RPC 改 VOLATILE，descriptor 仍 read/none，契约/hash 重冻；真实迁移同语句旧 STABLE clone 对照用例通过。跨连接仍由主控云验。 |
| R3 | P1 | 同 E 首次未提交失败后换 webhook，单独缓存的 seal 仍含旧地址，rateKey 却按新地址计算；第二次可首次提交不一致的加密目标与限流键，破坏共享群 20/min 规则。 | `engagement-adapter.mjs` 的 `saveNotificationSettings` / seal memo；`review-notification-envelope.mjs` 输出 `matchingSecretAndRateKey:false`。 | 已修复且独立复审：先 memo 规范输入摘要并拒变参，成对 memo 密文与 rateKey；真实 SQL 未提交失败/变参/原输入重放用例通过。 |
| R4 | P2 | 组合 runtime 的关闭门覆盖管理员错误类型/码，且底层 close 原 Error 可直接暴露内部文本。 | `business-runtime.mjs` 原 track/close；`review-runtime-close.mjs` 实测 storage_closed 替代 admin_store_unavailable、原 Error 未脱敏。 | 已修复且独立复审：管理员专用受控错误与稳定 close Promise，底层一次关闭；正式用例通过。 |
| R5 | P2 | accepted ALS 内启动的嵌套方法没有独立登记，父 handler 未 await 时，关闭可早于已接受媒体 put，导致最终写入失败。 | `business-runtime.mjs` 原 track；`review-runtime-nested-close.mjs` 实测 client 在 put 完成前关闭，upload 503。 | 已修复且独立复审：所有方法/嵌套登记 tasks，以 active ticket 限制过期上下文；正式独立嵌套上传关闭用例通过。 |
| R6 | P1 | Card 结果校验收窄合法容量：slogan160 被限100、intro20 被限9、series/cases20 被限9；合法数据保存后 preview/publish/read 会变503。assets 上限180200也小于合法181520。 | `card-registry.mjs` company/intro/item/isCardSnapshot；`review-card-bounds.mjs` 的3个合法 profile 输入均通过 normalization、结果 validator 均拒绝。 | 已修复且独立复审：按 Content 原分模块容量派生有限上界181520，BlobRef key 对齐2048；原3 probe全部接受，真实 PG 满profile1520媒体+9商品媒体/发布/公开/详情和完整19项全部通过，纯validator覆盖181520全引用资产与各超界拒绝。 |
| R7 | P2 | 在最终增量复审中发现：publish 已提交但丢响应后，另一 E 更新 source，同 E 重放收到 source_changed，Node 仍清准备参数并重建，造成同 E 的请求 hash 改变、额外 RPC 和 idempotency_conflict。DB 阻止二次写，没有脏数据，但违背未知结果只重放原参数的 D1 边界。 | `card-adapter.mjs` publish material/catch；真实迁移 `review-card-unknown-source.mjs`：首次503、第二次409 idempotency_conflict，3 RPC/2 hash/1 publication。 | 已修复并独立复审：material.uncertain 粘滞标记，未知后的 source_changed 原样拒绝、原 hash 不改；原独立 probe 现2RPC/1hash/1publication，完整 Card21/21通过。没有未知时最多一次重建的原行为有新增真实SQL回归。 |

R2 的依据为 [PostgreSQL 17 Function Volatility Categories](https://www.postgresql.org/docs/17/xfunc-volatility.html)：STABLE 继承调用 query 的初始快照，VOLATILE 每条内部 query 获取新快照。本审查的同命令 PGlite probe 证明该规则；并未把单连接当作云端并发证据。

## 已进行的核查

- Content 输入纯函数与原 SQLite SQL/事务拆分、ASCII NOCASE 与字面搜索、顺序/上限、模块 title 与缺省值、稀疏 UI、引用归属、data_version、request/cache 只留引用、单 SQL source 与快照构造已静态审查；独立本域10项全过。
- Card 原算法机械提取与新固定四元组 SQL 重建、legacy/v2 复用及非唯一 canonical 索引策略、旧公开分享不加 owner 过期门槛、无 active sync 轻 DTO 已阅读；R6 补齐后独立全域19项全过。
- Lead 先版本再 mode/visitor/key/answers、原动态中文错误、旧答案/题目冻结、同事务 lead/grant/visitor/outbox/op，及通知 claim/fence/unknown/退避/绑定轮换已阅读。
- 新共享错误解码只增加有限 tuple，保持旧 decoder/既有 201 tuple；bus 对 JSON getter/coercion 与请求级 actor/envelope 的处理已阅读。
- 媒体为明确注入的 MemoryBlobStore 真 Buffer；未使用真实桶；元数据没有虚构 ready/status 字段。R1 已修复，正式运行入口依用户确认继续关闭，8C 仍需实际私有对象访问与孤儿回收方案。
- 组合 catalog 精确校验全部新函数和唯一新增配置触发器后，再仅剥离已验证的精确增量调用原 identity/foundation validator；未知函数/重载/触发器/表、旧列/约束/索引/RLS、ACL/search_path/volatility/body/ledger 漂移均有负例。旧两迁移与原 validator 字节 SHA 全等。
- `local-server.mjs` 差异仅显式 `storageContext` 测试注入与微信 code exchange 成功后/内部 worker 的 service scope；原Host/Origin/限流/前后鉴权流程保留。正式 factory 仍在任何 PG provider 导入/资源操作前拒启；SQLite 默认不变。
- Git 范围只见本轮已有源码改动和新增文件；既有 tests/server、tests/miniprogram 无已跟踪测试断言改动，旧迁移/旧 catalog/create-store 无差异。`.private` 与 `.tmp` 示例路径被 `git check-ignore` 命中，`git ls-files .private .tmp '*.sqlite' '*.sqlite3' '*.db'` 为空。

## 独立执行证据

1. `node .tmp/step8b56-complete-20261130/review-media-reconcile.mjs`：成功复现 R1，未访问云或真实库。
2. `node .tmp/step8b56-complete-20261130/review-notification-envelope.mjs`：成功复现 R3，未网络发送。
3. `node .tmp/step8b56-complete-20261130/review-stable-snapshot.mjs`：`done=true, stable_after_update=true, volatile_after_update=false`。
4. `node --test --test-concurrency=1 tests/server/cloudbase-pg-business-shared.test.mjs tests/server/cloudbase-pg-content.test.mjs`：15 项，13 pass、2 fail、0 skip，12863.8316ms。两 fail 均为主控新增配置触发器后，新 Content 测试直接 UPDATE 未设置 service_role claim，触发 `CARD_ROLE_REQUIRED`；未改断言，已要求适配新增夹具。不能记作全通过。
5. `node --test --test-concurrency=1 tests/server/cloudbase-pg-engagement.test.mjs tests/server/cloudbase-pg-card-domain.test.mjs tests/server/cloudbase-pg-card-sql.test.mjs`：31/31 pass，0 fail/skip，36615.7336ms；包含 R2/R3 正式复现与修复回归，未包含后续 R6 新增容量测试。
6. `node --import ./tests/support/offline-network.mjs --test --test-concurrency=1 tests/server/cloudbase-pg-business-runtime.test.mjs tests/server/cloudbase-pg-business-shared.test.mjs tests/server/cloudbase-pg-content.test.mjs`（授权隔离回环权限）：22 项20 pass/2 fail，20825.0888ms；runtime7/shared5全过，Content同两处夹具未适配失败。R1/R4/R5正式用例以及7条实际 Buffer、HTTP请求 actor 隔离与撤销后排队拒写均通过。
7. `node .tmp/step8b56-complete-20261130/review-card-bounds.mjs`：baseAccepted=true，slogan160/intro10/series10 均 inputAccepted=true/resultAccepted=false；合法 profile媒体上界1520、发布assets上界181520，复现R6。
8. `node --import ./tests/support/offline-network.mjs --test --test-concurrency=1 tests/server/cloudbase-pg-business-catalog.test.mjs`：4/4 pass，0 fail/skip，6518.9186ms。覆盖旧基线 SHA、63/82/7 精确清单、33 个保存值变异、12 个真实 DDL 污染逐例事务回滚和触发器服务角色/GREATEST 行为。
9. 修复新增 Content 夹具的合法 `SET LOCAL` claim 后，独立重跑 `node --import ./tests/support/offline-network.mjs --test --test-concurrency=1 tests/server/cloudbase-pg-content.test.mjs`：10/10 pass，0 fail/skip，10795.5156ms；没有改变原业务断言。
10. 修复后重新执行独立 R1/R4/R5 原 probe：媒体 committed=true 时两次后对象仍1；管理员关闭后/关闭异常均 AdminAuthError/admin_store_unavailable 且内部文本受控；nested put 完成前 clientClosed=false，上传成功。
11. R6 后重跑原独立 bounds probe，3 组合法 profile 均 resultAccepted=true；再独立执行 `node --import ./tests/support/offline-network.mjs --test --test-concurrency=1 tests/server/cloudbase-pg-card-domain.test.mjs tests/server/cloudbase-pg-card-sql.test.mjs`：19/19 pass，0 fail/skip，20039.2526ms。
12. R7 修复后重跑原独立真实 PG probe：首次503、第二次业务 source_changed409，只有2次 publish RPC/1个hash/1条 publication。再次独立执行上述完整 Card 两文件：**21/21 pass，0 fail/skip，22543.8816ms**。SQL 没有改动；adapter SHA256 为 `5f4f433d5d93fbaaf86d8185d448712046a1af2abc6670a9fb2984b3c667c0a0`。

各域最终独立运行覆盖 62 个新增测试（shared5、content10、card21、engagement15、runtime7、catalog4），均已通过；这是这些命令的去重覆盖数，不是一次全量执行结果。所有本地执行只访问新内存 PostgreSQL/SQLite 或新临时库和隔离 HTTP 回环，真实库未访问。

## 结论

核心候选最终审查通过，R1–R7 均已修复并独立复审，无未关闭核心代码阻断项。组合运行时、关闭排空、HTTP actor 派生、新增触发器的精确 catalog 与已冻结迁移均已核验。仍需独立全量实际结果与主控云端并发/回滚/双账/21表清场证据，不能把本审查当作这些步骤已完成。

## 手动云脚本增量审查

范围：`tests/cloud/cloudbase-pg-business.mjs` 与 `tests/cloud/cloudbase-pg-business-proof.mjs`。原预审提出的两个 code/messageKey 误用、pause 失败路径挂住、operation/requestId/requestHash 精确配对及限流逻辑窗口均已修复。

- 正式 runner 在每次派发前写入精确合成 manifest；仅 Data API 注册 RPC 可出站，MemoryBlobStore 与注入 sender 无真实对象/通知访问。finally 先释放 pause，再等待 pending 和各 fixture/client；清场 SQL 不含 TRUNCATE/CASCADE/全表删除，保留 merchant 前缀/管理员/平台单例归属守卫。
- proof 仅生成有界 DO，无 DDL。实际调用已部署形状的 RPC，先观察 lead/grant/visitor/outbox/op 全部产生，再抛严格 PT409 并检查完整回滚；legacy 模板/指纹/revision/share 克隆复用证明全部在子事务回滚；两低 role 以 SQL JWT claim 模拟验证 service guard，不冒称独立真实低权限 HTTP JWT 鉴权。
- 8并发 publisher/8并发 submit/2 worker 在离线 runner 下只证明脚本可运行，单连接 PGlite 仍不是云并发证据；真实两连接等待测试由主控执行。预留已 claim 任务仅为 metadata，未调用 sender。

独立执行 `node --import ./tests/support/offline-network.mjs .tmp/step8b56-complete-20261130/review-cloud-runner.mjs`（未读取 `.private`、未云写、未真实外发）：

1. 全新内存 PG 执行实际七迁移，完整 runner **8组/261 RPC** 成功；生成 proof SQL 实际执行通过，proof 前后21表行数全等；精确清场 **21表全0**，完整 catalog 有效。
2. 另一个全新内存 PG 在来源竞态第二次 profile 写前故意失败：runner **52 RPC** 在正确阶段受控退出，finally 未挂起；精确清场 **21表全0**，完整 catalog 有效。

结构化结果在 `independent-cloud-runner-review.json`；被审文件 SHA256：

| 文件 | SHA256 |
| --- | --- |
| `tests/cloud/cloudbase-pg-business.mjs` | `406154cf4d044ce94cda19052c3999ce7c7b8cb80503f5d087a995e72f35af56` |
| `tests/cloud/cloudbase-pg-business-proof.mjs` | `7c77775bbf478d8cba865bd5518d1397847e74f4c2349d9c57b5f4dca9230855` |

手动云脚本增量审查通过；新增 hold 导出后，独立重跑上述完整 runner/proof 与失败清场流程，仍为261/52 RPC、各21表归零且catalog有效，表内列示该轮 SHA。后续 witness 纯增量见下文。实际目标云尚未由本审查者操作。主控另修测试 harness 重复 after close 的 `closePromise`（未改任何断言），本审查读取确认关闭只执行一次并复跑上述 runner 成功；核心 42 文件 manifest 已在 R7/harness 最终冻结后重录。

## 两连接等待证明辅助脚本增量

新增 `tests/cloud/cloudbase-pg-business-waiter.mjs` 与 proof 文件导出的 `businessWaiterHoldSql` 已独立审查：HTTP 半边只调用 notification_check，使用明确注入的合成逻辑时钟；管理半边仅带精确 merchant ID 和合成名称前缀更新 enabled，持全局锁睡8秒后提交，恢复仅同一账号的 enabled。没有创建函数/表/桶或调用真实 sender。

独立在新内存 PG 实际执行生成的 hold SQL，耗时 **8003.34ms**：只有目标 enabled=false；另一无关合成行及双方 data_version 不变；restore 后目标 true；故意指向不符合前缀的行被明确拒绝且不改变数据；完整 catalog 仍有效。结构化证据 `independent-waiter-review.json`，明确 `cloudConcurrencyVerified=false`。

| 增量文件 | SHA256 |
| --- | --- |
| `tests/cloud/cloudbase-pg-business-proof.mjs`（新增 hold 导出后的版本） | `7c77775bbf478d8cba865bd5518d1397847e74f4c2349d9c57b5f4dca9230855` |
| `tests/cloud/cloudbase-pg-business-waiter.mjs` | `01b580a57ba40964f75c57963356cfa274ac48137182b831ba849837b6e4539f` |

真实云执行必须先确认 writer 的 advisory lock 已授予，再发送 during 请求，保留实际等待/时间线证据。单独“耗时≥1秒”不足排除网络延迟，不能单凭该阈值宣称证明两连接排队。该操作证据由主控补齐，辅助脚本本身没有剩余阻断项。

## 锁等待见证增量审查

主控保留前两次未捕获持锁窗口的记录，没有将其标通过。后续只修改手动测试脚本，核心业务源码/迁移不变。

- `businessWitnessHoldSql` 在同一精确合成 merchant ID 和名称前缀下更新 enabled=false，首 service guard 与全局锁，8秒每秒取 `pg_locks` 目标 bigint key/current_database 的 granted/waiting/selfHeld 计数。只新增一行脱敏样本到已登记 operation/requestId/requestHash 的 operation_requests，原精确清场覆盖此三元组；没有新DDL、实际sender或扩大删除范围。
- HTTP during 只顺序调用已注册的 notification_check，直到首个 false，并要求该次 RPC 实测至少1秒；before/restored 单次。20秒是循环派发窗口，单次 RPC 另有30秒预算，不能写成绝对20秒全流程保证。`client.close?.()` 符合现客户端可选关闭接口。
- 独立执行 `.tmp/step8b56-complete-20261130/review-witness.mjs`，只新内存PG：实际 **8010ms**，8样本均 selfHeld=true/granted=1/waiting=0；单连接 waiting=0 合理，明确不是云并发证据。错owner前缀明确拒绝；按三元组删除见证、精确清场保留另一无关合成行；再清理本测试自身另一行后21表0、完整catalog有效。

结果在 `independent-witness-review.json`，实际执行期间 proof 源码哈希未变：

| 最后增量文件 | SHA256 |
| --- | --- |
| `tests/cloud/cloudbase-pg-business-proof.mjs` | `6d1cff2360abea49eb35eba0402bc5739e66ff9c929528c30209376c58f645e0` |
| `tests/cloud/cloudbase-pg-business-waiter.mjs` | `795c9f13f17927c71d518f97b56dda8bbf0814cf92df3fcf847ad7779fd398ed` |

此次增量安全审查通过，无剩余脚本阻断项；主控负责真实云见证的 waiting>0、对应 reader 实际拒绝、恢复与最终精确清场证据。审查者仍未读取 `.private`、访问真实库/云端或实际外发。
