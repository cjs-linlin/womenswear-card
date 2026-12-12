# 手机商家工作台独立裁决

日期：2026-12-12。角色：L3 独立裁决。任务基线：`b69ae3d87cb34ec2905b443b68e35ffc47c6dca0`；分支：`feat/mobile-merchant-h5`。输入为 [任务说明](../../../docs/mobile-merchant-h5-task.md)、[分析 A](analysis-a.md)、[分析 B](analysis-b.md)的完整原报告。本角色仅检查本地源码并写本文档，没有实施业务代码、运行应用、访问外部服务或实际业务库。

已实际读取工作区/项目 AGENTS、软件开发 SKILL、长期偏好、`roles/arbiter.md`、项目索引与项目记忆。规定的 `Skills/ui-design/preferences/preferences.md` 不存在，已如实核实；实际补读 `Skills/ui-design/01-规范与流程/01-个人规范.md`，执行任务说明中的最新移动端规范。现有工作树包含其他任务未提交成果，必须保持并排除于本次提交。

## 裁决与实施前提

采用组合方案：**同一隔离 SQLite 业务库中的独立手机凭据/会话、显式 `/api/mobile` 白名单、既有业务方法、主打关联表及同步事务、可选本地 hero 隐藏能力、独立 `/m/` 静态客户端**。PG 缺能力时返回 503，禁止借 service/admin actor 绕过授权或跨库回落。没有阻止本地 MVP 的待确认方案项；用户已授权当前范围设计、开发、自测及本地 commit，继续实施，不再等待方案批准。此授权不包含合并、推送、生产、线上数据库、真实通知、现有桌面/浏览器或小程序修改。

| 分歧 | 裁决 | 依据与维护影响 |
| --- | --- | --- |
| A 的关联表与 B 的产品 ID 直接作 featured ID | 采用 A 的 `mobile_featured_links` | 产品由 `local-merchant-content.mjs:421` 的 `randomUUID()` 生成；首页 item 校验只约束通用 ID，其他 item 也可为 UUID。B 的“产品 ID 与人工 UUID 可区分”不成立；现有任意 item ID 也无独占命名空间。三列关联表能明确所有权、保护人工条目，代价小于长期依赖 ID 推断。 |
| A 在 SQLite 启用能力与 B 的手机专用 home 包装 | 采用显式 opt-in 的共享纯规则 + 手机专用包装 | `ui2-content-rules.mjs:18,26,33` 分别禁止输入、禁止布局和强制投影。只改一处无效。默认规则与旧入口保持；手机包装统一启用。公共内部持久化投影保留原始 false，防止其他模块保存误恢复。 |
| 路由转发或直接调用 | 新文件显式分派方法/资源，调用 store；不宽泛转发 | `local-content-routes.mjs` 同时含问卷、标签等权限面；直接复用整个 dispatcher 容易扩权。可复用解析/媒体发送工具，业务方法仍唯一。 |
| 完整 PG 适配或本地先完成 | SQLite 完整、PG fail-closed | `identity-adapter.mjs:68` 只接受 admin/owner/service/public；`business-runtime.mjs:154` 的 owner 依赖微信 appId 与摘要。手机身份不能冒充微信 owner。 |

另外核实：`local-merchant-store.mjs:132` 的事务支持同步嵌套 SAVEPOINT；`local-merchant-content.mjs:90` 的触发器维护 dataVersion；`contracts.mjs:86` 是显式异步方法门面，新方法不能只加在 provider。密码 KDF 异步，绝不能放进同步 transaction callback。`domain/cards.mjs:231` 仍强制新发布选择 hero，本次不改变发布协议。

小程序只读核实补证：`src/miniprogram/lib/home-model.js:19–31` 的 moduleDraft、layoutDraft、withLayout 均将 hero 强制为 true。因此本轮隐藏只保证 H5 与本地当前资料，不保证小程序同步隐藏；小程序源码及 mini-formal 均严禁为此调整。报告引用是只读证据，不是修改授权。

## 固定 HTTP 契约（前后端据此并行）

所有 JSON 错误沿用 `{error:{code,message}}`，不透出 SQL、hash、Token 或身份内部字段。JSON/私有媒体响应 `Cache-Control: no-store`。同源 Cookie 请求，前端不发送 Bearer 或 merchantId。手机 URL 不接受租户参数；body 的 `merchantId/accountId/role/enabled/expireAt` 等越权字段一律 400，不能静默采用。资源引用仍由既有业务验证租户归属。

### 账号、登录与会话

| 方法与路径 | 请求 | 成功响应 |
| --- | --- | --- |
| `GET /api/admin/merchants/:id/mobile-credentials` | 原总控会话 | `200 {configured,phone,updatedAt}`；未配置 phone 为 `""`、updatedAt 为 null |
| `PUT /api/admin/merchants/:id/mobile-credentials` | 原总控会话；严格 `{phone,password}` | `200 {configured:true,phone,updatedAt}`；设置/改号/重置均撤销本商家所有手机会话 |
| `POST /api/mobile/auth/login` | 严格 `{phone,password}` | `200 {merchant,expiresAt}`，通过 Set-Cookie 设置 Token，JSON 不返回 Token |
| `GET /api/mobile/auth/session` | 手机 Cookie | `200 {merchant,expiresAt}` |
| `POST /api/mobile/auth/logout` | 手机 Cookie，可重复退出 | `204`，撤销当前 Token、清同 Path Cookie |

`merchant` 至少含 `{id,name,enabled,sceneType,expireAt,isExpired,uiConfig}`，复用当前商家 DTO。凭据手机号与公开联系电话完全独立。MVP 手机号规范固定为去首尾空白后 `^1[3-9][0-9]{9}$`；暂不支持国际号码。密码为 12–128 个字符、非全空白、无控制字符；原样计算，禁止 trim 密码。总控弹窗显示相同规则，密码不回填。

手机 Cookie 固定 `card_mobile_session=<32字节随机base64url>`，`Path=/api/mobile; HttpOnly; SameSite=Strict; Max-Age=2592000; Expires=<同数据库绝对到期时间>`；HTTPS 添加 Secure。只在隔离 loopback HTTP 允许非 Secure，不扩展本地服务到局域网或更改现有 Host 防护。清除用完全相同 Path 与属性。重复同名 Cookie、非 43 字符合法 Token 直接视为无效。所有手机写操作含登录/退出做同源 Origin 和 Sec-Fetch-Site 校验，拒绝缺失或跨站 Origin；总控路径继续原 authorizeAdmin，并在异步读 body 后再次检查。401 清会话/私有视图；错误密码与不存在号码统一 401 `mobile_login_failed`。

登录口 JSON 最多 2 KiB；错误格式先拒绝。限流固定至少 IP 每分钟 20 次、手机号每分钟 10 次、进程总 KDF 并发最多 4，返回 429 及 Retry-After。未知号码使用固定 dummy verifier 做同成本验证。所有登录、设置密码计算遵守同一并发界限，失败在 finally 释放计数；限流窗口数量必须有界。账号停用/到期应在正确密码验证后明确拒绝，避免通过登录口枚举账号状态。

### 款式与分类

| 方法与路径 | 请求 | 响应 |
| --- | --- | --- |
| `GET /api/mobile/products` | `q,categoryId,archived=0/1,page,limit`；沿用既有筛选/分页 | `200 {items,total,page,limit,dataVersion}` |
| `GET /api/mobile/products/:id` | — | `200 {product,dataVersion}` |
| `POST /api/mobile/products` | `{name,description,categoryId,mediaIds,featured?,sku?,tagIds?}` | `201 {product,dataVersion}` |
| `PUT /api/mobile/products/:id` | 同上；完整提交可见字段 | `200 {product,dataVersion}` |
| `PATCH /api/mobile/products/:id/status` | 严格 `{archived:boolean}` | `200 {product,dataVersion}` |
| `DELETE /api/mobile/products/:id` | 无 body | `200 {id,dataVersion}`；仍软删除 |
| `GET /api/mobile/categories` | — | `200 {items:[{id,name}]}` |
| `POST /api/mobile/categories` | 严格 `{name}` | `201 {id,name}` |
| `PUT /api/mobile/categories/:id` | 严格 `{name}` | `200 {id,name}` |
| `DELETE /api/mobile/categories/:id` | 无 body | `200 {id}`；在用按既有规则 409 |

`product` 为原 DTO `{id,name,sku,description,categoryId,tagIds,mediaIds,archived,assets}` 增加 `featured:boolean`。assets 保持原 `{id,kind,contentType,bytes,hasPoster,...}`，客户端以 id 生成 `/api/mobile/media/:id`，不采用任何旧 owner URL。产品保存服务端传给原 rules.product 时**不传 schemaVersion:2**，否则已有 categoryId 会被拒绝。创建时 sku/tagIds 默认空；更新时省略的 sku/tagIds 必须从当前产品合并保留。featured 省略时保留当前值，创建默认 false；客户端不回传 assets/archived/dataVersion。商品名称 100、简介 1000、分类名 40 字，1–9 张图片，沿用现有规则。

产品未新增全局 CAS 规则；共享存储现有单产品更新语义保持。所有与主打联动的读—改—写在同步 SQLite 事务内读取最新 home，使用事务中的当前 dataVersion 保存，禁止用浏览器旧 home 覆盖。首页编辑仍强制 CAS。

精确 JSON 示例（ID 为合成示意，实际以服务器 UUID 为准；不回传只读字段）：

```json
{
  "name": "春季外套",
  "description": "棉质宽松版型",
  "categoryId": "category-1",
  "mediaIds": ["media-1", "media-2"],
  "featured": true
}
```

POST/PUT/状态 PATCH 与详情 GET 统一返回以下 envelope；列表 items 只放其中 product 对象，不再包一层 product：

```json
{
  "product": {
    "id": "product-1",
    "name": "春季外套",
    "sku": "",
    "description": "棉质宽松版型",
    "categoryId": "category-1",
    "tagIds": [],
    "mediaIds": ["media-1", "media-2"],
    "archived": false,
    "featured": true,
    "assets": [
      {"id":"media-1","kind":"image","contentType":"image/jpeg","bytes":102400,"hasPoster":false},
      {"id":"media-2","kind":"image","contentType":"image/jpeg","bytes":98304,"hasPoster":false}
    ]
  },
  "dataVersion": 12
}
```

列表外层精确为 `{"items":[<上例product对象>],"total":1,"page":1,"limit":20,"dataVersion":12}`；没有数据时 items 为 []、total 为 0，不能返回 null。前端只以服务端返回的 featured 判断，不从媒体/名称/条目 ID 猜测。

### 首页、联系与媒体

| 方法与路径 | 请求 | 响应 |
| --- | --- | --- |
| `GET /api/mobile/home` | — | 原 `{schemaVersion:2,dataVersion,home,assets}`，手机投影保留 hero false |
| `PUT /api/mobile/home/:module` | 严格 `{expectedDataVersion,module}` | 同 GET；module 限 hero/business/categories/featured/factory/cooperation |
| `PUT /api/mobile/home/layout` | 严格 `{expectedDataVersion,moduleOrder,visibility}` | 同 GET；完整六模块，手机允许 visibility.hero=false |
| `GET /api/mobile/contact` | — | 原 getContactV2 DTO，包含 schemaVersion:2/wechatId/assets |
| `PUT /api/mobile/contact` | `{schemaVersion:2,name,phone,address,qrMediaId,wechatId}` | 原 saveContact DTO；不得修改问卷/解锁模式 |
| `POST /api/mobile/media/upload` | multipart `kind=image`、`file` | `201` 原 uploadMedia DTO，包含 id；使用 composed.uploadMedia，保持 v2 配额/300 KiB 规则 |
| `GET /api/mobile/media/usage` | — | 原 getMediaUsage DTO |
| `GET|HEAD /api/mobile/media/:id` | Cookie；Range 等沿用 sendHttpMedia | 当前商家私有媒体；404 不泄露其他商家归属 |

`/home/layout` 必须先于 `/:module` 精确匹配。其他路由或不允许方法返回 404/405，不能落回 owner/admin 资源。media 本次只允许图片上传；首页 factory 的历史视频保留及可读，不因此新增手机视频制作。联系 PUT 使用 v2 schema，保留微信号与二维码；联系电话仍遵守原必填格式，不放宽业务规则。409 `business_source_changed` 保留草稿，读最新版本后由用户明确重试，禁止自动用新版本覆盖其旧草稿。全首页多模块保存按顺序使用每次返回的新 dataVersion。

首页读取/模块保存/布局保存的完整精确形状示例：

```json
{
  "schemaVersion": 2,
  "dataVersion": 12,
  "home": {
    "schemaVersion": 2,
    "moduleOrder": ["hero","business","categories","featured","factory","cooperation"],
    "modules": {
      "hero": {"enabled":false,"name":"样例商家","englishName":"","slogan":"","description":"商家简介","mediaIds":[]},
      "business": {"enabled":true,"items":[{"id":"business-1","title":"来样定制","icon":"scissors"}]},
      "categories": {"enabled":true,"items":[]},
      "featured": {"enabled":true,"items":[{"id":"featured-item-1","title":"春季外套","description":"棉质宽松版型","mediaIds":["media-1"]}]},
      "factory": {"enabled":false,"title":"","description":"","mediaIds":[]},
      "cooperation": {"enabled":false,"items":[]}
    }
  },
  "assets": [{"id":"media-1","kind":"image","contentType":"image/jpeg","bytes":102400,"hasPoster":false}]
}
```

若存在历史资料，home 额外含只读 `legacy`；客户端保存单模块时不发送 legacy 或整个 home。module PUT 示例 `{"expectedDataVersion":12,"module":{"enabled":false,"name":"样例商家","englishName":"","slogan":"","description":"商家简介","mediaIds":[]}}`；layout 的 visibility 必须包含全部六个布尔键，moduleOrder 必须六项各一次。featured/categories 条目为 `{id,title,description,mediaIds}`，description 最多20字、mediaIds最多一张；business 为 `{id,title,icon}` 最多6项；cooperation 为 `{id,title,description}`，description最多1000字。所有条目必须先生成/复用合法稳定 ID，不能只发 title。

联系读取精确示例 `{"schemaVersion":2,"name":"联系人","phone":"13800000000","address":"样例地址","qrMediaId":"","wechatId":"sample","assets":[]}`；写入时仅去除 assets。上传成功精确示例 `{"id":"media-1","kind":"image","contentType":"image/jpeg","bytes":102400,"hasPoster":false}`，可能额外有 sourceMediaId，客户端保存产品时只取 id。usage 精确为 `{"usedBytes":102400,"reservedBytes":0,"limitBytes":524288000,"availableBytes":524185600,"reliable":true}`，额度由实际商家配置决定，示例数值不可硬编码。

## SQLite 实现不变量

1. 增量创建 `merchant_mobile_credentials(merchant_id PK/FK,phone UNIQUE,password_verifier,credential_epoch,updated_at)` 与 `merchant_mobile_sessions(token_digest PK,merchant_id FK,credential_epoch,created_at,expires_at,revoked_at)`，会话 merchant/expiry 索引。凭据/会话在**相同隔离业务库**，库内只存带盐 scrypt verifier 与 SHA-256 Token 摘要。使用现有 scrypt 参数和恒时验证；可在 mobile 领域包装现有 KDF 导出并翻译错误，不能放宽总控配置或会话 TTL。
2. KDF 在事务外 await；签发事务内重新读取凭据 epoch/商家状态，仅当 verifier/epoch 与验证前一致才签发。重置/改号事务内递增 epoch、撤销本商家全部手机会话。会话固定 `createdAt+30*24h`，读取不延期。每次会话校验都读当前 enabled/expireAt/epoch；被观察到过期或不可用即撤销。总控 setMerchantEnabled(false) 与配置为已到期时，在相同事务撤销手机会话；重新启用/续期前也扫除已经过商家到期点的旧会话，避免从未访问过期接口的 Token 复活。其他商家、微信、总控和旧分享不变。
3. 路由在读 body/上传前及读完后检查手机会话；**最终写方法在同一个同步事务内再次校验 Token/epoch 和商家状态后写业务**。仅在 HTTP await 返回 merchantId 后调用通用写方法，仍有重置竞态，不能作为完整实现。推荐新手机 provider 方法内部接收 rawToken 并 derive merchantId；Token 不通过 JSON/URL、日志或前端持久化。
4. 新增 optional `MOBILE_STORE_METHODS` 能力组并加入异步 facade；若一个方法出现，则要求整组齐全，旧 fixture 无该组仍可用。手机方法可采用 `mobileLogin/mobileGetSession/mobileLogout`、`getMobileCredentialSummary/setMobileCredentials`、`mobileListProducts/mobileGetProduct/mobileSaveProduct/mobileSetProductArchived/mobileDeleteProduct`、`mobileListCategories/mobileSaveCategory/mobileDeleteCategory`、`mobileGetHome/mobileSaveHomeModule/mobileSaveHomeLayout`、`mobileGetContact/mobileSaveContact/mobileUploadMedia/mobileGetMedia/mobileGetMediaUsage`。每个业务方法只以手机 Token 派生租户，不能由路由自由指定商家。总控凭据方法仅路由的已有 admin 授权可达。
5. 手机路由与总控凭据路由在解析密码、读取 multipart 或调用任何业务方法前检查完整能力组；无组返回 503 `mobile_backend_unsupported`。不得调用 runWorker、伪造 appId、service actor、自动创建 SQLite 或把凭据与 PG 业务拆库。旧 PG 路由与 readiness 保持，PG 适配明确未实现。

## 主打同步与门面隐藏

`mobile_featured_links(merchant_id,product_id,item_id)` 以 `(merchant_id,product_id)` 主键、`(merchant_id,item_id)` 唯一并通过复合外键限定产品租户。item_id 生成独立 UUID，不给现有 featured JSON 加 sourceProductId；现有严格 schema 不接受该字段。关联表仅记录关系，款式、媒体与首页仍为原表原 JSON。

- 勾选仅允许未删除、已上架的本租户产品，首页最多 30 项，满额返回业务 409 且回滚产品/链接全部变化。新条目追加；已关联条目保留位置，title 取产品名称，mediaIds 取首图，description 取简介前 20 个 UTF-16 code units（切片不得留下孤立代理项；最终仍经现有规则验证）。
- 产品保存、主打开关、下架、软删与 featured 同步必须是一个 SQLite 事务。共享 SQLite saveProduct/setProductArchived/deleteProduct 路径安装同步 hook 或包装，不只修手机 HTTP：既有 admin/owner 编辑同一关联产品也不能留下旧主打。下架/删除/取消时移除关联条目及链接；再上架不自动恢复。失败注入必须证明产品、链接、home 和版本计数一起回滚。
- 只操作关联表标记的条目，保留所有未关联的人工 featured 和模块 enabled/排序。直接保存 featured 删除了关联条目时清除对应链接，不通过名称、图片相同或“ID 恰好是产品 ID”去认领。人工修改关联条目后，下次产品编辑仍按产品内容刷新；关联来源不迁移到其他人工项。
- `createUi2ContentRules({StoreError,makeId,allowHeroHidden=false})` 与 `projectHome(profile,config={}, {allowHeroHidden=false}={})` 增加显式选项，默认保持旧 hero 必显/输入拒绝。SQLite 提供 mobileGetHome/mobileSaveHomeModule/mobileSaveHomeLayout 包装统一传 true；PG/旧调用默认不变。SQLite 内部构建“将要持久化的完整 home”必须保留 raw hero.enabled=false，非 hero 写入/主打同步不得用默认强制 true 的显示投影覆盖它。只在旧入口明确保存 hero true 或完整 layout visibility.hero=true 时才按其显式意图恢复显示。避免为每个模块复制一份 home JSON 操作实现。
- 门面文字仍从 company_profiles 与 company_details 权威字段投影，hero false 仍保留文字和媒体，不删除数据。手机关闭/其他模块写入/主打变动/重启后仍应为 false；原默认 getHome 可继续投影 true，其他内容字段必须共享立即可读。该读兼容差异应在交付中如实说明。
- 不调用 publish/sync/refresh，不修改 card_publications/card_contact_revisions/shared_cards。旧分享及媒体字节保持；新发布、小程序对 hero 隐藏的完整支持未包括在本轮。禁止把当前手机配置已持久化扩大为所有展示端已支持。

## 正式实现文件职责

| 文件或目录 | 唯一职责与边界 |
| --- | --- |
| `src/server/local-mobile-merchant.mjs`（新增） | SQLite 手机表初始化、凭据/KDF包装、持久会话与状态撤销、原子手机命令、主打关系及共享产品同步包装；允许拆一个纯 mobile-auth helper，禁止出现第二份业务模型 |
| `src/server/mobile-merchant-routes.mjs`（新增） | 本文明确 HTTP 白名单、Cookie/Origin/限流、body 限制、会话复查、媒体发送；所有认证错误用当前统一 HTTP 错误体系 |
| `src/server/local-merchant-store.mjs` | 初始化/组合 mobile 能力；在总控启停与到期配置事务撤销会话；保持原微信逻辑与 composed.uploadMedia 配额包装 |
| `src/server/local-merchant-content.mjs` | 参数化共享 home 内核与手机包装、原始 false 的持久化保护；需要时调用主打同步 hook，通用产品规则不放宽 |
| `src/server/storage/contracts.mjs` | 可选完整手机能力组的异步 facade；旧 provider 兼容，部分实现 fail-closed |
| `src/server/storage/cloudbase-pg/ui2-content-rules.mjs` | 仅纯规则/投影新增默认 false 的 opt-in；不改任何 PG actor/RPC/SQL/生产迁移 |
| `src/server/local-server.mjs` | 接入 mobile dispatcher 与精确 `/m`、`/m/`、静态清单；白名单静态文件，不能动态拼路径读任意文件；原 admin/owner/auth 路由语义不变 |
| `src/mobile-web/{index.html,styles.css,app.js,mobile-api.js,upload-queue.js,manifest.webmanifest,sw.js,icons/*}`（新增） | 手机独立静态应用与 API/上传状态机，默认款式、底部款式/首页/联系；通过稳定 HTTP 契约可独立开发 |
| `src/admin-web/{app.js,index.html}` 及必要账号模块 | 仅账号管理的“手机登录”设置/重置居中弹窗和状态；不把凭据混入公开联系方式，不重做桌面布局 |
| `tests/server/mobile-merchant*.test.mjs`、隔离 browser 脚本、`tests/evidence/mobile-merchant-h5/*` | 合成隔离库/账号、认证与业务证明、截图、独立审查/测试结果；禁止覆盖既有证据 |
| `.tmp/mobile-merchant-h5/*`、项目专用本地预览脚本 | 独立测试库/管理员会话库/端口、常驻本地服务和供用户手测的合成账号；配置与密码不进提交 |

主调度负责 admin 弹窗、本地预览、整合及截图；后端与 mobile-web 可按固定 HTTP 契约独立并行。具体方法文件允许合理小拆分，不把密码、上传队列、DOM 与 SQLite 汇成一个总文件。

## 前端与 PWA 验收约束

冷灰白单列、统一输入/按钮/图标、单视图一个深色主操作、44 px 左右触控目标、Lucide 使用现有资产；自定义居中弹窗与 Toast，禁止 alert/confirm/prompt。按钮禁用、错误、空态、加载、上传中均有可辨状态。首页六个底层模块对应门面及其余五类，保留既定字段和顺序；切换/隐藏不销毁资料。

复用现有 `admin-web/media-upload.js` 压缩与只读 media-policy 资产映射，不修改 `src/miniprogram` 的策略文件。相册 `multiple accept=image/*` 与独立相机 `accept=image/* capture=environment`，累计最多九张；JPEG/PNG/WebP/GIF 转 JPEG，按既有策略压至 300 KiB，明确“压缩中/上传进度/完成/失败”，不以定时器伪造上传百分比。XHR upload 提供真实进度；并发最多 2，逐项保留已收到 mediaId，重试仅失败项，取消/退出/切账号用 AbortController/XHR.abort 取消旧代次，迟到响应不得写进新用户界面。图片可预览、移除并指定首图（首图用于主打）；有未完成上传不能提交产品。

现有上传没有请求幂等键，本轮不新增媒体去重系统。收到成功响应的项不得重传；响应丢失的项允许用户重试，可能生成未关联媒体，计入配额，交付记录此限制。不得为清理孤儿媒体硬删 BLOB，旧分享可能引用。HEIC/浏览器不能解码要给明确换图提示，不声称已支持 iPhone 原生格式全覆盖。

PWA manifest：`id/start_url/scope` 归 `/m/`、standalone、适配 theme/background 与有效本地图标；可注册 `/m/sw.js`，作用域严格 `/m/`。SW 仅允许缓存明确公共静态壳/图标，不缓存 `/api/*`、私有媒体、JSON、带身份信息页面或上传请求；不得后台重放写入。离线能显示壳和明确离线状态，不能假装保存成功。401/退出清理所有内存私有数据、预览 ObjectURL 与队列，Cookie 只由服务端处理。

## 通过标准与证据

1. 总控设置合成 A/B 账号→A 登录→重启恢复→30 天前一毫秒有效、边界失效→退出重放失败。库内无原密码/原 Token；Cookie 属性正确；重置、更号、停用、到期及续期不会复活旧手机 Token；KDF 中途重置、读 body 中途撤销都拦截。
2. admin Cookie/微信 Bearer/手机 Cookie 三种身份互不替代；跨 Origin/缺 Origin 写拒绝；所有产品/分类/媒体（含 HEAD/Range）跨租户拒绝且无数据改动；mobile 不可到总控、模板、问卷、通知、发布同步。PG/不完整 provider 返回 503，没有 SQLite 旁路、云访问或旧路由变化。
3. 多图实格式压缩、真实进度、单项失败重试/取消、保存后立即读回并直接查隔离库。分类增改/重名/在用删除、sku/tagIds 保留、上下架/软删、联系微信号和二维码均正确。主打编辑/下架/删除同步，人工条目保留；注入同步失败时全事务回滚，30 项满额回滚。
4. hero 默认 true→false→非 hero 模块保存→主打变化→重启仍 false→true；旧默认规则仍拒绝 false、正常既有回归不变。并行首页版本冲突返回 409 且草稿保留；旧 legacy/profile 内容不丢。
5. 先建立合成发布快照，保存 publication/contact revision/share 行与公开媒体摘要，执行全部手机写入及重启后逐字节核对未变；不得只检查 revision_id。运行适用的 admin-auth/ui2-content/ui2-cards/card-config-snapshots/媒体与存储回归，准确报告跳过项。
6. 全新无头隔离配置在 320/390/430 宽截图和交互检查：登录、款式空/多项、编辑/多图进度、分类、首页模块/门面、联系、居中弹窗、错误/401。本地常驻服务地址、启停方式和合成账号给用户；不操控现有浏览器或桌面。相机真机、iOS/微信内浏览器安装体验明确未验证。
7. 按 `.tmp/mobile-merchant-h5/protected-baseline.json` 对 `src/miniprogram` 与 `.tmp/v2-phase4-release/mini-formal` 全量哈希复核不变。提交前逐文件白名单暂存本次实现/文档/证据，保留其他任务脏文件，不使用 git add -A，不合并不推送。

## 明确尚不支持与回滚

尚不支持：PG 手机认证/授权及生产启用、实际部署或正式手机公网入口、真实账号迁移、国际手机号/SMS/找回密码/商家自改密码、多设备管理、所有端新分享尊重 hero 隐藏、手机视频上传/编辑、HEIC 通用转换、真实手机拍照/PWA 安装及微信浏览器全覆盖、上传响应丢失的 exactly-once 去重、物理媒体垃圾清理、离线业务读写。以上不是已完成验收项，不能用本地 Chrome 结果扩大结论。

回滚以停止本次独立服务、保留隔离库证据、恢复本次明确文件为边界；不覆盖原工作树其他改动，不删除/重写真实资料。手机增量表保留不影响旧入口，禁用手机静态/路由即可隔离；绝不通过重写旧发布表回滚。认证串权、跨租户、快照变化、受保护目录哈希变化、PG 旁路或缺失事务回滚任何一项出现即阻断交付，修复复验后再提交。

本裁决结论为允许按上述边界实施；实际开发、独立审查、独立测试与视觉证据尚待后续角色完成，本报告不宣称任何运行验收通过。
