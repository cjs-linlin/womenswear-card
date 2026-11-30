# Lead + Notification 开发交付

- 角色：L3 合并开发者；分支 `chore/cloudbase-pg-foundation`，基线 `6a15b75e4b1addef2068937f64b812496d99fc04`。未建分支、未提交、未云写。
- 依据：task-brief.md 与最终 D1；接口说明 `.tmp/step8b56-complete-20261130/engagement-interface.md`。
- 本域交付原 Lead4 + Notification5 的 9 个异步方法、冻结 11 RPC、16 个有限私有 helper。未修改 Content/Card/shared/identity/基础迁移、旧错误201tuple、网络 sender 或已有测试断言。

## 实现

`domain/leads.mjs` 机械提取原 contactProjection/readAnswers；`domain/notifications.mjs` 机械提取原常量和消息纯函数。两个 local 文件仅改为 import/注入纯函数，SQLite SQL、事务和旧纯函数主体经 HEAD 字节对照保持一致。

`engagement-adapter.mjs` 使用共享 bus/E/派生ID/memo；保存完整规范输入摘要、成对 secretHex/rateKey 与发送 outcome 同 E 稳定。URL仅在输入摘要中使用，不以原文保存；首次未提交503后同 E 变参也报 idempotency_conflict。claim 各轮与 finish 各 job/attempt 派生不同 requestId，网络结果丢失使用相同子 E 重放。并发 drain 共享同一 Promise、最多20个 job、返回 undefined。默认 sender 无真实 WeCom 网络能力；显式 sender 只用于本轮隔离模拟。

Lead 顺序保持 revision → mode → visitor → submissionKey → 原 Node 动态中文答案校验，submit 在全局锁后重新读冻结 revision 并独立验证规范答案。三档 required/optional/off、contact 非必填、多选按发布 options 顺序、同 key 改答案409、不同 key 合法复用、有效 grant/visitor/撤销/7天与不续 grant 均保留。lead/question_snapshot/grant_expires_at/visitor 延期/唯一 outbox/operation 同事务。

独立审查指出公开 R 使用 STABLE 会保留调用语句开始的 MVCC 快照，fresh clock 无法刷新该快照。经主控明确裁决，本轮所有需锁后读取的公开 Engagement RPC 改为 PostgreSQL VOLATILE，内部私有纯/读 helper 保持 STABLE；Node descriptor 的 read/none 未变。合同 volatility 与27定义 normalized SHA 已重新冻结，未修改旧 schema/RPC。

公开历史分享不因当前 owner 停用或过期被关闭；已停用或过期账号不入通知队列。private enqueue 从 DB lead/publication/settings 构造冻结 payload，显式 enqueue 只消费传入 lead.id，其余调用方字段无权覆盖。私有 QR 只返回已授权 BlobRef，由 readBlob 取真实隔离 Buffer 后转换旧形状。

通知保留 AES-GCM/AAD + HMAC、绑定 CAS、换群 disabled、测试成功后启用、轮换 binding、清旧 pending/payload。claim 与 attempt/fence/30s 截止同事务，共享 rateKey 60秒20次含 test；发送前再验、事务外发送，5秒超时 unknown；只有明确 retry 的 lead 2s/10s/60s、最多4次；test 不重试。finish 按 id/binding/attempt/token/deadline 严格 fence，晚结果不复活 unknown 或更新新绑定测试。

## 已执行验证

- `node .tmp/step8b56-complete-20261130/compile-engagement.mjs`：基础、身份、shared、Content、Card、Engagement 六份真实迁移在全新内存 PGlite 应用成功，27个本域对象。
- 独立审查修复后 `node --test tests/server/cloudbase-pg-engagement.test.mjs`：**15 测试全部通过，0失败/0跳过**，约22秒。最终日志 `.tmp/step8b56-complete-20261130/engagement-tests-review-fixes.log`；先前13测试日志仅作为早期证据保留。
- 新增实际 PGlite 函数快照 probe：同一调用语句中先运行 materialized VOLATILE 停用，原 body 的 STABLE clone 仍回 allowed:true，生产 VOLATILE RPC 回 allowed:false。此为单语句函数快照差异证据；跨连接等待锁后的云实测交主控。
- 新增同 E 首次未提交503后变 URL/group/revision/模拟启用状态均409；原规范输入恢复成功，等价 trim 值可重放、ciphertext 稳定且解密 URL 的 HMAC rateKey 与保存值相符。
- `node .tmp/step8b56-complete-20261130/check-engagement-extraction.mjs`：原 SQLite SQL/事务与两份提取纯函数主体字节对照通过。`git diff --check` 对两个已跟踪 local 文件通过。
- 新测试实际执行：动态错误逐字对照 temporary SQLite、三档与历史 owner 不可用、规范答案伪造拒绝、同 visitor 并发唯一 lead/outbox、完整原子组晚失败回滚、claim/finish 丢响应恢复无重复 send、两 worker、两 owner 同 HMAC 接收群跨绑定共享20限流、4次退避、5秒 unknown、换绑晚结果隔离、访客撤销、私有 QR Buffer、严格 catalog/ACL/role/定义漂移拒绝。默认和注入 sender 均有真实 fetch spy=0 证据。
- 旧 targeted `local-leads/local-notifications/wecom-notifications`：沙箱原生执行2通过、3在127.0.0.1连接 EACCES，未触达其业务断言。未改断言或跳过；主控独立全量按其既有受限本机 HTTP 验证办理。

PGlite 单连接队列测试是隔离契约证据，**不是云并发证据**。本角色未读 `.private`、真实 SQLite，未动现有服务/桌面，未访问真实微信、WeCom、桶或 CloudRun。真实私有对象链留8C；默认 PG factory 关闭由主控保留。

## 冻结 SHA256

| 文件 | SHA256 |
| --- | --- |
| `cloudbase/migrations/20261130123000_card_engagement.sql` | `491a42f520a10a62ab2f97e841ad1f6f6df8df9de1a3d5b296d19285eca6da53` |
| `src/server/storage/domain/leads.mjs` | `99fd88db1e8382662b6d8f2327b089315c7a240ac2fe5fd9f40e86eca300e850` |
| `src/server/storage/domain/notifications.mjs` | `b08601e48e3a24e5e6259dfb6e49450454ec81d65987ff840e40db5c1fe72203` |
| `src/server/storage/cloudbase-pg/engagement-adapter.mjs` | `15b91432bd26794db9a79969b780e80e4fa444093b9eb223dcdae6e83ce664a7` |
| `src/server/storage/cloudbase-pg/engagement-registry.mjs` | `524d962169707246ac437364e9ab340b71a59b63058c482ee69995d768af4e64` |
| `src/server/storage/cloudbase-pg/engagement-schema-contract.mjs` | `d7b79ae1fe03ee93321ff38fb41ba6c2a83ddf44234ac16e703b65233a9b0461` |
| `tests/server/cloudbase-pg-engagement.test.mjs` | `54e350a6c50789f5d72b08657100ac2703639701e98cab9715633793e1d08341` |

本域仅提供本地实施与自检，交回独立审查/独立全量/主控云验证。未声称正式上线或63方法整体验收完成。回滚为撤销本域本轮未应用改动；不得改已部署迁移或影响其他角色文件。
