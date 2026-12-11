# 2.0 改造盘点与分阶段开发计划

> 版本：V1 已审阅确认 · 2026-12-11（北京时间）。最终拍板及本轮范围以 [已冻结契约](development-plan.md) 为准；下文盘点时状态保留追溯，不再将已拍板项当作待确认。
>
> 项目：名片工具（名片台）；根目录：`D:\AI-Workspace\Projects\服装平台`。
>
> 本轮授权：只读读取设计与源码，仅新增本计划文档。没有修改代码、设计稿、数据库或云端配置，没有部署、发消息、提交、切换分支或操作用户桌面。本文件不是已经实施的功能说明；四阶段任务均未启动。

## 盘点依据与结论

- 设计源：已连接的 `D:/pen/任务(1)/任务/小程序母版_跨电脑包_20261211/小程序.pen`，通过 pen.dev MCP 读取，未直接解密或读取 .pen 字节。
- 已遍历两个页面“**小程序设计母版**”“**公共组件**”的节点树，读取 **22 个小程序主画板、10 个 Web 后台主画板、2 个公共状态画板**，以及 **4 个展示模块附注、9 个变体组的 21 个状态**。已查看四组小程序、公共组件及十个后台主画板的渲染图。分区标题、画板标签、组件副本不重复计为独立业务页。
- 源码范围：`src/miniprogram`、`src/admin-web`、`src/server`、`cloudbase/migrations`，并核对项目规则、现状文档和对应测试入口。设计内示例账号、用量、日期和开通码均为设计数据，不作为真实生产数据。
- **实际架构不是“独立云函数 + 文档集合”。** 当前小程序通过 `src/miniprogram/lib/api.js` 请求 HTTPS 服务；生产入口为 `src/server/production-server.mjs`，CloudRun 承载 Node 服务，CloudBase PostgreSQL 保存业务，私有对象存储保存媒体；本地 SQLite 为隔离验证路径。本报告中的“云函数改造”落到实际的 HTTP 路由、领域规则、PG RPC 与迁移脚本，不新增第二套云函数系统或第二套数据库。
- 不更换原生微信小程序、原生 JavaScript Web 后台、Node 服务及 PG 技术栈。相较整体改为 React 或迁移至微信云函数，此选择可复用认证、名片快照、通知、媒体鉴权和既有测试，减少重写成本；代价是必须同步更新当前严格的 JS DTO 与 SQL 契约。

拟沿用的运行结构（新增功能进入相应现有边界）：

```mermaid
flowchart LR
  MP[微信小程序：商家与访客] -->|HTTPS / Bearer 或公开名片凭据| API[Node HTTPS 服务 / CloudRun]
  WEB[Web 管理后台] -->|同源 Cookie 与 Origin 校验| API
  API --> DOMAIN[领域规则与版本化存储契约]
  DOMAIN --> PG[CloudBase PostgreSQL / RPC]
  DOMAIN --> BLOB[私有媒体对象存储]
  DOMAIN --> OUTBOX[事务通知任务]
  OUTBOX --> WECOM[企业微信群机器人]
```

小程序与 Web 共用服务端规则，客户端不直接读 PG 或绕过媒体授权；本地验证用隔离 SQLite/PGlite 和假发送器替换对应适配层。
- 个人偏好旧路径 `Skills/ui-design/preferences/preferences.md` 实际不存在。已查到并读取当前 UI 技能所指向的 `Skills/ui-design/01-规范与流程/01-个人规范.md`；不声称读取了缺失文件，不修改共享规范。项目旧规则中的五模块、无衬线和固定排序与本轮明确要求冲突的部分，以本轮用户要求为准。
- 当前分支 `chore/cloudbase-pg-foundation`；HEAD `515cc3ee34e8b9341d57c193ab834fe87a750a72`；main `5377924f9763c24d02db00a92715a71c493a90c1`。盘点前已有 **18 项已跟踪改动、65 项未跟踪条目**，包括正式 API 接入、生产配置和测试，不能覆盖或清理。**阶段 1 开工前须明确如何保留并纳入这些现状，形成干净、可追溯且包含现有正式接入的 main 基线，再建独立任务分支。** 本轮不为此自动提交、合并或搬运已有工作。

## 1. 画板与源码映射

### 1.1 现有页面组织

`app.json` 只有六个正式路由：`pages/index/index`、`pages/card/index`、`pages/catalog/product`、`pages/templates/editor`、`pages/templates/picker`、`pages/media/crop`。商家四个一级 Tab 与访客三个一级 Tab 都是页面内切换，**没有原生 tabBar 配置**；不把每个设计画板机械拆成一个新路由。

下表 `.*` 指同名的 `.js / .wxml / .wxss`；新增页面还需要 `.json` 与 `app.json` 注册。标为“拟新增”的路径当前不存在，不代表已实现。复杂首页编辑页拆出独立路由，访客与商家仍复用同一公共展示组件和领域模型。

### 1.2 小程序 · 首页（9 个主画板）

| 画板 / 节点 ID | 当前源码位置 | 处理与计划落点 |
| --- | --- | --- |
| 01 品牌介绍（访客态） / `BxL1C` | `src/miniprogram/pages/card/index.*`；`pages/enterprise/company-view.wxml`、`company-view.wxss`、`model.js` | **改造**：六模块访客展示；拟新增 `components/home-view/index.*` 与 `lib/home-model.js`，兼容旧五模块发布快照。商家首页预览共用。 |
| 07 首页管理（商家态） / `XYjIU` | `src/miniprogram/pages/index/index.*` 中 overview/editor 状态 | **改造**：直接成为“介绍”一级 Tab 的六模块管理列表；排序、显隐静默自动保存，失败显示并恢复可信状态；保留“预览首页”，去掉旧总编辑/总保存底栏。 |
| 08-A 编辑品牌门面 / `E8XPRa` | `pages/index/index.*` 中 name/intro 编辑 | **改造并拆页**：拟新增 `src/miniprogram/pages/home/hero.*`；中文名、英文名、20 字定位、1–3 张 3:4 图片与预览。旧长简介和额外媒体保留，不自动裁短或删除。 |
| 08-B 编辑主营业务 / `D43KAs` | `pages/index/index.*` services 编辑；`pages/enterprise/model.js` | **改造并拆页**：拟新增 `pages/home/business.*`；最多 6 项、图标选择、行内文字、删除和排序；替代新版本中“业务配图”入口，保留旧资料兼容读。 |
| 08-C 编辑生产品类 / `v4rQxJ` | **无独立模块** | **新增** `pages/home/categories.*`；独立图文展示项及排序，不接商品主分类。 |
| 08-D 编辑主打款式 / `PHKLu` | `pages/index/index.*` series 编辑 | **改造并拆页**：拟新增 `pages/home/featured.*`；独立门面项，可从展示库复制素材，之后独立编辑；不随库中款式变动隐式联动。 |
| 08-D2 编辑单条图文项 / `Isv81` | 旧统一 item 表单 | **新增共用页** `pages/home/item.*`，由生产品类/主打款式带入模块、条目 ID；3:4 图、名称、最多 20 字说明，返回调用来源。 |
| 08-E 编辑工厂实力 / `cV00q` | `pages/index/index.*` cases 编辑及 intro 视频链路 | **改造并拆页**：拟新增 `pages/home/factory.*`；1 个视频或 1–3 张图，首张封面，16:9；标题与最多 60 字简述。 |
| 08-F 编辑合作须知 / `UOIbu` | `pages/index/index.*` qualifications 编辑 | **改造并拆页**：拟新增 `pages/home/cooperation.*`；可编辑项名/内容列表，代替新版本的资质图片式表单；旧资质材料不清空。 |

### 1.3 小程序 · 商品（4 个主画板、4 个附注）

| 画板 / 节点 ID | 当前源码位置 | 处理与计划落点 |
| --- | --- | --- |
| 02 款式画册（访客态） / `EEu7l` | `src/miniprogram/pages/card/index.*`；`lib/showcase-view.wxml`、`showcase-view.wxss` | **改造**：3:4 双列画册，对外分组来自名片快照；编号为空或关闭时整行隐藏；仅 0–1 个非空组时隐藏分组栏。 |
| 03 款式详情（访客态） / `UT5Lf` | `pages/card/index.*` 中 detail 状态 | **改造**：独立详情视觉，收藏/取消收藏，唯一黑色“联系咨询”；携带当前款式 ID 进入联系页；不误映射为商家编辑页。 |
| 04 展示管理 / `Ve1CH` | `components/merchant-catalog/index.*`，由 `pages/index/index.*` 挂载 | **改造**：仅标签、搜索、筛选抽屉、3:4 网格与单款更多菜单；新增/编辑沿用 product 路由。 |
| 04-A 新增 / 编辑内容 / `n9xHS` | `pages/catalog/product.*` | **改造**：最多 9 图、名称、可选款号、标签和说明；移除主分类 UI，预览为次按钮、保存为唯一主按钮。 |
| 02 画册分组显示规则 / `gThzz` | `pages/card/index.js` 的分组/编号渲染 | **规则**：后端先应用数量上限，再按实际非空组判断分组栏；不新增页面。 |
| 03 收藏与咨询规则 / `jvQlj` | `pages/card/index.js` 的 `likes` 和 `toggleLike`；`pages/card/contact.js` | **改造**：收藏集中在联系页；咨询携带当前款号。拟新增 `lib/favorites.js` 管理按名片隔离的本地收藏，不把款号当稳定 ID。 |
| 04 筛选抽屉 / `p9EJ8` | `components/merchant-catalog/index.*` | **新增状态**：展示中/已归档、标签管理；统一自定义半屏抽屉，不调用原生 ActionSheet。 |
| 04 单款更多菜单 / `dbeyK` | 当前已有编辑与归档，没有款式删除完整接口 | **新增状态与后端能力**：编辑、归档、恢复、删除；删除仅影响日常库，已发名片快照和其媒体引用不随之损坏。 |

### 1.4 小程序 · 联系（6 个主画板）

| 画板 / 节点 ID | 当前源码位置 | 处理与计划落点 |
| --- | --- | --- |
| 05-V 联系（访客态） / `cGoma` | `pages/card/index.*`；`pages/card/contact.js` | **改造**：炭黑联系卡、锁定/解锁两态、收藏清单、取消收藏与复制全部款号。锁定态不得预取真实电话、微信号、地址或二维码。 |
| 05 联系（商家态） / `YmfOA` | `components/merchant-contact/index.*` | **改造**：联系卡加联系方式、问卷、通知三个配置入口，无一级返回箭头。 |
| 05-C 编辑联系方式 / `k8yzS` | `components/merchant-contact/index.*` 中联系方式表单 | **改造**：联系人、电话、地址、二维码；若启用“复制微信号”，需补真实独立 `wechatId` 编辑字段，不能由电话推断。 |
| 05-A 联系前问卷配置 / `RV0zG` | `components/merchant-contact/index.*` 中问卷编辑；`lib/questionnaire.js` | **改造**：新版本两种解锁方式、字段显隐、合作目的标签、预览；保留旧 required/optional/off 读取，不悄悄把旧 optional 转成必填。 |
| 05-B 留言通知 / `rArPO` | `components/merchant-notification/index.*` | **改造**：已绑定群与通知示例两卡，开关同一行；关闭只暂停发送，不清除既有绑定和加密凭据。更换群、测试保留明确操作。 |
| 09 联系前问卷（半屏态） / `DiMUK` | `pages/card/contact.js`；`pages/card/index.wxml`；`lib/question-menu.*` | **改造**：公共半屏表单，带入全部有效收藏及本次咨询款式；手机/微信号固定必填；持久化成功后解锁，通知投递独立。 |

### 1.5 小程序 · 名片（3 个主画板）

| 画板 / 节点 ID | 当前源码位置 | 处理与计划落点 |
| --- | --- | --- |
| 06 名片模板列表 / `wkpkt` | `components/merchant-cards/index.*` | **改造**：新建、整块预览入口、转发、更新同步；显示真实去重款数及非空分组。保留当前模板刷新与已发名片同步的语义区分。 |
| 06-A 新建 / 编辑名片 / `y71cr` | `pages/templates/editor.*`、`model.js`、`picker.*`、`limit.wxml` | **改造**：组切换后选款、标签搜索、全选当前、独立保留各组选择；新增整张名片 `displayLimit`。废弃新版本中的主分类树和逐分类上限入口，旧选择对象仍兼容。 |
| 06-P 名片预览（商家态） / `LZynC` | `pages/card/index.*` preview 模式；`lib/card-share.js` | **改造**：介绍/画册/联系三态，与访客同一渲染器；编辑/删除/转发白胶囊距 TabBar 上方 12px，退出预览单独处理，一级页不画返回箭头。模板删除后旧链接策略见 2.5。 |

### 1.6 Web 后台（10 个主画板）

| 画板 / 节点 ID | 当前源码位置 | 处理与计划落点 |
| --- | --- | --- |
| 后台 01 · 账号管理 / `ruqQY` | `src/admin-web/index.html`、`app.js`、`styles.css` | **改造**：冷灰白表格、媒体已用/上限、即将到期筛选、内容代建入口；解绑为当前缺失能力，不把“停用”当解绑。 |
| 后台 02 · 运行状态 / `CZgqx` | 同上 operations 区域；`src/server/local-ops.mjs` | **改造**：真实通知/存储概览，不能写死设计示例的“正常”、容量或同步时间；平台容量需可信配置/监控来源，否则标未知。 |
| 后台 03 · 开通联系方式 / `y1Zrw` | `admin-web/platform-contact.js`、`index.html`、`styles.css`；`local-platform-contact-routes.mjs` | **改造**：居中自定义弹窗、公共图片压缩、二维码可读性校验；与小程序登录页的现有入口一致。 |
| 后台 04 · 管理员登录 / `cDu3o` | `admin-web/app.js`、`index.html` 登录视图；`local-admin-auth.mjs` | **改造视觉**：保留同源 Cookie、Origin 校验、失败处理，不改成小程序登录或存本地明文凭据。 |
| 后台 05 · 开通账号 / `Ymk69` | `admin-web/app.js`、`index.html` 的 create 弹窗 | **改造**：场景与北京时间有效期，创建时默认 500 MB；仅 UI 去掉括号选填后缀，现有开通码与绑定逻辑不变。 |
| 后台 06 · 账号配置 / `Tm07f` | `admin-web/app.js`、`index.html` 中 config；`local-ui-config.mjs` | **改造**：居中三 Tab，六模块中文标题/英文副标/默认显隐、媒体上限、内部运营备注、对外分组；旧有效期字段未编辑时原样保留。 |
| 后台 07 · 操作记录 / `b1S6Nf` | `admin-web/app.js` 的 `renderAudit`；`local-ops.mjs` | **改造并扩展**：配置、代建、解绑等新审计事件；按页读取，不能将当前最多 20 条概览切片冒充完整历史分页。 |
| 后台 08 · 一次性开通码 / `MUcxK` | `admin-web/app.js` 的 invite；`local-merchant-store.mjs`、PG identity | **改造视觉**：保留单次使用、24 小时有效、AppID 与绑定条件；显示真实截止时间，关闭清空明文；不写死画板示例码。 |
| 后台 09 · 内容代建（首页配置） / `E83Gds` | **当前无代建编辑器、管理员内容写接口或预览码** | **新增** `src/admin-web/content-builder.js`、`content-builder.css`、`home-preview.js`；从 `index.html/app.js` 进入。六模块编辑、3:4/16:9 裁切、标准图标、右侧手机预览、只读预览码，复用真实领域规则。 |
| 后台 10 · 内容代建（展示库批量录款） / `W0Y3CT` | **当前无批量录款功能** | **新增** `src/admin-web/catalog-batch.js`，复用公共上传工具与代建壳；逐行校验、裁切、标签、多次重试不重复建款。**按本轮要求删除设计残留“主分类”列**。 |

### 1.7 公共组件、隐藏变体与附属页面

| 设计输入 / 节点 ID | 落点与处理 |
| --- | --- |
| 09-B 选择业务图标（抽屉态） / `q6nND` | **新增** `src/miniprogram/components/icon-picker/index.*`、`components/ui-sheet/index.*` 与 `lib/icons.js`；20 个 Lucide 官方线框图标，搜索、当前项、确认选择。Web 使用同一图标清单，不接受任意上传业务图标。 |
| 10 基础组件与状态板 / `k4Rao` | **改造** `src/miniprogram/app.wxss`、`src/admin-web/styles.css`；拟新增 `components/ui-modal/index.*`、`components/ui-empty/index.*`、`src/admin-web/ui-dialog.js`。统一按钮、确认、错误、禁用、空态与裁切。 |
| 首页导航 · 访客与预览退出 / `ZBnLa`（2 态） | `pages/card/index.*`、`lib/navigation.js`；真实访客不出现退出预览，商家预览可退出。 |
| 收藏文字操作 · 状态 / `wR0dN`（2 态） | `lib/favorites.js` 与访客详情/联系页；不用黑色实心收藏按钮抢主操作。 |
| 标签胶囊 · 状态 / `D69WKq`（3 态） | `merchant-catalog`、product/editor、Web 标签组件；选中/未选/管理同一语义。黑色标签属于选中状态，不视作额外主按钮。 |
| 炭黑实体名片 · 解锁状态 / `fY1Mc`（2 态） | 拟新增 `components/contact-card/index.*`，商家和访客共用；商家直接读取自身联系资料，访客严格按服务端解锁响应。 |
| 勾选框 · 状态 / `dvotc`（2 态） | 名片选款统一自定义勾选；Web 可保留原生 input 语义，但隐藏默认外观、同步可访问状态。 |
| 对外分组切换 · 当前组 / `Z5fvLT`（2 态） | `pages/templates/editor.*`；切组不丢选择，不把标签当对外分组。 |
| 名片预览 · 当前访客 Tab / `YJ5D9`（3 态） | `pages/card/index.*` 同一预览壳，确保联系和画册状态同样验收，不能只验首页。 |
| 账号配置 · 三个 Tab 状态 / `DSE5C`（3 态） | `admin-web` config 区；已读取隐藏的场景/期限、导航/首页、展示/联系规则三份完整结构。 |
| 锁比例裁切页 · 比例变体 / `HxMy1`（2 态） | **改造** `pages/media/crop.*`、`lib/image-crop.js`；首屏/款式/品类 3:4、工厂 16:9。Web 裁切器复用相同比例常量。 |

补充纳入但没有独立新画板的功能：登录与绑定开通码、`components/platform-contact`、上传队列 `components/media-uploads`、旧数据详情、图片保存与微信转发。它们不是废弃项，仍需兼容及视觉收口。

**可废弃的是新入口与旧交互，不能直接删历史数据：** 新货品录入中的主分类、旧五模块总编辑壳、逐分类上限 UI、重复灰白预览信息条、原生业务确认弹窗、业务图标上传、旧暖绿后台样式。旧 `catalog_categories/category_id`、内部 company/merchant/enterprise 标识、旧快照和旧深链接保留至独立清理决策，当前不删除。

### 1.8 设计与本轮要求的差异处理

| 差异 | 本计划处理 / 状态 |
| --- | --- |
| 后台示例和 `DSE5C.metadata.mediaLimitMb.default` 均为 100 MB | **已确认要求**：以本轮基础版 500 MB 为准；既有明确运营配额若将来发现需保留，不降额覆盖。 |
| 后台 10 仍有主分类列 | **已确认要求**：新货品库只保留标签；首页“生产品类”独立存在。 |
| 设计 UI 文本多为 Noto Sans SC，少量英文字体为 Inter | **已确认要求**：中文系统字体回退栈，英文品牌/副标用经许可核对的开源字体。 |
| 开通账号、代建表单有括号“选填”残留 | **已确认要求**：全部去掉；必填用星号及真实校验表示。 |
| 07 品牌门面标“必显”，后台六模块配置却有其显隐开关 | **待澄清，建议**：品牌门面必显，后台该项开关锁定；其他五模块可开关。确认前不擅自实现冲突行为。 |
| 未展示英文副标的输入位置，但后台有英文配置 | **建议**：英文副标由管理员配置，商家只改内容；商家排序/显隐作为账号覆盖，不覆盖管理员文案。 |
| 联系卡有“复制微信号”，05-C 没有微信号输入 | **建议**：补独立可选微信号输入，旧数据缺值时隐藏复制按钮。不能复制电话冒充微信号。 |
| 附注要求删除，但现有无删除/解绑/预览码接口 | 作为阶段 2 新能力规划，明确授权、快照保留和验收，不用现有接口伪装完成。 |

渲染工具还报告后台 03/05/06/08 的若干搜索图标实例无法加载 `小程序母版素材/lucide-1.5/search.svg`。本轮未修设计稿；实施使用官方同名图标并保留许可，不把缺失资源带入代码。

## 2. 数据结构与接口兼容方案

### 2.1 现有数据事实

不能把下列 PG 表误称为已经存在的文档集合：

| 业务 | PostgreSQL 当前实际位置 | 本地 SQLite 对应 |
| --- | --- | --- |
| 账号/界面配置/资料/联系/问卷 | `card_app.merchants`：`scene_type`、`expire_at`、`ui_config`、`profile`、`contact`、`questionnaire`、`data_version` | `merchants`、`company_details`、`company_contacts`、`company_questionnaires` |
| 微信身份/开通码/会话 | `wechat_identities`、`activation_invites`、`wechat_sessions` | `local-wechat-auth.mjs`、`local-merchant-store.mjs` 中现有表 |
| 标签/旧主分类/货品 | `catalog_terms(kind=tag/category)`、`catalog_products(category_id,media_ids,tag_ids,archived,...)` | `catalog_tags`、`catalog_categories`、`catalog_products`、`catalog_product_tags` |
| 媒体 | `merchant_media(bytes,source_id,objects,...)`，主对象/视频封面在私有桶；上传阶段记录复用 `operation_requests` | `merchant_media`、`merchant_image_sources`、`merchant_media_posters` |
| 模板/发布版/分享实例 | `card_templates.selection`、`card_publications.snapshot/private_snapshot`、`shared_cards` | 同名主体及 `card_contact_revisions` 等本地表 |
| 访客/留言/解锁 | `card_visitors`、`card_leads.question_snapshot/answers/grant_expires_at` | `card_visitors`、`card_leads`、独立 `card_contact_grants` |
| 企微通知 | `notification_settings(binding_id,mode,enabled,secret,settings,...)`、`notification_outbox`、`notification_attempts` | `local-notifications.mjs` 对应设置与任务表 |
| 平台联系/审计 | `system_settings`、`platform_media`、`admin_audit` | 平台联系及运营审计现有实现 |

PG 基础迁移见 `cloudbase/migrations/20261130093226_card_foundation.sql`，后续业务逻辑分散在 identity/content/cards/engagement 及运行时迁移。**历史迁移不可原地修改**，只新增带版本号的迁移；PG 与 SQLite 都要覆盖，不能只修改 `local-*.mjs` 就认为云端生效。

### 2.2 拟增字段与单一数据归属

以下为待实施契约，字段名在阶段 2 以本表冻结；不代表数据库现已具备。

| 归属 / 拟增字段 | 类型、默认与约束 | 兼容策略 |
| --- | --- | --- |
| `merchants.profile.home` | JSON：`schemaVersion:2`；`moduleOrder` 为六个稳定 ID 的全排列；`modules` 为内容与商家显隐覆盖；单模块保存需要 `expectedDataVersion` | 缺失时走旧资料适配，不在读取时写库。新保存合并，禁止整份 PUT 丢掉旧字段和新模块。 |
| `ui_config.homeModules[id]` | `titleZh`、`subtitleEn`、`defaultVisible`；六 ID：`hero/business/categories/featured/factory/cooperation` | 旧 `introModules` 与原自定义标题仍能读；新英副标缺失时用场景默认值，未配置英文不渲染空白占位。旧已发名片仍取自身快照。 |
| `home.modules.hero` | 图片 1–3、品牌名/英文名/定位沿用现有 `name/englishName/slogan`；定位新写最多 20 字 | 不删除旧 `description`、超出新上限的原图或旧视频；迁移编辑前展示差异，由用户选择新封面。 |
| `home.modules.business.items[]` | 稳定 `id/title/iconKey/order`，最多 6；`iconKey` 必须在统一图标白名单 | 老 services 的文字、图片、ID 保留。不能将旧配图硬解释为图标，不默默截断超过 6 项的旧资料。 |
| `home.modules.categories.items[]` | 独立 `id/title/description/mediaIds/order`，图片 3:4、说明最多 20 字 | 全新首页展示实体；与 catalog 主分类、标签、对外分组无外键依赖。 |
| `home.modules.featured.items[]` | 独立图文项，字段同上；可有 `sourceProductId` 表示导入来源 | 导入复制内容/引用受保护媒体，后续编辑不改原货品；删除原货品不破坏门面项。 |
| `home.modules.factory` | `title/description/mediaMode/mediaIds/posterMediaId`；1 视频或 1–3 图，16:9，描述最多 60 字 | 不把旧 cases 全量强行合并或抛弃；生成可核对迁移预览，不改旧快照。 |
| `home.modules.cooperation.items[]` | 稳定 `id/label/value/order`，项名与内容可编辑 | 旧 qualifications 为图片材料，无法无损自动转键值。保留原字段，在商家确认后新建文本项。 |
| `catalog_products` | 保留旧 `category_id`；v2 新建仅用 `tag_ids`；为删除增加可空 `deleted_at` | 新 UI 不传主分类；编辑旧货品不得因省略该字段清空原值。旧分类查询/旧模板解析仍可用；v2 删除为墓碑，不物理删媒体。 |
| `ui_config.catalogPublicGroups[]` | 最多 3 项：稳定 `id/name/enabled/order` | 账号管理员配置。修改名称或关组只影响工作台和将来明确发布的版本，不静默更新旧链接；不复用已删除组 ID。 |
| `card_templates.selection` | 新增 `schemaVersion:2`、`publicGroupSelections:[{groupId,productIds}]`、`displayLimit:null\|正整数`、六模块选择 | 旧 `sections/categories[].limit` 原样保留并按 v1 规则解析。不能把旧分类上限直接当作新总上限。 |
| `card_publications.snapshot` | 新版快照包含 home、组定义/实际成员、去重后的 products、`displayLimit`、界面文案及公开媒体白名单 | 旧行不回填、不重算 hash、不切换 `shared_cards` 指针。旧发布协议和 fingerprint 中现有“v2”不等于 UI 2.0 schema，不随意重命名。 |
| `merchants.questionnaire` | 新问卷 `schemaVersion:2`、字段显隐与题目；联系字段 `id=contact` 固定 `required:true`；`card_publications.private_snapshot.questionnaireSchemaVersion` 与本地私有 revision 同步冻结版本，lead 保存相应版本语义 | 旧快照缺版本按 v1；getPublishedLeadContext 将版本交给提交校验，不能从账号当前问卷推断。先改服务端特判再改 UI，否则后端仍会把 contact 改回非必填。 |
| `merchants.contact.wechatId` | 可选独立字符串；公开与锁定投影分开 | 旧数据默认空、隐藏复制微信号；不从手机号推导。更新所有相关 DTO、二维码鉴权与私有快照白名单。 |
| `merchants.media_limit_bytes` | 正整数，默认 `500 * 1024 * 1024 = 524288000`；管理 API 使用 `mediaLimitMb` 转换 | 统一按二进制字节计量，界面标“MB”并在说明中注明换算。已有显式配额保留；降额不删旧资料，仅限制新增。 |
| `merchants.internal_operations_note` | 管理员独享字符串，Web 名称 `internalOperationsNote` | **不放 ui_config/profile**，不进入小程序、名片、预览、通知或公共缓存。 |
| 媒体处理元信息 | 可空宽高、`processingVersion/purpose/quality` 等服务端记录；新上传实际文件测量 | 不把客户端声明当证明；旧媒体不追溯强压缩。扩展时走新 DTO/版本分支，避免破坏 exact-keys 校验。 |
| 拟增 `merchant_media_usage` | `merchant_id/used_bytes/reserved_bytes/updated_at`；现有上传 `operation_requests` 关联预留大小、释放状态 | 一次重建基线、原子预留/提交/失败释放；唯一对象计费，主文件、封面和仍占空间的源图/待清理对象都要入账。不能只靠浏览器累计大小。 |
| `card_leads` 新咨询上下文 | 可空 `intent_products`：服务器按本次发布范围核对并冻结 `id/name/sku` | 不混入旧问卷答案冒充题目，不接受任意商家/不可见货品。通知任务 payload/DTO 同步版本化；旧任务仍可消费。 |
| 内容代建预览凭据 | 拟增独立短期预览记录：摘要、账号/草稿版本、用途、过期、撤销状态 | 只读、短期、可撤销；不是 owner token、不是普通永久公开名片，不复用一次性开通码。 |

前后端三类“分组”严格分开：**首页生产品类是图文内容；库中标签是筛选属性；画册对外分组是每张名片选款的展示组织。** 旧主分类只留兼容层，不自动转成标签或对外分组。

### 2.3 接口与云端实现位置

现有接口大体保留，新增能力沿实际 HTTP/领域/存储契约接入：

| 能力 | 现有接口 / 拟增接口 | 涉及实际文件 |
| --- | --- | --- |
| 首页与单模块保存 | 保留 `GET/PUT /api/merchants/:m/company/profile`；拟增 `GET /company/home`、`PUT /company/home/modules/:key`、`PATCH /company/home/layout`（同 merchant 前缀） | `local-content-routes.mjs`、`storage/domain/content.mjs`、`local-merchant-content.mjs`；PG `content-adapter.mjs/content-registry.mjs`、`production-content-adapter.mjs`、线性运行时 query/registry 与新增 SQL |
| 标签、货品与删除 | 沿用 `/catalog/tags`、`/catalog/products`、`/catalog/products/:id/status`；拟增 `DELETE /catalog/products/:id` | 同上，外加 `storage/contracts.mjs`。读列表/选款过滤 tombstone，旧发布版读取自身副本。 |
| 全局上限与对外分组选款 | 保留模板 CRUD、`preview/publish/sync/refresh`；拟增 v2 选款 options 或显式 schema 分支 | `local-card-routes.mjs`、`storage/domain/cards.mjs`、`local-cards.mjs`；PG `card-adapter.mjs/card-registry.mjs`、`production-card-adapter.mjs`、`public-read-query.mjs`、`linear-runtime-query.mjs` |
| 问卷与解锁 | 沿用 `/company/questionnaire`、`POST /api/cards/:card/visitor`、`GET/POST /contact`、`GET /contact/qr` | `local-lead-routes.mjs`、`storage/domain/leads.mjs`、`local-leads.mjs`、PG `engagement-adapter.mjs/engagement-registry.mjs` 及 SQL |
| 用量读取与上传 | 保留 `POST /media/upload`、`POST /media`；拟增 `GET /api/merchants/:m/media/usage`，响应 used/reserved/limit/available | `local-media-upload.mjs`、`local-merchant-content.mjs`；PG `production-media-adapter.mjs`、`media-runtime-registry.mjs`、`blob-store.mjs`、stage/commit/GC SQL |
| 账号配置 | 保留 `PATCH /api/admin/merchants/:m/config`，扩展允许字段；账号列表返回用量概览 | `local-server.mjs`、`local-merchant-store.mjs`、`local-ui-config.mjs`、PG `identity-adapter.mjs/identity-registry.mjs` 与新 SQL |
| 管理员代建与批量录款 | 拟增 `/api/admin/merchants/:m/content/...`，分别限制 profile、catalog、媒体和预览权限；单条保存与批量状态查询有幂等键 | 拟新增 `src/server/admin-content-routes.mjs`、`storage/domain/admin-content.mjs`；复用领域规则/事务与新增存储命令，禁止把管理员 Cookie 直接送进 owner Bearer 路由 |
| 预览码 | 拟增 `POST .../content/previews`，交换后的只读预览 API 及小程序深链接 | 拟新增 `src/server/content-preview-routes.mjs` 和对应存储实现；只允许指定草稿、限制访问与媒体，二维码实际生成能力须隔离验证，不用装饰二维码冒充可扫 |
| 解绑与模板删除 | 拟增管理员 `POST /api/admin/merchants/:m/unbind` 与 owner `DELETE /cards/templates/:id` | 身份/卡片领域、SQLite、PG RPC、审计；解绑须撤销该微信 owner 会话，保留账号内容及通知绑定，重绑需新有效开通码 |
| 操作记录与容量 | 概览保留 `GET /api/admin/operations`；拟增分页 audit 读取 | `local-ops.mjs`、PG identity/运营查询及新增 DTO；不伪造桶总容量 |

**启动回填的兼容风险：** 当前 `local-cards.mjs` 的 `backfillPublicConfiguration()` 会在启动时把 `resolveUiConfig()` 新增的默认字段补写进旧 `card_publications.snapshot`。新增六模块配置后，不能原样复用此逻辑：须按历史 schema 限定旧字段补齐、冻结旧 resolver，v2 字段只进入新发布版。以启动前后旧行完整内容与指纹均不变做回归，PG 的旧投影/冻结校验同步检查，不能只检查分享 token 未变。

**严格契约的连带修改不能遗漏：** 当前 `content-registry.mjs`、`card-registry.mjs`、`engagement-registry.mjs`、`identity-registry.mjs` 多处拒绝未知键；SQL 同样有 shape 校验。新增字段须同步输入规则、输出 DTO、RPC registry、生产 composition、schema contract 和测试。采用明确内容 schema 分支或新增版本化 RPC，旧客户端默认仍走旧 DTO；不能仅给旧响应追加字段再靠前端忽略。

静态文件也不是自动全部开放：`local-server.mjs` 的 `ADMIN_ASSETS` 与根 `.dockerignore` 均为白名单。新增 Web JS/CSS、图标及开源字体须纳入两处精确白名单及 MIME，不放开整个工程目录，更不暴露 .private、配置或数据库。当前 `sendAdminAsset()` 固定用 UTF-8 读取文件，直接增加 woff/woff2 白名单会损坏二进制；须改为 Buffer 读取和发送，验证 HTTP 返回字节与源文件哈希相同，并确认字体实际加载，不能把永久回退当完成。

### 2.4 名片选款、全局上限和发布规则

1. v2 模板保留全部手动勾选 ID，不因 `displayLimit` 减少而取消勾选或删货品；空值为不限，其他值必须为安全正整数。
2. **建议的确定规则**：按对外分组顺序、组内显式选择顺序（兼容输入缺顺序时用稳定创建时间/ID），去掉失效/归档/删除或越权款式，按 ID 去重，再取前 N 个唯一款式；各组仅保留已进入此最终集合的引用。同款可在多个组出现，但总数按唯一款式计算。此规则须随本方案确认，不能由客户端各自决定。
3. 分组开关 0 项时使用不可编辑的“未分组”选择容器；1 个非空组时同样隐藏分组栏。分组栏是否出现按**应用总上限后的实际非空组数**，不是按配置开启数或含空组数。
4. 模板预览、正式快照、列表/详情/搜索、收藏清单、咨询上下文和媒体授权使用同一个最终集合。被总上限排除的款式不能靠拼详情/媒体 URL 访问。
5. 旧 `selection.categories[].limit` 继续按旧规则解读，旧发布快照完全不变。显式将模板转 v2 时先读取其原本有效展示集合，生成迁移预览；旧分类不自动对应新对外分组。超过三类时不粗暴截断，先放未分组再由用户确认分配；旧资料与原 selection 留存。
6. 保存资料、调整分组或保存模板只更新当前工作台/模板。首次转发生成独立名片发布版；“同步已发名片”才明确切换旧实例发布指针。保持原分享 token、幂等操作、canonical/hash 校验和并发门禁。
7. 新内容 schema 与当前已存在的 publication protocol v2、media runtime v2 分别编号，防止把视觉版本升级误当成协议重置。
8. 旧微信客户端与新服务共存期间，按显式内容 schema 能力提供兼容投影；旧无版本快照按 legacy 分支渲染。是否开启 v2 新发布由能力检查决定，不把旧 exact-keys 契约一次替换。
9. **模板删除建议语义**：模板墓碑、从管理列表隐藏并禁止新增转发；已有分享实例继续读取既存快照至账号停用/到期等原规则使其不可用。若希望“删模板同时撤销已发链接”，应另设明确动作，不能暗中改变历史语义。

### 2.5 问卷、联系与企微兼容

- **已证实现状**：`storage/domain/content.mjs` 的 questionnaire 把 `id=contact` 强制设为 false；`storage/domain/leads.mjs` 又对 contact 跳过必填校验。因此只在 UI 画星号无效。v2 要同时修复题目保存、提交校验、SQL 和私有发布快照。
- v2：手机/微信号固定可见且必填；客户称呼、公司/店铺名、留言等按配置；业务目的选项采用稳定题目 ID。旧 v1 答案和 `question_snapshot` 继续可解释，不追溯把旧提交判无效。
- 继续支持旧 `required/optional/off` 三模式读取。v2 配置界面展示“填写后解锁/直接展示”，遇到旧 optional 时应显示兼容说明并保留值，用户明确选择新的两态之一后才改，不在打开/保存无关内容时强制迁移。
- 新问卷提交链：核对 card + publication revision → 校验访客会话与答案及咨询范围 → 事务保存 lead 与 grant → 写入一次 outbox → 成功返回解锁投影。通知发送失败/等待重试不撤销已成功持久化的解锁；保存失败不解锁。
- 解锁依据继续为服务端 `visitorDigest + card + revision` 和原有效期（当前为 7 天），不是 localStorage 布尔值。新发布版本不能直接复用旧 grant；409 更新、401 过期恢复和有界重试沿用现有逻辑。
- 锁定响应只给允许的 masked 信息。完整电话、微信号、地址、二维码与其 URL 不应先下发再用 CSS 遮挡；预览态测试解锁不生成真实 lead 或发送通知。
- 收藏默认沿用本机状态模式，补按 card token 隔离的本地持久化；只存款式 ID，不把它升级成跨设备账户。读入时与当前公开集合求交集，卡片同步后剔除不可见款式。单次咨询 ID 与收藏并集，访客提交时再由服务端校验。
- 企微表的 `binding_id/secret/rate_key/mode`、群名、测试回执及用户启停状态都原样保留。关通知只改 enabled；UI 改造与迁移不得自动发送测试、启用通知、换群或重放旧任务。旧 outbox payload 保持兼容，新 payload 仅增加经范围校验并冻结的意向款式信息。
- 消息模板示例只在 UI 展示。通知发送仍通过真实企业微信群机器人，不将其描述为普通微信群直连。

### 2.6 开通码、有效期和迁移回退

**保护不变量：**

- 不改微信 AppID、身份映射、会话生命周期、管理员认证策略或实际 API 域名。
- `activation_invites.code_digest/auth_kind/app_id/expires_at/used_at` 不被 UI 迁移改写。继续 24 小时单次绑定，已使用和过期码保持失效；续期或 UI 配置不重新绑定微信。
- `expire_at=null` 继续永久有效；编辑器日期仍按北京时间当日结束换 UTC，未编辑时保留原精确时间，不重新取整。账号停用/到期继续在服务端限制管理及访客访问。
- 内部运营备注、管理员身份、通知密钥与原始上传私有引用不得进入发布快照。
- 旧媒体 ID、对象键、SHA、source 关系及发布媒体白名单不批量重写；新配额不触发清理旧名片需要的对象。

**迁移次序：**

1. 先在隔离 SQLite/PGlite 数据上建立 v1 fixture 与旧快照指纹、身份/邀请/有效期/企微设置对照；不使用真实凭据或真实通知发送器。
2. 新增可空字段/默认值、版本化函数及回读投影。新数据具备 v2 能力，旧数据无 home 时惰性适配读取；读取不落库。
3. 按账号显式确认迁移六模块，无法无损转换的 services/cases/qualifications 提供清单，保留原值。禁止自动截断旧长文本、多图、超过上限条目。
4. 配额用**真实仍占空间的唯一对象字节**建立基线。已超过 500 MB 的账号保持可读，阻止新上传并显示已超限，不删除对象、不破坏已发名片。
5. 后端兼容完成后再启用客户端；v2新写入由能力门禁控制。迁移采用可重复执行的版本记录/幂等键，失败不留下半套配置。
6. 回退优先关闭 v2入口并回到兼容读取，保留新增列/快照，不能直接降级到不认识新 schema 的旧二进制。已有 v2 发布后，须使用可读两版的兼容版本回退；正式云备份、生产迁移、回切与部署另行授权。

## 3. 全局硬约束落地方案

### 3.1 冷灰白极简规范

| 约束 | 落地方法 | 验收要点 |
| --- | --- | --- |
| 页底 `#F5F6F8`、卡片 `#FFFFFF`、炭黑 `#18181B`、边框 `#E5E7EB` | 小程序 `app.wxss` 与 Web `styles.css` 建立同名语义 Token；清理 Web 当前暖绿及页面内重复硬编码。辅助字 `#6B7280`、禁用 `#D1D5DB`、遮罩 `#18181B66` 对齐设计 | 登录、四/三 Tab、编辑、弹层、空态全部检查，不能只改首页。 |
| Lucide 1.5px 线框 | 统一官方 SVG 源清单、`stroke-width=1.5`、round 端点；微信使用已验证可渲染格式，必要时从同一官方矢量确定性导出，不手绘、不混入 emoji | 20 个业务图标与操作图标一致，24px 标准盒与实际屏幕密度下不失真；保留许可证。 |
| 单屏最多一个实心黑主按钮 | 主按钮以当前可操作视图为计数范围；底部保存优先，预览/取消/次操作为线框或文字；弹窗出现时背景不可操作 | 包括图标选择抽屉打开时，不能让背景“保存”同时作为第二个可操作主按钮。炭黑名片卡和选中标签不算主操作按钮。 |
| 禁用原生业务弹窗 | 移除 `wx.showModal/showActionSheet`、浏览器 `alert/confirm/prompt`；自定义 modal/sheet，统一关闭、遮罩、滚动锁、错误/忙碌状态 | 系统权限、相册/相机选择、微信分享等平台系统界面仍用官方接口；这不是放行业务确认弹窗。 |
| 不用括号必填/选填后缀 | 静态表单、动态题目装饰、默认配置/占位及服务端错误模板均核查；必填星号与真实校验同步 | 不改写用户历史长文本，只移除产品自身生成的后缀。 |
| 一级页无左上返回 | 商家四 Tab、访客三 Tab 与预览内部三个 Tab 统一导航条件 | 退出预览为独立动作；详情/裁切等下钻才提供层级返回。 |
| 尺寸与秩序 | 画板手机宽 420，控件 44px、主体左右 20px；Web 基准 1440×960、顶栏 64px（代建 72px）；按 rpx/响应式换算，避免整页缩放 | 参考字体 28/20/14/12，常规圆角 8，联系卡 12；少量条目自然高度、不拉伸；宽窄窗口对齐。 |
| 滚动与浮层 | Web 根锁定视口，每个内容区一层滚动；代建编辑/预览可并列独立滚动；设置居中、短文案行内编辑 | 键盘焦点、遮罩、Tab/方向键/Esc、减少动效、窄屏不截操作。自动保存成功静默，失败必须可恢复。 |

现有裁切常量为 `INTRO_MEDIA_RATIO=3/2`，页面导出 **1536px、quality=.9**，与本轮要求均不一致。应改成按业务用途传递比例，不能仅换展示图容器；原来存好的媒体仍按旧快照显示，不回写重裁。

### 3.2 字体来源与许可

- 中文声明按用户要求使用 `"Songti SC", "Noto Serif SC", serif`，只引用设备已有字体，不从本机复制这些字库打包；不同系统可能落到不同 serif，真机需确认可接受的字形差异。
- 英文品牌抬头/模块英文副标拟用 **Cormorant Garamond**，只用所需字重，Web 用受控 `@font-face`，小程序用经验证的字体加载方式；加载失败立即回退可读 serif，不阻塞页面和按钮。字号、行高和字宽按实际字体重新核对。
- 字体从官方来源取包，记录版本/来源/文件哈希并随包保留版权和 OFL；不使用来源不明的“商用免费字体包”，不打包非开源商用字库。不要承诺仅凭字体名称就能保证所有素材版权。
- 当前对 `src`、`design` 两目录扫描，未发现 ttf/otf/woff/woff2 字体文件；当前样式是系统无衬线，实施需要改声明并新增经过许可审查的英文资源。
- 许可依据已在线核对：[Cormorant Garamond 官方 OFL 1.1](https://raw.githubusercontent.com/google/fonts/main/ofl/cormorantgaramond/OFL.txt)、[Lucide 官方许可](https://lucide.dev/license)。随分发保留相应版权/许可；Lucide 部分继承图标还带 Feather 的 MIT 声明。
- 微信官方 `compressImage/loadFontFace` 文档本轮文本工具未能打开；这些平台 API 的参数、基础库兼容、字体 HTTPS/CORS 与真机渲染列入阶段 1 验证，不把网络不可达当成能力已证实。

### 3.3 流量与账号媒体上限

**公共入口：** 改造 `src/miniprogram/lib/media-upload.js`，拟新增 `lib/image-compress.js`；Web 拟新增 `src/admin-web/media-upload.js` 与 `image-crop.js`。纯策略可放在拟新增 `src/shared/media-policy.js`，但小程序编译不能直接跨 miniprogramRoot 引入：打包时生成小程序内部副本，或者先用两端薄适配+一致性校验，**不得假定跨根 require 可用**。本轮只规划，阶段 1 冻结具体方案。

上传流水线统一为：选择 → 用途锁比例裁切 → 前端缩放/压缩 → 实测字节与尺寸 → 查询账号可用量 → 上传 → 服务端检查实际文件并原子预留 → 存对象/提交 → 释放或核销预留。所有入口包括列表批量、单项重裁、二维码、视频封面和 JSON 兼容上传均经过此策略，失败不回退上传原图。

**图片策略：**

- 普通展示图先以宽 **1200px、质量 80%** 输出，保持裁切比例；超过 **300 KB** 时在 **1080–1200px、75%–80%** 范围内有限次重试，结果实测仍超 300 KB 则拒绝并提示换图，不能无限压缩或静默超标。
- 150–300 KB 为目标区间，**小于 150 KB 不人为填充或放大**；原图小于 1080px 不为凑尺寸强行放大，保证最大宽度受控。二维码保留清晰边缘并验扫码，不能只看体积合格。
- `chooseMedia(sizeType=['compressed'])` 只是选择器提示，不算完成强制压缩。当前裁切返回 `size:0` 会绕过前端大小判断，必须重新读取生成文件大小；压缩失败或检测失败一律中止上传。
- 视频缩略图与重裁源图也须压缩。若保留后续重裁 source，只存已压缩来源，不偷偷再上传高清原件；对旧 source 继续授权兼容，不批量复制。
- 图片为旧版 5 MB 上限的兼容读取不等于允许 v2 新上传继续 5 MB。服务端对新写执行实际大小/类型/尺寸门禁，对旧媒体保持可读。

**视频策略：**

- 建议沿用当前全链路 **16 MiB（16,777,216 字节，约 16.8 MB）硬上限**，在用户要求的 15–20 MB 范围内，避免客户端允许 20 MB 而 BlobStore/RPC 仍限 16 MiB。
- 工厂模块仅一个视频或最多三图；客户端选择后、请求入口、PG/BlobStore 均校验实际字节，不能只信扩展名/MIME 或客户端 size。
- 当前 16 MiB 门禁分布于 `local-merchant-content.mjs`、`lib/media-upload.js`、`blob-store.mjs` 和多个 registry/SQL；统一配置与边界测试。若以后明确选择 20 MB，需另行贯通请求体、Base64 膨胀、上传/解码/SQL/BlobStore 的全部上限。

**500 MB 账号配额：**

- 前端 usage 查询用于提前提示，服务端校验才是最终依据。上传 stage 事务按账号锁/原子条件预留 `used+reserved+incoming<=limit`；对象提交转 used，重试不重复扣额。只有确认尚未写入物理对象的失败/取消/过期任务才可直接幂等释放；已写入或无法确认对象不存在时继续保留占用，直到 GC 完成并核对删除。commit 响应未知必须先 reconcile，不得先释放再重试。
- 现有主文件字节不是全部占用；用对象 `bucket+objectKey` 去重，计主文件、poster、仍保留的 source、未清理 staging/orphan。多模块/多快照共用同一对象只计一次。真实物理对象未清除前不能提前释放额度。
- 更新/重裁替换先计新对象，旧对象被历史名片引用时仍计费；不能按“已换图”立即减旧大小。垃圾回收成功并核对后才扣减。
- 账号总量超限不影响既有资料阅读。用量不可读取时新上传失败关闭；其他读取/编辑可继续。
- 平台开通二维码属于平台媒体，不扣到任意商家；使用相同压缩策略，但平台总量单独计量。
- 带宽成本还与访问量相关：访客按需加载、分页/懒加载；图片不拉原图、视频不自动下载播放；保留私有鉴权和版本缓存边界，不为省流量改成公开桶。

### 3.4 合规底线与扫描

- 产品功能、展示文字、默认内容、图片/二维码素材、分享标题、问卷、通知与 Web 编辑器模板中，不引入支付、收款码、在线下单及相关流程；保持展示、联系与合作咨询边界。
- 本轮对 `src` 活跃文本执行上述三项及 `requestPayment/checkout/购物车` 字面扫描，未发现匹配。此结果不代表已经审查所有历史文档、用户历史数据或图片中的文字。
- 阶段验收加入源码/构建产物扫描，实际页面逐项看文案；历史业务图片/二维码需明确其用途，不能把交易码当联系二维码，也不在无授权时批量改写/删除历史资料。
- 规划文档中为说明禁用规则而出现的词语是内部说明，不是待发布产品文案。范围新增或平台审核单独核对，本计划不承诺提审必过。

## 4. 四阶段实施拆分

状态统一为 **待确认、未开始**。依赖严格按“底座 → 后端兼容 → 小程序 → Web”推进；阶段 1 不发布新 UI，阶段 2 不操作真实生产迁移。每个小任务控制为一个可独立验证的成果，表中列的是文件范围，实施时再按 3–5 个文件的子包拆开，避免一包混改全部系统。

### 阶段 1：底座与公共组件

| 编号 / 里程碑 | 涉及文件 | 交付与验收点 |
| --- | --- | --- |
| P1.0 基线与契约 | 只读 Git 对照、现有配置；后续独立任务分支 | 先解决已存在的 18/65 条变更与陈旧 main 基线；不自动提交/合并。冻结六模块 ID、分组/上限规则、16 MiB 视频策略和接口 schema 分支。 |
| P1.1 Token、字体、图标 | `src/miniprogram/app.wxss`、`lib/navigation.js`；`src/admin-web/styles.css`；拟增 `lib/icons.js`、官方图标/英文字体和许可文件 | 四个指定颜色一致；Lucide 1.5；中文无新增字库；英文加载失败可回退；商家/访客一级页无返回箭头。 |
| P1.2 自定义弹层与状态 | 拟增小程序 `components/ui-modal`、`ui-sheet`、`ui-empty`；Web `ui-dialog.js` | 统一确认/抽屉/忙碌/错误/空态，键盘和关闭恢复焦点；弹层打开背景不可操作；单个可操作视图最多一个黑主按钮。 |
| P1.3 裁切与公共上传 | `lib/image-crop.js`、`lib/media-upload.js`、`pages/media/crop.*`；拟增 `lib/image-compress.js`；Web `media-upload.js/image-crop.js` | 3:4/16:9 用途锁比；1200→1080、80→75 的有界压缩；实测文件≤300 KB；小图不过度处理；取消、失败、重试无原图回退；视频拒绝超过16 MiB。 |
| P1.4 资源接线与隔离验证 | `src/server/local-server.mjs` 的资源白名单与二进制读取/响应、`.dockerignore`；相关 `tests/miniprogram/media-upload.test.mjs`、`image-crop.test.mjs` 和 Web 测试 | 新资源可用且 .private/数据库仍不可访问；字体 HTTP 字节哈希一致并实际加载，样例图压缩体积、二维码扫码与组件状态验证。此时用量 API 可 mock，**真实服务端配额完成前不宣称上限已落地，不开放正式上传**。 |

**阶段 1 出口：** 公共底座离线可验证、组件隔离预览可审查。交付独立手测工程，不覆盖正式工程包；微信原生与真机字体/裁切/扫码标为需要人工确认。已授权的隔离无头网页可用于 UI 自查，用户现有浏览器与微信工具不自动接管。

### 阶段 2：云函数职责对应的服务端与数据兼容

| 编号 / 里程碑 | 涉及文件 | 交付与验收点 |
| --- | --- | --- |
| P2.1 schema 与旧数据读取 | 新增 `cloudbase/migrations/<时间戳>_card_ui2_*.sql`；`storage/domain/content.mjs`、`local-ui-config.mjs`、`local-merchant-content.mjs`；PG content/identity registry、schema contract | 新增字段不改历史迁移；六模块惰性适配、英文副标、默认显隐、商家排序与全量合并保存；旧五模块自定义文案/多图/资质均不丢。 |
| P2.2 分组与总上限 | `storage/domain/cards.mjs`、`local-cards.mjs`、`local-card-routes.mjs`；PG card/public-read/linear/production adapter 与新 SQL | N=1、N大于已选、空不限、同款跨组、空组、禁用组、旧每类N均有结果；预览=发布=详情=媒体授权；旧快照/token/hash 不变。 |
| P2.3 问卷、联系与咨询快照 | `storage/domain/content.mjs`、`leads.mjs`；`local-leads.mjs`、PG engagement；`local-notifications.mjs` 与新 SQL | v2 contact 缺失提交失败；v1旧答案继续可读；保存失败不解锁、通知失败仍解锁；新revision重新校验；微信号不泄露；意向款式越权被拒绝。 |
| P2.4 账号配额与媒体事务 | `local-content-routes.mjs`、`local-media-upload.mjs`、`local-merchant-content.mjs`；PG `production-media-adapter.mjs`、`media-runtime-registry.mjs`、`blob-store.mjs`、stage/commit/GC SQL | 500MB临界值、双并发、超额、取消/断线、重试、poster/source/旧发布引用占用均一致；覆盖主文件成功→封面失败→GC失败→再次上传，仍不能超额；commit响应未知先reconcile，实际文件不符被拒绝。 |
| P2.5 管理员代建、删除与解绑 | 拟增 `admin-content-routes.mjs`、`content-preview-routes.mjs` 与领域实现；`local-server.mjs`、`storage/contracts.mjs`；SQLite/PG新命令、审计及预览存储 | 管理员 Cookie/Origin/账号范围校验；批量幂等逐项回执、内容版本冲突不覆盖；预览码只读短期；删除不坏旧快照；解绑只在明确动作执行且撤销旧owner会话。 |
| P2.6 两库回归与回退演练 | `tests/server/local-content.test.mjs`、`local-cards.test.mjs`、`local-leads.test.mjs`、`local-ui-config.test.mjs`、`cloudbase-pg-content.test.mjs`、`cloudbase-pg-media-runtime.test.mjs`、企微与新增v2测试 | SQLite/PGlite 同样例结果一致；旧身份/邀请/到期/群绑定对照不变；严格 DTO 不拒绝新结果；旧 outbox 可读；只演练临时库、假发送器和本地 BlobStore。 |

**阶段 2 出口：** 后端兼容路径和新接口可用，配额为服务端硬约束，新增功能有异常/幂等/越权验证。正式 CloudBase 迁移、真实媒体处理与线上测试仍另行启动，不能把离线 SQL 通过当成云端已部署。

### 阶段 3：小程序端分模块改造

| 编号 / 里程碑 | 涉及文件 | 交付与验收点 |
| --- | --- | --- |
| P3.1 首页管理与六模块编辑 | `pages/index/index.*`、`pages/enterprise/model.js`；拟增 `pages/home/{hero,business,categories,featured,item,factory,cooperation}.*`、`components/home-view`、`lib/home-model.js`；`app.json` | 9个首页画板逐个可操作；排序/开关静默保存且失败可恢复；独立编辑保存只影响本模块；主打导入不改原库；旧数据不截断。 |
| P3.2 货品库与访客画册 | `components/merchant-catalog/index.*`、`pages/catalog/product.*`、`lib/showcase-view.*`、`pages/card/index.*` | 新建/编辑/标签管理、归档恢复/删除闭环；无主分类；全选当前不丢其他搜索结果；访客分组栏与编号隐藏正确，3:4 图不拉伸。 |
| P3.3 联系与通知 | `components/merchant-contact/index.*`、`merchant-notification/index.*`；`pages/card/contact.js`；拟增 `components/contact-card`、`lib/favorites.js` | 6个联系画板和锁/解锁态；咨询带款、收藏集中展示；复制全部仅有值且可见的款号；无微信号不显示空按钮；通知开关不解绑，不自动发送测试。 |
| P3.4 模板、预览和分享 | `components/merchant-cards/index.*`、`pages/templates/editor.*`、`model.js`、`picker.*`、`limit.wxml`；`pages/card/index.*`、`lib/card-share.js` | 总上限不删已选；多组勾选切换保持；预览三Tab与访客同范围；删除/编辑/转发壳位置正确；保存模板不更新旧链接，显式同步才更新。 |
| P3.5 路由与全局收口 | `app.json`、各页面/组件 `.json`、`lib/ui-config.js`、`lib/navigation.js`、登录/platform-contact/media-uploads；对应 `tests/miniprogram` | 一级无返回、无原生业务弹窗/后缀、唯一主按钮；登录开通码兼容；新旧卡深链接/二维码/图片保存/视频/分享均列入手测；断网/空态/过期/隐私权限状态可恢复。 |

**阶段 3 出口：** 22个主画板、4个附注和小程序相关变体均有验收证据。原生离线编译、隔离网页映射、微信工具运行、真机四种结论分别记录；未执行的真机项不填通过，不替用户提审或更新正式包。

### 阶段 4：Web 后台改造

| 编号 / 里程碑 | 涉及文件 | 交付与验收点 |
| --- | --- | --- |
| P4.1 账号/登录/运行/开通信息 | `src/admin-web/index.html`、`app.js`、`styles.css`、`platform-contact.js` | 后台01–05/07/08还原；用量/到期筛选/审计分页来自真实接口；原有Cookie与开通码策略不变；搜索图标资源完整。 |
| P4.2 三Tab账号配置 | 上述 config 片段，拟拆 `account-config.js` | 六模块中英文字/默认显隐、编号、联系规则、最多三分组、500MB配额与内部备注；未改日期精度保持；内部备注不进入任何小程序或预览响应。 |
| P4.3 首页内容代建 | 拟新增 `content-builder.js/content-builder.css/home-preview.js`，共用 `media-upload.js/image-crop.js/ui-dialog.js` | 后台09六模块均可编辑，右侧预览与真实数据模型一致；只读预览码可扫码并到期失效；保存发布不暗中同步全部旧名片。 |
| P4.4 批量录款 | 拟新增 `catalog-batch.js` 与代建视图 | 后台10无主分类列；多选逐张压缩裁切、行内名称/款号/标签；部分失败可只重试失败行；刷新/断线重试不重复建款、不过量，成功行结果可追溯。 |
| P4.5 集成与交付 | `local-server.mjs`、`.dockerignore`、`Dockerfile`（按资源清单核对）；`tests/admin-web/scene-config*.test.mjs`、认证/平台联系测试及新代建测试 | 1440×960与较窄视窗、0/1/多行、长文案、键盘/Esc/焦点、浮层/单滚动/唯一主按钮检查；资源白名单不漏新文件且不泄露工程文件。 |

**阶段 4 出口：** 十个后台画板、三Tab隐藏状态、从账号选择→代建→预览→保存→小程序读取的完整链路可验证。交付独立候选包与简短自检日志，现有正式域名/生产配置不被替换。合并、推送、生产 SQL、部署与提审均不是本轮及计划确认的自动附带动作。

### 跨阶段验收矩阵

| 必过场景 | 预期结果 |
| --- | --- |
| 原账号+原微信会话+原有效/已用/过期开通码 | 状态与旧版本一致，不重绑、不延长码时效。 |
| 永久、未来精确到期、到期边界、已停用 | 保留原语义；配置无关字段不改变时间。 |
| 老模板/老分享、资料更新、新模板、新分享、显式同步 | 老版不自动变化；新旧发布版与媒体权限一致；只在显式同步时更新实例版本。 |
| 全局 N、组内重复、多个空组、分组禁用/改名 | 不丢选择；总数去重；0–1非空组隐藏；旧链接不跟随配置自动变动。 |
| 问卷空联系方式、正确提交、重复提交、通知失败、revision变化 | 新问卷联系必填；只存一次且只排一次通知；持久化成功才解锁；新版本重新核验。 |
| 499MB附近双上传、压缩失败、16MiB边界、断线重试 | 不突破额度、不上传原图、不重复扣额；视频前后端一致。 |
| 群已绑定→关通知→再开启 | 群绑定/加密凭据保留；测试/换群必须明确动作，无自动外发。 |
| 管理员代建、越权、旧Cookie、过期预览码 | 每步服务端授权；只读码无编辑或通知能力；过期拒绝；内部备注/密钥不外泄。 |
| 库中删除/重裁，旧卡仍引用媒体 | 日常库入口改变，历史快照与媒体仍可读，实际清理前不提前释放用量。 |

### 当前待确认清单与停止点

- **已确认**：本轮列明的四阶段顺序、全部画板范围、指定颜色/字体策略、只留标签、基础版500MB、图片压缩区间、联系前问卷解锁、不得破坏企微/开通码/有效期。
- **待澄清或随方案确认**：品牌门面必显；补独立微信号字段；同款跨组的去重与总上限顺序；删除模板保留旧链接；16MiB作为15–20MB区间内具体上限；0开启分组的未分组容器；Web“保存发布”不自动同步旧链接。
- **开工前置**：现有改动的保留与基线安排；不以“确认方案”推定可以自动提交/合并。规范旧路径缺失已如实记录，后续规则维护不在本轮范围。
- **已取消**：本轮没有把任何既有已取消需求重新启用。
- **暂缓/未授权**：代码实施、生产迁移、真实通知、部署、提审、Git提交/合并/推送和桌面接管。
- 已完成一次独立只读反例复审：补强“对象未清理不得释放配额、commit结果未知先reconcile”的故障规则，以及静态字体二进制响应改造；复审不等于运行测试。
- 本轮验证仅为设计树/参数/渲染检查、源码/迁移/接口静态核对、字体与图标许可查证、Git基线盘点及文档完整性检查。已用 SHA-256 对照确认盘点前后 254 个源码/迁移文件不变，Git 状态仅新增本计划。**没有运行开发回归、修改数据库或宣称功能测试通过。**

**到此停下。等待用户确认本方案及阶段1启动范围后，再按前置条件开始阶段1；不会在本轮继续写代码。**

