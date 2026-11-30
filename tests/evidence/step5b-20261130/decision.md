# 第5B独立裁决

日期：2026-11-30。角色：独立裁决者，未参与A/B分析或正式实现。**结论：证据充分，可以立即开始正式代码实现；限原任务三项修复及相关测试、交接。无需再次取得本轮实施确认。** 正式库迁移、真实微信、外发、部署、合并和推送不在授权内。

基线：`feat/miniprogram-scenes`、HEAD `5377924` 加第4步既有差异。输入为 [task-brief.md](task-brief.md)、[A完整报告](analysis-a/report.md)／[探针](analysis-a/probe-results.json)、[B完整报告](analysis-b/report.md)／[探针](analysis-b/probe-results.json)。已读根及项目规则、项目索引／记忆、软件开发技能及裁决角色。独立核对6个关键源码SHA-256，与B记录相同；未改正式源码、未连接数据库／服务／微信／GUI，未重跑全面实验。

## 证据与取舍

- `local-cards.mjs:201–254,326–335,349–359,409–430`：快照确实无cfg，指纹直接JSON.stringify；公开投影和联系上下文分别再取实时账号配置。因此只修前端或只冻结公开投影均不充分。
- `local-cards.mjs:17–41`：template+fingerprint唯一，revision又被公开链接、私有联系及线索授权引用。A/B均用隔离库复现语义相等的旧行重算指纹后唯一键失败；这是可复核的数据等价碰撞。裁决采用两者共同的“仅补cfg、保留旧键、语义回认”，不采用原地重算、合并历史行或新增版本替换旧卡。
- `local-leads.mjs:42–49,85–93,134–192`及`local-lead-routes.mjs:18–35`：联系已返回revision，grant已有card+revision隔离；GET／QR没有v校验，POST先判断off再判断revision。A/B前台探针均复现旧off页面接到新版required联系后的死路。
- `card/contact.js:10–25,68–149,244–292`与`card/index.js:174–200`：已有epoch、草稿重建及409恢复基础，但缺结果版本核对、QR固定版本，applyProjection还会自动刷新联系。可局部协调，不需新草稿系统或全局请求重构。
- `catalog/product.js:206–215`确实将单项view写成“预览名片”；catalog事件只传uiConfig（`components/merchant-catalog/index.js:224`），缺可靠sceneType。整卡顶栏实际为`previewName || '名片预览'`（`card/index.wxml:7`）。

A与B的核心方案根因覆盖一致。裁决采用A的现有联系JSON兼容方案、显式新键命名空间，结合B对前台有限重试、partial legacy及整卡措辞的提醒。B建议新增联系mode/cfg不是必要契约，增加重复状态且冲击原强断言，舍弃。sidecar／语义索引表能降低大历史扫描成本，但无规模证据支持本轮增加表结构、迁移和回滚成本，暂不采用。

## 可直接实施的最小方案

1. **快照和读取。** publication保存`sceneType`及现有Schema四组完整解析`uiConfig`（tabs、introModules、showcase、contact）；只选公开字段，不复制merchant对象。现有正文、显式模块title、产品／SKU、assets、遮罩contact和私有修订结构保留。owner预览及工作台继续实时；公开projection、contact GET／POST、QR统一使用当前有效revision的已存cfg。完整快照读取不得再用账号或当前默认值重建。保留active门禁与停用／到期的旧公开契约。

2. **新指纹和旧版回认。** canonical递归排序对象键，保留数组顺序及JSON类型，载荷仍为`[snapshot, privateContact, questions, cardName]`。新建存储键采用明确`v2:`前缀加SHA-256，旧fingerprint绝不重写。先查新键并验证canonical载荷；未命中时只查同template历史修订及其私有修订，按相同载荷找等价版。多条等价legacy优先有active链接者，再按最早`created_at, card`，最后revision ID稳定选择；不依赖扫描顺序。复用原revision及既有active链接，不删行、合FK或复制grant。新键同值但载荷不等应报一致性错误并回滚，不能覆盖或随机改键掩盖。兼容扫描仅在publish／sync写事务，普通GET不扫描写入；主要代价是同模板历史量线性增长。

3. **legacy固化。** store对外可用前在受控事务内补齐缺失cfg，覆盖全部旧publication而非仅active卡。该revision已有完整合法scene/cfg原样保留；合法partial已有叶值优先，缺项用可靠同版历史来源补齐，没有可靠历史则采用迁移时当前有效公开cfg，注明“兼容落值，历史未知”。scene不得从cardStyle／showCode猜测。只增加／补齐配置字段，不重新resolvePublication，不动旧正文、图片、private／questions、fingerprint、ID、链接、leads／grants／通知；二次运行写0，后续账号或默认值变化不覆盖。损坏JSON或不能构造可信等价载荷等异常应明确失败／回滚，不能借cfg迁移用当前资料覆盖历史。既有私有修订回填不扩展，也不宣称其可恢复未知历史。迁移失败不以部分cfg继续服务。正式真实库的来源盘点及迁移另行办理。

4. **三操作。** publish以当前资料+cfg找／建版本，cfg-only形成不同revision，未变复用，旧链接未sync仍原版；refresh只重读原模板范围／更新时间，ID、名称、原selection、不可用选项和限额保持，publication／shared_cards零改动；sync只更新所属模板active卡，保留token／URL，cfg-only正确计数，重复同版updated=0。其他账号／模板及inactive卡保持。

5. **联系固定版本。** contact GET及QR GET接收可选`v`，无v兼容旧调用；传v必须在返回联系／QR或进入开放mode分支前与当前active revision比较，不等统一409 `card_revision_changed`。v只能验证当前版，不能读取已被替换的旧私有版本。联系JSON继续`revision/questions/contact`，不加重复uiConfig或mode。POST先核对body.revision，再按同版mode校验：required凭同版grant解锁，optional可直接查看并主动留言，off空questions且拒绝提交；保留访客、答案、幂等持久化和通知约束。QR required仍需同card+revision grant，optional／off也必须验v。旧请求失败不得新增lead／grant／通知。

6. **前台协调。** GET联系带页面card.revision，QR带contactRevision；applyContactResult及POST结果应用前都检查card、epoch、所发revision和当前页面revision。换版409或响应revision不等时立即清旧联系人解锁展示／contactSubmitted／QR及pendingSubmission，失效旧detail／媒体异步，通过同卡公开projection换版后再读同版联系；不查owner接口，不复用旧grant。统一入口去重，避免applyProjection自动刷新引发递归：一次操作允许至多一轮自动重读projection及联系，再换版则停止并提示可重试，loading必须落下。访客token可保留由服务端判grant。旧响应、QR迟到不得覆盖新版。

   沿用既有草稿：同题ID且类型兼容才保留文本，选择题只保留新版仍有效项，删除／变类型题目丢弃；新增必填留空。须在reset前保留所需旧题类型信息。可用表单保持打开并提示“名片信息已更新，请确认答案后重新提交。”；新版off关闭表单及提交入口。无自动重新POST。无需为off后的再次切换新增持久草稿系统。onShow同revision不再接纳实时账号cfg；前台通过切联系、显式刷新／重读、POST409、QR409等动作检测，无推送时不承诺无操作即时刷新。

7. **标题。** 单项查看及草稿预览均优先当前有效name.trim()；无可靠sceneType时用中性“内容详情”／“内容预览”，不从个人样式或隐藏编号推断场景，也不扩大组件传参或额外查账号。访客卡内详情加载前用列表name，返回后优先detail.name，缺失中性兜底。整卡预览保留模板名优先，仅把其缺省文字改为任务明确的“预览名片”（`previewName || '预览名片'`），不删previewName或改变导航、返回、分享。

核心写入：`local-cards.mjs`、`local-leads.mjs`、`local-lead-routes.mjs`、mini `card/index.js`／`contact.js`、`catalog/product.js`，以及整卡顶栏`card/index.wxml`这一处文字。直接必要的helper可小范围调整，但无需改Schema／PRESETS、Web、SQL、AppID、现有服务、账号政策或整体样式。测试与质量报告／项目记忆／里程碑按task-brief交接，保留5A历史结论。

## 新红灯测试的裁决

`card-config-snapshots.test.mjs`及`card-version-consistency.test.mjs`是回归依据，不能反过来强迫新增非必要接口或推断：

- 所有`contact.uiConfig...`断言改为同revision公开projection的cfg与联系locked／questions／提交／QR行为共同验证；保留旧联系JSON结构的强断言。
- 仅输入personal uiConfig而无sceneType时，空名称期望“作品详情”不成立，改为中性“内容详情”；草稿预览空名期望“内容预览”。保留名称优先及两种真实场景覆盖。
- 整卡fallback期望`previewName || '预览名片'`可保留；增加实际模板名优先验证，不必把所有整卡标题强制改成该四字。
- 草稿类型兼容用例应提供旧题元数据，并覆盖变类型不保留；请求次数主要验证有界、无递归／无自动POST，不把可替代的协调内部调用顺序当产品契约。

上述调整是删除无需求依据的实现假设，不削弱配置冻结、版本一致、草稿重确认或标题隔离验收。

## 验收、回滚及剩余限制

实施后先完成原全量及新增回归，再独立复审／独立实测。必须覆盖task-brief A–P，重点：每组cfg-only冻结及新发／sync；显式title／SKU／正文不变；两商户／模板、多active及inactive隔离；legacy完整／缺失／partial、等价多旧键、重复启动零写、失败事务回滚、普通GET零写、外键及历史私有／线索不变；三mode各联系／提交／QR与旧v拒绝；前台off→required、required→optional／off、草稿及变类型／失效选项、持续换版停止、迟到GET／POST／QR不回填；无自动POST；停用／到期与active门禁；单项／草稿／整卡标题及原返回／分享。保留原token、跨卡、过期、幂等、媒体隔离等覆盖。

运行官方WCC／WCSC及适用JS检查，用独立临时库／随机端口／新无头浏览器做HTTP、Page交互与网页映射截图自查。网页映射和隔离适配不等于微信原生／真机／真实转发／通知验证；PG无环境如实跳过。

回滚触发：旧ID／链接／历史数据被改写、部分迁移、跨版本联系或授权、持续请求循环、原核心回归失败。测试库可恢复本轮自有备份／夹具。正式迁移前须另获授权，停写做可恢复一致性备份及按revision旧snapshot／fingerprint清单，在副本验证；中途失败事务整体回滚。启用后已有新数据时不能直接整库覆盖，优先前向修复或停写后按清单定向恢复且保留新增线索。仅退旧代码会恢复实时cfg缺陷，不能称业务安全回滚。真实库规模、历史cfg来源及原生／真机仍未知，不阻止本轮隔离实现，但不据此宣称正式迁移或上线完成。
