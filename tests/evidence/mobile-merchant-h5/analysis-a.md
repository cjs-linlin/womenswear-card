# 独立分析 A：手机商家工作台后端最小实现

日期：2026-12-12。只读分析基线 `b69ae3d`，分支 `feat/mobile-merchant-h5`；未查看分析 B，未操作生产、真实库、云资源、桌面或浏览器，未修改小程序及正式副本。本报告为代码调查和建议，不是实施、运行或验收通过证明。

已读工作空间及项目 AGENTS、任务说明、软件开发技能与其长期偏好。指定的 `Skills/ui-design/preferences/preferences.md` 缺失，实际读取 `Skills/ui-design/01-规范与流程/01-个人规范.md`；按当前明确的手机端规范执行。现有未提交资料不是本任务基线成果，不应夹带提交。

## 结论

建议本次完整交付 **SQLite 隔离本地 MVP**：新建独立的商家手机号密码凭据、30 天不透明随机Token会话与 `/api/mobile` 路由，Token置于独立HttpOnly Cookie；手机路由复用既有业务 store 方法及业务数据，不复用总控权限。对未明确支持的后端启动/访问时 fail-closed，明确报告 PG 手机身份尚未适配。不要为了手机号登录把 PG 请求改成 service/admin actor，不伪造微信身份，不改变原小程序接口。

增加 PG 支持需要身份 actor、RPC/SQL 授权及媒体链路协同变更，超过此次只在本地完成的最小范围。保留清晰可扩展的存储能力契约，但不宣称本地 MVP 可以直接部署现有 PG 生产环境。

## 已核实的代码事实

| 事实 | 代码位置 |
| --- | --- |
| SQLite/PG 由显式后端工厂选择；PG 需环境与服务包检查，不是 SQLite 的透明 SQL 替换 | `src/server/storage/create-store.mjs:4,32,60` |
| 本地 store 通过异步 facade 暴露业务方法；扩展能力需同时加入 facade，否则原始 store 有方法也无法通过 factory 调用 | `src/server/storage/contracts.mjs:5,39,53,90`，`src/server/storage/sqlite-adapter.mjs:12` |
| 总控是独立 cookie；`/api/admin` 全路径先做 admin 会话及 Origin 检查 | `src/server/local-server.mjs:169,201,209`，`src/server/storage/domain/admin-auth.mjs:10,115,135` |
| owner 现有入口只认微信 Bearer，或本地 dev 会话；merchantId 必须与会话归属一致 | `src/server/local-server.mjs:121,131,184` |
| PG HTTP actor 仅识别 admin cookie 或 owner(appId+tokenDigest)，否则 public | `src/server/storage/cloudbase-pg/business-runtime.mjs:154` |
| PG actor 校验只允许 admin/owner/service/public；owner 必须有 appId；不能只在 HTTP 新增手机号验证就调用现有 PG owner 方法 | `src/server/storage/cloudbase-pg/identity-adapter.mjs:68,168`，`src/server/storage/cloudbase-pg/business-bus.mjs:59` |
| PG生产启动强制固定 readiness 表/RPC/迁移清单，新增身份 SQL 不可能只丢一个脚本便算兼容 | `src/server/storage/cloudbase-pg/production-runtime.mjs:59,88` |
| 本地商家 availability 同时检查 enabled 与 expireAt，原有业务写入通过 getCompany 再检查 | `src/server/local-merchant-store.mjs:34,47,273,287` |
| 商家配置、首页、样衣、分类和媒体已有租户字段；媒体、分类、标签引用均验证相同 merchantId | `src/server/local-merchant-content.mjs:13,125,282,418` |
| 首页现为 hero + business/categories/featured/factory/cooperation，共六个存储模块；hero 名称和描述来自权威 profile | `src/server/storage/cloudbase-pg/ui2-content-rules.mjs:3,29`，`src/server/local-merchant-content.mjs:480` |
| 首页写入使用 expectedDataVersion，保存后返回最新版本；简单样衣写入没有同样 CAS | `src/server/local-merchant-content.mjs:463,480,497` |
| 样衣上下架用 archived；删除是 deleted_at 软删，保留媒体 | `src/server/local-merchant-content.mjs:338,451,508` |
| 多图是样衣 mediaIds（最多9张），不是独立样衣图片表；分类和标签都存在，但 schemaVersion:2 的 product 拒绝 categoryId | `src/server/storage/domain/content.mjs:133` |
| “主打”是首页 featured.items 的独立图文条目；当前 product DTO 无 featured 布尔字段 | `src/server/storage/cloudbase-pg/ui2-content-rules.mjs:18`，`src/server/local-merchant-content.mjs:317` |
| 资料保存与旧发布版独立；新 revision 只在 publish/sync 建立；公开媒体按 snapshot 资产白名单读取 | `src/server/local-cards.mjs:254,286,305,321,376` |
| 现有后台压缩可复用（JPEG输出、300KB限制、取消信号），其 media-policy 是只读映射到小程序既有文件；不能去改该受保护文件 | `src/admin-web/media-upload.js:1,14,40`，`src/server/local-server.mjs:38` |
| 现有总控内容会话处理 CAS 与不确定写重试，但整个类路径固定为 admin，手机页不能直接使用它 | `src/admin-web/admin-api.js:18` |

## 建议的最小身份与路由设计

1. 新的 `MerchantMobileAuth` 能力只服务手机号凭据和手机会话。建议方法：`getMerchantMobileCredentialSummary(merchantId)`、`setMerchantMobileCredentials(merchantId,{phone,password})`、`loginMerchantMobile({phone,password})`、`getMerchantMobileSession(token)`、`revokeMerchantMobileSession(token)`。总控凭据设置由 admin route 保护；商家登录只有 phone/password，不允许 role、merchantId、enabled、expireAt 等客户端字段。
2. 凭据表建议 `merchant_mobile_credentials(merchant_id PK/FK, phone UNIQUE NOT NULL, password_verifier, credential_epoch, updated_at)`；会话表 `merchant_mobile_sessions(token_digest PK, merchant_id FK, credential_epoch, created_at, expires_at, revoked_at)`，merchant/expiry索引。30天为固定 `createdAt + 30*24h`，不按读取滑动延长。数据库只存 SHA-256 token 摘要，32字节随机token只通过Set-Cookie传给浏览器，和管理员/微信会话完全分表。Cookie独立命名（如card_mobile_session），`Path=/api/mobile; HttpOnly; SameSite=Strict`，HTTPS再加Secure；本地HTTP保持可测，非本地HTTP不得带生产身份。退出清Cookie必须保持相同Path。摘要/会话接口不回传token，前端不使用localStorage/sessionStorage存token。
3. 密码用项目已使用的 scrypt 参数/常量时间比较；可抽公共加密助手，避免直接把管理员配置错误用于商家密码校验。新密码长度策略须固定并展示。手机号规范化到唯一形式（本任务可限定中国大陆11位），拒绝多义输入与额外字段；密码不能 trim 后存储或比较。凭据摘要仅返回已配置状态与手机号，不返回 verifier/epoch/token。
4. KDF 在数据库事务外异步完成，不能塞进现有同步 `transaction()`。签发时事务内重新核对 credential_epoch、商家启用/到期状态，防止密码重置或停用发生在KDF期间后仍签发有效token。重置密码/改号要原子更新epoch并撤销该商家全部手机会话，其他商家/总控/微信会话不受影响。
5. 每次手机请求根据token查会话、epoch、expiresAt，再读当前商家可用状态，不能缓存30天的enabled/expiry。写请求在读body/上传后再次检查（现有owner路由已经这样处理）。停用期间会话立即不可用；建议停用时也撤销全部手机会话，重新启用不恢复旧token；到期若只动态拒绝、续期可恢复旧token必须明文记录策略，推荐到期会话判无效后不恢复。
6. 建议同源 `/api/mobile/auth/login|session|logout`；`/api/mobile/home|home/:module|home/layout`、`contact`、`categories`、`products[/:id[/status]]`、`media/upload|usage|:id`。业务merchantId只取会话，URL不暴露可任选租户。总控设置接口独立为 `/api/admin/merchants/:id/mobile-credentials`，由已有authorizeAdmin保护。
7. 手机API只允许Content/Media白名单，不转发任意store方法、任意path或resource；不接总控batch/config/unbind/operations/notificaton/test等能力。管理员cookie不能登录手机API；手机cookie不能调用admin，也不能冒充微信owner。所有写操作（含登录、退出）做同源Origin检查，拒绝缺失/跨站来源；Cookie方案不能省略CSRF保护。独立Cookie让私有媒体img请求自动带手机身份，避免前端token泄露。
8. 登录失败统一文案，复用每IP/全局窗口和并发KDF上限理念，限制请求体、手机号尝试频率，未知号码也跑同成本假hash。所有响应 no-store；token不进URL、日志、报告、PWA缓存。退出/401时清视图，切换账号取消旧上传和旧请求，避免旧请求返回写进新账号视图。仅`/api/mobile`读专用Cookie，不接受admin Cookie或微信Bearer自动降级。

## 业务复用与边界

- `getHome/saveHomeModule/saveHomeLayout`、`getContactV2/saveContact`、`listTerms/saveTerm/deleteTerm`、`listProducts/getProduct/saveProduct/setProductArchived/deleteProduct`、`uploadMedia/getMedia/getMediaUsage` 作为唯一业务路径。手机保存后读这些方法的新内容；不建第二套目录或同步任务，不把adminSaveContent暴露给手机。
- 分类继续用既有 categories 表及 categoryId，产品请求不附 `schemaVersion:2`（该版本明确只支持标签）。保留原 tagIds/SKU/媒体，编辑不要因为表单不展示字段就清空旧值。若改统一 v2 语义需另议，不能随手删除规则。
- 主打推荐使用额外关联表 `mobile_featured_links(merchant_id, product_id, item_id)`，只记录现有业务间关系，不复制第二套样衣。设主打时复制当前样衣主图、名称、20字以内简介到 `featured.items`，使用稳定itemId；该项对象保持现有schema（不随手塞sourceProductId，严格validator会拒绝）。样衣编辑更新关联项，下架/软删事务内移除关联项，上架不擅自自动恢复主打；保留未在映射表中的人工featured。必要时列表由映射返回featured状态。切主打、商品状态与home.featured同步必须放同一个SQLite事务，不能由前端连续两次HTTP凑原子性；失败回滚。备选仅改首页不建映射无法可靠区别人工项和产品项，不推荐。
- 媒体复用 multipart 上传，压缩后逐文件上传，UI保留已成功mediaId，失败只重试失败项，统一abort，限制并发。真实上传进度可用XHR upload事件；压缩阶段与上传阶段分开。服务端继续按文件魔数/大小/配额验真，客户端压缩不构成安全保证。手机私有媒体URL放`/api/mobile/media/:id`以带同一HttpOnly Cookie；服务端仍按当前session merchantId验证，不开放通用静态文件。不将token拼接媒体URL，PWA不得缓存私有媒体/业务响应。
- 样衣删除继续软删；不得删除其媒体BLOB，因为旧发布快照可能引用。取消编辑或失败上传产生孤儿媒体，MVP保留并统计配额即可；不要在本任务引入未经核实的物理媒体GC。主打/首页媒体也同理。
- home CAS 409应保留编辑草稿、重新读取最新版本后让用户重试；不要无条件覆盖新版本。一次并行保存多个模块不能携带同一expectedDataVersion，需顺序串行并更新版本或提供原子命令。
- 所有修改禁止主动调用 publishCard/syncCards/refreshTemplate。回归必须保存旧卡revision、JSON及媒体内容，编辑/上下架/软删/联系修改后逐字节核对旧卡仍旧值；新的owner内容应立即为新值。

## 品牌门面开关的补充裁决建议

用户当前明确要求品牌门面也有开关，不能展示一个永远保存失败的控件。现有拒绝点共有：`ui2-content-rules.mjs:18` module validator、`:26` layout validator、`:33`投影强制true；PG读取校验 `ui2-content-adapter.mjs:24`；发布投影 `domain/cards.mjs:231`始终选hero。因此只改前端或只删一处校验均不完整。

本地最小建议：共享规则增加**显式可选能力参数**（默认仍保持hero必显），只在SQLite内容实现启用 `allowHeroHidden`，首页读/写投影使用同一参数，缺省历史数据仍true；存储沿用既有 `home.modules.hero.enabled`，不创建H5私有副本。PG适配器不启用该能力且手机API fail-closed。返回false只改变当前owner资料投影，不触碰任何既有publication JSON；现有publish投影仍保持历史hero必选契约，手机MVP也不提供发布入口。交付清楚说明当前开关已持久化，但旧分享不会更新；新分享对hero隐藏的完整支持另需适配发布schema/小程序展示，不能声称这轮已完成。备选为直接全局支持hero false，但会扩大PG校验、发布与小程序显示兼容面，本次不推荐。

如验收要求是“小程序新内容也必须立即隐藏品牌门面”，在禁改小程序与保留现有发布契约的约束下尚未证明能成立，需实施时明确标记该未支持的展示范围，不能将H5局部隐藏当作所有端通过。

## PG 后续适配契约（本次不实施）

必须新增独立商家手机actor（例如 `merchantMobile` + tokenDigest），同步identity-adapter、business-bus actor校验及SQL ui2_authorize/各旧content/media授权；credential/session RPC独立表并锁定merchant归属。签发及重置可由service/admin专用RPC处理，业务读写仍以手机actor调用，不用runWorker绕过授权。RPC descriptor、manifest、readiness、migration契约、mock/PGlite harness和媒体流式控制都要更新。测试跨总控/微信/手机会话组合，所有read/write/上传/流式媒体路径要相同租户判断。未做前返回明确503 storage_backend_unsupported，不能自动回落SQLite或将真实PG凭据带入本地库。

## 必要测试与未知

本报告未运行测试。必要证据：

1. 两个商家与一个总控全角色矩阵：admin Cookie、mobile Cookie、wechat Bearer、随机token、无token对admin/phone/owner/媒体端点；商家A不能传B的product/category/tag/media；上传前后状态变化仍拒绝。跨Origin与缺Origin写请求拒绝；重复Cookie、畸形token、错误Path清除等边界要覆盖。
2. 30天前一毫秒可用、边界不可用；服务重启会话仍在；退出不可复用；改号/重置撤销所有旧手机token、新密码登录；旧密码/重复手机号/非法字段失败不改库；KDF并发期间重置/停用竞态。
3. 停用、到期、重新启用/续期策略；验证手机权限变化不撤销总控、其他商家或已发布公开卡。
4. 多图压缩/最大9张/取消/失败重试/断网响应不确定不重复创建；跨租户媒体/伪MIME/超量/配额；相机入口作为手机浏览器能力真机待验。
5. 分类新增重名、删除在用分类、样衣保留隐藏字段、上下架/删除后列表正确；featured关联操作、标题简介长度与原人工featured保留。
6. hero默认兼容、true→false→重启读回false→true；其他五模块、版本冲突、并行写不丢数据；旧profile legacy内容完整保留。
7. 联系方式schemaVersion2保留微信号/二维码，保存空手机号按现有契约失败；旧卡contact/问卷/QR和revision不变，owner读取立即是新内容。
8. 未支持PG时拒绝手机功能且不创建本地替代库、不发网络、不影响既有PG路由；受保护小程序目录与mini-formal哈希逐字节不变。

未知/待实施核实：当前生产手机号身份能力不存在于所读契约；未读取任何真实账号或真实存储；未验证手机Safari/微信浏览器createImageBitmap/capture/PWA行为；“主打”最终关联语义需在实现交接中记录；本地hero隐藏在小程序展示端的兼容尚未验证，不能扩称已支持。
