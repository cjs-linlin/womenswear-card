# 第 5 步 A：独立技术、数据安全与兼容性审查

审查日期：2026-11-30。受审版本：`feat/miniprogram-scenes`，HEAD `5377924f9763c24d02db00a92715a71c493a90c1`，加第 4 步已验收的当前未提交差异。仅审查与新增本目录证据，未修复、回滚或修改业务代码。

## 结论

- **P1 / T-01：已发名片的配置没有进入发布快照，违背本轮明确的“配置和内容手动同步”原则。** 配置变化会直接作用于同账号所有旧卡；从 required 改为 off 后，旧卡不变 revision 即公开发布版联系人和二维码。仅改配置再发布仍复用原 card/revision，主动 sync 的 updated 为 0。这是前序服务端契约与本轮新原则的不一致，**并非第 4 步新增的跨租户安全漏洞**。
- **P2 / T-02：前台停留期间 off → required，联系页可能没有可用问卷入口。** 服务端正确锁定，但客户端仍按 off 渲染和阻止打开问卷；需再次触发 onShow 才恢复。已用实际页面 JavaScript、模拟 wx 和临时 HTTP 复现。
- **D-01：停用/到期是否撤销旧公开名片，存在需要主控归并的规则冲突。** 实测继续读、继续提交与历史测试明确一致；不得把旧例外直接宣称为本轮新漏洞，也不得未经确认改成全部禁止。下文给出完整矩阵与两种策略的最小落点。
- 本范围内未发现已证实 P0。多租户/跨卡授权、required 的私有字段和 QR 隔离、8 种迁移列组合、旧发布重开、reset/scene 数据保留的受控实证符合当前实现约定。此结论不关闭历史上线阻断，也不等于独立全项目安全认证。

## 基线、方法和证据

已读取工作空间及项目 AGENTS、项目索引/记忆、质量审查 SKILL、technical-reviewer 角色和技术审查流程；采用本地 security-and-hardening 的信任边界、逐请求资源授权、字段白名单、持久化和迁移反证方法。审查没有读取本轮其他角色报告。当前源码哈希见 [source-baseline.json](source-baseline.json)，其中服务端和 Web 后台与 HEAD 无差异；小程序使用当前工作区版本。

审查信任边界为：管理员 → 账号配置；owner 会话 → 所属账号资料；随机 card → 该卡发布范围；visitor → 同卡、同 revision 的联系授权；私有通知执行器 → mock 传输。所有身份、媒体、问卷和联系人均为合成数据。

可复现命令（项目根目录）：

```powershell
node tests/evidence/step5a-20261130/technical/technical-check.mjs
node tests/evidence/step5a-20261130/technical/capture-baseline.mjs
```

- [technical-check.mjs](technical-check.mjs)：每组独立随机 SQLite 文件，`127.0.0.1`、`port: 0`，开发认证与合成微信认证两种入口。微信使用显式 mock provider；WeCom fetch 显式拒绝外部访问；通知发送为 mock。
- [technical-results.json](technical-results.json)：**436 个行为断言，0 个脚本断言失败**。其中包含按现状断言的缺陷复现，不能解读为“436 项业务验收通过”。关键节点为 `liveConfiguration`、`configurationOnlyPublishAndSync`、`foregroundModeChange`、`matrix`、`migrations` 和 `legacyPublications`。
- HTTP 在沙箱中首次返回 `connect EACCES 127.0.0.1:<随机端口>`；在自动批准同一隔离脚本后完成。没有访问 8787。脚本中合成微信密钥格式、测试组临时文件唯一性在取最终结果前纠正；这些是验证夹具问题，没有计入产品缺陷。
- 所有自建临时 SQLite 和附属文件已关闭、按唯一自有路径逐个清除。未访问真实数据库、私有配置、微信工具、现有浏览器或桌面；实际通知发送 **0 次**。436 与既有“112 测试、111 通过、1 PG 跳过”属于不同统计；本角色没有把那份既有结果冒充本次重跑结果。

## T-01 / P1：配置绕过发布快照和手动同步

状态：已确认，待主控委托正式修复；来源：前序服务端约定与本轮新原则不一致。

位置：

- `src/server/local-cards.mjs:349–358`：fingerprint/snapshot 包含内容、私有联系、题目、卡名，没有 uiConfig。
- `src/server/local-cards.mjs:409–413`、`:421–429`：公开卡和联系上下文均从 `getMerchant(merchantId).uiConfig` 读取账号当前配置。
- `src/server/local-cards.mjs:333–335`、`src/server/local-leads.mjs:85–92`、`:134–143`、`:181–192`：当前模式同时决定公开联系人、问卷提交和 QR。
- `src/miniprogram/pages/card/index.js:192–200`：同 revision 也接受新配置，符合当前服务端旧契约。

最小复现：

1. 在临时库创建 merchant 账号，保存联系资料/QR，发布 required 卡；另建同账号第二个模板并发布。
2. 不同步旧卡，仅管理员 PATCH `{uiConfig:{tabs:{company:'本轮新导航'},contact:{questionnaireMode:'off'}}}`。
3. 读两张旧卡，revision 均不变，但导航和模式都变；原卡 contact 从 locked=true 变成 locked=false，匿名 `/contact` 和 `/contact/qr` 均 200。
4. 仅这次配置变化后，再 publish 原模板，仍复用原 card/revision；sync 返回 updated=0。

预期：依本轮新原则，普通保存只改变账号当前配置；已发配置与内容由发布快照固定，主动同步相应模板才更新其旧链接。安全状态另走明确的实时门禁；同张卡显示模式与服务端提交/QR 校验必须由同一有效规则决定。

影响：一处账号配置保存会改变所有旧卡，缺少“本次发出”和“同步到已发”边界；包括把原需填写问卷的旧卡改成匿名可看发布版联系人/QR。这里公开的是**原发布版联系资料**，不是未发布的新联系人；跨账号 B 未改变。管理员有权改配置并不消除手动同步边界的要求。

旧契约证据：`tests/server/local-scene-config.test.mjs:195` 测试名明确要求模式立即改变旧卡且 revision 不变；项目记忆第 4 步也记录配置实时附加。因此不能仅改小程序隐藏字段来“修复”，也不能用原测试通过证明新原则已满足。

最小修复建议（不在本轮执行）：将解析后的可发布配置纳入 revision 快照和 fingerprint，预览/新发布取当前账号配置，旧卡读取其 revision 配置；联系显示、提交和 QR 共用同一按卡解析的有效模式。单独保留已确认的实时安全门禁。历史无配置的 revision 要有一次性、可追溯的兼容落值方案；不能在每次读取时继续取可变化的账号默认，也不能让旧 off 卡绕过另行明确的强制限制。历史配置缺失时如何落值需在修复方案中说明，审查不擅定策略。

验收条件：

1. 配置保存、scene/reset、refresh 均不改变旧卡导航、标题默认、编号显示、联系样式或该卡模式；源资料、SKU、联系人和问卷保留。
2. 只改配置再 publish 产生相应新版；旧卡仍旧版；sync 只切目标模板旧卡，其他模板保持原版；重复 sync 幂等。
3. 每张卡的 projection、contact GET/POST、QR 使用同一有效模式；required 无授权不得见私有字段或 QR，optional 可读且提交仍校验题目，off 不收集。
4. 有效、失效、到期和安全收紧的旧卡按最终确认规则验证，禁止仅冻结客户端文案而让服务端走另一模式。

## T-02 / P2：模式变化后联系页无问卷入口

状态：已确认；与 T-01 关联，但在当前“配置实时”的既有实现下也可单独重现。没有私有数据绕过，服务端在此场景正确阻拦。

位置：`src/server/local-leads.mjs:42–49` 联系响应只带 revision/questions/contact，没有有效 mode；`src/miniprogram/pages/card/index.js:276–287` 切到联系只刷新 contact；`pages/card/contact.js:127–146` 继续按旧 uiConfig 丢弃题目并拒绝打开；`pages/card/index.wxml:163–168` 的入口也按旧 mode 渲染。

复现：访客载入 personal/off 卡，留在前台；管理员改 required；访客直接切联系 Tab，不触发 onShow。实测 `clientMode=off`、`serverMode=required`、`contactLocked=true`、`contactError=''`，`revealContact()` 不打开问卷。WXML 对应既没有 required 查看按钮，也没有 optional 留言按钮。触发 onShow 重新取 projection 后恢复。

影响：已经打开名片的访客无法在本页完成联系流程，只能依赖页面生命周期重新取配置。不是所有模式读取都失败；页面初次载入及 onShow 后两端三档一致。

最小修复建议：联系响应携带与本次校验同源的有效模式/版本，客户端应用后再决定题目和入口；或检测“客户端 off 但服务端 locked”等不一致时重取当前卡的公开 projection，再显式更新联系状态。应与 T-01 的按卡快照方案一并设计，避免分别维护两份模式。

验收：前台 off → required、required → optional/off、卡被 sync 后直接切联系或重读 contact，无需先离开再返回即可显示正确入口；草稿保留并要求用户重新确认，不能自动代提；无新增 owner 请求和私有字段提前显示。

## D-01：账号停用/到期的实际访问矩阵

状态：行为已证实，**策略待确认**，不单列为本轮新增安全缺陷。历史规则证据：`tests/server/local-scene-config.test.mjs:12–14`、`:284` 明确 owner/通知停止、已有分享继续可读；`:291–315` 还允许过期后继续保存留言但不发通知。PRD FR-01.4 限定停用者不得编辑、新建或分享新卡，对旧卡例外不能随意扩大或收回。

以下均为 required；“授权”指同 card、同 revision、未过期 grant。公开请求没有 owner 凭据。

| 实际接口/动作 | 有效账号 | 到期账号 | 停用账号 | shared_cards.active=0 |
| --- | --- | --- | --- | --- |
| owner profile/contact/questionnaire/catalog/media/notifications/templates/publish，含资料/联系人/问卷/内容 PUT 与 sync，开发认证 | 200 | 403 | 403 | 保持账号停用 403 |
| 同上，模拟微信认证 | 200 | 403 | 401（会话已撤销） | 保持停用 401 |
| session，开发认证 | 200 | 200，merchant.isExpired=true | 200，merchant.enabled=false | 200，仅身份状态，无 owner 访问权 |
| session，模拟微信认证 | 200 | 403 | 401 | 401 |
| public 名片投影/已选 product/已选 module | 200 | 200 | 200 | 404 |
| public 已选图片/视频/视频封面 | 200 | 200 | 200 | 404 |
| contact，匿名 | 200，locked=true | 200，locked=true | 200，locked=true | 404 |
| contact，已有有效授权 | 200，locked=false | 200，locked=false | 200，locked=false | 404 |
| QR，匿名 | 401 | 401 | 401 | 404 |
| QR，同卡有效授权 | 200 | 200 | 200 | 404 |
| QR 走普通 public media | 404 | 404 | 404 | 404 |
| 新 visitor | 201 | 201 | 201 | 404 |
| 新 contact 提交，有效题目答案 | 200，持久化并解锁 | 200，持久化并解锁 | 200，持久化并解锁 | 404 |

停用和到期的 optional/off 也独立实测：public/contact/匿名 QR 均 200 且 unlocked；optional 有效提交 200；off 提交 409。普通 media 路径不会因此开放 QR。没有出现“JSON 被拦但媒体仍放行”的显式 active=0 旁路；账号停用/到期则各类公开路径一致保留访问。

原因和最小策略落点：

- `local-cards.mjs:396–406` 的共享加载入口只检查 card active 和 revision，不检查 merchant enabled/expireAt；`getMerchant` 返回状态但不执行 requireEnabled。owner 入口在 `local-server.mjs:120–134` 和微信 `local-wechat-auth.mjs:74–81` 另有门禁，所以 owner 已拦并不能证明 public 也拦。
- 媒体两条路径均不自行检查账号状态：普通 public media 经 `local-cards.mjs:447–454`，联系 QR 经 `local-leads.mjs:181–192`，最终 `local-merchant-content.mjs:310–324` 仅按 merchant_id/id 取字节。
- **若最终决定全部停止旧公开卡**：优先在 `loadPublishedCard` 统一检查已确认的实时账号可用性，使 projection/product/module/public media 及通过 getPublishedLeadContext 的 visitor/contact/QR 都进入同一门禁；禁止只改卡首页或 owner 路由。明确状态码、恢复开通/续期后是否恢复原卡/旧 grant，以及通知队列处理，并按矩阵复审。
- **若最终决定只停止 owner 和通知**：保留代码兼容，但在 PRD、账号停用/到期说明及验收表明确“旧公开卡、旧联系授权和新留言仍有效；通知停止”；将“安全状态实时”准确限定到已确认的状态及入口。开发 session 返回账号状态与微信 session 403/撤销的差别也需明确，不把 status 200 等同 owner 可用。

本审查不选择上述策略，也不把 enabled/expireAt 与 card active 视为同一含义。

## 已实证的正确行为与兼容边界

| 核查项 | 本次独立证据与结论 |
| --- | --- |
| 多租户/跨卡 | A owner 读 B profile 403；A 路由请求 B template 404；A 上传/保存 B 媒体引用 400；A card 读 B 媒体、未选 product/media 404；B required 不接受 A visitor（contact/QR 401）。账号 B 配置在 A 变化时完全一致。 |
| guest 与后台 | visitor/owner bearer 访问 admin 为 401；visitor 无法 PATCH 配置或读 owner profile。required 公开 projection 不含联系人/完整电话/地址/QR ID，以及**未选中内容的 SKU**；普通媒体不能读 QR。`showcase.showCode=false` 是编号 UI 显隐开关，已选中公开 products.sku 仍可在 API 中返回，本审查不把该开关当作字段保密权限。 |
| 三档问卷 | 初次加载时前后端解析结果一致。required：匿名锁定、无授权 QR401/403、空必答400；optional：直接公开，但选择提交时仍完整校验题目；off：questions=[]、提交409、不写 lead。off 期间只读不会产生 grant，切 required 后原 visitor 的 QR403。旧 revision 提交在 sync 后409，旧 grant 不解锁新 revision。 |
| 恢复默认与切场景 | uiConfig=null、merchant↔personal 后，对 company_profiles/details/contacts/questionnaires、catalog_products、templates、merchant_media 的整体原始数据哈希一致；明确 title、正文、SKU、联系人、媒体和模板均保留。profile PUT 携带 uiConfig 无法改管理员配置；prototype/未知配置键400。 |
| 普通保存与同步 | profile/contact 保存和 refresh 不变旧卡内容/私有联系；内容 sync 改目标模板旧 card 的 revision，另一模板旧 card 不变。配置例外由 T-01 单列。 |
| SQLite 重复迁移 | 8 种 scene_type/expire_at/ui_config 既有列组合，覆盖 activation_invites 的 auth_kind/app_id 部分迁移组合。迁移前旧行各已有字段逐字段不变，旧 company/邀请数据不丢，两次 reopen 结果一致，foreign_key_check 为空。 |
| 历史发布 | 在独立合成库模拟旧 merchants 无新增列、旧 publication 无 card_contact_revisions；两次 reopen 后原 card/revision、public snapshot 字节、share 行、原始内容/媒体/模板哈希不变；私有联系记录仅回填一次，required 提交可用。**缺失的历史私有 revision 只能从当前保存的联系/题目重建（local-cards:167–187），无法恢复原本从未保存的历史值**；这是迁移能力边界，不声称能还原缺失历史。 |
| 账号/显式卡状态 | owner 与已发 public 的不同策略已完整验证；active=0 对所有 public 子资源和提交一致404，无媒体/QR旁路。 |

## 管理员 computer-only 模式和 UI 令牌注入

来源：`src/server/local-server.mjs:44–55`、`:62–78`、`:348–386`，`src/admin-web/app.js:68–75`、`:112–119`。

独立 HTTP 验证结果：

- 默认未启用 computer-only 时，标记请求仍 401。启用后，无头标记、只带 X-Card-Local-Admin、cross-site、错误 Origin 和四种 Forwarded/X-Forwarded 头均 401。
- 本机同源标记 GET 可读 admin；写入同时要求匹配本机 Origin；标记不提供 merchant owner 权限（401）。服务仅监听 127.0.0.1。
- HTML 只注入 `data-local-admin=true` 状态；HTML、JS、CSS 中均没有本次合成 adminToken。普通文本渲染源码使用 textContent，未发现把账号 uiConfig 拼入脚本或令牌注入 HTML 的路径；本角色未用浏览器执行 XSS 渲染验证。
- **此模式是本机电脑授权，不能证明正式管理员身份认证。** 合成 HTTP 客户端可构造同源标记获得电脑内管理能力，本来就不是对本机任意进程的身份隔离。没有把这项事实误报为远程可利用的新漏洞；正式管理员登录/退出/失效仍沿用历史 RL-04 上线阻断。

## 历史上线阻断、未验证与约束

本轮只给专项技术结论，不改变 `docs/quality-review.md` 的正式上线未通过状态。正式 HTTPS/业务入口与远程管理员认证、生产数据媒体适配/持久化迁移恢复、换绑/旧身份失效、真实分享失败路径、真实通知执行器/密钥管理、平台隐私留存和真机验收，仍分别属于已知待办。只读确认小程序 `src/miniprogram/lib/api.js` 仍是本机入口、非 develop 无正式服务地址；未购买或部署。

未验证：真实历史数据库实际 schema/数据、PostgreSQL 与云端迁移、生产认证/HTTPS/跨机行为、真实微信 provider、原生/真机运行、真实通知、系统/浏览器 UI 渲染，以及广泛性能/依赖供应链测试。临时 MP4 只用于接口范围/封面字节授权，不证明真实视频解码质量。未重跑项目全量 112 项，未修改已有测试记录。

如修复 T-01/T-02，应另走已授权的软件开发入口，在确认的规则下实施，再用原复现、上面矩阵及有针对性的跨端回归独立复审。审查报告本身不构成合并、推送、上线或生产迁移批准。
