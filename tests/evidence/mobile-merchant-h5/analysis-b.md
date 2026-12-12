# 手机商家工作台独立分析 B

日期：2026-12-12。角色：只读独立分析 B。分析基线：`b69ae3d`，当前分支 `feat/mobile-merchant-h5`。本报告未读取分析 A，未修改正式代码、小程序或 mini-formal，未访问生产、云、真实业务库及桌面浏览器。工作树原有未提交资料存在，保持原状。本轮只新增本报告，没有运行应用或测试；以下“必要测试”是交由实施和独立测试角色执行的清单。

已实际读取工作区及项目 AGENTS、软件开发 SKILL、软件开发长期偏好、项目索引/项目记忆相关当前记录、`docs/mobile-merchant-h5-task.md`。规定的 `Skills/ui-design/preferences/preferences.md` 当前不存在，实际读取了父调度指定的 `Skills/ui-design/01-规范与流程/01-个人规范.md`，未声称读取缺失文件。

## 一、结论

建议本轮采用 **SQLite 本地 MVP 完整实现 + `/api/mobile` 独立入口 + 独立 HttpOnly Cookie 承载的 30 天随机商家 Token**。复用既有商家、款式、分类、媒体、首页和联系方式数据及 store 业务方法，避免将总控接口开放给商家。不复用微信身份/会话，不改总控 Cookie 或一日会话约束，不用浏览器 localStorage 保存 Token。

PG 当前请求 actor 与 SQL RPC 均建立在微信 owner 上，不能仅在 HTTP 层把手机号商家当成 owner 或 service。父调度已经明确本轮只做本地 MVP，因此 PG 缺少新能力时返回明确 503 并在读取请求体、验证密码或写库前失败关闭，不把手机号凭据放 SQLite、业务放 PG 形成双存储认证旁路。未来 PG 适配另开任务，不新增本次无需的云迁移/RPC。

## 二、现状证据

| 事实 | 源码位置 | 对本轮的影响 |
| --- | --- | --- |
| `/api/admin` 前缀统一执行总控会话检查，写入还做 Origin 检查 | `src/server/local-server.mjs:169–172,201–210` | 只在这个前缀新增商家手机号设置/重置入口，不能复用总控内容 API 给手机商家 |
| 当前商家鉴权分微信会话与本地开发 Map 会话；二者都核对 merchantId | `src/server/local-server.mjs:131–145` | 不延长原 `sessionTtlMs`，不伪造 openId，也不把商家 Token 注入 `/api/dev/sessions` |
| 原 HTTP 会话配置有一天上限 | `src/server/local-server.mjs:444`；`src/server/storage/domain/admin-auth.mjs:81–82`；`src/server/storage/cloudbase-pg/identity-adapter.mjs:274–276` | 30 天须使用独立常量和表，修改共享上限会扩大微信/总控权限 |
| 商家 ID、启停、到期、UI 配置是既有商家行；`getCompany` 对停用/到期执行拒绝 | `src/server/local-merchant-store.mjs:34–51,80–93,274–284` | 手机会话查询必须每次重新读商家状态，不能只信登录时缓存 |
| 停用当前撤销的是微信会话 | `src/server/local-merchant-store.mjs:212–225` | 新增手机会话撤销，且启用后旧手机 Token 不应复活 |
| 产品、分类、标签及媒体已有 merchant_id 隔离；媒体/分类/标签关联在保存时再次校验归属 | `src/server/local-merchant-content.mjs:27–83,125–139,418–447` | 可复用业务模型；必须保持所有查询均带 merchantId |
| 产品已支持最多 9 张图片、简介、单分类及标签；`schemaVersion:2` 明确拒绝 categoryId | `src/server/storage/domain/content.mjs:133–138` | 若手机用现成分类，应走既有非 v2 产品写契约，不能盲目给所有 body 加 schemaVersion:2 |
| 产品上下架为 archived；删除为 deleted_at 软删，均按租户限定 | `src/server/local-merchant-content.mjs:451–458,508` | 复用现有状态，不新建“上架”第二份布尔值，不硬删媒体 |
| 首页有六个底层模块，产品无 featured 字段；featured 是带 id/title/description/mediaIds 的首页条目 | `src/server/storage/cloudbase-pg/ui2-content-rules.mjs:3,14–23` | “主打”必须明确映射并保持数据同步，不能只在 H5 localStorage 中记一个标记 |
| 首页保存使用 expectedDataVersion 并回读新内容；触发器覆盖主要业务表 | `src/server/local-merchant-content.mjs:85–91,463–499` | 手机首页直接复用 CAS 机制；409 不能假装保存成功 |
| hero 校验拒绝 false，布局拒绝隐藏，投影再次强制 enabled=true | `src/server/storage/cloudbase-pg/ui2-content-rules.mjs:18,26,29–33` | 只给 UI 加开关没有效果，必须有本地存储/读回兼容扩展 |
| 联系方式 v2 的微信号另存于同一 JSON 文档；旧 GET 会去掉微信号 | `src/server/local-merchant-content.mjs:246–259,501` | 手机读取带 `schemaVersion=2`，保存带 `schemaVersion:2`，复用现成字段并保留问卷模式 |
| 媒体有归属、魔数/MIME/大小验证；本地上传先落媒体，产品后关联 | `src/server/local-merchant-content.mjs:171–210,418–425`；`src/server/local-content-routes.mjs:47–60` | 上传队列可直接复用 multipart 语义，不能以文件扩展名取代服务端验证 |
| v2 上传与配额已有 wrapper，按真实 BLOB 汇总 | `src/server/local-merchant-store.mjs:313–317`；`src/server/local-media-quota.mjs:12–21,30–49` | 手机压缩后再上传，保留 300 KiB v2 图片策略和账号配额；不要绕开 composed.uploadMedia |
| 管理端已有压缩器和 FormData 生成器 | `src/admin-web/media-upload.js:5–29,37–38` | 可抽成/引用共用模块，上传进度需要 XHR upload 事件或等效实现；原 fetch 不提供真实进度 |
| 管理端请求使用 same-origin Cookie；创建及配置 UI 有明确入口 | `src/admin-web/app.js:135–143,993–1021`；`src/admin-web/index.html:155–178` | 可在账号管理增加独立的“手机登录”设置/重置小弹窗，不把登录密码混进展示联系方式 |
| 密码已有异步 scrypt、盐、恒时验证 | `src/server/storage/domain/admin-auth.mjs:7–8,30–56` | 复用密码计算机制，新增手机领域错误；勿直接把总控配置错误暴露给商家 |
| store 门面是明确白名单方法，额外 provider 方法不会自动穿透 | `src/server/storage/contracts.mjs:39–45,51–68,86–90` | 新增 optional mobile 能力组/独立服务入口，不只向 SQLite provider 添方法而忘记异步门面 |
| PG 只允许 admin/owner/service/public 四类 actor；owner 必须带 appId | `src/server/storage/cloudbase-pg/identity-adapter.mjs:68–78` | 手机 Token 不是现成 PG owner，不能假称“PG 自然支持” |
| PG HTTP actor 从路由和 Token 推导，商家 Bearer 被当微信 owner | `src/server/storage/cloudbase-pg/business-runtime.mjs:152–162` | 当前生产语义不能直接承接新 Token；新前缀应 fail closed |
| 发布表存 snapshot/fingerprint，分享表引用 revision_id，联系方式独立版本 | `src/server/local-cards.mjs:22–45` | 手机内容写入不得调用 refresh/publish/sync 或更新任何旧 revision/share |
| 既有回归明确要求资料/配置修改、重启不改变旧分享；disabled/expired 旧分享仍保持旧契约 | `tests/server/card-config-snapshots.test.mjs:50–67,73–112,115–148,247–284` | 拒绝手机工作台访问与旧公开分享可访问是两个边界，不能一起改 |

## 三、推荐的最小实现

### 3.1 手机凭据与 30 天会话

在同一个隔离业务 SQLite 内增量创建两张表，避免跨库重置事务和基于文件的 JSON 账户列表：

- `mobile_merchant_credentials(merchant_id PK/FK, phone UNIQUE NOT NULL, password_verifier NOT NULL, credential_epoch NOT NULL, updated_at)`；每个商家一个手机登录，手机号全局唯一。手机号是登录凭据，与 `company_contacts.phone` 分离，编辑公开电话不得改变登录账号。
- `mobile_merchant_sessions(token_digest PK, merchant_id FK, credential_epoch, created_at, expires_at, revoked_at)`；merchant_id、expires_at 建索引。Token 用 `randomBytes(32).toString('base64url')`，库中只存 SHA-256 摘要，不能回显 verifier、原密码或 Token。

`POST /api/mobile/auth/login` 仅收 phone/password；成功发独立 Cookie，例如 `card_mobile_session`，`HttpOnly; SameSite=Strict; Path=/api/mobile; Max-Age=2592000`，HTTPS 时 Secure。本地 HTTP loopback 不添加 Secure。返回最小 merchant 与 expiresAt，不返回明文 Token；`GET /api/mobile/auth/session` 恢复登录；`POST /api/mobile/auth/logout` 撤销当前 Token 并清 Cookie。Cookie 到期与数据库 `expires_at` 同时约束，固定绝对 30 天，不在每次请求时滚动延期。

管理入口建议 `GET/PUT /api/admin/merchants/:id/mobile-login`：读取只回 phone/configured/updatedAt；PUT 设置或重置 phone/password，严格字段白名单。只由已有 authorizeAdmin 授权，读完 body 后再授权。登录口错误统一为手机号或密码不正确，不区分未知账号、重置状态、缺少 verifier；已正确认证但账号停用/到期可给明确状态。手机号校验先采用中国大陆 11 位规范；国际号码当前是否需要，资料未给出，属于本地实现前应明确记录的假设。

密码规则应单独定义并在管理端显示一致的最小长度。可直接沿用当前 scrypt 辅助的 12–128 位规则；如果使用较短密码需提取纯 KDF helper，不能放宽总控密码配置。登录限流至少限制 IP、手机号及全局 KDF 并发；未知号码也做 dummy KDF，避免差异时间并阻止高成本并发耗尽本地服务。日志及审计只记事件和商家 ID，不记密码、Token、完整凭据 body。

凭据读取和 KDF 是异步步骤。生成会话前，必须在事务内重新校验商家启用/未到期及凭据 epoch 未变；重置凭据同一事务提升 epoch 并撤销该商家全部手机会话。这样“校验旧密码途中发生重置”也不会签发可用旧会话。更换手机号同样撤销；重置不影响其他商家的会话或总控会话。

停用时同一事务撤销该商家手机会话，保留原微信撤销。到期每次请求实时检查；配置为已过期时建议也撤销手机会话，保证续费后旧 Token 不会重新生效。只在 HTTP 中检查 enabled 但不撤销，会出现停用后重新启用使旧 Token 复活的问题。

### 3.2 独立路由与租户边界

所有手机业务路由放在 `/api/mobile`，不让手机 Cookie 参与原 `/api/merchants` 的微信/开发会话逻辑。手机 URL 不含 merchantId，由会话得出。可将授权后的 URL 映射成现有 `dispatchLocalContent` 使用的内部 `/api/merchants/<serverDerivedId>/...`，继续使用 store 方法，原 request 及公开路由不改写。映射前用明确路由/方法白名单，禁止宽泛代理所有 owner/admin 资源。

必要手机能力只包括款式 CRUD/上下架、分类 CRUD、首页 GET/模块/布局保存、联系 GET/PUT、媒体上传/读取/使用量。问卷、通知、模板、发布、同步、总控操作、开通码和解绑不在本轮手机权限中。总控 Cookie 单独存在也不能代替手机会话；手机 Cookie 无论怎样改名/重放也不能授权任何 `/api/admin` 请求。

每次读请求校验会话 epoch、撤销/到期和商家状态；每次写在读 body 前和读完后校验，真正写事务仍检查商家状态。任何 product/category/tag/mediaId 由 body 提供时，都以会话的 merchantId 限定查询，不能信 body 中的 merchantId/accountId/role。应拒绝无用身份字段。`img` 可直接请求带 Cookie 的 `/api/mobile/media/:id`，无需在 URL 暴露 Token 或异步获取 Bearer 图片。

### 3.3 款式、分类、主打、下架与删除

推荐手机“分类”直接复用既有 `catalog_categories` 单分类。产品保存复用原 `saveProduct`，不传 `schemaVersion:2`；联系方式/媒体等仍分别遵循其 v2 契约，不能全局取消版本字段。编辑产品时保留原 tagIds 与未编辑字段，避免 `rules.product` 默认空数组清掉现有标签。备选用 tags 作为“分类”可更贴合现 v2 标签展示，但会把单分类语义变成多标签；本轮用户明确叫分类，没必要变更概念。

`featured` 现存条目没有 productId。最小方案是在手机添加主打时使用产品 ID 作为条目 ID（与已有自定义条目 UUID 区分），title 从款式名、mediaIds 取第一张图、description 受 20 字既有限制；读取时以产品 ID 推导是否主打。由专用 mobile store 事务封装产品保存、主打勾选、上下架、删除及首页 featured 更新，不能依赖浏览器两次独立请求完成：

- 勾选主打：校验本租户、未删除且已上架；事务添加/更新产品映射条目。
- 编辑已主打款式：同事务同步名称和首图，保持 featured 其他条目/排序/模块开关。
- 取消、下架、删除：同事务移除对应主打条目；不让首页继续显示已下架内容。
- 上架：默认不自动恢复先前主打，避免意外重新推荐；若保留“主打”历史状态需新字段，超出最小模型。

不删除已有自定义 featured 条目，也不批量把“title 或图片相同”当关联；这类旧数据无法证明属于某产品，必须保留。软删只标记 deleted_at，媒体依然保留；失败上传/取消表单可能留下未关联媒体，计入现有配额，暂不自动清理，以免删除旧分享仍使用的对象。上传 POST 当前无 requestKey，因此网络响应丢失后重试可能产生重复媒体；MVP 应保留已收到的 mediaId、仅重试失败项并记录不确定状态，不宣称上传完全幂等。若本轮实现需保证未知响应重试不重复，应加租户范围的稳定 upload key，而不是按文件名去重。

### 3.4 首页门面开关与旧快照

底层六模块已有品牌门面和主打等配置，不新增第二份首页 JSON。保留 hero 默认 true、旧字段和旧读契约。对 **SQLite 本地手机专用** 验证/投影增加 `allowHiddenHero` 显式选项，默认 false：手机读写传 true；PG、总控现有入口、原微信接口仍使用默认，拒绝隐藏的历史契约不被本轮无意扩展。手机保存将 `home.modules.hero.enabled` 明确写入既有 `company_details.contents`，重新读取时必须保留 false，不能被 projectHome 的强制 true 覆盖。

该选项可通过 local store 的 mobile home 包装方法传入；不要粗暴将保存前 false 伪装 true、保存后再只改前端状态。首页所有 mobile 增量读写（含另一模块保存、featured 同步、layout）都必须使用同一允许隐藏的投影，否则后续保存会把门面恢复 true。

备选是全局取消 hero 必显但保留默认 true，改动少且旧已存快照仍可不变；它会扩大 PG/旧 owner/admin 的协议语义，需要验证更多契约，不适合本轮本地 MVP。现 `storage/domain/cards.mjs:231` 对新发布仍强制包含 hero；本轮手机不提供发布功能，因此不顺便改发布选择逻辑。以后要求新的分享也尊重门面隐藏时单独确认并适配发布规则。

普通手机内容保存后，手机/总控重新读取应看到同一个当前业务源数据；旧公开分享仍由 card_publications/shared_cards 决定，不能因“立即读到”触发自动 sync。任何本地增量迁移只创建新认证表/索引，禁止重写 card_publications.snapshot/fingerprint、card_contact_revisions 或 shared_cards.revision_id。

## 四、必要测试与风险顺序

1. **认证持久化**：管理端设置手机号密码→手机登录→服务重启后会话可恢复；SQLite 无原密码/Token；30 天前有效、到期时刻及以后拒绝；Cookie 属性/Path/退出清理正确。未知手机号/错密码反馈一致，限流/KDF 并发可测。
2. **重置与状态撤销**：两商家多会话，重置 A 仅撤销 A；更号旧号不可登；密码校验中途重置不能签发旧 epoch 会话；停用/到期阻止读、写和媒体，重新启用/续期旧 Token 仍无效。请求体读取期间撤销也拦截写入。
3. **角色边界**：手机 Cookie/Bearer/伪造 role/merchantId 对所有 admin 路由 401/403；总控 Cookie 不能免手机登录；微信 Token 与手机 Token 不互通；手机不能调用模板、问卷、通知、发布同步等未授权能力。
4. **租户与文件**：A 读/改/删除 B 产品、分类、媒体及引用 B 图片/分类均拒绝；响应和数据库均无 B 泄漏/改动。HEAD/Range/图片路径同样检查，不能只有 JSON API 隔离。
5. **完整内容流程**：多张真实格式图片压缩至 v2 上限，进度、单项失败/重试、相机/相册 input 属性、取消/切账号后迟到响应不回填；创建/编辑分类与简介、上下架、软删落库；编辑保留历史标签；上传失败不能提交空/失效 mediaIds。
6. **主打原子性**：主打产品编辑、下架、删除后首页同步；注入首页写失败，产品与 featured 一起回滚；保留所有历史自定义条目；跨商家产品 ID 不得进入首页。
7. **首页 CAS 与门面**：默认门面 true；关门面后重载仍 false；编辑其他模块、主打或 layout 不恢复 true；并发总控/手机产生 409 而非覆盖；其他五模块开关与内容正确。
8. **旧分享保护**：先发布合成名片，记录 publication/contact revision/shared row 原始字节和媒体摘要；执行全部手机编辑/主打/上下架/删除/联系方式/门面及服务重启后逐字节一致；旧分享 GET 与媒体保持原版本。沿用 `card-config-snapshots`、`ui2-content`、`ui2-cards`、媒体与 admin-auth 相关回归。
9. **存储能力边界**：现有 SQLite fixture 未提供 mobile 能力时旧功能仍工作；新本地 store 暴露全部 mobile 方法且 async 门面可达；PG/假 provider 缺能力时新路由 503，无网络/云调用、无 SQLite 旁路创建，旧 PG 路由不变。
10. **受保护文件**：按 `.tmp/mobile-merchant-h5/protected-baseline.json` 复核小程序及 mini-formal 字节哈希无变化；隔离本地库路径明确，禁止读取真实库来证明“兼容”。

仍未知：手机号是否支持国际区号、账号密码最小长度产品要求、已有自定义主打条目是否希望绑定现有款式、未来生产 PG 是否接受该入口、手机对 iOS HEIC 图片是否要求浏览器之外的转换能力。这些不阻止本地 MVP，须在实施说明中保留假设；不能以本地 Chrome 压缩通过宣称 iPhone 相机原生格式已验证。

最高风险依次是：总控与商家权限串用、重置竞态/停用恢复 Token、下架主打残留、旧分享媒体误删、hero false 被后续保存覆盖、PG 借 service 绕过租户，以及重试重复上传。以上均有具体本地可验证断言，无需生产访问。
