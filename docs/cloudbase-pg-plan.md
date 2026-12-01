# 第 8 步 B-1：CloudBase SHARED PostgreSQL 架构与迁移方案

2026-12-01 / 8C + 8D-1 实施：私有桶、媒体提供者、63 命令生产组合与容器配置已接通，SQLite 仍为默认。最终核心云测 6 组通过；20 条迁移、79 个公共 RPC、111 个私有函数严格核验，21 业务表及存储对象已精确清场。用户确认按核心范围收尾，将极限完整读取、完整 Node 指纹核对及目标规格 RSS 保留为同区域部署前门禁；不把未通过的极限读取算作可上线证明。继续保持 V1 已确认、3 个开发身份生产禁用，以及原有到期和历史公开分享契约。详见[私有媒体与生产运行时验收](cloudbase-private-runtime-verification.md)。以下 B-1～B-6 状态均是当时记录。

8B-5/B-6 最新实施：按用户补充确认，本轮为 **63 个业务接口与隔离验收 + 3 个开发身份生产策略拒绝**；正式 PG 两个工厂继续拒启，8C 接私有存储后再开放，不把策略拒绝算作开发模式等价实现。五条新迁移已落库，完整目录为 21 应用表、63 公共 RPC、82 私有函数、7 条双账；真实 HTTP 主业务 261 调用、并发发布/留言、通知限流、真实等锁与晚失败回滚通过，测试数据精确清场后 21 表逐表 0、目录与迁移保持。最终离线 364 项 363 通过、0 失败、1 原 Windows 权限跳过。七条私有字节链目前只用显式 MemoryBlobStore 验证，真实桶仍为 0；真实数据/服务/云托管/发送未启动。大内容合法组合存在超过网关限额的风险，开放前须补原子传输方案及目标验证，不降低原产品上限。详见[业务验收与8C准备](cloudbase-pg-business-verification.md)。下文 B-1～B-4 数量为各阶段当时记录。

版本：2026-11-30 / V1 已确认。用户已明确接受服务端高权限 Key 与双重校验、21 表与 JSONB 合并范围，以及正式迁移短暂停写并重置有效会话/临时解锁、保留历史记录与旧分享链接。本地异步接口基线为 `5b0897f14716ca1196777c7d9ebaa345ec10445b`；B-2探针已清理。按用户追加授权，B-3传输/错误协议及版本 `20261130093226_card_foundation` 的21应用表基础层已落库，B-4增量 `20261130113000_card_identity` 已增加19个身份/admin/商户/开通码/平台RPC及23helper；另保留原2helper、独立迁移元数据表及两条双账记录。本片仅显式fixture接通15/66命令，正式cloudbase-pg入口继续拒启，真实数据迁移、媒体桶、云托管和通知发送未启动。见[基础层交付](../tests/evidence/step8b3-pg-foundation-20261130/delivery.md)与[身份切片交付](../tests/evidence/step8b4-identity-20261130/delivery.md)。

B-4实测补充：8身份并发抢同一码严格1成功/7个原invalid_invite 400；同身份异码1成功/1个409且败方码未用；重放重新核当前权限。真实RPC写后的管理通道子事务异常使建档/审计/去重及绑定/核销/去重全部回滚，测试最后精确清场21表0、完整catalog不变。本片所有写暂用单事务锁，新增墙钟采样在锁后校正逻辑时间，修复正常等待跨过会话到期仍可写的问题；管理员限流仍每进程，不承诺共享限流/容量。原201协议不改，7管理员及3切片tuple独立扩展；详见[协议与实测](cloudbase-pg-identity-verification.md)。后续切片沿本次模式逐域推进，66未完成不开放运行时，也不因部分能力回退SQLite。

## 1. 基线与结论

- 项目：`D:\AI-Workspace\Projects\服装平台`。B-1设计取样时 HEAD 为 `f0d071c0c207b84c51e93c35e05b791304b76825`，当时第8A与平台联系方式尚未提交；现已按用户授权将完整前置业务与确认方案归档为 `ac9206b73d03faef86b56b2d6ff54a1ea4b6bc89`。B-2a在 `chore/async-storage-interface` 独立开展，候选文件哈希随交付记录保存。
- 当前 Node.js 为 `v24.19.0`，业务使用内置 `node:sqlite`；源码定义了 31 张业务表及独立认证库的 2 张管理员表。这里只检查源码，未打开任何 SQLite 数据库文件。
- B-1仅通过 `queryEnv(info)` 回读环境管控元数据：`ethnic-takin-d0ggi8k3n6caca438`，上海 `ap-shanghai`，个人版，`NORMAL`，实例 `postgres-nunj91fm`，`TenantType=SHARED`，PG 模式。请求编号：`0849a792-2043-4166-95de-77d1219936f7`。没有调用数据库查询、业务 Data API、RPC、建表或资源管理写接口；B-2a纯本地实施，没有追加云查询。
- 推荐保留现有 Node.js 后端及 HTTP 业务契约；云端存储适配器使用 **HTTP Data API + 服务端 API Key + PostgreSQL RPC**。本地 SQLite 保持独立可用，切换整个存储后端，不按请求混用两个库。
- 云托管尚未开通、PG 存储桶尚未创建，是上一轮只读核查结果；本步没有改变它们。运行载体、域名、预算和部署另行决定。

```mermaid
flowchart LR
  UI[小程序 / 同源管理后台] --> API[Node.js 业务与认证接口]
  API --> DOMAIN[校验 / 快照 / 指纹 / 返回投影]
  DOMAIN --> STORE[统一异步业务存储接口]
  STORE --> LOCAL[SQLite 适配器 + 本地 BLOB]
  STORE --> CLOUD[CloudBase HTTP 适配器]
  CLOUD --> RPC[public 中受控 RPC]
  RPC --> PG[私有业务表 / 管理员表]
  CLOUD --> MEDIA[私有 PG 云存储]
  API --> WORKER[通知 Worker：另行启用]
  WORKER --> CLOUD
  WORKER --> WECOM[WeCom 固定接口]
```

## 2. 接入方式与证据边界

| 项目 | 方案及核实结果 |
| --- | --- |
| SHARED 接入 | 当前实例仅支持 SDK / HTTP 网关；不能使用 `pg.Pool`、TCP 连接串或旧 `card_stage_runtime` 连接角色。[S1] |
| 首选传输 | Node.js 24 原生 `fetch`，无新增运行依赖；基础地址为 `https://ethnic-takin-d0ggi8k3n6caca438.api.tcloudbasegateway.com`。表 REST 路径 `/v1/rdb/rest/<table>`，业务原子操作使用 `POST /v1/rdb/rest/rpc/<function>`，参数为 JSON，头为 `Authorization: Bearer <服务端 API Key>`、`Content-Type: application/json`。[S2][S3] |
| SDK 备选 | `@cloudbase/js-sdk` v3.1 起内置 Node.js 适配器，使用 `cloudbase.init({env, region, accessKey})`、`app.rdb().rpc(name,args)`。若实施时选择 SDK，需锁定并验证具体稳定版本；本步未安装依赖。官方旧 `@cloudbase/node-sdk` 初始化文档已标注停止维护，不作为新适配器首选。[S3][S4][S5] |
| 服务端鉴权 | 推荐独立的本环境服务端 **API Key**，通过 `CLOUDBASE_APIKEY` 注入；其 PG 权限为 `service_role`，可绕过 RLS。Publishable Key 为 `anon`，不能承担后端权限。腾讯云 `secretId + secretKey` 是另一套凭证，SDK 可配合 `@cloudbase/signature-nodejs` 签名，不能把 SecretKey 直接当作 HTTP Bearer。运行时不复用 MCP OAuth 凭据。[S2][S4][S6] |
| RPC 与事务 | 官方支持 PostgreSQL 自定义函数，单次 POST 内的多表操作在同一数据库事务提交或回滚；不把多次 HTTP 请求伪装为一个事务。[S3] |
| 验证深度 | B-2真实临时RPC通过并清理。B-3在云PG17.11完成21应用表+1元数据表、105约束/52索引/22RLS及2私有helper的完整catalog与离线候选比较，21业务表全0行、双迁移账一致。201静态tuple经真实内存SQL→网关封装→客户端离线解码；真实客户端另验缺失RPC404/合成无效签名401均映射受控503。**新helper未live逐状态回放，业务RPC、有效低权限JWT、大报文和正式数据迁移仍未验收**；见[基础层说明](../cloudbase/README.md)。 |

访问边界：小程序继续现有微信 code2Session 和摘要会话，后台继续独立管理员 Cookie；CloudBase 的服务端身份不替代终端用户身份。后端从已验证会话确定账号，不能采用客户端提交的 `merchantId/openId/admin=true` 作为授权依据。

业务表拟放 `card_app`，管理员表放 `card_admin`，仅在 `public` 暴露具名 RPC。应用表撤销 `anon/authenticated/PUBLIC` 的直接访问，启用 RLS，服务端角色按实际平台能力授权；私有 schema 只是减少暴露面，不能单独作为权限边界。默认用 `SECURITY INVOKER`；确需 DEFINER 时固定可信 `search_path`、全限定对象名、禁止动态 SQL，并在函数体首先执行 **`auth.role() IS DISTINCT FROM 'service_role'` 则拒绝**，缺失角色也拒绝。所有业务 RPC 均需同样的服务端角色检查。[S3]

原因：CloudBase 官方明确网关目前不强制检查 `GRANT EXECUTE`，不能照搬旧 SQL 的“只给专用角色 EXECUTE 即安全”。RPC 还要校验业务会话、账号归属与操作权限；Worker / 迁移 RPC 单独区分，不挂成公开业务接口。管理员表在同一环境中只有逻辑隔离，持有 service_role 的服务仍有高权限。

### 2.1 隔离实测补充

- 本环境 `PT409` 实际映射 HTTP 409，错误体为 `{code:"DATABASE_PT409",message:"CARD_PROBE_ROLLBACK",requestId}`；本次设置的 DETAIL/HINT 未返回。适配器按HTTP状态、受控DATABASE码及业务消息白名单还原原有错误；保留requestId，不依赖原始SQLSTATE/details/hint或透传任意数据库信息。
- 缺失/错误Key分别是HTTP401的MISSING_CREDENTIALS/INVALID_CREDENTIALS，这是网关拒绝，**不证明有效anon/authenticated调用已被函数体拒绝**。所有RPC仍必须显式检查角色，后续用真实低权限凭据补验。
- 一个请求中成功写入的控制标记为1，指定业务异常前后的另一标记均0，证实探针事务回滚。PG内建SHA256与Node对相同UTF8 canonical字符串字节一致；不改用JSONB::text，超安全整数仍用字符串/显式校验。
- 首次正常请求307.22ms；8次顺序p50/p95为75.15/103.05ms，2轮4并发8次均成功、p50/p95为75.31/179.48ms。仅短小样本，无容量承诺；新函数本次首调即成功，仍保留metadata未刷新时404的处理。读操作可有限重试，写操作必须依靠幂等请求核对，不能盲重试。

B-3协议现已固定为 `CARD_ERROR_V1:{code,messageKey}` MESSAGE和对应 `PT<status>`；客户端仅在HTTP状态、DATABASE_PT码与冻结tuple一致时恢复现有MerchantStoreError，不依赖DETAIL/HINT。201个静态文案变体覆盖413/415及历史500；动态题目文案仍由Node原校验产生，问卷切片另行扩展。所有write仅1次尝试，已证明无副作用的可信safe-read最多2次，共用总期限；生产registry本步为空，尚未允许幂等写重试。

迁移核验还发现：平台回读Query仅省略本地文件最后1个LF，其他字节相同；只读plan为applied/version_matched且Checksum为空，不能声称checksum_matched。保留本地文件SHA与回读SHA、仅允许这一精确末尾LF差异，任何其他变化停查，不修改已应用文件。当前对象权限均显式REVOKE/最小GRANT；schema级默认REVOKE不能撤回全局默认函数EXECUTE，因此不改全局默认权限，后续每次迁移仍须显式处理ACL，详见基础层说明。

## 3. 精简表结构与 JSONB

推荐 **21 张应用表**：以聚合文档合并低关联数据，身份、分享凭据、状态机和并发唯一键保持列式。CloudBase 自带 `auth/storage` 等系统表不在此数内，不修改其结构。以下为逻辑设计，不是可执行 DDL。

| PG 目标表 | SQLite 来源与 JSONB 合并 | 关键列、主键及约束 |
| --- | --- | --- |
| `merchants` | `merchants + company_profiles + company_details + company_contacts + company_questionnaires` | `id text PK`；`name` 是管理账号名，不能与 `profile.name` 混为一个字段；`enabled boolean`、`scene_type CHECK IN (merchant,personal)`、`expire_at timestamptz NULL`、`ui_config jsonb NULL`；`profile/contact/questionnaire jsonb`，`data_version bigint`。 |
| `wechat_identities` | `wechat_identities`；`merchant_users` 的开发身份不导入生产 | PK `(app_id,open_id)`，`merchant_id NULL FK` 表示已登录但未绑定；保留多 AppID 边界，不新增“一账号只能绑一个微信”的限制。 |
| `activation_invites` | 同名表 | `code_digest text PK`，账号 FK、`auth_kind/app_id`、到期与核销时间；生产仅接收 `wechat`，开发码留在离线库。 |
| `wechat_sessions` | 同名表 | `token_digest PK`，`(app_id,open_id)` FK，创建、到期、撤销时间；到期索引。 |
| `catalog_terms` | `catalog_categories + catalog_tags` | PK `(merchant_id,kind,id)`，`kind=category/tag`；UNIQUE `(merchant_id,kind,name_key)`。不同种类可重用旧 ID。 |
| `catalog_products` | `catalog_products + catalog_product_tags` | `id text PK`，UNIQUE `(merchant_id,id)`；名称、SKU、说明、归档、创建时间为列；`category_id` 配固定 category 判别列及复合 FK；`media_ids/tag_ids jsonb` 数组。SKU 没有新增唯一限制。 |
| `merchant_media` | `merchant_media + merchant_image_sources + merchant_media_posters` | 保留 `id`、账号、类型、字节数；`source_id` 用同账号复合 FK；`objects jsonb` 保存主文件/封面的位置、MIME、字节数、SHA-256；BLOB 移到私有对象存储。 |
| `card_templates` | 同名表 | `id PK`，账号 FK，UNIQUE `(merchant_id,id)`；`name`、`selection jsonb`、`version`、更新时间。选择、上限和数组顺序照旧。 |
| `card_publications` | `card_publications + card_contact_revisions` | `id PK`；账号/模板复合 FK；UNIQUE `(template_id,fingerprint)` 及 `(merchant_id,template_id,id)`；`snapshot/private_snapshot jsonb`，后者含联系资料、问卷、`cardName`；另存 `canonical_text` 与非唯一 `canonical_fingerprint`。 |
| `shared_cards` | 同名表 | `card text PK`，账号/模板/当前 revision 复合 FK，`active`、创建时间；索引 `(template_id,active,revision_id)`。保留旧分享 token 原值，不擅自改链接格式。 |
| `card_visitors` | 同名表 | `token_digest PK`，`card FK`、到期时间、新增可空 `revoked_at`，UNIQUE `(token_digest,card)`；历史关联行可保留并撤销使用权，仍不存访客明文 token。 |
| `card_leads` | `card_leads + card_contact_grants` | `id PK`；UNIQUE `(visitor_digest,card,revision_id)`；`answers/question_snapshot jsonb`、`submission_key`、提交时间、`grant_expires_at NULL`；访客/card 及发布版/账号/模板组合 FK，不能跨名片或版本解锁。 |
| `notification_settings` | 同名表 | `merchant_id PK/FK`，`binding_id UNIQUE`、`mode/enabled/rate_key`；`settings jsonb` 合并群名及测试结果；加密凭据保留 `bytea` 信封，不把明文 Webhook 放进 JSONB。 |
| `notification_outbox` | 同名表 | `id text PK` 保留 `lead:<leadId>`；账号、绑定、类型、状态、次数、可处理时间、认领期限和 fencing 标记为列；`payload jsonb`，可空 `lead_id FK`；lead 任务唯一，按状态/到期时间索引。 |
| `notification_attempts` | 同名表 | 新内部流水 ID；保留 `binding_id/rate_key/attempted_at`，按接收端与时间索引；供事务内统一限流，不并入 outbox JSON 历史数组。 |
| `admin_audit` | `local_admin_audit` | 保留原 ID、动作、账号、时间；沿用最近 20 条展示、最多 500 条保留，不保存开通码或密钥。 |
| `system_settings` | `platform_settings + local_authentication_policy` | 单例 PK；`platform_contact jsonb NULL`、独立 `qr_asset_id FK`、真实认证模式标记。NULL 表示尚未保存，可读环境默认值；保存空值后不再回退。联系接口只能写联系字段，不能更改认证模式。 |
| `platform_media` | 同名表 | `id PK`、类型、字节数及 `objects jsonb`；与商户媒体独立，不创建虚构账号，不允许商户图片 ID 冒充平台二维码。 |
| `card_admin.admin_credentials` | 独立认证库的同名表 | 单例 PK；用户名、现有格式 scrypt 校验器、`credential_source/credential_epoch`、`session_policy jsonb`；不存密码明文。 |
| `card_admin.admin_sessions` | 独立认证库的同名表 | `token_digest PK`、凭据 epoch、创建/绝对到期时间；Cookie、Origin、撤销规则照旧。SQLite 仍用独立物理认证库。 |
| `operation_requests` | 新增，只用于网关重试去重 | PK `(scope,operation,request_id)`，`request_hash`、脱敏结果、到期时间；与业务写入同事务落地。不得存密码、原始会话 token 或明文开通码。 |

复合 FK 的被引用列必须建立对应 UNIQUE；例如 `merchant_media(merchant_id,id)`、`shared_cards(merchant_id,template_id,card)`，lead 的 `template_id` 与账号列显式保留，用于约束历史发布版归属，不能引用分享表中会变动的 current revision。所有 JSONB 顶层类型及基本枚举加 CHECK，数组元素引用由下述 RPC 约束。

`notification_simulated_receipts` 及开发 `merchant_users` 等保留在 SQLite 测试实现，不迁入生产；每类排除项在未来导出清单列明，不能静默丢弃。未使用、过期或异常行也不能因上述设计自动删除。

JSONB 使用边界：

1. `profile` 保留英文名、slogan、模块 `enabled/title/items`、条目 ID、媒体数组与顺序；`contact` 保留私有二维码；`questionnaire` 保留完整问题及选项顺序。缺字段、空标题、空数组与 NULL 不相互替换。原生 JSON 对象入库，不二次编码成 JSON 字符串。
2. 草稿 `ui_config` 保存稀疏覆盖；SQL NULL 表示恢复预设。PATCH 的省略字段保持旧值。只有发布版冻结完整有效 `sceneType/uiConfig`，显式模块标题继续优先于预设。
3. JSONB 数组没有普通元素 FK。产品写入、标签删除、资料/模板引用变更必须走 RPC，在同账号锁内校验归属、重复 ID、长度和媒体 ready 状态。删除仍被任何产品（含归档产品）使用的分类返回 `category_in_use`；删除标签同步清理当前产品的 tag_ids，旧快照不变。
4. 分类/标签唯一名采用 SQLite `NOCASE` 的 ASCII 大小写折叠；其名称排序同样按ASCII折叠键再按ID，不能误用原始大小写名称的C排序。其他原SQLite BINARY文本用C确定排序，不能换成地区排序或Unicode `lower()`。产品列表仍按 `created_at DESC,id DESC`，tagIds 仍按标签名称/ID 排序；搜索 `%/_` 仍当普通子串。
5. 到期时间用带时区时间，`expire_at <= 当前时刻` 到期；旧毫秒时间精确转换，返回值保持原 ISO/数值契约。网关 bigint 转安全整数需显式校验。NUL、损坏 JSON、无效日期、无法证明归属的数据应停迁报告，不自动“修正”。

首批索引保留产品 `(merchant_id,archived,created_at DESC,id DESC)`、模板 `(merchant_id,updated_at DESC,id)`、会话到期、待处理队列及接收端尝试时间；tag_ids 用 JSONB 包含查询并配置适用的 GIN。聚合读取和计数在一次 RPC 内完成，避免逐产品发 HTTP；列表、筛选和勾选 ID 读取明确分页/完整性，不接受网关默认条数截断。

### 发布版、指纹与旧链接

- 原算法必须保留：`v2:` + SHA-256(UTF-8(`canonicalJson([snapshot,contact,questions,cardName])`))；对象键递归排序，数组不排序。复用现有 JS 算法，不能改用 `jsonb::text`、改 hash 版本或漏掉模板名、私有联系、问卷、场景/UI。旧 SQL 恰好使用 JSONB 文本计算摘要，不能复用。[S7]
- 先用只读 RPC 以**单条 SQL 的一致视图**读取全部发布输入及 `merchant.data_version/template.version`；不能假定同一函数内多条 SELECT 在默认隔离级别下天然同一视图。所有影响快照的资料、配置、目录、标签、媒体和模板变更先按固定顺序锁账号，再更新相应版本。Node 构造快照和 canonical_text；发布 RPC 锁定账号/模板，重新检查版本、归属、可用状态。对完整 canonical_text 的 UTF-8 字节重新算 SHA-256，并校验其 JSON 结构等于本次 snapshot/私有资料/问题/cardName；来源版本改变则整次拒绝并有限重建，不用过时快照提交。
- PG 使用内建 `sha256(bytea)` / `encode(...,'hex')` 校验字节摘要，无需假定 `pgcrypto` 已安装。目标环境函数可用性仍列为隔离 PoC 与后续授权联调门槛。[S8]
- 保留所有旧 `revision_id/fingerprint/card/templateId/leadId/visitor_digest`，不合并重复历史 revision。canonical_fingerprint 索引必须**非唯一**：先复用内容相同的 v2，再按现有逻辑查非 v2；旧版优先有 active 链接、最早创建的链接，再按 card / revision ID 确定性选择。摘要相同而内容不同仍返回 `card_revision_conflict`。
- `publish` 复用同模板/同 revision 最早有效分享；`refreshTemplate` 只刷新当前预览，不改选择与旧链接；`syncCards` 仅切同模板 active 链接的 revision，token 不变。历史媒体及私有联系快照必须保留。
- 账号停用/到期只阻止 owner 操作和通知；既有 active 分享继续按冻结版本读取。`required` 填问卷解锁，`optional` 联系可读且可自愿提交，`off` 联系可读且禁止提交。联系 GET/POST/二维码均检查当前 revision，换版返回既有 409；普通失效资源沿用既有 404，不能统一改码。授权不跨访客/card/revision，7 天期限和重复提交语义照旧。

## 4. 必须原子化的 RPC 清单

下列名字是拟定接口，尚未创建。读取接口也通过受控 RPC 投影，不把原始私有表整行返回客户端。

| RPC / 对应现有方法 | 一次事务必须完成的事 |
| --- | --- |
| `owner_session_create / owner_session_revoke` | 微信身份 upsert、旧会话清理、摘要会话创建；注销持久撤销。code2Session 在 Node 完成，不能把微信网络请求放进数据库事务。 |
| `invite_issue / invite_redeem` | 发码与审计同事务；核销锁定会话、身份、账号、邀请码，检查 AppID/有效期/未使用/未绑定/账号状态，绑定及核销同时成功。相同网关请求重试不二次核销。 |
| `merchant_create / merchant_configure / merchant_set_enabled` | 账号及默认聚合资料、审计；配置只写指定字段；停用与 owner 会话撤销原子完成。配置、内容变更维护 data_version。 |
| `profile_save / contact_save / questionnaire_save / product_save / product_archive / term_save / term_delete / template_save / template_refresh` | 引用校验与写入、必要标签清理、聚合版本递增一起完成，避免先删后插中断；过期/停用及会话权限在提交前复核。 |
| `publication_input / card_publish / card_sync` | 读取一致发布输入；原子检查版本、canonical bytes/指纹、复用或新建公开+私有快照，再创建或切换分享指针。不得先插出版再另发 HTTP 建分享。 |
| `visitor_create / card_contact_read / card_contact_qr_read / lead_submit` | 访客与 card 绑定；同一读取检查 card active/current revision、冻结问卷模式及 grant。提交先验 revision（包括新版本 off），再校验答案、访客、submissionKey；同事务写 lead、grant_expires_at、访客续期与 `lead:<id>` outbox。 |
| `notification_settings_save / notification_test_claim` | 绑定 revision 比较、密文保存、旧 pending 取消；测试认领、每接收端限流和测试任务创建同事务。换群与测试结果不得串版。 |
| `notification_claim / notification_finish / notification_recover` | 认领用行锁/`SKIP LOCKED` 与按 rate_key 的事务锁统一检查每分钟 20 次额度；次数、认领期限、fencing 标记与尝试记录同时更新。finish 仅接受对应认领；过期 sending 记 unknown，不自动重发。 |
| `admin_credentials_configure / admin_session_create / admin_session_revoke` | 配置变化以 epoch CAS 轮换凭据并撤销全部旧会话；scrypt 在 Node 校验后，创建会话时再次检查 epoch；退出持久撤销。Origin、HttpOnly/SameSite/Secure、绝对 TTL 保持现有契约。 |
| `media_finalize / platform_media_finalize / platform_contact_save` | 校验对象清单完整、所有者与 ready 状态后记录；平台联系方式与当前二维码指针原子更新，公开读取仅允许当前已保存二维码。 |

共同执行规则：

- HTTP 不能持有跨请求事务。单个业务动作对应一次写 RPC；报错抛异常整笔回滚。涉及多个聚合按统一锁顺序（去重请求 → 账号 → 身份/模板 → 通知设置 → 接收端限流 key → 分享/访客/任务资源）执行。lead_submit 与 card_sync 必须锁住同一分享行并在锁后重读 current revision，先提交的操作决定后者所见版本；联系只读投影使用单条 SQL。访客流程允许锁账号取得一致性，但不能因此增加“账号停用就拒绝旧分享”的新限制。
- 每次内部网关操作固定 request_id，按 scope/operation 存请求摘要与结果；同 key/不同参数拒绝。事务回滚不保留成功记录；提交后响应丢失时复查/重试**相同** request_id，不能另造 ID 重写。自然唯一约束仍是第二道防线，不用过期幂等记录替代核销状态和 lead 唯一键。
- 开通码、会话 token、媒体 ID 等随机值由 Node 在发请求前生成；同一次传输重试复用。去重表只存摘要/实体引用，明文仍由持有该次请求上下文的 Node 返回，进程丢失时不从摘要“恢复”明文。
- lead 重复提交沿用现有规则：同 visitor/card/revision 只有一条；相同 submissionKey 改答案返回 `submission_key_reused`；grant 已过期仍拒绝，不通过重试续授权。问卷多选按发布版选项顺序归一，联系方式题保留当前可选例外。
- 外部 WeCom 发送在事务提交后进行；沿用 5 秒超时、30 秒认领期、明确失败的限量重试及 unknown 人工核对，不承诺外部“恰好一次”。发送前复核有效绑定与账号状态。迁移及联调期间 Worker 默认关闭，不消耗以前的真实发送授权。

## 5. 存储抽象与离线边界

| 拟调整位置 | 实施职责 |
| --- | --- |
| `src/server/storage/create-store.mjs` | 统一工厂，`CARD_STORAGE_BACKEND=sqlite` 默认；`cloudbase-pg` 显式选择。云模式要求环境 ID、地域及服务端 API Key，缺配置拒启，不回退到 SQLite；测试完全显式注入配置，不读取用户私有环境。 |
| `src/server/storage/contracts.mjs` | 按业务能力组织 MerchantStore、ContentStore、CardStore、LeadStore、NotificationStore、PlatformContactStore；对外方法统一 Promise。另设 AdminAuthStore、BlobStore、BackupService，避免凭据、文件字节和备份混入通用 CRUD。 |
| SQLite 适配器 | 包装并逐步抽离现有 `local-merchant-* / local-cards / local-leads / local-notifications / local-platform-contact`，保留本地事务及 BLOB。`openLocalMerchantStore` 原同步入口和 SQLite 专项测试继续有效；异步门面 `await` 同步结果。 |
| CloudBase PG 适配器 | 原生 fetch 传输、超时、返回结构与错误映射，以及具名 RPC 绑定；不实现远程 `database.prepare()`，不向上暴露任意 SQL/跨请求 transaction 回调。HTTP 故障与业务 400/401/403/404/409/429/503 分开映射。 |
| `src/server/domain/` | 抽出纯函数：校验、UI 预设解析、展示筛选、问卷答案、canonicalJson/指纹、公开投影、通知文本。RPC 保留必须在事务内执行的权限、唯一性、状态及版本校验。 |
| 现有路由与服务入口 | 所有 store、getMerchant、管理员会话和媒体调用逐处 await，包括非路由内部组合；不能把 Promise 传给 sendJson。现有 local-server 继续保留回环/Host/生产拒启规则，未来另建可注入 store 的生产入口，不能只删掉保护就称完成部署。 |

接口粒度保持 `redeemWechatInvite/publishCard/syncCards/submitCardContact/...` 等业务命令；认证、HTTP 路径、返回 JSON 和快照规则不因换库重做。新配置还包括 `CARD_CLOUDBASE_ENV_ID`、`CARD_CLOUDBASE_REGION=ap-shanghai`；云存储桶名在以后创建并验收后配置，不能把环境 Storages 的常规桶名直接当作 pgstore bucket。

媒体拆分为独立 BlobStore：SQLite 仍读写本地 BLOB；云端通过 PG 云存储 SDK/HTTP API 上传，DB 只存对象清单。采用“上传临时私有对象 → 校验长度/MIME/哈希 → finalize 元数据 ready → 业务引用”的顺序；业务媒体行仅在 finalize 成功时创建，其存在即表示 ready。**主文件必需；封面和 source 原图关联均保持可选**，只对输入/历史元数据已声明的可选项要求关联完整，未声明封面保持 `hasPoster=false`，不强制生成或补封面。主文件、已声明关联缺失或 finalize 失败不能形成可引用记录，孤儿对象登记后清理。Storage API 自行协调 storage.objects 与对象操作，但应用资料表写入与另一次 Storage API 请求不能组成一个事务；不直接改删 storage.objects 记录。[S9]

保留现有 `/api/.../media/...`、封面、版本参数及平台二维码 URL，由后端鉴权后代理私有字节，保持现有 `Cache-Control: no-store`；不把永久公开 URL 写进历史快照，也不向访客暴露 source 原图。短期签名直出只能作为后续单独评估的性能优化，否则清空平台二维码后旧签名仍可能可用。源图、裁剪图、封面及历史发布版/私有 QR 的引用全部纳入保留和迁移清单。

离线验收设计：

- 本地全套业务/管理员/小程序/后台测试只用临时 SQLite、合成身份、模拟微信/WeCom、注入时钟及临时媒体；不要求云网络、API Key 或真实微信登录。CloudBase 模块仅在云模式加载，不能让本地启动依赖云 SDK 或联网探测。
- 抽取同一业务契约测试集，SQLite 与隔离 PG 两实现共用；保留 SQLite 专项 PRAGMA/BLOB/独立认证库测试。PG RPC 用预先备好的离线 PGlite 或本地测试 PG、合成数据演练；HTTP 超时、提交后断线、401/429/5xx 用本地假网关注入。离线依赖应预装/缓存，测试时不 npm 下载。
- 现有旧 cloud-stage 测试只能证明旧原型，新增网关契约不能靠它替代；依赖缺失的环境跳过要如实记录。目标是本地 SQLite 全部适用测试不因云适配增加网络依赖，不宣称离线模拟证明目标云环境已通过。

## 6. 后续实施顺序与迁移门槛

当前B-2a本地接口已存档、B-2b最小探针已实测清理；用户随后另行授权B-3传输/错误协议与21表基础迁移，现已完成并核验。私有凭据只供明确执行的验证脚本读取；业务云工厂继续拒启。业务RPC切片、桶创建、真实数据读取/导出、正式切换、云托管和真实发送仍未实施，不能从基础表已存在推导为业务已迁移。

B-2a本地交付：66业务命令异步门面、SQLite及独立管理员会话适配完成，原同步实现与断言保留。当前离线全量222项221过0失败1Windows权限跳过，独立复审通过；见[交付](../tests/evidence/step8b-storage-20261130/delivery.md)。cloudbase-pg仍明确拒启，未向目标环境建表或执行RPC。

| 顺序 | 产出与依赖 | 必须通过的验收 |
| --- | --- | --- |
| B-2a 固定基线与异步接口 | 纳入第 8A/联系方式完整候选；先包装 SQLite 门面，再逐路由 await | 既有适用测试全部离线通过；包括管理员 epoch/退出/Origin、平台当前 QR、场景与快照。不能通过改断言掩盖差异。 |
| B-2b 隔离 RPC 与传输验证 | 最小真实探针已通过并清理；业务新迁移/RPC仍先在离线数据库与假网关演练 | 本次不替代业务验收：并发核销只能成功一次；角色缺失/anon/authenticated 越权全部拒绝；跨账号 FK、提交丢响应重试、发布/同步/问卷竞态全部验证。 |
| B-3 传输与21表基础层 | 已完成：版本20261130093226、21应用表+独立meta表、2private helper、201静态错误tuple、原生fetch客户端 | 独立全量264项263通过0失败1Windows权限跳过；目标完整规范catalog与离线一致、21业务表全0、双迁移账一致。仅基础层，不替代业务RPC验收。 |
| B-2c 逐业务切片接入 | 依次覆盖开通/登录 → 资料目录/媒体 → 发布同步 → 联系与 outbox → 后台/平台设置 | 与 SQLite 对照同输入、同错误码、同返回投影、同 v2 指纹；无网络初始化副作用；通知只模拟。 |
| B-2d 媒体与恢复演练 | 完成 BlobStore 与迁移工具，仅操作隔离副本及合成对象 | 原图/裁剪/封面/平台 QR 校验一致，旧 URL 仍按权限读取；失败上传不可引用；备份/恢复及重跑不产生重复数据。 |
| 授权后的环境验收 | 独立确认运行 Key、DDL 与测试资源授权，先使用测试环境或明确隔离测试资源 | SHARED 下私有 schema/RPC/角色 claim、SHA-256、JSONB/时间/大报文、网关错误及权限拒绝实测；包括现有最多 20000 项选择的输入与最大快照尺寸。若超出网关限额，先调整方案，不擅自降低业务上限或拆成部分提交；不以通用文档替代目标环境证据。 |
| 授权后的正式迁移 | 候选固定、恢复演练通过、维护窗口确认 | 先完整备份，再维护窗口单写切换；核对导入清单、旧分享与媒体，人工验收后恢复写入。 |

**替代旧迁移**：当前SHARED唯一基础迁移是 `cloudbase/migrations/20261130093226_card_foundation.sql`，已通过applyMigration落库；后续业务RPC继续以新版本迁移交付，不重写已应用SQL。`src/server/cloud/001-card-stage.sql` 已在文件头及README标记废弃，执行正文逐字节保留供旧离线回归；其专用TCP角色、bytea分享摘要、JSONB::text指纹和旧表范围不得用于当前环境。

正式迁移建议采用短维护窗口、不双写，流程限定为：

1. 另获授权后，对业务 SQLite 与独立管理员认证库做一致备份；从**只读副本**导出，不能用会自动初始化/回填的 `openLocalMerchantStore` 打开源库。数据、媒体、密钥备份分别保护，输出脱敏 manifest。
2. 逐 revision 验证公开与私有快照、旧指纹、链接及媒体引用。缺失历史配置沿用既定“以迁移时有效配置补齐并冻结”的兼容原则，但先在副本预览差异、人工确认；不声称还原原始历史，不改源库，不自动重写指纹。异常 revision 或同 v2 hash/内容不一致则停迁。
3. 保留原实体 ID、分享 token、revision 和原 fingerprint；逐表计数/字段摘要、逐对象字节哈希核对。不存在的历史 grant 保持 NULL，不能因合表赠送授权；开发身份、模拟回执的排除清单单列。真实绑定和邀请保留 AppID 与过期/核销状态。
4. 已确认不延续 owner/访客/管理员的有效会话，切换后重新登录/按冻结规则重新授权：owner 与管理员 session 可不导入；**被 lead 引用的 card_visitors 必须导入**，保留原 token_digest/card/到期时间，并以 `revoked_at=切换时刻` 撤销使用权。leads 及原 grant 期限仍完整保留，但 RPC 要先拒绝已撤销 visitor，不能让历史 grant 继续解锁。未来报告显示会话排除数与访客撤销数；已有 lead、问卷快照和分享 token 始终保留。本确认仅确定迁移策略，正式切换时间与实际数据操作另行授权。
5. 迁移期间与迁移后初始阶段关闭全局 Worker，不改已保存通知配置，也不重发旧 pending/unknown；旧 sending 按不确定结果处理。加密凭据须能用原密钥解封，不能在未核对时自动重绑或发送。
6. 先在写入冻结状态验证目标，再将唯一写入口切到 PG；源库只读保留。目标产生新写入后，回滚必须先冻结写入、导出并对账增量，不能把环境变量切回旧 SQLite 就宣布恢复。迁移负责人与用户共同批准恢复写入。

恢复范围还要覆盖独立管理员凭据/epoch、媒体与 WeCom 加密密钥；不得恢复旧有效管理员会话来“修复”退出状态。云端备份导出能力与恢复耗时仍待环境验收，现有 SQLite 备份工具不是 PG 恢复实现。

## 7. 已确认的决策与主要风险

| 决策 | 推荐及实际影响 |
| --- | --- |
| 接入与权限 | 接受 HTTP Data API + 环境级服务端 API Key、后端统一鉴权与 RPC 内显式角色检查。service_role 权限较大，无法沿用旧 TCP 专用角色的细粒度隔离；若要求更强隔离需另评估成本及部署方案。 |
| JSONB 合并范围 | 接受上述 21 表和 JSONB 聚合。收益是减少重复映射和多请求写入；代价是数组归属/标签删除等约束必须由受控 RPC 维护，不能开放直接表写入。PG 目标联调通过前不读写真实数据。 |
| 正式切换方式 | 推荐短维护窗口、无双写，保留旧分享/版本/资料；推荐重置会话及临时 grant。维护时长先通过隔离迁移测量，不现在承诺分钟数；目标有新写入后需要增量对账才能回滚。 |
| 运行与费用 | 本方案只决定持久层，不开通云托管，也不承诺 40 元/月覆盖计算、媒体流量和 PG 用量。后台现有限流是每进程预算；第一版运行拓扑须确认，未经共享限流和 Worker 并发验收不能直接多副本扩容。 |

## 8. 核查来源与状态

本地依据：`local-merchant-store.mjs`、`local-merchant-content.mjs`、`local-cards.mjs`、`local-leads.mjs`、`local-notifications.mjs`、`local-wechat-auth.mjs`、`local-admin-auth.mjs`、`ADMIN_AUTH.md`、`local-platform-contact.mjs`、`local-ui-config.mjs`、路由/服务入口与相关测试源码；以及项目记忆、技术决策和旧云端 SQL。旧技术决策仍有“管理员认证未交付”等历史状态，本方案以当前工作区实现为准。

- [S1：CloudBase 官方工具文档，TenantType 与 SHARED 限制](https://github.com/TencentCloudBase/CloudBase-AI-Toolkit/blob/main/doc/mcp-tools.md#queryenv)
- [S2：PG 初始化与 REST / 鉴权](https://docs.cloudbase.net/database/postgresql/initialization)
- [S3：RPC、事务与 EXECUTE 权限限制](https://docs.cloudbase.net/database/postgresql/rpc)
- [S4：JS SDK 初始化与 Node.js 鉴权](https://docs.cloudbase.net/api-reference/webv3/initialization)
- [S5：旧 Node SDK 停止维护提示](https://docs.cloudbase.net/api-reference/server/node-sdk/initialization)
- [S6：API Key 类型与使用边界](https://docs.cloudbase.net/api-reference/webv3/api-key)
- [S7：本项目现行快照与指纹实现](../src/server/local-cards.mjs)
- [S8：PostgreSQL 内建 SHA-256 与字节转换](https://www.postgresql.org/docs/current/functions-binarystring.html)
- [S9：PG 云存储](https://docs.cloudbase.net/storage/pg/introduce)

独立方案复核：审查者只读对照现有源码及关键测试，发现“可选封面/source 被误写为必需”一项兼容问题，已修正并复核关闭；新增的复合 FK、发布输入一致视图和分享锁定规则复核未发现明确新矛盾。这是方案静态复核，不是实现验收。

B-1 交付只包括本方案文档；当时 120 份现有源码文件哈希核对无变化，未执行应用回归、隔离建表或云端数据面测试。用户随后确认V1，B-2a完成本地重构并存档；B-2b完成最小云端探针并清理，见[实测记录](cloudbase-pg-rpc-verification.md)。这不替代业务RPC、权限/限额、媒体或正式迁移验收。

B-3当前结果与后续B-4建议见[交付记录](../tests/evidence/step8b3-pg-foundation-20261130/delivery.md)。以上历史“未建表/未读运行Key”是各阶段当时边界，当前以B-3本节及版本化迁移记录为准；未读取真实SQLite或导入真实资料。
