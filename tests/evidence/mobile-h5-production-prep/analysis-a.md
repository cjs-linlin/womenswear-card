# PG 手机工作台独立分析 A

日期：2026-12-14。任务分支 `feat/mobile-merchant-h5`，指定基线 `836611c`。本角色只读正式源码、独立提出方案，仅写本文；没有读取 B、实施、启动应用、连接外部服务、读取真实库或私密配置。没有修改 `src/miniprogram`、`mini-formal`。

已实际读取工作区/项目 AGENTS、软件开发 SKILL/长期开发偏好、项目索引/记忆、当前任务说明及上轮 `mobile-merchant-h5/decision.md`。指定 `Skills/ui-design/preferences/preferences.md` 读取失败，文件不存在；没有声称已读。上轮允许隐藏 hero 的决定已被本轮“hero 常开”明确替代。现有大量其他任务脏文件须保护。

## 结论

应实现 **独立 `mobile` actor + 手机专用、操作枚举明确的 PG RPC + 原业务表/私有桶/媒体 journal**。手机读写始终从 Token 摘要在 PG 中派生 merchant，不能把 HTTP 已得到的 merchantId 当最终授权，也不能临时切换成 service/admin/微信 owner。

建议把已有 UI2 命令中“授权与加锁之后的业务写入”提取为私有共用 helper，原 owner/admin 包装与新手机包装分别授权后调用它。保留既有 `content_v1_owner`、`identity_v1_owner`、cards 授权的微信语义。直接给 `ui2_authorize` 或 `content_v1_owner` 加一条 mobile 分支会连带扩大模板、问卷、配置等入口，不能作为本任务的完整方案。

源码具备复用基础，但当前 PG 手机能力为 **未实现且正确封闭**，并非改一处 capability 即可生产使用。最小完整改动同时涉及认证、SQL 原子命令、媒体 principal、运行时组合、readiness、Docker 资源白名单和隔离测试。

## 已核实证据

| 位置 | 当前行为与实施影响 |
| --- | --- |
| `src/server/storage/contracts.mjs:53` 起 | MOBILE_STORE_METHODS 已有完整 21 方法组，async facade 任一出现就要求全组；PG runtime 目前没有纳入该组。 |
| `storage/cloudbase-pg/identity-adapter.mjs:68`、`business-bus.mjs:56` 起 | actor 只允许 admin/owner/service/public，mobile 上下文会在 JS 层拒绝。 |
| `storage/cloudbase-pg/business-runtime.mjs:89–135,154` 起 | specialized extension 只能替换已声明方法；storeMethods 不含 MOBILE；httpActor 手机路径是 public；runWithContext 同时进入 business 与 identity 两套 ALS。新增扩展必须调整组合校验/方法列表，不能只导出文件。 |
| `cloudbase/migrations/20261130113000_card_identity.sql:176,394` | identity_v1_context 严格 actor shape；identity_v1_owner 读微信 appId+摘要，再查微信绑定。不能构造假的 appId/openId 来支持手机。 |
| `20261130121000_card_content.sql:92` | content_v1_owner 的 scope 明确包含微信 appId，且返回身份必须和 merchant 匹配。保留其旧语义。 |
| `20261211104000_card_ui2_runtime.sql:57,96,116` | ui2_authorize 接受允许的 admin 或微信 owner；统一 UI2 read/command 可分派 cards、问卷、配置、admin 等，不能整面开放给手机。 |
| `20261211100000_card_ui2_content.sql:155` 起 | home/product/contact 等共用 merchants 行锁、dataVersion、字段/媒体/分类检查；home CAS 已存在。适合提取私有 apply helper，再保留两种授权包装。 |
| `20261201091000_card_media_runtime.sql:129` | media_v2_principal 对 owner manifest 调 media_v1_owner 后还读微信 owner，principal 是 appId/openId 的 hash；只让前面的 owner_authorize 通过仍不能上传。 |
| `production-media-adapter.mjs:95` 起 | 上传先 authorize，再 stage、私有桶 PUT、完整 SHA 读回、commit/reconcile；stage 记录 principal。应扩展此协议，不能退回旧 finalize 或直接写 media 表。 |
| `production-runtime.mjs:89`、`20261211104000...:70` 起 | readiness 精确匹配 UI4 迁移向量、81 个公共 RPC、24 张应用表、ACL/RLS/签名/config；只新增表/RPC而不扩展契约会拒绝启动。 |
| `Dockerfile`、`.dockerignore` | 当前只 COPY server/admin-web/共享 media-policy；完全没有 mobile-web，现有源码服务器能 `/m/` 不代表镜像里能打开。 |
| `local-mobile-merchant.mjs` | SQLite 独立凭据/30天会话、epoch 重置、最终事务鉴权、主打 links、共享产品同步已完整存在，是 PG 行为对齐基线。homeOptions 仍 allowHeroHidden:true，本轮需替换。 |

路径省略前缀时，SQL 在 `cloudbase/migrations/`，JS 在 `src/server/storage/cloudbase-pg/`。

## 建议的增量 SQL 和契约

采用新日期版本文件，例如 `20261214010000_card_mobile_identity.sql`、`20261214011000_card_mobile_content_media.sql`、`20261214012000_card_mobile_readiness.sql`；不改任何旧迁移字节。三个文件各事务提交；版本号仅是建议，最终统一登记。约束、RLS、ACL、索引及 readiness 变更必须与实际最终签名一起核对。

1. 新表 `card_app.merchant_mobile_credentials(merchant_id PK/FK, phone UNIQUE, password_verifier, credential_epoch, updated_at)`、`merchant_mobile_sessions(token_digest PK, merchant_id FK, credential_epoch, created_at, expires_at, revoked_at)`、`mobile_featured_links(merchant_id,product_id,item_id)`。links 使用商家+产品复合外键、商家+item 唯一，不按产品 UUID 或标题猜关系。所有新表 RLS 开启，仅 service_role 的窄权限/策略；不向 anon/authenticated/PUBLIC 开放。会话增加 merchant/expiry 索引，字段 CHECK 验证摘要/手机号/时限与时间关系，凭据和业务同一 PG。
2. actor 固定 `{kind:'mobile',tokenDigest:<64hex>}`，不接受 merchantId/appId/epoch/role。在两处 JS actor 复制器及 SQL identity_v1_context 增量支持该形状，其他 actor 原样。新增私有 `mobile_v1_session`/`mobile_v1_authorize`，查摘要、credential_epoch、revoked、固定 expires_at、merchant enabled/expire_at，派生租户。微信解析函数不改为兼容手机。
3. 公共 RPC 可控制为三个新入口：`card_mobile_v1_auth(p_context,p_args,p_request)`、`card_mobile_v1_read(p_context,p_args)`、`card_mobile_v1_command(p_context,p_args,p_request)`；具体操作白名单在 SQL/JS registry 同时固定。auth 内只有 credentials.summary/set、login.prepare/commit、session.get、logout；admin 的两项要求真实 admin session，login 引导两项允许 public actor，其他项要求 mobile actor。这些是后端私有 transport RPC，不能暴露成浏览器通用 RPC代理。
4. login.prepare 仅向 Node 后端返回需验证的 scrypt verifier/epoch/merchantId，HTTP 绝不回传。Node 复用现有手机号/密码校验、同一 KDF 并发上限、dummy verifier；不在 SQL 计算弱 hash。login.commit 使用验证前 verifier+epoch 作 CAS，事务内锁定后重读；一致且商家可用才存新 Token 的 SHA-256摘要。Token 32随机字节、绝对30天，不滑动续期，返回原 merchant DTO/expiresAt；HTTP 继续只 Set-Cookie。原微信和总控 TTL 不变。
5. auth/read/command 每个 op 都严格检查 args shape，手机资源输入无 merchantId。新 read 只允许 products.list/get、categories.list、home.get、contact.get、media.usage/ref；新 command 只允许 products.save/archive/delete、categories.save/delete、home.module/layout、contact.save，媒体由现有 journal RPC支持 mobile actor。拒绝任意 operation、额外字段及给定租户。返回与 SQLite MOBILE 方法完全同形。
6. 每个 RPC 仍 `assert_service_role()`、`SECURITY INVOKER`、`SET search_path=pg_catalog,pg_temp`；传输角色 service_role 是现有服务器密钥边界，与应用 actor mobile 独立。这不授权把 phone 请求包装成 `{kind:'service'}`。

### 业务复用与权限收口

把 ui2_content_command 中已在行锁之后的业务部分提为 `ui5_content_apply(mid,operation,input,now)` 等私有 helper：原 UI2 包装继续旧授权、锁行、fresh_context 重校验；新 mobile command 先 mobile 鉴权、锁同一 merchants 行、fresh_context 再鉴权，然后调用同一 helper。提取应保持原 UI2 每项字段、CAS、媒体/标签/分类验证和 dataVersion 增量原样，不能删校验后只信 Node。

新手机 read 可直接使用纯投影 helper `ui2_content_home/contact`、`content_v1_product/products/terms/assets`，不要经其他身份调用公共 UI2 dispatcher。分类和 archive 的现有 SQL 更新逻辑同样提取成私有业务 helper或在手机窄函数内复用等价的验证；旧 v1 RPC 依然要求微信/原身份。原 UI2/public content/cards RPC 不必接受 mobile actor，即使知道自己的 merchantId也不获得新能力。

主打联动必须覆盖原 owner/admin 产品修改：建议链接驱动的共享 SQL helper + catalog_products 的窄 AFTER UPDATE 触发器，仅在存在本租户 links 时同步标题/首图/简介或删除链接；手机勾选/取消调用同一 helper。也可在所有正式产品变更函数显式调用，但必须枚举 v1 product save/archive、UI2 product save/delete、admin batch/status 的覆盖证据，不能只包手机方法。每次先取 merchants 行锁，再改 product/link/home，保持统一锁序，避免与后台同时更新时死锁。手动保存 featured 删除关联 item 时在同一事务清理悬空 link。

联动保留人工 item、item 顺序、模块 enabled；最多30项，满额必须回滚产品/link/home/dataVersion。简介按 UTF-16最多20单位且不切断代理项，沿现有规则；SQL应测试中文/emoji，不能用 PostgreSQL字符数直接冒充 JS slice。下架/软删移除，不自动在上架时恢复。禁止改 publications、shared_cards 或触发 publish/sync。

### 重置、停用/到期和竞态

- 所有认证/写命令采用统一锁序：merchant → credentials → session/业务；reset、login.commit、最终业务写不能分别在独立事务授权。reset 在同一事务更换epoch并撤销本商家全部手机会话；其他商家的会话不受影响。
- login KDF 必须在锁和事务之外。验证期间改号/重置后 commit 不得签发；同一原Token重复/重试只产生按请求幂等的一次效果。读取重放结果之前也要重新验证当前会话/epoch/商家状态，不能凭幂等缓存复活权限。
- 账号停用与到期后续期的“从未访问过期接口的Token复活”不能只靠 session.get 处理。在 merchants 的 enabled/expire_at 更新处加入事务内失效逻辑：OLD 已停用或到期，或 NEW 停用/已到期时先撤销；续期/启用不能恢复 revoked。建议数据库触发器覆盖所有原配置入口，不只 H5 代码。
- PostgreSQL 抛异常会回滚本事务内的 revoked 更新。若需持久记录“本次观察到已失效”，session.get/auth RPC应成功返回受限的 null/拒绝结果，Node在RPC提交后抛401；不能 update revoke 后 SQL raise，再称已持久撤销。即使不持久记录每次读拒绝，OLD状态失效触发器及绝对Token到期必须独立保证不会复活。
- 并发测试须在KDF后、取锁后、上传stage后分别注入reset/停用/到期。普通before/after顺序测试不能替代该证明。

## 媒体必须一起适配

现有 production media adapter可继续接受存储资源种类 `kind:'owner'`（表示商家媒体，不是认证 actor），但 **p_context.actor 仍为 mobile**。扩展 media_v1_owner 与 media_v2_principal 的手机分支：mobile_v1_authorize 派生并比较 manifest.merchantId，principal 用 `hash(['mobile',merchantId,credentialEpoch,tokenDigest])` 等独立命名域，与微信/总控不混用。stage和commit/reconcile都以当前手机会话重新鉴权并比较原principal；重置或旧Token不能接管另一人的stage。

新手机 media.ref 只按从Token派生租户查询 merchant_media；返回ref由现有 validateBusinessMediaRef、完整SHA读取和Range工具消费；跨租户/不存在统一404，不返回桶key/授权URL给浏览器。图片上传仍 schemaVersion:2、300KiB/配额约束，历史 factory视频允许读不新增视频制作。sourceMediaId、媒体ID和manifest必须验证本租户。

保留 stage→PUT→完整SHA→commit、reservation、超时reconcile和GC fencing。reset发生在PUT后时commit拒绝，可能留下的reserved对象由既有service维护worker清理；手机请求不能临时切service调用维护或直接删尚未claim的对象。维护身份本来就是service时保持其独立原职责。

`mobile-merchant-routes.mjs:187` 当前 sendHttpMedia 未传 mediaControls，会取完整数据再本地处理Range。功能上可复用，但 PG应在 dispatcher 注入mediaControls，并在production resolver支持 `method:'mobileGetMedia'`、从rawToken建立mobile上下文，避免大视频HEAD/Range整段下载。先授权再取对象，取消信号沿bus/Storage传播。若本轮保留完整读，报告必须明确这一性能限制，仍须验证HEAD/Range权限正确。

## 运行时、readiness、构建

新增 `mobile-registry/errors/adapter`，严格结果校验与错误tuple纳入正式 production client/bus的descriptors/decoder。扩展 RuntimeCore 组合方式：声明完整MOBILE组、允许specialized安装并校验全组、storeMethods/capabilities/facade纳入。不能靠 `runWorker` 包装既有store调用。

手机provider方法接收rawToken只在Node内摘要化，并建立 `{kind:'mobile',tokenDigest}` 上下文；若已有请求上下文是mobile则必须匹配同摘要，若是public只允许手机专用方法内部建立该身份，禁止继承admin后暗中切租户。HTTP `httpActor` 可同时按readMobileToken映射手机路径以便全链信号/上下文一致；login public、admin设置凭据路径仍admin。两套ALS均要支持mobile。Token从不进入SQL明文、日志、URL或JSON响应。

readiness 最后一个新迁移维护精确版本向量/新增表/RPC/私有签名/ACL/RLS/触发器契约，新增mobile schema manifest与JS validator。若按建议3RPC/3表，最终数字应为84RPC/27应用表，须以实际目录核对，不能硬填未经证实的数量。旧 UI4 descriptor/readiness测试不能靠跳过或宽松 >= 通过。生产启动必须先schema readiness再admin bootstrap；缺一条新迁移/错误ACL/缺index一律fail-closed。

Dockerfile 明确 COPY `src/mobile-web/`；dockerignore逐项允许html/css/js/manifest/icons，保持 `.private`/数据库/测试/临时目录排除。若拆新的客户端preview脚本，加入local-server MOBILE_ASSETS静态map和SW公开壳清单。构建隔离源码包后逐文件hash/依赖闭包检查；本机没有已验证Docker能力时只标“源码/静态检查就绪”，不声称容器实跑。无须改小程序或 formal 副本。

## 三个只读预览与hero常开

预览不需要新公开分享或PG发布表；用现有手机GET读取最新已保存数据，在内存渲染独立全屏视图。打开时重新GET，不把未保存draft当已保存。products预览使用 archived=0 + 分类 + 双列分页/完整列表读取，详情GET含全部mediaIds；不能仅用当前管理页的一页数据或下架筛选状态当全部访客列表。session换代、401、关闭均取消未完成请求并销毁私有预览状态。

可直接消费以下形状，媒体只由id构造 `/api/mobile/media/<id>`，不借用owner URL：

```js
products = {items:[{id,name,description,categoryId,mediaIds,assets,featured,archived:false}],total,page,limit,dataVersion};
categories = {items:[{id,name}]};
detail = {product:{id,name,description,mediaIds,assets,...},dataVersion};
home = {schemaVersion:2,dataVersion,home:{schemaVersion:2,moduleOrder:[/*六key*/],modules:{
  hero:{enabled:true,name,englishName,slogan,description,mediaIds},
  business:{enabled,items:[{id,title,icon}]},
  categories:{enabled,items:[{id,title,description,mediaIds}]},
  featured:{enabled,items:[{id,title,description,mediaIds}]},
  factory:{enabled,title,description,mediaIds},cooperation:{enabled,items:[{id,title,description}]}
}},assets:[{id,kind,contentType,bytes,hasPoster,...}]};
contact = {schemaVersion:2,name,phone,address,qrMediaId,wechatId,assets};
```

首页按 moduleOrder 和enabled展示，hero总true；contact品牌可由同次home hero+contact组合，电话/复制/二维码只呈现访客样式，不触发写入或发布。预览只有顶部提示/关闭，content单滚动；款式详情在同一全屏预览容器内切换，避免弹层再套可滚动大卡片。空内容、失败/重试、320宽与长文、emoji/XSS转义均验证。

本轮兼容历史hero false，建议手机provider读取/保存/layout统一强制true（仅hero），H5替换开关为锁定状态并发true，SQLite移除allowHeroHidden使用。可不做全库数据回填：读取投影立即true，后续正常保存把true规范化，其他五模块照旧；PG原 ui2_content_home 已强制true，不需修改旧SQL。测试必须覆盖历史raw false重启后读取、非hero保存、主打同步后仍true。不要通过小程序修改解决。

## 验证和回滚

复用 `tests/support/cloudbase-pg-production-harness.mjs`：它通过PGlite实际SQL和SET LOCAL ROLE执行生产factory/RPC，只模拟HTTP与私有桶，无真实网络。扩展createUi3Database新迁移链和可缺省migration开关；保留旧纯UI2/3/4测试fixture，不让它们悄悄变成最新模式。

最低验收矩阵：

- 全量新建迁移、从UI4历史非空合成库增量迁移、精确schema/ACL/RLS/manifest、少一迁移拒启、anon/authenticated权限拒绝；旧publication/分享/媒体对象fingerprint与字节不变。
- 管理凭据需要admin；唯一手机号冲突/trim手机/原样密码；不存在和错密码相同401/同成本；并发KDF与限流释放；仅摘要存储；重启会话、30天边界、不续期。
- A/B两租户读写/分类/home/contact/产品关联媒体/二维码/HEAD/Range/sourceMediaId均交叉越权；篡改merchantId/actor/epoch和重复Cookie拒绝；mobile不能调用admin/模板/问卷/配置/公开创建权限。
- reset/改号、停用→启用、到期→续期及未访问到期Token不复活；KDF和业务提交/媒体stage-commit间的竞态；幂等响应丢失重试后仍重新授权。
- featured从手机、旧owner、admin单条/批量路径修改；人工item保留、30项上限、失败回滚、UTF-16截断和删除link；home CAS冲突保留草稿，旧snapshot不变化。
- 生产factory完整MOBILE能力、httpActor/ALS与私有媒体控制、Cookie/Secure/同源写校验、不记录Token；Docker资源闭包、`/m/`壳与无私密SW缓存；三全屏预览截图与实际交互。

回滚采用旧应用/新应用分开控制，不删除新表、不重写旧迁移、不回填/重置历史数据。注意旧镜像readiness精确匹配UI4向量，**新迁移应用后直接回滚旧镜像会拒绝启动**；因此未来发布前须准备兼容新schema的关闭手机功能镜像，或独立迁移回滚方案并实测，不能笼统承诺“回滚旧版即可”。新代码在缺新迁移时同样应拒启；先迁移、再发布也须在授权部署窗口验证此顺序。本轮只交付代码/迁移/隔离证据，生产迁移与部署继续待另行授权。

本报告没有执行测试，只提出以上待验证项。当前证据足以进入第三方独立裁决，不应据此标记PG/容器/生产已通过。
