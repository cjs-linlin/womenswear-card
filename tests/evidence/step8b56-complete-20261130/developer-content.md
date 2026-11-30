# Content 开发交付（L3 开发者自检）

- 项目：`D:/AI-Workspace/Projects/服装平台`；分支 `chore/cloudbase-pg-foundation`；开工与交付 HEAD `6a15b75e4b1addef2068937f64b812496d99fc04`（未 branch/commit）。
- 裁决：`.tmp/step8b56-complete-20261130/decision.md` D1；19 公共 RPC 精确使用最终第 3 节；先行接口在同目录 `content-interface.md`。
- 本域：19 原签名 Content 方法、纯规则共享、19 public RPC + 23 私有 helper、独立迁移和精确增量 schema contract。
- 原 SQLite 两文件只机械提取 pure normalization，保留全部原 SQL/事务；原测试未修改；文件保留原 LF。未编辑共享 bus/errors/client/registry、Card/Engagement/Media 领域文件或旧迁移/旧 catalog。

## 实际行为

- 保留公司 description 不 trim、profile description trim、缺省模块/null 回默认、title 省略与空串差别，title 20 码点、其余 UTF16 长度，contact 题永远非必填；缺 ID 用同 E 稳定派生。
- 资料名独立于管理账号名；默认 profile 与 questionnaire 仅在读取投影，不回写数据库。有效 UI 根据 scene 与稀疏覆盖展开，不回写稀疏配置。
- intro 图在前视频在后，同类型保持原序；assets 保留 intro→services→series→cases→qualifications 首次出现序、sourceMediaId 和 hasPoster。
- category/tag 采用 ASCII NOCASE name_key+C 排序；关键词为 ASCII 折叠字面子串，%/_ 无 wildcard；商品为 created_at DESC/id DESC，先 limit 后交 Card 剔私有 QR。
- 商品/分类/标签/图片校验实际归属；媒体行只由 finalize 后创建，行存在即 ready，不引入 status 条件。分类含归档引用仍拒删；删标签清当前商品 tag_ids，旧 publication 不写。
- 每个写先 service_role→全局锁→fresh context→owner 会话/目标归属/启用/到期，再 request 幂等；cache 只 merchantId/id/kind 引用，重放重新授权并投影，不缓存资料/联系/答案/秘密。
- 内容写成功递增 data_version，旧返回不透该字段；source 内部返回版本供 Card 源校验。
- `content_v1_source(text,jsonb)` body 采用单条 SELECT/CTE，STABLE 子 helper 留在同 SQL 快照；只取一个账号的有界资料与本次类别/ID 所选商品，不以 Node 下载目录或多次 HTTP 拼快照。支持 categories 数组或 template.categories；limit=null 取该组选中全部，大 safeInteger 先 min(所选数量) 再 integer cast。

## 实际自检

1. `node .tmp/step8b56-complete-20261130/content-compile.mjs`：实际 PGlite 执行 foundation→identity→shared→content 四迁移，4/4 编译通过；未读取真实 SQLite/凭据或访问云。
2. `node --test tests/server/cloudbase-pg-content.test.mjs`：10/10 通过，0 fail/skip，28907.0562ms。覆盖默认/稀疏UI、资产顺序/metadata、null/省略/emoji/中文错误、ASCII大小写/字面搜索、分页/排序/选中上限、跨户引用/归档/删除、source按需、安全整数、同E/replay/版本、会话/角色、精确catalog与重复迁移拒绝，以及观察 profile+version+op 写入后 SQL DO 固定晚失败全回滚。
3. `node --test tests/server/local-ui-config.test.mjs tests/server/card-config-snapshots.test.mjs`：原20/20通过，0 fail/skip，5297.573ms；含 legacy 等价版本/坏历史回滚、停用与过期旧公开名片、三问卷模式。
4. `node --check`：domain/content、content-adapter、content-registry、content-schema-contract、两原 SQLite 文件、新 support 均通过。
5. `node --test tests/server/local-content.test.mjs`：单项失败是当前 sandbox 的 `connect EACCES 127.0.0.1:13035`，发生于隔离 HTTP 连接，未到业务断言。未将此记通过，主控独立全量应按允许的测试权限重验。

## 待主控与独立角色验证

- 尚未独立审查/独立全量、真实云部署/并发/清场；本文件只是开发者自检。
- PGlite 单连接不证明真实多连接竞态；此域无真实微信/通知/真实存储桶或字节访问。source 的 metadata 权限不表示 8C 私有字节验收。
- 两正式 factory 均不在此域改动，PG 入口按用户选择维持关闭；不称 66/66 等价完成。
- JSON 对照将 SQLite 原始 term/count null-prototype 行序列化为正常 JSON 比较，HTTP 结构/值/顺序精确一致，未把 SQLite 实现的对象原型当作业务协议。
- 回滚：正式入口保持关闭；本地候选可逐文件撤回，真实已部署 foundation/identity 不回写；新迁移一旦应用须后续新版本修正。

## 文件 SHA256

| 文件 | SHA256 |
| --- | --- |
| `src/server/storage/domain/content.mjs` | `02a5e78a6aab56c65d51fccc3513da67a2c8aa5b1976b990b8ee8dc719abb904` |
| `src/server/storage/cloudbase-pg/content-adapter.mjs` | `f570ea0b6618a2dbe403a001ffe9cbeff8a839aaf56164e48cdfc4e01eb2a40d` |
| `src/server/storage/cloudbase-pg/content-registry.mjs` | `7bb6febe70026a8d78c3fff4856a6cc9debe21474f21b33d78d8c45c2503ccf3` |
| `src/server/storage/cloudbase-pg/content-schema-contract.mjs` | `d709dd7ba814606ea1a9d4db910b0ea6f3b24b821208a6275dc31ec2e2f8fa50` |
| `cloudbase/migrations/20261130121000_card_content.sql` | `0bcfa9409515fa2c9dc91fffd5a2ff926a6479b5a13c9f452e5bd7a7683a3629` |
| `src/server/local-merchant-content.mjs` | `a2276f5162df09a714b67491b96c2478865079b7249aba7244922a8346fd6167` |
| `src/server/local-merchant-store.mjs` | `ed11a18bd281738ffc9a1ee64280c65eb3379c49e353f7b25a5eacaf73b678e5` |
| `tests/server/cloudbase-pg-content-support.mjs` | `c4916c06c6ad73ee9df151db1f58697a941dd304c454b4c4add7be71ed9db1ec` |
| `tests/server/cloudbase-pg-content.test.mjs` | `5a94ee9ee37b82bea2bdb3fcbaac9f7fd1137d2dd117c491ab09b447af791ae3` |
