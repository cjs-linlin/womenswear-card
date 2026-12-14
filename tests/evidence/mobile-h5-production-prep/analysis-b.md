# PG 手机工作台独立分析 B

日期：2026-12-14。角色：L3 独立分析 B。基线：`feat/mobile-merchant-h5` / `836611c`。只读正式源码；未读取本轮 A 报告，未实施业务修改、访问数据库、连接云、启动桌面或用户浏览器。唯一写入为本文。结论是实施建议，尚无运行通过结论。

已实际读取工作区与项目 AGENTS、软件开发 SKILL/长期开发偏好、项目索引/记忆、`docs/mobile-h5-production-prep-task.md`、上轮 `mobile-merchant-h5/decision.md`。指定的 `Skills/ui-design/preferences/preferences.md` 实际不存在，已核实并补读现存 `01-规范与流程/01-个人规范.md`，不声称已读取缺失文件。工作树存在大量既有运维/证据改动，均不属于本文操作范围。

## 结论与最小完整方案

必须新增真正的 `mobile` actor 及窄操作 RPC，不能把手机 token 换成微信 owner、调用 `runWorker`，或复用 service/admin actor 执行商家业务。推荐两个版本化公开 RPC：`card_mobile_v1_read(p_context,p_args)`、`card_mobile_v1_command(p_context,p_args,p_request)`，对应独立 registry、错误协议和 PG extension；复用已有校验、纯投影、业务表与媒体事务协议。旧 owner/auth helpers 保持身份语义，不把 `content_v1_owner` 改成“任意商家身份”。

这里的 `service_role` 是现有服务器到 PG 的传输权限，与业务 actor 不同：新 RPC 继续只给 service_role EXECUTE，业务上下文仍明确是 mobile/admin/public；浏览器不能得到数据库 key。合法总控凭据设置仍使用真实 admin 会话；登录前两个专用步骤允许 public actor，仅服务器内部可调用，不对 HTTP 暴露 credential lookup 或 session-create 参数。

当前源码不满足 PG 手机支持，仅补三个表或把能力数组加满都不能成立。所需范围约为：三个增量表、手机身份/会话、窄内容操作、媒体 principal、共享主打联动、readiness/manifest、运行时与容器静态资源。可以一次任务完成，不需要复制另一套业务库。

## 已核实的断点

| 证据 | 当前行为与影响 |
| --- | --- |
| `storage/contracts.mjs` 的 `MOBILE_STORE_METHODS` | 已定义 21 个完整可选方法，异步 facade 见到任意手机方法即要求完整组。SQLite 已实现；PG runtime 未组合该组。保留 HTTP 原契约，不另起接口版本。 |
| `identity-adapter.mjs:actorCopy`、`business-bus.mjs:actorValue` | 均只允许 admin/owner/service/public。必须同时接受精确 `{kind:'mobile',tokenDigest:<64hex>}`；不要加 merchantId/appId/role。 |
| `business-runtime.mjs:httpActor` | `/api/mobile` 目前得到 public；`runWithContext` 同时进入 identity 与 business 两个 ALS，不能只改 bus。读 cookie 的规范必须唯一，重复同名 cookie 仍无效。 |
| `20261130113000_card_identity.sql:176` 的 `identity_v1_context` | SQL 也精确拒绝 mobile，fresh_context 又依赖它。新增 actor 必须在增量 SQL 中显式扩展 context；时间/字段白名单继续严格。 |
| `20261130121000_card_content.sql:92` 的 `content_v1_owner` | 它用真实微信 session + appId 验租户并生成请求 scope。直接让手机调用老 content RPC 会失败；广泛放宽此函数会把问卷、标签等旧 owner 能力带入手机身份。 |
| `20261211104000_card_ui2_runtime.sql:57,122` | ui2_authorize 只走真实 admin 或微信 owner；command 在获取全局事务锁、fresh_context 后鉴权，再处理 journal replay。这一顺序是手机实现必须保留的关键不变量。 |
| `20261211100000_card_ui2_content.sql:160–234` | 现有 UI2 内容命令在 merchant 行锁内二次鉴权，负责 CAS、字段/媒体归属、原业务表写入。home/contact 可复用其中校验和持久化逻辑；不能以三个分离 HTTP/RPC 做手机产品+首页联动。 |
| `production-media-adapter.mjs:upload/resolveMedia`、`20261201091000_card_media_runtime.sql:129` | 上传分 stage → blob put/readback → commit/reconcile，principal 仅微信 owner 或 admin。手机媒体不可只在上传前查一次 session；stage/commit/reconcile 及 range/ref 都必须适配。 |
| `production-runtime.mjs` readiness | 固定要求 UI4 的迁移列表、81 RPC、24 表，使用 UI4 descriptor 链；当前 SQL 有精确签名、ACL、invoker/search_path 清单。新增表/RPC而不升级两端清单会拒绝启动。 |
| `Dockerfile`、`.dockerignore` | 未 COPY/允许 `src/mobile-web`，allowlist 也缺 `src/admin-web/merchant-login.js`。即使本地 /m 成功，现有镜像缺入口及总控手机凭据依赖。 |

## 建议的增量 SQL 与权限

旧迁移必须原字节保留。建议按顺序新增三份标准 `cloudbase/migrations` SQL（时间戳以本任务落地为准）：

1. `*_card_mobile_identity.sql`：三个表、mobile context/auth helpers、只读/命令 RPC 外壳、商家状态撤销钩子。
2. `*_card_mobile_content_media.sql`：窄内容分派、主打同步 helper/触发器、媒体 mobile principal 支持。
3. `*_card_mobile_runtime.sql`：最终完整 manifest/readiness 与新版本记录。若合成一份迁移，也必须按上述依赖顺序执行，事务内失败全回滚。

三个表与 SQLite 语义一致：

- `card_app.merchant_mobile_credentials`：merchant_id PK/FK、phone UNIQUE（规范化大陆手机号）、password_verifier、credential_epoch、updated_at。
- `card_app.merchant_mobile_sessions`：token_digest PK、merchant_id FK、credential_epoch、created_at、expires_at、revoked_at；merchant/expiry 索引。token_digest 必须 64 小写 hex，epoch 为服务器随机 UUID 或一致合法随机格式，expires_at 固定 created_at + 30 天；数据库只存摘要。
- `card_app.mobile_featured_links`：PK(merchant_id,product_id)、UNIQUE(merchant_id,item_id)、复合 FK 到 catalog_products(merchant_id,id)。不依产品 ID 推断人工首页项，不添加违反现有 home schema 的 sourceProductId。

新表 RLS 开启；沿用既有 revoke/grant、无 anon/authenticated permissive policy 的模式。所有新增函数 SECURITY INVOKER，固定 `search_path=pg_catalog,pg_temp`，撤销 PUBLIC/anon/authenticated EXECUTE，仅 service_role；不新增 definer 函数、匿名表权限、公开 bucket 或 signed object URL。manifest 要明确列出触发器函数、所有新 helper 和 RPC，验证 owner/grant option/超载签名等。

推荐 `p_args={operation,input}`；普通手机操作没有 merchantId。SQL `mobile_v1_authorize` 从 token_digest 联表导出租户，验证未撤销、绝对到期、credential_epoch、商家 enabled/expire_at。admin credential 操作单独严格形状中才允许 merchantId；public 登录步骤只允许 phone/expected epoch 等最小参数。任何“可选 merchantId”都会增加误用空间，应拒绝。

## 登录、重置、停用与竞态

沿用现有 scrypt 参数、dummy verifier、恒时验证、密码原样和 4 并发上限。把手机号/密码校验、KDF、token digest 等纯逻辑提到中立模块供 SQLite/PG 共用；HTTP 的 IP/手机号限流、同源/Cookie规范继续共用，不在 PG 新造一套。

登录用两阶段：服务器专用 `credential.lookup` 取 verifier/epoch → 事务外异步 KDF → `session.create` 在 PG 事务内重新比较 epoch 与 verifier（或 verifier 摘要）、检查最新商家状态后插入 token_digest。明文密码不送 SQL、不进入 operation_requests/canonicalText、日志或错误。未知手机号用 dummy KDF 后统一 401，只有正确密码才允许返回停用/到期。session.create 的客户端入口仍只是现有 HTTP login，浏览器绝不能提交“已验证=true”、expected verifier 或 tokenDigest。此处 KDF正确性属于已持有 PG key 的服务器信任边界，与既有总控应用层 KDF 一致，并非赋予手机 service actor。

所有手机写 RPC、session.create、credential.set、logout、商家配置/停用更新，共用现有 `pg_advisory_xact_lock(8042026113001)`，再 fresh_context，再验 mobile/真实admin，再 journal replay，再业务写。merchant 行锁可继续保留；锁顺序一致。先鉴权再回放，禁止重置后的旧 token 得到旧成功响应或私人内容。

credential.set 的 KDF在事务外，事务内验证真实 admin，phone唯一冲突映射409，替换 epoch 并撤销全部旧手机 session；失败必须不改旧凭据。登录若 KDF完成前重置，不得签发。普通业务也不能先 HTTP查 session、await body、再不带token调用商家通用方法。

商家状态建议加限定的 BEFORE UPDATE trigger 或在原 configure/set_enabled RPC 增量替换中调用共用 revoke helper：检查 OLD 状态和 OLD.expire_at（以 fresh DB当前时间），变更前若旧账号已停用/已到期，撤销旧token；新状态停用/已到期也撤销。这样到期期间从未访问的 token 在续期后也不会复活。不要只在 `enabled=false` 分支撤销。更新不触发业务变更时也应有一致语义。

注意 SQL函数里“UPDATE撤销，然后 RAISE”会随语句一起回滚。若要求观察到失效即持久撤销，需返回经过 schema验证的内部 denied envelope，由 JS在 RPC成功后抛公开401，或以状态变更触发器保证不可复活；不能把抛异常当作已经落库。手机 session TTL读取不滑动，30天后不能续；重启恢复依 PG持久数据。

## 窄内容与主打联动

read操作仅 session、products.list/get、categories.list、home.get、contact.get、media.usage/ref；command仅 session.create/logout、凭据设置、product.save/archive/delete、category.save/delete、home.module/layout.save、contact.save。手机不开放 questionnaire/config/cards/publish/sync/admin批量、tag管理和通知。

不要修改 `content_v1_owner` 为手机授权，也不要以 owner/service上下文调用它。优先提取现有 UI2内容命令中“已授权后的校验与DML”到私有 helper，老RPC继续执行原授权，新mobile RPC执行mobile授权后调用同一helper。若临时采用有限重复SQL，必须逐字段对齐旧规则并用双provider契约测试覆盖；不复制 snapshot/publish逻辑。老UI2公开分派若共享helper接收mobile，必须在公开旧RPC入口明确拒绝mobile，防止绕过手机op白名单。

产品保存保留省略的 sku/tagIds，featured省略保留、创建默认false；不带schemaVersion:2使既有 categoryId不被tag-only规则拒绝。分类只允许categories，不能用户传type=tags。全部引用（产品、分类、mediaIds、qrMediaId）在SQL按导出的merchant_id验归属，其他租户统一404/原规则400，不泄漏租户ID。

主打关联必须在SQL共享业务层处理，否则 admin/微信修改同一产品会留下旧首页。推荐 `catalog_products` 的限定 UPDATE/DELETE触发器或全部正式产品命令共用同步helper；它只处理已有link，mobile显式featured=true另行建立link，全部在同一RPC事务中。主页直接编辑featured后清除已移除item的link（可限定company_details相关UPDATE触发器，注意避免递归）。产品软删、下架、取消主打移除关联项；上架不恢复；人工条目/顺序/模块enabled不动。最多30项超额整体409回滚，产品、home、link、data_version不能部分成功。描述按20个UTF-16 code units截取且不留高代理项；SQL按Unicode字符截取与JS并不等价，宜传经过纯规则校验的投影或实现对应函数并测emoji边界。

hero改为手机投影常开：SQLite当前 `homeOptions={allowHeroHidden:true}` 与raw持久化确实保留false；这与本轮要求相反。改手机读/预览必为true，手机hero写入强制true或拒绝false，layout强制hero=true；其他模块保存不能误吞资料。历史false不需要批量回填更改资料，读取兼容并在明确保存hero/layout时规范化。PG现有ui2 home已强制true，沿用；小程序与mini-formal零修改。

## 媒体必须单独接完

不能使用旧 `owner_authorize/owner_ref` 并伪造微信身份。给mobile read RPC加 `media.ref`，验session和media商家归属后返回原私有ref；JS仍用blobStore/getRange完整校验，HTTP仍用sendHttpMedia的no-store/Range/HEAD规则。

上传复用原stage/put/commit/reconcile协议。`media_v2_principal` 增加仅作用于owner-kind业务媒体的mobile分支，先验mobile租户，principal至少哈希 `['mobile',merchantId,credentialEpoch,tokenDigest]`，不能只有merchantId。stage和commit/reconcile都重新检查最新会话/epoch/商家状态；重置期间传完blob也不得commit为可用media_assets。对象路径继续按商家隔离，配额/预留/300KiB图片限制继续走UI2规则；手机不得上传video、platform、指定其他商家objectKey。

stage失败/put失败/commit响应丢失继续由原journal与GC处理，不允许手机驱动service删任意对象。GC本身可保留真实后台worker，它清理已封存失败stage与“冒充service执行手机业务”不同。要测重置后的reconcile不能回放committed响应泄露私有字段。读取在blob await后再次验session，再发字节；HEAD/Range必须先授权再回416，避免存在性探测。

`sendHttpMedia` 现有mobile dispatcher没有传mediaControls，fallback会整文件读后切片。完整PG最小功能可先用mobileGetMedia返回整Buffer（上限内可用），但生产适配推荐为resolveMedia/readRange增加显式mobile方法并将controls传dispatcher，历史factory视频才不会被整文件读放大；不能只实现store方法却让controls路径拒绝mobileGetMedia。

## 运行时、readiness与镜像

- 在production与测试fixture组合中都显式加入完整MOBILE_STORE_METHODS；runtime core当前只接受MERCHANT/UI2/UI3 extension并有覆盖断言，必须相应扩展，不能绕开facade或只Object.assign返回值。
- production client描述符与BUS_DESCRIPTORS加入两个mobile RPC，错误decoder识别精确手机错误tuple和内部denied envelope，拒绝未知字段/损坏结果。
- httpActor只对精确 `/api/mobile` 路由读唯一Cookie。login的认证前步骤使用专用public context；总控路径继续真实admin。不要让手机Cookie改变公开卡片/微信/总控路由身份。ALS中手机业务token必须与方法参数token一致，避免HTTP actor与显式token冲突。
- 用新的mobile版本描述符链包住UI4，旧版本合同保留。更新SQL readiness的最终迁移列表、表总数（原24+3=27）、RPC总数（若采用本方案两个则81+2=83）、精确public/private签名、ACL/配置manifest。实际数以迁移后catalog独立枚举为准，不只是硬编码数字对上。新版本文件最后记录最终合同。
- Dockerfile添加mobile-web COPY；.dockerignore按实际静态依赖加allowlist（HTML/JS/CSS/manifest/icons及merchant-login.js）；共用eye.svg当前已允许。不得放开整个仓库、私有库、.env或tests/evidence。检查local-server的静态路由allowlist覆盖新preview模块/静态资源。
- 静态build脚本目前是`tests/evidence/mobile-merchant-h5/build-check.mjs`，不是正式打包入口。需扩充正式容器上下文审计与隔离产物，不把该脚本copy过一次当作Docker验证。

## 三Tab只读预览的数据形状

不创建publication、preview token、分享或sync；取最新已保存的mobile API，使用全屏独立渲染状态，关闭返回编辑原草稿。款式请求archived=0并完整分页；不能拿管理列表当前筛选/当前一页冒充完整访客目录。分类用`{items:[{id,name}]}`，未分类产品需可见；详情用`{product:{id,name,description,categoryId,mediaIds,assets,...},dataVersion}`，按mediaIds顺序多图。

首页直接消费`{schemaVersion:2,dataVersion,home:{moduleOrder,modules:{hero,business,categories,featured,factory,cooperation}},assets}`；hero始终显示，另外五项取enabled；hero文字取已存name/englishName/slogan/description，业务条目title/icon，品类/主打条目title/description/mediaIds，factory原图片/视频，cooperation条目title/description。不要把profile.legacy旧块重新作为第七模块展示。

联系消费`{schemaVersion:2,name,phone,address,wechatId,qrMediaId,assets}`，品牌头可读home.hero权威名称及merchant.uiConfig已解析文案。私有图片统一由同源`/api/mobile/media/:id`取，不将PG ref/objectKey暴露到页面，也不换owner URL。来电/复制等仅呈现操作样式或安全本地操作，不触发问卷/通知/外部分享。401清除预览私有内容；请求代次避免关闭后迟到响应重新覆盖编辑视图。预览一层主滚动，顶部仅预览提示与关闭，分类横滑可有独立横向轴。

## 隔离测试与回滚

最低证据应同时覆盖SQL本体与实际HTTP，不能只mockRPC返回成功：

1. 从现有全部UI4迁移在全新PGlite执行，再执行增量；核对81→83/24→27、RLS/ACL/search_path/manifest，不改旧SQL哈希。独立anon/authenticated调用与直接表访问拒绝；错误actor/额外键/错误token拒绝。
2. A/B两商家手机登录、30天精确边界、重启、logout、密码重置/改号冲突、未知手机号同成本、KDF并发和HTTP限流。停用→启用、过期未访问→续期、到期边界都不复活token。
3. 对产品/分类/home/contact/media各做跨租户读写；admin/微信/public token不能替代mobile。手机不能调用旧问卷、配置、发布、通知、platform媒体RPC；这是SQL级负例，不只测HTTP404。
4. 控制KDF前后、body读前后、获取事务锁前后、blob put前后暂停并重置/停用；证明最终业务写/commit失败，且产品/home/link/version/配额无部分写。journal replay也必须重鉴权。
5. 主打30项、emoji截断、删除关联与人工项、admin/微信编辑/下架/删除、失败注入整体回滚；旧publication/contact revision/share对象逐项指纹不变。
6. 私有图片GET/HEAD/Range/416，factory旧视频可读，跨租户404，300KiB与容量、上传响应丢失reconcile、失败stage GC；页面不出现bucket/ref/token/verifier。
7. 实际production factory配本地RPC fetch + 内存blob，验证启动readiness和HTTP actor完整传递，不运行云请求。无头隔离浏览器320/390/430做三预览截图、单滚动/横向溢出、关闭保留编辑草稿、hero历史false常开。
8. 容器构建上下文allowlist/静态依赖与COPY审计；若本机Docker不可用，明确只完成静态镜像准备，不能写“镜像已运行”。

现有PGlite harness `tests/support/cloudbase-pg-business-harness.mjs`只加载早期7份migration，不足以验证本任务；应复用/扩展UI4测试的全迁移加载方式，不能省略UI2/3/4。PGlite单连接不能证明真实PG锁等待并发，能做注入时序与事务回滚；若没有已授权隔离PG实例，真实多连接并发列明确缺口，不连接线上库补证。

应用回滚应关闭手机入口/能力而保留增量表，不删除凭据/会话或反向覆写业务表。旧应用的readiness要求精确旧迁移列表，新增迁移后旧镜像会拒绝启动，因此**原旧镜像不能直接充当已验证回滚方案**：需本地准备兼容新schema但禁用mobile的rollback构建，或在正式发布方案另备数据库快照恢复与停写操作；本任务不执行线上迁移/回滚。新应用遇旧schema也必须503/fail-closed，不回落SQLite。代码就绪、SQL隔离通过、生产迁移待授权、生产部署待授权分别报告。

本文无阻止已授权本地实施的产品待确认项；独立裁决后可按上述范围落地。尚未执行任何测试，不把静态核查写成通过。
