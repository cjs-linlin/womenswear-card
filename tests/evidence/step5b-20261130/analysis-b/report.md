# 第 5 步 B 独立分析 B

角色：软件开发 L3 独立分析 B。日期：2026-11-30。

基线：`D:\AI-Workspace\Projects\服装平台`，`feat/miniprogram-scenes`，HEAD `5377924f9763c24d02db00a92715a71c493a90c1` 加已存在的第 4 步未提交成果。本文行号对应分析时工作区源码，不能仅以 HEAD 重建本基线。

已读根与项目 AGENTS、项目索引/记忆、分析角色与结果模板、统一 `task-brief.md`，以及其指定的 `docs/quality-review.md` 第 5A 段、本地真实验收指南、独立 E2E/UI 审查材料。没有查看另一分析结果或主控讨论。仅写入本 `analysis-b/`。按 systematic-debugging 追溯原始来源、构造最小反例；本角色未另外派生分析者，独立裁决由主控按 L3 另行安排，本文不冒称已经独立复审。

## 结论与推荐

建议在现有发布快照增加 `sceneType` 和当前 Schema 的完整解析 `uiConfig`，让公开投影和所有联系操作共用该 revision 的配置。新发布使用规范化 JSON 指纹；legacy 一次性固化有效配置，保留原指纹与全部 ID，发布/同步时额外做同模板的规范化语义等效查找。不要把所有旧指纹原地改成同一个规范化散列。

联系 GET/QR 支持可选 `v` 并校验当前 active revision，新客户端始终带版本；联系结果版本与页面不同，先通过该卡公开投影换版，再重读联系。旧解锁展示和 QR 缓存立即清掉；访客 token 可以保留，因为服务端 grant 原本按 card+revision 隔离。保留仍适用于新版题目的答案并提示重新确认，不自动重发 POST。

推荐方案不需要改数据库表结构、Web、账号认证、停用/到期策略、媒体鉴权或三个名片按钮的原有操作边界。

## 源码事实与根因

| 事实 | 源码位置 | 影响 |
| --- | --- | --- |
| 服务端公开配置只有 tabs、introModules、showcase、contact；账号输出另带 sceneType | `src/server/local-ui-config.mjs:1–21,72–87`；`local-merchant-store.mjs:35–45` | 应复用现有字段白名单和解析器，不能把整个 merchant 对象放入公开快照 |
| 发布解析返回 company/products/contact/assets/计数，没有配置或场景 | `src/server/local-cards.mjs:139–151,201–254` | 快照缺失完整默认配置，默认值未来改变会影响旧卡 |
| 显式模块 title 已单独进入正文快照 | `local-cards.mjs:209–210,222–223` | 不能用新默认标题覆盖显式 title；旧正文、图片和独立内容应原样保留 |
| 预览从实时账号附加配置，公开卡读取也同样附加实时配置 | `local-cards.mjs:326–335,409–413` | owner 实时预览合理；旧公开卡实时配置与新基线冲突 |
| 指纹对原始 JSON.stringify 结果散列，按 template+fingerprint 查重 | `local-cards.mjs:349–359`；唯一约束 `:17–23` | cfg-only 无新 identity；键序差异可能被当成不同版本；批量规范化重算存在唯一键冲突 |
| publish 寻找同 template、同 revision 的 active 旧链接；refresh 只更新时间；sync 仅更新同模板 active 卡 | `local-cards.mjs:338–345,362–392` | 三个操作的现有数据边界正确，修复应保留 |
| 公共 loader 校验 active 和当前 revision，不检查账号 enabled/expireAt | `local-cards.mjs:396–406` | 与最新明确的停用/到期旧分享历史契约一致，本轮不要收紧 |
| 联系上下文仍读取当前账号 uiConfig | `local-cards.mjs:416–430` | 只修公开页面快照仍不能冻结服务端联系门槛 |
| GET、POST、QR 各自依据联系上下文 mode；grant 已按 card+revision 隔离 | `local-leads.mjs:42–49,67–71,85–93,134–178,181–193` | 换为相同发布配置后可沿用现有校验及事务；不应迁移/改写旧线索与 grant |
| contact GET/QR 路由没有读取 v，POST body 已含 revision | `src/server/local-lead-routes.mjs:18–35` | 新版联系/QR 可与前台旧投影混合，必须补版本契约 |
| selectTab 只刷新联系，联系结果不核对页面 card.revision | `src/miniprogram/pages/card/index.js:276–287`；`pages/card/contact.js:107–142` | 前台持续停留时可得到旧 UI + 新联系版本；不需要触发 onShow 即可复现 |
| 问卷按钮完全依赖页面 uiConfig.mode | `pages/card/contact.js:37,144–148`；`pages/card/index.wxml:143–168` | 旧 off UI 接到 required 锁定联系后没有表单入口 |
| onShow 同 revision 仍接纳实时配置；新版投影会重置联系 epoch | `pages/card/index.js:78–108,174–200`；`pages/card/contact.js:68–77` | 版本快照后同 revision 配置应恒定；既有 epoch 可复用来丢弃旧异步响应 |
| 409 提交分支已重新读取公开投影、保留部分答案、要求重新确认，没有自动重提 | `pages/card/contact.js:211–268` | 应保留并统一到 GET 换版处理，不重写整套问卷流程 |
| 单项 view 固定写“预览名片”，草稿 preview 也调用同一模式切换 | `src/miniprogram/pages/catalog/product.js:206–215`；`product.wxml:4` | 页面已有 draft.name，应优先用名称并区分真正整卡预览 |
| 访客单项产品标题固定“内容详情”，没使用返回内容的 name | `pages/card/index.js:385–405`；`index.wxml:7` | 按本轮明确的名称优先规则，应一并在直接相关位置补齐 |

数据库启动流程已经集中执行初始化，`localCards()` 末尾也已有一次私有 revision 回填（`local-cards.mjs:167–189,457`）。一次性配置回填可放在相同构造阶段，使用 store 现有 `BEGIN IMMEDIATE/COMMIT/ROLLBACK`（`local-merchant-store.mjs:130–139`），不应挪到普通公开 GET。

## 已执行的隔离实验

脚本：[probe.mjs](probe.mjs)，结果：[probe-results.json](probe-results.json)。运行命令：

```powershell
& 'D:\install\node.js\node.exe' tests/evidence/step5b-20261130/analysis-b/probe.mjs
```

只使用 `analysis-b/temporary-*` 下新 SQLite、`port:0` 的随机回环端口、合成 development 账号和实际 Page 处理器；wx.request 仅映射到本轮端口。没有使用浏览器、GUI、真实微信、既有服务或真实资料。通知适配器禁止外发，实际调用 0。运行结束关闭服务并删除这次自有临时库。8 个直接相关正式源文件 SHA-256 前后一致。

初次普通沙箱运行在访问自有回环端口时收到 `connect EACCES`，未完成任何业务检查；在允许同一隔离脚本回环通信后完整运行成功，退出码 0。失败运行不能算业务失败，最终结果明确为 `completed:true`。

1. **快照缺配置复现**：merchant required 发布 → 切 personal/改导航 → 原 revision 不变但旧 UI 和 mode 立即改变；cfg-only publish 复用原 card/revision；cfg-only sync 的 updated=0；原显式 title 保持。
2. **真实 sync 的前台死路复现**：访客停留在 off 版 → 改回 required 并实际改正文、sync 产生新 revision → 直接切联系。页面 card.revision 仍旧，contactRevision 已新，页面 mode=off、联系 locked=true、题目数 0，revealContact 后 questionnaireOpen 仍 false。证明补快照后仍必须处理真实换版，而非只处理同 revision 实时 mode。
3. **既有草稿优势确认**：required 表单填写文本和选项 → 改题目可选项并 sync → 提交旧版得到 409；可用文本保留，已失效选项删除，显示“名片信息已更新，请确认答案后重新提交。”，仅一次失败 POST，没有自动重提。该行为应保留。
4. **联系路由未绑定 v 复现**：新 off revision 生效后，contact GET 带旧 v 仍返回最新 revision；QR GET 带旧 v 也返回 200。当前 mode 下这不是跨权限泄漏，但会混合两个版本的展示和媒体。
5. **标题复现**：单项已有 `draft.name='合成作品名称'`，执行真实 switchMode('view')，标题仍为“预览名片”。
6. **legacy/唯一键反例**：新建两条同模板历史 publication，正文、私有联系人、题目、卡名语义相同，只递归反转对象键序，各自旧 raw fingerprint 不同且合法。一次性仅加 sceneType/uiConfig 保留原指纹和所有行，重跑写入 0；后来账号切 personal，回填配置仍保持原 required。正文值、原 ID/链接/私有行全部保留，foreign_key_check 为 0。若把两条旧 fingerprint 都原地改为同一 canonical hash，SQLite 确实抛出 `UNIQUE constraint failed: card_publications.template_id, card_publications.fingerprint`；事务回滚可保全两行。兼容语义查找可以不改旧指纹而复用其中一个原 revision。

迁移实验中的 captureOnce 只是验证设计性质的实验函数，不是完整迁移器；它没有实现可靠历史源甄别或正式运行策略。完整原有回归、修复后验收及官方编译不属于本分析实际执行结果，不在本文宣称通过。

## 最小实施方案

### 1. 完整发布配置和公开结构

保持现有 company/products/contact/assets/计数字段，增加：

```json
{
  "sceneType": "merchant",
  "uiConfig": {
    "tabs": { "company": "介绍", "products": "展示", "contact": "联系" },
    "introModules": { "intro": "关于我们", "services": "主营业务", "series": "主打款式", "cases": "工厂实力", "qualifications": "合作须知" },
    "showcase": { "showCode": true, "codeLabel": "款号", "codePlaceholder": "例如：C123", "searchPlaceholder": "搜索款式名称或款号" },
    "contact": { "cardStyle": "company", "questionnaireMode": "required" }
  }
}
```

由现有 resolveUiConfig 与明确 sceneType 得到完整对象，拷贝后保存。既不保存稀疏账号 override，也不保存 enabled/expireAt、管理员元信息、会话或账号绑定资料。后续默认预设修改不能重写这些已经存下的具体值。

publicationContext 取得一次当前公开配置，resolvePublication 把它并入新快照；owner preview 继续用当前 context，因此实时预览保持。公开 readPublishedCard 和 publishedLeadContext 统一取发布快照的 sceneType/uiConfig，不再调用 getMerchant 获取 mode。公开安全 loader 的 active 校验保留；禁止为这次修复加入账号可用性拦截。

显式 title 与独立内容仍保存在 company 中，默认标题只在既有前端模块标题优先级中兜底，不能反向写入 profile 或覆盖已存 title。

### 2. 指纹与 legacy 等效版本

规范化对象键顺序，数组顺序保持，字符串和布尔值保持 JSON 原语义；不能为了“语义化”排序题目/选项/图片数组，也不能忽略 title、问卷、私有联系或卡名。建议新 identity 为：

```text
canonical([snapshotWithCompleteCfg, privateContact, questions, cardName])
fingerprint = SHA-256("publication-v2\n" + canonicalIdentity)
```

同配置不同对象键序相等；cfg-only、scene-only 或正文/联系/问卷/卡名任一有实质变化即不同。

兼容查找限定同 template：先查新 digest；命中后也比较 canonicalIdentity，防止损坏/伪造旧值误复用。未命中时读取该模板已有 publication 及对应私有 revision，计算相同 canonicalIdentity，找到等价版本就复用原 ID，不插入新版本，不重写旧 fingerprint。可按“已有 active 链接优先，随后最早 created_at/card，最后 revision ID”稳定选择；不可随数据库扫描顺序漂移。多条等价历史行保留，不删除、不合并、不改 FK，也不重写旧 grant/lead。

仅当没有等价版本时创建新 revision，并保存新 digest。遇到相同 digest 但 canonical 内容不同，明确报错并回滚，不覆盖现有 revision。新代码的语义比较发生在 publish/sync 的写事务中，普通公开 GET 只读。这是在当前单库实现里避免破坏历史关系的最小改动，代价是新 publish/sync 在 digest 未命中时需扫描该模板历史快照；不影响访客读取路径。

**不推荐批量原地重算旧 fingerprint**。唯一约束是真实存在的；即使做两阶段临时键也仍需要为等价历史行制定别名键，否则最终同 digest 一样碰撞。删除等价行并把所有引用合到一个 revision 会扩大到分享链接、线索、grant、通知，超出本轮最小范围。

### 3. legacy 一次性固化

按 revision 处理所有缺失完整 cfg 的旧 publication，包括 inactive 所引的历史版本。优先保留该 publication 已存在且可靠、完整的历史 scene/config；若另有可信历史记录，必须能证明属于该 revision。当前代码表结构没有保存“每个旧 revision 当时账号配置”的可靠历史来源，不能把现有 merchant 值宣称历史原值。

没有可靠历史值时，在明确兼容迁移时点，将该账号当时有效 sceneType 和解析后的完整 uiConfig 固化到旧 snapshot，并在迁移清单标记来源为“兼容落值，历史未知”。不得重新 resolvePublication：它会带入当前正文、内容、图片、联系人或题目。不得为旧卡制造新 revision 或改链接。源 snapshot 的旧字段值与私有 revision 保持，仅增加配置字段。

在一个受控事务内完成；二次执行对已完整固化的记录写入 0。启动时完成一次，之后所有公开 GET 不回填、不造版本。迁移不能因后续账号场景/defaults 变化再次覆盖固化值。部分旧配置若不能证明完整历史，需记录补齐部分的来源，不能默默称全部恢复成功。损坏 JSON、缺失可信私有 revision 等异常应报告/回滚，不能用当前内容覆盖成“修复”。既有私有 revision 回填有其历史限制，本轮不把它伪称精确历史恢复。

本轮只在合成库实现/验证。正式库没有读取或迁移授权；加入启动迁移代码也不等于已经在真实环境完成迁移。

### 4. 三个名片操作保持原语义

| 操作 | 应保持 | 本次新增效果 |
| --- | --- | --- |
| 转发/publish | 当前模板原选择范围，从当前可发布资料产生/复用 revision；重复无变化复用原 active 链接 | 配置参与 identity；cfg-only 可以得到新 revision/新可分享链接，不影响旧链接 |
| refresh | 保留模板 ID、名称、选择项、暂不可用项和限额，只重读当前范围/更新时间 | 不写 card_publications，不改 shared_cards，不触碰旧链接 |
| sync | 只切换所属模板所有 active 已发卡，不改变卡 token/原 URL，其他模板/账号、inactive 均保持 | cfg-only 变化同样取得不同 revision 并正确计入 updated；重复同版 updated=0 |

继续沿用 loadTemplate 的 merchant 归属检查、现有写事务及 SQL 限定。不要把 cfg 固定到模板 selection；模板编辑/预览必须仍实时。

### 5. 服务端联系一致性

- `getPublishedLeadContext(card, expectedRevision=null)` 使用与公开投影相同的有效 snapshot cfg，并保留 active 检查。
- contact GET、QR GET 路由解析可选 `v`。无 v 兼容老调用者；有 v 且不等于当前 active revision 时返回明确的换版错误（推荐 409），不返回新版本联系人/QR 冒充旧版。
- contact JSON 返回 revision 和有效 questionnaireMode（或同等明确的公开模式字段），使旧客户端无 v 时也可识别不一致。required 返回未解锁/按同版 grant 解锁，optional 直接联系且可主动留言，off 返回直接联系与空 questions 并拒绝提交；都取同 revision 配置。
- POST 优先核对 body.revision 与当前 revision，再按该版 mode/题目验证。off 同版拒绝问卷；旧版请求无论当前 mode 如何都能进入统一换版恢复。当前 readAnswers、幂等 submissionKey、事务与旧 grant 键保留。
- QR 的版本核对在开放模式分支前执行；required 再核对同 card+revision grant。不能因最新 off 便把新版 QR 返回给带旧 v 的页面。

QR 正文和联系 POST 都在现有事务内取当前卡/配置，避免一次服务端操作混读版本。HTTP 两次请求之间仍可能再 sync，因此客户端需要有界重读，而不是假设“先 GET projection 便永久一致”。

### 6. 前台换版与草稿保留

新客户端 contact GET 用 `guestPath('/contact', card.revision)`，QR 用 `guestPath('/contact/qr', contactRevision)`。readContact/applyContactResult 在应用前核对结果 revision 与当前 card.revision；scope 同时涵盖卡、联系 epoch 和页面 revision，迟到响应不得覆盖新页面。模式字段与同版 cfg 不符也不能直接混用。

遇到 GET 换版、响应 revision 不同或 POST 版本 409：清掉旧联系人解锁展示、contactSubmitted 和 QR 缓存，丢弃 pendingSubmission；通过该卡公开 projection 获取当前快照并应用，再按新 revision 重读联系。不得回查 owner endpoint，不得把旧 grant 当作新 grant；不删除数据库旧 grant/lead，访客 token 可继续安全地交给服务端判断。

复用现有 resetContactView/preserveDraft、prepareQuestions、contactEpoch 和 409 提示。保留同 ID、同类型且仍有效的答案；选择题只保留仍在 options 中的项，类型改变的旧答案丢弃，新增必填保持空。题目改名后如保留答案，必须提示重新确认。不要在 applyProjection 自动触发 refreshContact 后又无约束递归刷新，重读流程单入口并去重；若刷新期间再次换版，至多自动重读一轮，随后保留可恢复的“名片已更新，请重试”状态，避免请求循环。

新 mode=off 时关闭表单、无问卷入口/POST，清 pendingSubmission；可把旧草稿仅留在当前卡页面内存，避免 off→required 再换版时无谓丢失，不能自动提交或持久化到 owner。跨账号/卡、退出页面时清理。必要时仅保留表单仍可用时的兼容草稿，但应明确这一限制。

当前 api.js 只保留 error.status，没有 error.code。如果实现要按 `card_revision_changed` 精确分流，可在该直接相关 helper 加 `error.code=details.code`；这是可选的第 8 个源文件改动，不是必须扩大到全局请求重构。只使用 409 分类并沿用原有恢复也可满足本次最小行为，但不得把恢复动作变成自动 POST。

### 7. 单项标题

catalog/product view 和 draft preview 优先使用当前 draft.name.trim()；未命名可用“内容详情/内容预览”，个人场景可用“作品详情/作品预览”。现有 catalog 事件只有 uiConfig，没有明确 sceneType，不能用隐藏编号或任意可自定义 contactStyle 反推出真实场景；最小方案使用两场景都恰当的“内容详情/内容预览”，若必须区分词汇才增加 sceneType 传递，不应为此额外请求工作台。

访客产品详情打开后，以实际返回 detail.name 为顶栏标题，加载前可先用已选 product.name，缺失时用“内容详情”。不改返回、导航或分享。

当前真正整卡 preview 的 WXML 实际为 `previewName || '名片预览'`，并不是字面“预览名片”。若严格执行本次任务“真正整卡预览保留‘预览名片’”，只在原顶栏对应条件设为“预览名片”，保留 previewName 数据用于现有模板逻辑；不要误把单项 view 继续标成该词。这是一个当前事实与任务措辞的差异，不需要扩展 UI 设计。

## 精确最小写入范围

正式开发建议核心源码仅 7 文件：

1. `src/server/local-cards.mjs`：context/resolvePublication、publicProjection/read/context、canonical 新指纹与 legacy 等效查找、一次性配置回填；不改变模板选择或账号权限。
2. `src/server/local-leads.mjs`：联系投影加 mode、同卡 revision 核对、保持现有三模式校验与 grant 逻辑。
3. `src/server/local-lead-routes.mjs`：GET/QR 传 v，POST 契约保持。
4. `src/miniprogram/pages/card/contact.js`：版本请求、换版协调、兼容答案、旧结果隔离和旧 QR 清理。
5. `src/miniprogram/pages/card/index.js`：公开 projection 换版入口/同版语义、详情名称。
6. `src/miniprogram/pages/catalog/product.js`：单项标题。
7. `src/miniprogram/pages/card/index.wxml`：仅整卡 preview 的标题口径（按任务字面要求时必要）。

可选仅 `src/miniprogram/lib/api.js` 的错误 code 透传。现有 `local-ui-config.mjs` 解析器可直接复用，无需改 Schema、Web、SQL、AppID、入口地址、账号生命周期或其它视觉样式。若采用单独 migration 模块只是拆文件方式，不应增加新的业务功能或数据表。

测试新增/调整限直接相关 `tests/server/local-cards.test.mjs`、`local-leads.test.mjs`、`local-scene-config.test.mjs`，以及 `tests/miniprogram/scene-flows.test.mjs`、`local-pages.test.mjs`；也可用独立新测试文件承载专项，避免大改旧夹具。只替换与新基线相反的旧“UI实时/同 revision 即时 mode”断言，保留其三模式、私有资料、权限、QR 和生命周期覆盖。不得删除失败断言换绿灯。

交接追加第 5B 闭环到质量报告、项目记忆与里程碑；保留 5A 原结论与证据。本分析自身不写这些正式文件。

## 必须的回归与可观察指标

| 组 | 应验证的结果 |
| --- | --- |
| A–E | scene/tabs/module defaults/showCode/mode 分别单独修改；工作台/owner preview 最新，旧卡 UI、revision、联系校验全冻结；显式 title/SKU/正文不改 |
| F–G | cfg-only publish 新 revision；无变化复用；配置键序不同不新建；题目/图片数组顺序变化仍区分；私有联系/题目/卡名仍参与 identity |
| H–J | refresh 对 publication/shared_cards 0 写入；保留完整 selection；sync cfg-only updated 正确且仅目标模板 active；两商户、两模板、多卡、inactive 隔离 |
| K | 老缺 cfg/已有完整 cfg/部分 cfg、两条语义等效不同 raw 指纹、旧指纹值与新 digest 冲突的防御分支；回填幂等；失败事务无部分写入；ID/链接/FK、旧 private/lead/grant/通知不变；连续公开 GET 不增 revision、不改 snapshot |
| L–M | 保持前台 off→required、required→optional/off、同模式 cfg-only 和题目变化后真实 sync；点联系/表单已开/POST 正在飞行三时点；页面版本与联系模式一致，可用答案保留，无自动 POST |
| N | 旧 grant 不解锁新 required 版本；旧 v 的 QR 在 optional/off 也拒绝；过期 visitor 的既有恢复保留；迟到 GET/POST/QR 不回填旧联系人或新 QR 到旧 UI |
| O | 账号停用/到期仍仅影响 owner/通知，旧 public 按历史契约可用；card.active=0 全入口仍拒绝 |
| P | 已有内容/草稿名称优先，未命名兜底，访客产品详情名称，真正整卡 preview 标识；返回、导航、分享保持 |

先运行全部原有回归及新增测试，再进行官方 WCC/WCSC 编译和适用的小程序网页映射/交互核查。网页映射、隔离 HTTP/Page 不是微信原生或真机，不能计作真实微信登录、转发、通知或生产部署验证。PG 可选环境未具备时如实跳过，不将 SQLite 结论外推为 PG 迁移成功。

## 备选与取舍

1. **独立配置 sidecar 表**：以 revision_id 保存 sceneType、完整 uiConfig、来源与迁移版本，公开 effective snapshot 合并读取。优点是原 publication.snapshot 字节可完全不动且来源可结构化保存；代价是新表/初始化/备份/所有版本读取增加耦合，新旧存储两种结构。当前仅缺两个公开字段，不是最小首选。
2. **新增 semantic index/alias 表**：旧 fingerprint 不动，以 template+semantic digest 映射稳定 revision，保留等价旧行。避免每次 fallback 扫描，但需新表、一致性和修复策略。本地规模未证明需要；可在历史版本量确实大时再采用。
3. **原表批量重写指纹并为重复行加 legacy 别名键**：可以保留 ID/FK，但需两阶段更新、防冲突 namespace、稳定代表选择与回滚日志。比只读语义查找复杂；直接重写相同 digest 的方案已被隔离实验否定。
4. **联系 GET 总是返回最新模式并只更新 UI mode**：改动较少，但仍混合旧正文/新联系，不能满足同 revision 的一致性。不可作为完整修复；必须至少重新读取公开 projection。

## 迁移与回滚风险

- **历史未知不可逆恢复**：缺失历史配置只能固化迁移时当前值；无法证明原发布 mode。必须明示兼容基线，不能写“恢复了原历史配置”。
- **指纹碰撞/引用风险**：保存老 digest 并语义 fallback 不动 FK。不要删除等效旧 revision、搬迁线索或把旧 grant 改成新 revision；否则扩大数据风险。
- **性能**：兼容扫描在写操作，最坏与同模板历史总快照大小相关；先记录合成负载耗时，有实际瓶颈再加索引。普通公开 GET 保持直接读取。
- **前台竞态**：不可能通过一次跨 HTTP 检查阻止以后再次 sync；以 pinned revision、epoch 丢弃与有界重读保证不会混用。已向访客合法显示过的旧联系信息无法从其记忆撤回，本轮不承诺撤销。
- **回滚代码不等于回滚业务策略**：旧代码会重新使用实时账号 cfg，若真实启用后单纯退代码会丢失新冻结语义；启动旧版本的私有回填也不能作为正式恢复方法。
- **正式迁移预案（本轮不执行）**：停止或隔离写入，做包含 SQLite/WAL/媒体和相关配置的受控一致性备份，在独立副本跑迁移/回归，保留按 revision 的旧 snapshot 与 fingerprint 清单，确认兼容落值来源后再安排正式窗口。中途失败事务整体回滚。
- **迁移后有新写入的恢复**：不能直接用迁移前全库覆盖，否则丢弃新线索/资料。优先修复前进，或停写后按清单只还原本次旧 snapshot 增补并保留新增数据；新 publication/联系语义仍需配套版本代码。测试库可以整库恢复，但不能把这一便利当作生产零风险回滚。

未知项：真实历史库的 publication 数量、损坏/部分配置分布、是否有可证明的外部历史 cfg、正式备份恢复条件。本轮明确禁止读取真实库，因此这些未知不应通过推断填平。当前分析足够支持最小修复裁决，后续实际代码仍须独立复审和独立实测。
