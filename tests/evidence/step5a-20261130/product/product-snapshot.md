# 第 5 步 A：发布快照与手动同步产品审查

状态：只读产品审查完成，未修复。结论：**P0 0 项、P1 1 项、P2 0 项；另有 2 项需要明确产品口径的观察。** 已发名片的正文等内容冻结有效，账号配置没有进入发布快照；按用户最新原则，当前版本不能通过该项验收。

受审版本为 `feat/miniprogram-scenes`、Git `5377924f9763c24d02db00a92715a71c493a90c1` 加完整工作区第 4 步未提交改动；不以 Git HEAD 单独代表本次受审代码。Node `v24.19.0`。独立临时 SQLite、随机 `127.0.0.1` 端口运行两次，每次 **85 个真实 HTTP 请求**，两次同结果。初次默认沙箱 loopback 被阻止，0 个业务请求，记录保留；受控执行成功后自有进程和临时库已清理。通知函数调用 0，通知 outbox 0。

本角色仅新增本目录脚本、日志和报告。未改 `src`、真实数据库、8787 服务、AppID、现有浏览器、桌面或微信，未调用微信/WeCom 外部 API，未读取其他本轮角色报告。本报告属于 API/数据产品审查，不声称完成原生或真机 UI 验收。

## 取证契约

| 契约 | 入口 / 受控输入 | 预期 | 风险 / 停止条件 |
| --- | --- | --- | --- |
| 工作台读取最新账号配置 | 管理 API PATCH 配置，所有者 GET profile | 即时更新 | 合成 merchant；所有请求限本轮随机 loopback 端口，单请求超时 10 秒 |
| 已发 A 保持发布快照 | merchant 发布 A 后只改 scene/tabs/introModules/showCode/questionnaireMode | 不 sync 时 A 的展示配置和内容保持发布态；安全必要限制实时 | 观察实际 JSON、revision、fingerprint 与表内容，不修源码 |
| 手动 refresh 与 sync 分工 | 对同一模板调用 refresh、sync | refresh 更新模板内容；sync 才更新旧 A | DB 行级查询验证持久化；HTTP 错误中断不冒充结果 |
| 新发布和模板内容 | 先保存模板再改正文、显式 title、产品、联系人、题目 | 按模板和发布时配置；核实模板是否有内容快照 | 所有资料为明确标记的合成数据 |
| 问卷与权限 | 三档模式、旧/新 revision、错卡访客、越界媒体、停用/到期 | 实际该卡呈现与服务端校验一致；既有权限不绕过 | 禁止真实消息；假通知函数记录调用次数，任何网络请求仅 loopback |

依据：用户最新原则优先于旧报告中“UI 配置实时”的结论；项目 AGENTS 的既有手动同步规则；quality-review 及产品/只读适配。运行脚本只写本目录证据与本轮自有临时 DB，不读取其他角色报告。

## 证据与重放

- [复现脚本](reproduce-snapshot.mjs)：`node tests/evidence/step5a-20261130/product/reproduce-snapshot.mjs`，使用项目真实 `startLocalMerchantServer`、独立新库及新身份，没有复用前轮 fixture 的核心场景实现。
- [本次完整 HTTP 输入输出](http-log.json)：85 个请求顺序、角色、方法、URL、JSON 输入、状态码、实际输出；访客/会话 token 隐去，所有业务数据均合成。
- [本次持久化状态](snapshot-results.json)：各阶段 public response、publication/fingerprint、模板行、联系人/题目 revision、合成答案及清理结果。
- [行为矩阵与分级机器结果](behavior-matrix.json)、[源码带行号及哈希](source-evidence.json)。
- [第一遍独立重放 HTTP](http-log-first.json)、[第一遍状态](snapshot-results-first.json)；第一遍辅助汇总对开发模式 403 的错误码预期过窄，两个归类布尔值为 false，实际 HTTP 均为 403。已按真实 `merchant_access_denied` 纠正辅助脚本并在第二个新库重放；没有改产品代码。
- [受限沙箱未执行记录](snapshot-results-sandbox-attempt.json)。本次不是全项目 112 测试回归，也不以已有回归通过代替本项新原则验收。无总探测时间上限，单请求超时 10 秒；会话总耗时未测量。

本次 A：`u_AGjJKVXQlu7RMjzdm2J6SLmXmNR1vz5PRC1dXWuG8`，初版 revision `0d951944-a218-400a-a25f-6487d0b1ccb6`；资料修改后新发 C：`hVETZnZj1j_RKTW0UXQtMhxDEJ5HT7VxTLxk9w_ks8U`，revision `f8c84434-4311-462c-9ab4-353bcefb32ca`。均是本轮已销毁临时库的合成标识。

## 行为对照

配置 C1 为 merchant 默认：导航“介绍/展示/联系”、默认介绍标题“关于我们”、默认 series 标题“主打款式”、显示编号、问卷 required。配置 C2 为 personal，加自定义导航“新首页/新作品/新联系”、默认标题“新简介默认/新系列默认”、隐藏编号；第一次设 optional，随后依次核 off、required。正文 V1/V2、显式 services.title V1/V2、产品 SKU-V1/V2、联系人/题目 q1/q2分别维护。

| 场景 | 实际展示配置 | 显式标题 / 正文 / SKU | 联系 / 题目 | 持久化与结论 |
| --- | --- | --- | --- | --- |
| 工作台读取配置 C2 | 最新 C2 | #23 时资料仍 V1；#41 保存返回 V2 | 所有者维护当前资料 | 符合工作台即时更新原则 |
| 已保存模板 T | 不保存配置 | 不保存内容副本，仅模块/条目/商品 ID 与数量上限 | 不保存联系/题目副本 | 表仅 `id, merchant_id, name, selection, updated_at` |
| 模板预览，资料 V2、未 refresh | 当前 C2 | V2 / V2 / SKU-V2 | required 时锁定；预览依当前资料 | #46 已自动 V2；没有等待手动 refresh |
| 新发布 C，未 refresh | 读取时当前 C2 | V2 / V2 / SKU-V2 | 联系 V2 / q2；均进入发布 revision | #49–51；选择范围沿 T；配置未冻结，后续账号修改仍可改变 C |
| 旧 A，改配置后不 sync | 已变为 C2 | 仍 V1 / V1 / SKU-V1 | optional 时匿名可得完整联系 V1，q1；off 时题目为空且提交 409 | #26–28、35–37；revision/fingerprint 未变，违反配置快照原则 |
| 旧 A，改资料后不 sync | 当前 C2（已恢复 required） | V1 / V1 / SKU-V1 | 联系 V1 / q1；提交 q2 被拒 | #47–48、54–55；内容冻结有效 |
| “同步到当前名片” refresh | A 仍当前 C2 | A 仍 V1 / V1 / SKU-V1；模板预览 V2 | A 仍联系 V1 / q1 | #58–60；不改已发 revision，符合旧链接保持原则；模板没有可被更新的内容快照 |
| “同步到已发名片” sync | A 仍当前 C2 | A 切为 V2 / V2 / SKU-V2 | 联系 V2 / q2；旧授权不解锁新 revision | #61–68；updated=1，A 改指向 C 的 revision，内容与权限按 revision 切换有效 |

另做配置-only 发布、refresh、sync：#29 仍返回 A 的同 card、同 revision；#30 refresh 不改发布行；#32 sync 返回 `{"updated":0,"revision":"0d951944-a218-400a-a25f-6487d0b1ccb6"}`。配置改变在两个手动动作前已经可见，这两个动作没有能力为配置变化建立独立发布版本。

**默认标题和显式标题不是同一种数据。** 初版 `intro.title=''`、`series.title` 缺省，所以 A 的标题从“关于我们/主打款式”变为“新简介默认/新系列默认”；`services.title='显式模块V1'` 是发布正文的一部分，始终保持 V1，直到 sync 后变为“显式模块V2”。本次直接调用小程序实际 `configFor/moduleTitle/navigationTabs` 对接口响应解析，保留结果在 `effective` 字段；未用模拟标题规则推导。

## PRODUCT-SNAPSHOT-01：已发卡配置未进入发布快照（P1）

类型：已确认缺陷；状态：待用户安排修复，本轮不实施。确认方式：两个独立新库、同一 85 步脚本重放均出现。严重性依据：核心“旧发布只在主动同步后更新”承诺被破坏，且会影响旧卡联系门槛；合法管理员一次账号配置更新可以直接放开历史 required 卡的发布时联系方式。未证明外部匿名用户越过当下服务端策略，故不升为 P0。

最小复现（完整实际 JSON 见请求编号）：

1. 创建 merchant，写 V1 内容、显式 services 标题、联系人电话 `10123456789`、必填题 q1，保存 T 并发布 A（#1–14）。匿名 GET A/contact 返回 `locked:true, maskedPhone:'101****6789'`（#17），匿名取联系 QR 为 401（#20）。
2. 管理员 PATCH `/api/admin/merchants/{id}/config`，输入 `sceneType:'personal'` 和 C2：自定义 tabs/introModules、`showcase.showCode:false`、`contact:{cardStyle:'personal',questionnaireMode:'optional'}`（#22）。不执行 refresh/sync。
3. 匿名 GET A（#26）：revision 仍为原值，uiConfig 已 C2，完整 contact 含 `phone:'10123456789', locked:false`；GET A/contact 同样开放（#27），匿名 GET A/contact/qr 返回 200、68 字节（#28）。正文、显式 title、产品仍 V1，排除了 A 已整体同步的解释。
4. 配置-only 再 publish 返回原 card/revision（#29）；sync updated=0（#32）。数据库原 publication 行含 company/products/locked contact/assets/counts，**没有 uiConfig/sceneType**，配置变化前后 fingerprint 一致。
5. 另设 off（#34），A/contact questions 为空且提交原 q1 得 `409 card_questionnaire_disabled`（#36–37）；恢复 required 后匿名 contact 重新锁定（#38–40）。前后变化均不需要 revision 切换。

预期：工作台读取最新账号配置；已发布 A 继续使用发布时的展示配置/问卷体验及内容，主动 sync 才替换。安全必要限制必须由明确定义的实时策略独立覆盖，所有相关接口使用一致决策。

实际：同一 revision 的展示和联系解锁方式随账号全局配置改变。当前新鲜 GET 的问卷投影与 POST 校验互相一致，但一致地服从账号最新配置，而不是该卡发布配置；现有“同 revision 更新配置”的客户端适配正是在落实这一行为，不能把它当作满足新原则的证据。

准确源码与原因：

| 文件 / 行 | 实际作用 |
| --- | --- |
| [local-cards.mjs:201](D:/AI-Workspace/Projects/服装平台/src/server/local-cards.mjs:201) | `resolvePublication` 仅解析选择范围与内容；返回值在 254 行无 uiConfig/sceneType |
| [local-cards.mjs:349](D:/AI-Workspace/Projects/服装平台/src/server/local-cards.mjs:349) | 350–357 行保存 snapshot；351 行 fingerprint 仅 `[snapshot, privateContact, questions, cardName]` |
| [local-cards.mjs:409](D:/AI-Workspace/Projects/服装平台/src/server/local-cards.mjs:409) | 411 行每次 `getMerchant(merchantId).uiConfig`；413 行把实时配置附加到已发内容 |
| [local-cards.mjs:421](D:/AI-Workspace/Projects/服装平台/src/server/local-cards.mjs:421) | 428 行 publishedLeadContext 再取当前账号 uiConfig，题目/联系人取 revision 表 |
| [local-cards.mjs:333](D:/AI-Workspace/Projects/服装平台/src/server/local-cards.mjs:333) | 334–335 行 required 返回锁定投影；optional/off 返回完整发布联系人 |
| [local-leads.mjs:85](D:/AI-Workspace/Projects/服装平台/src/server/local-leads.mjs:85) | 88 行非 required 直接开放联系；42–48 行 off 隐藏题目 |
| [local-leads.mjs:134](D:/AI-Workspace/Projects/服装平台/src/server/local-leads.mjs:134) | 137–138 行按该上下文的实时 mode 拒绝 off 提交；181–195 行 QR 同样按实时 mode 决策 |
| [index.js:192](D:/AI-Workspace/Projects/服装平台/src/miniprogram/pages/card/index.js:192) | 192–202 行 `applyLiveConfig`，以及 93–95 行同 revision 分支主动更新 UI/联系投影 |
| [ui-config.js:56](D:/AI-Workspace/Projects/服装平台/src/miniprogram/lib/ui-config.js:56) | 57–59 行有效显式 title 优先，空/缺省 title 才回退当前配置 |

最小修复建议（仅方案）：

1. 发布 revision 保存已解析、完整、带 `schemaVersion` 的展示配置（必要时连场景标识）；使其参与 fingerprint。publish/sync 捕获当时配置；普通账号配置保存不改旧 revision。保留当前正文/联系人/题目版本表和选择范围结构。
2. 已发 GET、contact GET/POST、QR 使用统一的“该卡发布配置 + 实时安全限制”解析入口。客户端消费该卡有效投影，避免继续以账号全局配置覆盖旧卡；必要的实时安全变化可通过单独策略版本表达。
3. 不可仅冻结客户端 UI：如果服务端仍用账号 mode，会出现“旧卡仍展示问卷、服务端 off 拒绝提交”或“旧卡呈开放、服务端要求提交”等冲突。也不可只冻结服务端 mode，导致旧 optional 卡绕过后来必要的实时限制。
4. 配置-only publish 应能获得正确的新配置 revision；配置-only sync 应把旧链接切到包含新配置的 revision，不能继续 updated=0。新卡仍按对应 T 的选择范围解析允许发布内容，无需为本缺陷强加模板内容快照。

复审验收建议：C1 发布 A → 只改 C2 时 A 的公开展示保持 C1且 revision 不变；新发 C 可得到 C2；refresh 不改 A；sync 后 A 切 C2并换 revision；有效显式标题优先规则保持。联系三档、旧草稿409、旧授权、跨卡访客、越界媒体及下述实时安全策略一并复查。以上是建议用例，未向产品测试目录添加测试。

## 模板与手动 refresh 的真实边界（观察，不算缺陷）

`card_templates` 只有选择配置，[local-cards.mjs:8](D:/AI-Workspace/Projects/服装平台/src/server/local-cards.mjs:8) 建表、[308](D:/AI-Workspace/Projects/服装平台/src/server/local-cards.mjs:308)保存 `sections/categories` JSON；[273](D:/AI-Workspace/Projects/服装平台/src/server/local-cards.mjs:273)、[326](D:/AI-Workspace/Projects/服装平台/src/server/local-cards.mjs:326)、[362](D:/AI-Workspace/Projects/服装平台/src/server/local-cards.mjs:362)分别在查看、预览、发布时读取当前资料；[338](D:/AI-Workspace/Projects/服装平台/src/server/local-cards.mjs:338) refresh 只重算结果并在 343 行 UPDATE updated_at。没有持久模板内容/联系/题目/配置快照。

#41–44 修改资料后，没有 refresh 或保存模板，#46 预览及 #49 新发布已经 V2；#47 旧 A 仍 V1。#58 refresh 后预览仍 V2、A仍V1，T的选择范围不变。测试固定业务时钟，updated_at 数值前后相同；“仅更新时间 SQL”的结论来自真实源码与表结构，并非声称本次观察到数值增加。

这符合 [PRD:49](D:/AI-Workspace/Projects/服装平台/docs/PRD.md:49)“新转发使用当前可发布内容”、[FR-05.11/12](D:/AI-Workspace/Projects/服装平台/docs/PRD.md:134)及 AC-10。故不把“无模板内容快照”直接定为 P1/P2。**POLICY-02**：如“同步到当前名片”今后要成为模板内容更新的唯一时机，需另确认模板也冻结的范围、保存/新发布行为及兼容方案；不能以修复旧 A 配置冻结为由顺带改变客户同步规则。

## 实时权限与问卷校验结果

| 场景 / 请求 | 实测 | 判断 |
| --- | --- | --- |
| required 空必填 / 正常 q1（#18–19） | 400 / 200，成功后才持久化 grant | 正常 |
| 原资料题目改为 q2、未sync（#48、54–55） | A仍q1；q2答案400、q1答案200；解锁得到联系V1 | 题目/联系快照有效 |
| 同步切revision后带旧revision提交（#64） | 409 `card_revision_changed` | 正常 |
| 旧revision授权访问新联系/QR（#65–66） | 联系仍锁定，QR403 | 正常 |
| 显式读取旧v（#67） | 404 `card_not_found` | 正常 |
| 私人QR走公开media、未选二维码（#21、57） | 404 `media_not_found` | 正常 |
| 其他账号读取T（#73） | 404 `template_not_found` | 正常 |
| A的visitor token拿去读他卡联系（#76） | 401 `card_visitor_required` | 正常 |
| 停用后工作台/旧卡（#78–80） | 工作台403；旧卡200、contact200但required锁定 | 符合既有停用只停工作台兼容规则；新口径待确认 |
| 到期后工作台/旧卡（#83–85） | 工作台403；旧卡200、contact200但required锁定 | 同上；未由此断言匿名已取得锁定联系 |

**POLICY-01**：项目记忆及现有 [local-scene-config.test.mjs:12](D:/AI-Workspace/Projects/服装平台/tests/server/local-scene-config.test.mjs:12)、[284](D:/AI-Workspace/Projects/服装平台/tests/server/local-scene-config.test.mjs:284)明确旧分享继续可读；本轮独立证实该事实。用户新原则“停用/到期及安全控制实时”至少要求工作台及时阻断，此点通过。如果同时要求既有分享立即撤销，则当前实现不满足新增策略。需明确是否封锁卡片、商品/模块详情、公开媒体、联系/QR和已存在grant的全部路径；本轮无权自行扩大停用/到期影响。

问卷实时安全策略还需明确：当老卡 optional、账号后来设 required，是否收紧所有老卡；当老卡 required、账号后来设 optional/off，是否仍保持老卡原门槛；off 表示只停收问卷还是同时允许直接联系。建议把“展示/体验快照”与“可加强限制的安全策略”分开建模，一切放宽通过明确 sync 生效；最终规则由用户确认，不能推定所有 questionnaireMode 变化都是必须即时覆盖的安全措施。

## 无配置旧发布的兼容建议

本次所有实际 publication 都没有 `uiConfig` 字段，已经覆盖当前旧格式读取：无异常且按账号最新配置回退，当前兼容能读，但不满足冻结。`snapshot`、`fingerprint` 和 private revision 里均无法找回历史发布时配置；不能声称迁移可以精确还原。

建议新版本带明确 schema，新发布/主动sync写完整配置。旧revision通过统一兼容层读取，并显式标记 legacy；不在普通GET中重写旧正文、联系人、题目或分享指针。旧配置究竟采用已证实的历史预设、一次性捕获的升级基线，还是继续旧规则到用户主动sync，需说明可知边界并确认。若采用升级时捕获，必须标为“迁移基线”，不是伪称“发布时原配置”；若继续实时回退，必须明确这部分旧卡仍未达到冻结原则。legacy路径也必须叠加同一实时安全限制，不能借无配置字段走开放默认分支。

本轮保留的结论是：内容、显式标题、SKU、联系人、二维码与题目按 revision 冻结，手动 sync 能整体切版，已测范围/授权边界有效；配置快照缺失为唯一确认缺陷。独立修复与最终策略确认留待主控按用户授权安排。
