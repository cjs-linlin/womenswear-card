# 第 5B 独立分析 A

- 角色：软件开发 L3 独立分析 A。分析期间未读取 B 的结果或主控方案讨论，未修改正式代码。
- 基线：`feat/miniprogram-scenes`，HEAD `5377924f9763c24d02db00a92715a71c493a90c1` 加第 4 步已验收未提交差异。按统一 `baseline.json` 比较 109 个源码文件，109 个相同，见 `source-verification.json`。
- 输入：工作空间及项目 `AGENTS.md`、项目索引和记忆、分析角色规范、`task-brief.md`，及其要求的 `docs/quality-review.md`、第 5A 本地真实验收指南、第 5A 独立三端 E2E/UI 审查。
- 边界：只读正式源码；本角色产物和两次新建临时 SQLite 均在本 `analysis-a/` 内。未启动 HTTP 服务、未占用端口、未连接 8787、真实库、微信、通知或 GUI。

## 1. 结论

推荐把 **完整已解析 `sceneType + uiConfig` 加入现有 publication snapshot**，让公开投影和联系上下文只读该修订的配置；保持工作台和 owner 预览实时。新修订采用递归规范化 JSON 的语义指纹；旧修订补配置时保留原 fingerprint 和全部外键标识，通过等价内容查询复用旧版，避免重算旧唯一键造成碰撞。

联系采用现有 `revision` 响应与可选 `?v=revision`：客户端只接受与当前公开投影同版的联系结果；发现换版先重读同卡公开投影，再读联系。POST 不自动按新版重提，QR 同样携带联系版本且由服务端检查。单项标题只修 JS 的标题计算，现有 WXML 已绑定变量，不必改布局。

本次无需修改 Web、账户授权、云 SQL、AppID、通知实现、媒体存储、模板选择规则或三个操作的 UI/路由。停用/到期后的旧卡继续依历史契约可读；`card.active` 门禁保持。

## 2. 已知事实与直接证据

以下行号均为本次读取的正式源码。

| 事实 | 源码证据 | 意义 |
| --- | --- | --- |
| publication 有 `UNIQUE(template_id, fingerprint)`，shared card、私有联系、leads/grants 均引用 revision | `src/server/local-cards.mjs:17–41`；`src/server/local-leads.mjs:14–34` | 不可通过删除“重复”revision 或重建 ID 解决迁移碰撞，会损及历史及授权关联 |
| 账户返回 sceneType 与完整解析配置，公开配置只有四组 | `src/server/local-merchant-store.mjs:35–45`；`src/server/local-ui-config.mjs:1–21`、`:72–87` | 可严格选取公开字段；不能把整个 merchant 对象写入 snapshot |
| snapshot 输出只有 company/products/contact/assets/计数 | `src/server/local-cards.mjs:201–254` | 明确遗漏 cfg，且显式模块 title 已独立进入正文快照 |
| preview 显式附加实时 cfg；公开 projection 依 cfg 决定联系方式是否解锁 | `src/server/local-cards.mjs:326–335` | 应保留 preview 实时，但发布投影要改为冻结 cfg |
| fingerprint 是普通 `JSON.stringify([snapshot, privateContact, questions, cardName])` | `src/server/local-cards.mjs:349–359` | cfg 不参与；对象键顺序会影响旧指纹 |
| publish 找/建当前修订并复用该修订的 active card，sync 只更新所选模板的 active card | `src/server/local-cards.mjs:362–392` | 三操作主要算法正确，最小修复只改变待发布版本的内容定义 |
| refresh 只重读当前内容并更新时间，不重写选择数据 | `src/server/local-cards.mjs:338–345` | 应保留，尤其不可将当前暂不可用选项从原 selection 中删除 |
| 公开 GET 和 lead context 分别再次取账户实时 cfg | `src/server/local-cards.mjs:409–429` | 必须同时修复两处，单冻前端或只冻投影均不完整 |
| GET/POST/QR 均按 lead context 的 mode 判断；grant 已严格按 card+revision+visitor 查询 | `src/server/local-leads.mjs:67–71`、`:85–93`、`:134–177`、`:181–192` | 复用现有 grant 键，不做跨版本复制；更换 context 配置来源即可统一 mode |
| 联系响应已有 revision，但无 mode；GET、QR 路由未传 `v` | `src/server/local-leads.mjs:42–49`；`src/server/local-lead-routes.mjs:18–35` | 可以用版本固定解决，无须引入第二套缩减 cfg 格式 |
| 页面只有 onShow 会检查公开版本；切联系直接 GET，结果按旧 uiConfig 渲染 | `src/miniprogram/pages/card/index.js:78–108`、`:276–287`；`pages/card/contact.js:107–149` | 访客不退出前台时仍会混用版本，即使服务端已冻 cfg，主动 sync 也会复现 |
| 联系 QR 下载未带版本 | `src/miniprogram/pages/card/contact.js:271–292` | off/optional 的 QR 可以在切版竞态中取到新二维码，却被旧页面接受 |
| reset/applyProjection 已具备保留草稿基础，prepareQuestions 会过滤无效选项 | `src/miniprogram/pages/card/contact.js:10–25`、`:68–77`；`pages/card/index.js:174–189` | 可沿用，不需要另建持久草稿系统 |
| POST 409 已重读公开投影、提示核对且无自动重提 | `src/miniprogram/pages/card/contact.js:244–267` | 应整合进统一换版处理，不能丢掉上轮确认过的提示 |
| 单项 view 标题固定写“预览名片”，WXML 仅展示 pageTitle | `src/miniprogram/pages/catalog/product.js:206–215`；`product.wxml:4` | JS 计算标题即可，无需改 WXML/CSS |
| 整卡预览目前显示模板名，缺省“名片预览” | `src/miniprogram/pages/card/index.wxml:7` | 属于真正整卡预览；与问题中的单项错误标题应明确区分，不能误改整卡分享/返回行为 |
| 公开 loader 只执行 active/版本范围，账户 enabled/expire 没有加入公开门禁 | `src/server/local-cards.mjs:396–406` | 符合 task-brief 的不变规则 O，不能借本次修复收紧 public |

### 独立隔离实验

执行：`D:\install\node.js\node.exe tests/evidence/step5b-20261130/analysis-a/probe.mjs`。脚本及 `probe-results.json` 为本角色证据。

1. 当前真实 store 实现：merchant required 发布 → 账号切 personal → 旧投影变 off，重复发布仍返回原 card/revision。缺陷复现。
2. 合成同一模板的两个 legacy revision，正文仅 JSON 键序不同，私有联系和问卷相同。补同一 cfg 后，规范化语义 hash 相同；若逐行把旧 fingerprint 改为该 hash，第二条触发 `UNIQUE constraint failed: card_publications.template_id, card_publications.fingerprint`。回滚后两个 ID 完整保留。这是可预期的旧数据等价碰撞，不是 SHA-256 密码学碰撞。
3. 候选迁移的独立模型：仅补 `sceneType/uiConfig`、保留原 fingerprint，首轮写 2 行，重跑写 0；再改账户配置后仍写 0、快照不变。注入第二条更新失败时整批回滚；正文对象逐项相同，无新 publication、无 shared card 换版；两个 legacy 候选均可按语义比较找到。**这是方案模型验证，不是正式修复已通过。**
4. 实际 Page 方法：旧 off uiConfig 接收到另一 revision 的 locked 联系结果后，仍为 off 且 questions 变空，直接复现前台死路。
5. 实际 Page 的现有 `applyProjection/resetContactView/prepareQuestions` 能保留未提交文本与已打开问卷，证明可在现结构内完成恢复，不必新增页面或存储。

## 3. 推荐实现

### 3.1 快照完整且仅含公开配置

在 publicationContext 一次读取当前账号，显式拷贝 `sceneType` 和已解析 `uiConfig`。resolvePublication 的返回值追加：

```js
{
  // 原有 company/products/contact/assets/productCount/moduleCount 保持
  sceneType: 'merchant' | 'personal',
  uiConfig: {
    tabs: { company, products, contact },
    introModules: { intro, services, series, cases, qualifications },
    showcase: { showCode, codeLabel, codePlaceholder, searchPlaceholder },
    contact: { cardStyle, questionnaireMode }
  }
}
```

使用 `getMerchant(...).uiConfig` 的完整解析结果或同一白名单解析器的输出，不存 sparse override。`sceneType` 单独作为快照字段，不塞进 uiConfig 的四组结构。不得包含 merchant id/name/enabled/expireAt/isExpired、权限、私有设置、真实群地址等账户对象字段。现有 company.name 是业务正文，保留。

已发布读取不再从账户或当前 PRESETS 重组已有完整 cfg；所有现字段应直接取已保存值，避免未来默认预设变化污染旧卡。owner preview 每次仍走最新 publicationContext；工作台 profile 来源不动。显式 `company[section].title` 不被默认标题覆盖。

base snapshot 的 contact 仍存遮罩，不因 off/optional 把私有联系资料写入公共快照。publicProjection 继续根据**该 snapshot 的** mode 决定公开联系字段；private contact/QR/questions/cardName 仍取现有 card_contact_revisions。

### 3.2 语义指纹和 legacy 唯一键

对 `[snapshot, privateContact, questions, cardName]` 做稳定序列化：递归排序对象键，**保留所有数组顺序与类型**，再 SHA-256。数组中的产品顺序、题目顺序、多选选项顺序可能影响展示及校验，不能排序数组来“去重”。cfg 必须已经完整解析，显式默认覆盖与省略覆盖会得到同一有效 cfg。

推荐不重写旧 fingerprint：

1. 旧 fingerprint 是兼容存储键，迁移仅补 snapshot cfg。
2. 新建 revision 使用带版本前缀的指纹，例如 `v2:` + canonicalHash，避免与旧算法的存储键混用；本地字段为无限制 TEXT，无其他源码依赖“必须纯 hex”（`rg fingerprint` 已核对）。
3. 查找先尝试新存储键；没有命中时，限定**同 template_id**，联接对应 private revision，对 legacy 候选构造同一 canonical payload 作等价比较，命中直接复用现有 revision。
4. legacy 等价候选可能不止一条。用固定、可重复的规则选择（例如稳定 ID 顺序），不删除其他旧 revision，不重指向旧历史记录。只有用户主动 sync 才改目标 active shared card 的 revision_id。
5. 命中 fingerprint 后仍校验 payload 等价；若同键不同 payload，应明确报一致性错误、整笔回滚，不能无条件复用、覆盖或删除。实际 SHA 冲突不靠随机附缀掩盖。

这样配置-only 更新产生新 canonical payload；完全未变可复用；键序不同不新建；已迁移 legacy 同配置同内容不必为“换新指纹格式”造无关版本。多商户通过 template 所属鉴权与 template_id 范围隔离，不做跨模板去重。

代价：legacy 回认需要扫描本模板历史修订，最坏是本模板全部旧快照。当前任务不引入索引/新表最小；未来若历史量明显扩大，可补非唯一语义索引，不能为省扫描本次破坏历史。

### 3.3 启动时幂等补齐 legacy

在 localCards 构建时、store 对外可用前执行迁移；可与既有 `backfillPrivateRevisions` 顺序衔接（当前入口 `local-cards.mjs:457`，store 装配于 `local-merchant-store.mjs:294–302`）。使用事务，不放在 readPublishedCard、contact GET 或 QR GET。

- 完整有效的既存 `sceneType/uiConfig` 是可靠来源，原样沿用；不要因当前账户不同而覆盖。
- 当前表结构没有额外历史 cfg 表；无可靠历史记录的旧版只能取**迁移时当前有效 cfg**作为兼容基线，不能说“恢复发布时配置”。报告迁移行数和兼容来源即可，不输出私有资料。
- 对完整迁移过的行跳过；部分状态应只补缺失且可可靠确认的字段。若存在部分配置，其已存合法值优先保留，再用明确兼容基线补齐；sceneType 无可靠历史时不能根据 cardStyle 武断猜测，因为 cardStyle 可以独立覆盖。
- 只追加/补齐这两个公开配置字段，原正文/显式 title/产品/SKU/assets/遮罩联系逐字段保持，private rows/questions/leads/grants/通知内容不变。
- 不改 publication ID、旧 fingerprint、shared card token/revision_id、模板范围和名称；不创建新 revision、不删除等价旧 revision。
- 重开、重复运行、普通 GET 不再更新已冻结值。迁移失效时回滚并拒绝启动，不能部分迁移继续服务；注意新迁移失败需关闭 DB 连接并清楚上报。

迁移缺少旧联系/问卷的既有 backfill 边界仍存在。本轮不把该历史缺失描述成可恢复原版，更不为了 cfg 修复主动重写已有私有修订。

### 3.4 三个操作保持原语义

| 操作 | 推荐保留行为 | 关键断言 |
| --- | --- | --- |
| 转发当前名片 publish | 读取当前可发布内容、当前完整 cfg、当前私有联系/题目；找/建等价 revision；复用该 revision 的 active card 或新建 card | cfg-only 新版；完全未变复用；旧链接在未 sync 时不换版 |
| 同步到当前名片 refresh | 只重读当前模板原范围、更新现有时间戳与返回视图 | 模板 ID/名称/selection/限额原样，暂不可用选项也保留；旧卡和 publication 表均不变 |
| 同步到已发名片 sync | 获取当前等价版本，按原 SQL 更新所选模板所有 active 旧卡 | cfg-only 时 updated 正确；反复 sync=0；其他模板/商户/inactive 卡不变；失败整笔回滚 |

不要把“模板保存”改造成正文快照保存，不要把 refresh 改成 sync。历史分享失败 RL-05 不在本次三问题范围，记录保留，不顺带改分享回调契约。

### 3.5 联系 GET / POST / QR 同一版本

建议保持联系 JSON 现有结构，依靠已存在的 `revision` 即可：完整 cfg 由同卡公开投影提供，不增加第二套 questionnaireMode 字段或简化 cfg。

1. `getPublishedLeadContext(card, expectedRevision = null)` 仍先通过 active card loader 取当前有效 revision/snapshot；可选 expectedRevision 不符时返回明确换版错误（推荐 409 `card_revision_changed`），不返回任何联系/QR bytes。
2. contact GET 和 QR 路由将可选 `v` 传入 store；旧未带 v 的调用继续读取当前有效版本，客户端仍必须比较响应 revision。
3. contact GET 使用 `snapshot.uiConfig.contact.questionnaireMode`；required 查该 revision 的 grant，optional/off 直读发布联系；off 的 questions 为空。
4. POST 先对比 body.revision 与当前有效 revision，再处理 off 禁止/optional/required、校验答案、幂等持久化和 grant。这样新版本已 off 的旧提交也明确走换版，不把旧答案写到新版本。任何失败不新增 lead/grant/通知。
5. QR 使用同一 context 的 mode、qrMediaId 与 revision，并验证 `v`。required 的旧 grant 不能解锁新 revision；optional/off 也不能忽略 `v`，否则旧页会把新版本二维码当作旧联系资料。
6. `v` 不绕过 active/card/媒体范围检查，不允许通过指定旧 revision 读已被 sync 替换的历史私有版本。

现有 grant/lead 的 revision 键正确，不进行迁移授权、复制 grant 或把 visitor token 视为永久解锁。

### 3.6 前台换版、竞态和草稿

复用 `publicationEpoch`、`contactEpoch`，将换版处理集中在公开投影刷新路径，避免 onShow、GET mismatch、POST409 三套不同逻辑。

- GET 联系携带页面当前 revision。只在结果 revision 与页面当前 card.revision 相同后调用 applyContactResult；scope 检查必须涵盖 card、contactEpoch 和所发版本。
- 检测 mismatch/409 后，先清空已解锁联系和 QR，取消 pendingSubmission，重读**同 card 的公开投影**，然后按新版重新 GET 联系。不得回查 owner/company 接口。
- 只做一次有界重新协调或有限重试；若 sync 连续发生，显示“名片信息已更新，请重新查看”，不无限网络循环、不展示混合版本数据。
- 更新公开投影时重置旧 detailView/media map，迟到的 r1 产品、联系、QR 响应不能覆盖 r2。onShow 的同版路径不再接受账户“实时配置”变化；同一 revision 的 snapshot cfg 应稳定。
- 用户正填问卷时，保留仍存在且类型/选项兼容的答案、保留可用的问卷打开状态；删除题目、失效选项、类型不兼容值应清除。新 mode 为 off 则关闭问卷，不提交草稿，历史留言不删。
- 换版后清除原 pendingSubmission/submissionKey，显示现有“名片信息已更新，请确认答案后重新提交”提示；等待用户再点提交，绝不替用户把旧草稿自动提交新问卷。
- QR 下载用 contactRevision 构造 `?v=`，下载前后检查相同 scope、revision、qrMediaId。若 QR 返回换版错误，走同一协调流程；已经展示/缓存到客户端的旧资料无法事后收回，本次保证不让新网络请求跨版拼接，不宣称瞬时撤回已披露数据。

前台检测触发点至少包括切到联系、显式刷新、打开/重读问卷、POST409、QR换版错误、onShow。服务端 sync 无推送通道，不应承诺访客完全无动作时即刻刷新。用户新开联系入口时必须可达新 mode，不能再次出现 locked+off 无入口。

## 4. 标题最小修复

`catalog/product.js` 的 view 模式先用当前有效 `draft.name.trim()`，已保存查看读 stored name，草稿预览读当前 draft name；空名称用合适的内容详情/作品详情或内容预览兜底。编辑态继续“新增内容/编辑内容”。切入 view/preview 时统一重算，不使用前一模式残留标题。

这一路目前只收到 uiConfig，未收到 sceneType（`components/merchant-catalog/index.js:224`）；不能为缺省标题假定 cardStyle 就等于 sceneType。最小可用中性“内容详情/内容预览”，适配所有场景；若需要精确“作品详情”可在已掌握的 cfg 表现语义中明确选择，但不额外扩账户请求或大范围改组件传参。

访客名片内的产品详情 `card/index.js:385–400` 已有 `detailTitle`，同样应优先产品 name，并在真实详情返回后更新为有效 detail.name，避免列表名与详情名不一致。整卡预览继续现有模板名/名片预览语义，保留返回、编辑、转发与导航；不要把它改成单项详情标题。题述“保留预览名片”是语义边界；当前整卡代码的实际缺省字面为“名片预览”，不能把旧误写的单项字符串误当正确基线。

## 5. 精确最小正式写入范围

| 文件 | 必要变更 |
| --- | --- |
| `src/server/local-cards.mjs` | 捕获完整 cfg/scene；canonical 等价判定；保留 legacy 存储键的启动补齐；公开 projection/lead context 冻结共源；context 可选版本校验 |
| `src/server/local-leads.mjs` | GET/QR 可选 revision；POST先验 revision；继续原三 mode/grant/幂等逻辑 |
| `src/server/local-lead-routes.mjs` | GET contact/QR 传入可选 v；现有响应与认证头不变 |
| `src/miniprogram/pages/card/index.js` | 统一前台版本协调/同版不接实时cfg；失效旧异步；产品 detailTitle 名称优先 |
| `src/miniprogram/pages/card/contact.js` | GET/QR 固定版本；结果版次校验及协调；草稿保留、提示重确认，不自动重提 |
| `src/miniprogram/pages/catalog/product.js` | 单项 view/preview 的有效名称/恰当兜底 |

建议测试修改：`tests/server/local-scene-config.test.mjs` 将旧 UI 实时契约改为更严格冻结+显式sync；`tests/miniprogram/scene-flows.test.mjs` 同样替换原实时断言并保留旧字段/身份/模式覆盖；`tests/server/local-leads.test.mjs` 补版本固定及旧grant/QR；新增单独 `tests/server/local-card-snapshots.test.mjs` 覆盖 cfg-only、canonical/legacy。标题与前台竞态可放已有 mini 测试，不必改测试框架。

无需改 `local-ui-config.mjs` 当前 schema/PRESETS、merchant-store 配置写入、Web、CSS/WXML、媒体与通知实现、cloud SQL。若主控另选索引方案，才把卡片 schema 追加到写入范围；这不是本推荐必需。

质量交接按 task-brief 追加 `docs/quality-review.md` 第5B闭环、项目记忆与里程碑，并保存测试/源码清单。保留第5A历史原结论，不覆盖原证据。

## 6. 可行备选及不推荐做法

**备选 A：非唯一语义指纹列/表。** 给 publication 增加 nullable semantic_fingerprint 并建非唯一 `(template_id, semantic_fingerprint)` 索引，迁移补 cfg 时填值，原 fingerprint 不动；新发布按语义索引查等价，固定选一个 revision。优点是不扫描大型 legacy 历史，同语义多个旧 revision 也可保留。代价是额外 schema/迁移/部分升级覆盖，当前数据量并无必要证据。若采纳必须保持该索引非唯一，不能重新引入同一碰撞。

**备选 B：保留旧 fingerprint，只对所有同模板修订做 canonical 内容比较。** 不使用 v2 快速路径，代码更少，但每次发布都线性扫描；适合小型本机库，未来量增长成本较高。

**不推荐：** 逐条把旧 fingerprint 重算并保存；发生等价冲突后删旧修订/改历史 FK；给旧卡强制新建 revision；只在公开 GET 临时补 cfg；只改前端隐藏问卷；把当前账户 mode 当实时安全覆盖；把 off/optional 的 QR 排除版本检查。这些分别会造成启动失败、历史丢失、无关换版、GET写入或跨版不一致。

## 7. 回归、迁移与可观察验收

必须运行原全量 112 套覆盖及新增测试，保留可选 PostgreSQL跳过原因；不是仅运行新测试。官方 WCC 14 WXML/WCSC 15 WXSS 编译继续；有界隔离 Page/HTTP 实测及页面映射截图检查标题、required/optional/off 和换版提示。网页映射不算原生或真机。

| 组 | 建议关键用例和观测 |
| --- | --- |
| A–E | 分别只改 scene、tabs、默认模块标题、编号、mode。旧 card/revision/snapshot/contact规则完全不变；显式title独立保留 |
| F/G | 每一 cfg-only 变化新发形成不同revision；重复新发复用；sparse默认与显式默认、递归对象键序不同不增版本；仅数组顺序变应识别变化 |
| H/I | refresh 原 selection JSON/ID/名/限额及publication表不变；sync cfg-only updated>0，重复=0；事务注入失败无部分换版 |
| J | 两商户各两模板/多card/inactive卡；只目标模板 active更新，不跨租户做语义去重 |
| K | 无cfg、已有完整cfg、部分迁移、同语义不同旧fingerprint、已有v2+legacy等价、缺私有revision；启动两次及改账户重启后稳定；重复GET表数/字节不变；故障整批回滚；保留所有外键和旧版本ID |
| L/M | r1 off前台→required sync后切联系有可填入口；required→optional、optional→off；问卷已打开时换版，兼容草稿保留且提示，无自动POST；新mode off不新增lead |
| N | 旧grant无法解锁r2 required；QR GET old v在r2 optional/off也拒绝；r1响应故意延迟到r2应用后不得写页面；POST旧revision不新增lead/grant/notification |
| O | 停用/到期旧分享仍依冻结mode可读/可留言，通知不送；card.active=0的所有公开/详情/媒体/visitor/contact/QR仍拒绝 |
| P | merchant/personal 已存name、修改后draft name、无name各模式，单项页面和卡内详情名称优先；整卡预览仍是名片预览/模板名；返回/编辑/分享不变 |

必须保留旧 required/optional/off 中空答、选择值、持久化后解锁、重复提交幂等、过期token、跨卡token、QR不泄漏到public media等覆盖，只将“后台配置立即改旧版”替换成“未sync不变，sync后切版”。不能删断言换绿。

新增指标应包括 publication总数、revision/card/template ID、目标updated数、快照cfg、原正文canonical hash、私有/问卷/线索/通知前后记录数及关键关联；日志不输出真实配置/凭据。分析 A 只完成上述隔离探针，不声称正式全量或完整UI实测完成。

## 8. 回滚方法、限制与未知

1. 本轮只在新临时库验证，不操作真实库。正式迁移前应另行授权、备份完整 DB 和所需私有配置/媒体，停写后备份并验证可恢复；当前任务不能据此自动迁移真实环境。
2. snapshot-only 迁移保留 schema 与旧fingerprint，数据回滚可按备份行恢复原snapshot，且不会改FK。正式运行后若已产生新revision/lead/grant，不能简单用旧整库覆盖，否则会丢新增；应停写、盘点差异、定向恢复或优先前向修复。
3. 旧服务代码虽可解析追加字段，但仍会实时覆盖cfg，因此仅回滚代码会重新引入本P1；并可能因旧算法忽略cfg重复造版本。不能把“能启动”当作业务安全回滚验证。
4. 恢复迁移前库意味着再次失去未记录历史cfg；不存在凭空恢复原发布时间配置的逆操作。兼容冻结值必须注明来源时间与限制。
5. 保留旧fingerprint的线性回认成本是本方案主要技术代价；没有真实库历史规模证据，不应宣称性能完全无影响。可用合成多修订测耗时，规模实际明显扩大再选非唯一语义索引。
6. 真实历史库内容、原生/真机、真实转发、微信provider、生产迁移与部署均未知且未验。本分析不改变授权、账号生命周期与公开访问政策，不追加公共撤销能力。

本角色已交付可实施的最小方案与隔离证据；正式实现、独立裁决、复审及实测由后续角色完成。
