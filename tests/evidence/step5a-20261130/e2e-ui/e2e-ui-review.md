# 第 5 步 A：独立三端 E2E 与只读 UI 审查

审查对象：`feat/miniprogram-scenes`，HEAD `5377924f9763c24d02db00a92715a71c493a90c1` 加已阶段验收的第 4 步未提交源码。源码逐文件 SHA-256 见 `e2e-results.json`，当前 WCC 编译产物 SHA-256 见 `ui-map-results.json`。本角色未读取本轮其他审查角色报告，也没有修改 `src`、项目文档或旧测试证据。

结论：隔离 Web DOM → 真实临时 HTTP/SQLite → 实际小程序 Page/Component → 发布访客的业务链路已执行，62 项契约检查通过；本轮新原则仍有 2 项 P1 差异，另有 1 项 P2 界面文案问题。检查通过只表示所列实际契约成立，不能替代新业务原则或真实微信验收。

## 实际执行范围

- 只使用本轮新临时 SQLite、`port: 0` 分配的随机 loopback 端口、合成商贸和个人账号，以及全新临时 profile 的无头 Chromium。真实库、8787、已有浏览器、桌面、微信 IDE 均未连接。
- 管理网页直接服务 `src/admin-web` 当前 HTML/CSS/JS，实际指针事件、表单 input/change 和真实请求完成开通、发码、场景切换、自定义、reset、启停与到期。使用显式开启的本机管理入口，不构成正式管理员认证验收。
- 服务以合成 AppID/secret 建立独立认证库，`wx.login` 及 `jscode2session` 身份交换被模拟，后续 `/api/auth/wechat`、`/api/auth/invite`、会话、绑定和内容接口均为当前真实服务实现。provider stub 被调用 3 次；没有连接真实微信 provider。
- 小程序使用当前 `Page` / `Component` 定义、数据处理器、校验和 API 模块。`wx.request` 将项目默认 URL 的路径映射到本轮随机端口；绝不向 8787 发出请求。媒体下载也访问真实临时媒体接口，再返回桥接路径。平台 API 由测试桥接实现，这不是微信原生运行。
- 最终运行有 94 次 API/媒体真实 HTTP 调用记录；Web DOM 的请求另外由当前页面发出。没有接入真实通知配置，外发回调调用 0 次，Web JS 异常 0。
- 实际 Web 截图 9 张；15 种实际 E2E 状态各以 390/430 宽产生 30 张 WCC/WXSS 网页映射，均有“网页映射 · 非微信原生”水印。WCC 14 WXML、WCSC 15 WXSS 离线编译成功。没有原生/真机运行：未建立与现有实例安全隔离的微信运行环境，且当前边界禁止连接现有 IDE。
- `runtime-states.json` 已删除会话及凭据字段；HTTP 日志不写请求头、body 或 provider secret。开通码截图使用“合成开通码已遮罩”，兑换过程仍使用本轮临时码。

## 贯穿式结果

| 操作链路 | 实际结果 | 状态 |
| --- | --- | --- |
| Web 开通 merchant / personal → DOM 发码 | 两种账号真实持久化并生成本轮开通码 | Web/HTTP 实际通过 |
| Mini 登录回调 → 无效码 → 正确码绑定 → 初始化 | 无效码保留可恢复状态；正确码绑定后进入对应预设工作台；Web 刷新显示已绑定 | Page/HTTP 实际通过；provider 模拟 |
| 介绍编辑 → 保存 → 重读 | 简介、英文名、服务条目保存后由真实 profile GET 读回 | Page/HTTP 实际通过 |
| 展示新增 → 编辑 → 列表/详情 | 实际产品 Page POST/PUT 后，Component GET 列表显示新内容；详情走实际 view 路由契约 | Page/Component/HTTP 实际通过 |
| 联系编辑 → 保存 → 重读 | Component 保存联系方式，服务重读一致 | Component/HTTP 实际通过 |
| 模板选择 → 保存 → 列表 → preview | 模板保存并列出；预览读取真实投影，预览提交不产生访客留言 | Page/Component/HTTP 实际通过 |
| publish → 分享 promise/path → guest | 发布真实 shared card，返回 `/pages/card/index?card=...`；guest 读取真实发布内容和详情 | 接口/回调契约通过；真实微信转发未验 |
| required 问卷 | 未提交时电话脱敏；空必填不落库；提交持久化后解锁；留言数 0→1 | Page/HTTP/DB 实际通过 |
| 后台切 personal / 自定义 optional → 工作台/旧卡 | 工作台实时；旧卡 revision 不变，却立即变为新导航/optional；新访客直接看到原发布联系方式 | 工作台通过；旧卡配置快照冲突，见 EUI-01 |
| optional / off 问卷 | optional 可主动留言，留言数 1→2；off 无问卷、无提交请求，留言仍为 2 | 当前模式的前后端执行一致；版本来源受 EUI-01 影响 |
| Web reset | 恢复当前 personal 默认导航、隐藏编号和关闭问卷 | Web/Page/HTTP 实际通过 |
| 保存新介绍/作品/联系 → refresh | 旧卡内容与 revision 不变；refresh 仅刷新当前模板 | 实际通过 |
| 新发布 → 旧链接 → 手动 sync | 内容有变化的新发布取得新 revision；旧链接仍是旧内容；主动 sync 后旧链接变为最新内容/编号/联系 | 实际通过 |
| 停用 / 启用 / 到期 | 工作台在停用或到期后清除；重启用后沿已有绑定可进入；旧公开卡及联系方式继续返回 | 工作台通过；公开安全状态与新原则冲突，见 EUI-02 |

最初访客载入、详情、媒体、联系及留言阶段单独截取网络片段，所有请求均在该卡 `/api/cards/<card>` 下，没有使用使用者 API。后台组件发布后的自动重载先等待完成，避免将并行使用者请求误归入访客流量。

## 与本轮新业务原则的逐项比对

| 新原则 | 实测 | 结论 |
| --- | --- | --- |
| 工作台使用实时配置 | Web 保存后 `loadCompany()` 获取“新个人首页”与 optional | 通过 |
| 新卡按发布时 cfg | 实际发布返回当时 cfg；但仅改 cfg 再发布，仍复用原 card 与原 revision，未形成配置版本 | 当前可见配置符合当时值，但无独立配置快照，EUI-01 |
| 旧卡展示 cfg + 内容应快照，手动 sync 更新 | 内容保持旧版；cfg 却立即改变 | 冲突，EUI-01 |
| 实时安全状态 | 停用/到期实时阻断工作台；旧卡和联系仍可读取 | 对旧公开卡的安全状态不生效，EUI-02 |
| 问卷 mode 与提交一致 | required/optional/off 的渲染与服务校验一致；仅 mode 的取值来自实时账号，而非旧卡发布版 | 执行一致，版本来源冲突并入 EUI-01 |

项目上轮记忆与代码明确采用“uiConfig 实时附加、停用/到期后旧公开分享仍可读”。因此以下两项是**新原则与既有实现的已复现差异**，不是声称第 4 步违反了其当时基线。实施修复前应由主审按最新用户原则统一版本/安全策略。

## 已确认问题

### EUI-01 · P1 · 旧卡配置未快照，单独改变配置也不会形成发布版本

- 状态：已确认，待处理；未修改业务代码。
- 位置：`src/server/local-cards.mjs:333`、`:351`、`:411`、`:428`；`src/miniprogram/pages/card/index.js:192`；`src/server/local-leads.mjs:88`、`:137`。
- 复现：发布商贸 required 卡 → Web 抽屉切 personal、自定义“新个人首页”、问卷 optional → 旧 guest `onShow()` → 对同模板再次 publish。
- 预期（本轮新原则）：旧链接保留发布时导航、模块标题、编号样式和问卷 mode，主动 sync 才换；新发布包含当前 cfg 并成为可识别的发布快照。
- 实测：旧卡 revision 未变，导航由“介绍”变“新个人首页”，mode 由 required 变 optional；清掉访客 grant 后，原联系人和电话直接可读且不增加留言。仅改 cfg 的再次发布还返回相同 card 和 revision。
- 影响：既有卡的展示与联系门槛会被管理员后续配置立即改变，无法依发布版重现；原本需留言才能看联系的旧卡可绕过原发布门槛。这是版本策略差异，不是匿名读取超出当前服务 mode 的越权。
- 证据：`e2e-results.json` 的 `Existing published card configuration snapshot`、`Config-only publish snapshot identity` 与 optional 读取检查；同一运行的 HTTP 记录。
- 原因：发布 fingerprint 不包含 resolved cfg，公开投影和留言 context 从当前 merchant 取 cfg，客户端同 revision 直接接纳实时 cfg。
- 建议：把 resolved 展示 cfg 和问卷 mode 纳入发布快照与 fingerprint，旧卡公开投影/读取/提交均读取同一 revision 的 mode；工作台继续读实时 cfg；显式 sync 更新旧卡 revision。安全状态独立实时校验。
- 验收：仅改 cfg 后新发布可保留其配置版本；后台继续改配置不改变任何旧卡；refresh 不改旧卡，sync 才统一换版；required/optional/off 的渲染、联系读取与提交均用相同发布 mode。

### EUI-02 · P1 · 停用/到期未影响旧公开卡与联系方式读取

- 状态：已确认的新原则差异，待主审统一策略；未修改业务代码。
- 位置：`src/server/local-cards.mjs:396`、`:409`、`:417`；`src/server/local-leads.mjs:85`。`loadPublishedCard` 仅检查 shared card 的 active/revision，没有检查账号可用状态。
- 复现：发布并同步为 off 的卡 → Web 停用账号 → Mini 工作台重读、旧 guest 重读和 contact GET → 再启用并把有效期改为 `2000-01-01` → 同样重读。
- 预期（本轮“实时安全状态”原则）：在公开访问入口实时执行停用/到期策略，阻断所规定的旧卡访问；与展示配置快照分离。
- 实测：工作台立即清空；两种状态下旧卡和电话 `13900000000` 仍可读取，guest `error` 为空。报告只记录合成资料。
- 影响：如用户期望停用/到期撤回公开访问，当前后台操作无法达到该结果；既有公开资料在账号停用后仍可访问。
- 证据：`e2e-results.json` 的 `Existing card live disabled state` 和 `Existing card live expiry state`，均为 `cardStillReadable: true`、`contactReadable: true`、`workbenchCleared: true`；`web-expired-list-1440.png`。
- 建议：按主审确认的安全含义在统一公开 card loader 校验账号实时状态，使主页、详情、媒体、visitor 和 contact 行为一致；不要仅在小程序隐藏页面。
- 验收：后台状态变化后，旧卡所有公开读取/提交入口一致执行既定实时策略；重启用/续期后的恢复行为可复现，内容/cfg 快照不因此被替换。

### EUI-03 · P2 · 展示单项详情的标题写成“预览名片”

- 状态：已确认，待修复。
- 位置：`src/miniprogram/pages/catalog/product.js:207`；`src/miniprogram/pages/catalog/product.wxml:4`。
- 复现：通过 `catalogProduct` 事件传入真实内容 ID、`mode: 'view'`，执行实际 Page `onLoad()` 和 `reload()`。
- 预期：单项详情使用“内容详情”或该内容名称；未保存内容的预览也应表达内容预览。
- 实测：顶栏为“预览名片”，主体只显示单项作品及“选入名片”，与完整模板名片预览混淆。
- 影响：使用者难以判断正在看单项内容还是最终名片；不阻断保存，分级 P2。
- 证据：`e2e-results.json` 的 `Showcase detail heading`；`mini-showcase-detail-390-web-map.png`、`mini-showcase-detail-430-web-map.png`。文字来源由实际 Page 数据和源码交叉确认，未依赖原生渲染推断。
- 建议：按内容浏览/草稿预览区分标题，保留现有布局和黑白灰样式。
- 验收：展示查看和内容预览不再被标为完整名片预览；真正名片 preview 保留其相应标题。

## 八类 UI 材料与观察

界面规格沿用项目黑白灰小程序、A 版后台、系统字体、现有布局与简短文案；不建议增加无关功能或重新设计视觉体系。已实际查看全部 390 宽的不同场景截图、430 宽的展示/模板/联系代表截图及 Web 列表/抽屉截图，其余 430 状态由同一布局映射和尺寸记录辅助核对。

| 材料 | 布局 / 组件 / 交互观察 | 可证结果与证据 |
| --- | --- | --- |
| 1. Web 账号列表 | 六列表格、搜索/状态筛选、发码/配置/启停；1440 清晰对齐，390 只在表格内横向滚动、页脚保留 | 9 个 Web 捕获中页面 scrollWidth 等于窗口宽；开通→绑定状态→到期真实变化。`web-bound-list-1440.png`、`web-list-390.png`、`web-expired-list-1440.png` |
| 2. 配置 drawer | 标题/关闭、场景/日期、自定义文案、联系规则和固定保存区；局部滚动，窄窗无横向溢出 | Web 真实 DOM 执行切换、保存、reset；390 顶/底和1440截图。`web-config-top-1440.png`、`web-config-top-390.png`、`web-config-bottom-390.png` |
| 3. Mini 首页 | 四导航、名称/英文/简介与服务区域；个人空资料显示中性空态，商贸有内容时层级稳定 | 实际 Page 数据 + WCC 网页映射；`mini-personal-home-*`、`mini-merchant-home-*`。保存/工作台实时行为经桥接验证，原生观感未验 |
| 4. 介绍编辑 | 模块清单、固定名称、模块内标题/图片/说明、底部主次操作；表单与预览/保存区域分明 | `mini-intro-editor-*`、`mini-intro-module-editor-*`；真实处理器保存成功。长清单滚动/软键盘/原生上传未验 |
| 5. 展示列表/详情 | 搜索独占行、分类和标签分行、双列内容、编号/编辑；详情大图/标题/操作 | `mini-showcase-list-*`、`mini-showcase-detail-*`。确认 EUI-03；图片为空白是合成 1×1 白色 PNG，不判为产品图片缺失；不以映射中媒体比例判原生缺陷 |
| 6. 联系 | 黑色联系卡、联系人/电话/地址、问卷入口与编辑；保存后内容回显 | `mini-merchant-contact-*`。真实保存重读通过；拨号/剪贴板/扫码、通知和原生布局未验 |
| 7. 模板管理/编辑 | 模板图卡、查看/编辑、三个分享/同步动作；名称、模块勾选、不可选说明、固定底部操作 | `mini-template-list-*`、`mini-template-editor-*`、`mini-template-preview-*`。存储/预览/publish/refresh/sync 真接口通过，微信转发未验 |
| 8. Guest 首页/展示/联系 | 三导航、无编辑入口；公开内容详情；联系先脱敏、主动问卷、提交后解锁 | `mini-guest-home-*`、`mini-guest-showcase-*`、`mini-guest-showcase-detail-*`、`mini-guest-contact-required-*`、`mini-guest-contact-unlocked-*`。桥接处理器/API/DB 一致；旧卡配置/安全差异见 EUI-01/02 |

30 张映射的文档宽度均未超出 390/430；映射运行 JS 异常 0。对齐、按钮可见性和表单层级没有在本轮合成长度下发现新的明显阻断。映射不模拟微信原生 input、scroll-view、swiper、safe-area、手势或键盘；不据此宣称原生触控、焦点、动效或完整可访问性通过。

## 未验证与复跑

- 真实微信身份交换、真实微信转发及接收、微信工具/真机、原生上传/裁剪/播放/保存相册、平台拨号/复制、真实通知、正式管理员认证和生产部署均未验；本轮没有相关操作授权或安全隔离运行环境。
- `e2e.mjs` 为本轮独立集成脚本；此前初始化脚本遇到浏览器沙箱启动限制和测试脚本适配错误后已修正。最终 JSON 的 `completed: true` 来自完整新临时运行；候选业务差异保留在 `observations`，没有为了测试绿修改业务行为。
- 复跑顺序：`node tests/evidence/step5a-20261130/e2e-ui/e2e.mjs` → `node .../compile.mjs` → `node .../map-ui.mjs` → `node .../verify-artifacts.mjs`。Windows 可能需要允许全新无头 Chromium 启动；脚本不连接现有实例。
- 本轮只写当前 `e2e-ui/`；源文件是否保持逐字节一致及证据凭据字段检查见 `verification.json`。独立全量 112 测试由主审统一记录，本角色没有将分开跑的旧套件当作本次三端链路。
