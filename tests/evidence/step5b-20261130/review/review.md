# 第5B独立复审

**结论：当前候选代码复审通过，可进入独立实测。已确认问题均修复复验，当前无阻断问题。** 本结论仅针对原任务三项修复及其直接影响，不代表正式库迁移、原生/真机、真实微信、部署或全项目上线验收通过。

- 任务：第5B业务缺陷修复与配置快照机制完善。
- 角色：独立复审者；未参与A/B分析、独立裁决或正式实现。依据已确认任务和裁决自行读取源码、调用方及新旧测试，不沿用开发者自检结论。
- 已读：工作空间/项目 AGENTS、项目索引和记忆、软件开发技能及 reviewer/review-rules/review-result、任务说明、decision、5A质量报告/验收指南/E2E报告、baseline/candidate及implementation定位资料。
- 基准：`feat/miniprogram-scenes`，HEAD `5377924f9763c24d02db00a92715a71c493a90c1` 加第4步已阶段验收差异。[最终哈希核验](candidate-verification.json)确认109份源码完全匹配当前 candidate，较第5B基线仅8份相关源码变化，其余101份未变。候选清单SHA-256：`b5544849178c8e9ba3bd7ab886b6a58c47eef4d8ffcf6c8dbd519c4914762620`。
- 本角色只写本 `review/` 目录，没有修改业务源码、测试期望、真实库、现有服务或用户电脑界面。

## 源码与需求核对

实际读取全部8份变更源码：`local-cards.mjs`、`local-merchant-store.mjs`、`local-leads.mjs`、`local-lead-routes.mjs`、mini `card/contact.js`、`card/index.js`、`card/index.wxml`、`catalog/product.js`。同时核查配置Schema、公开/owner路由、store事务及账号策略、内容读取、前台配置解析/问卷/媒体、模板三个操作调用方及相关旧测试。

| 范围 | 核查结果 |
| --- | --- |
| A–E 配置冻结 | publication保存 `sceneType` 和四组完整解析的公开 `uiConfig`；公开projection及联系上下文均取snapshot。账号切场景、tabs、默认模块标题、编号或mode不再改变旧revision。工作台和owner预览仍实时。未把账号权限、有效期、私有配置等merchant对象字段复制到快照。 |
| F–G 指纹与版本复用 | canonical递归排序对象键、保留数组顺序/JSON类型，identity仍为snapshot/contact/questions/cardName；新键使用 `v2:SHA256`。配置-only改变可形成revision，语义相等键序变化不造版本。旧键不重算，同模板legacy按完整载荷回认，优先最早active链接；冲突键载荷不一致明确失败，不改键掩盖。 |
| H–J 三个操作 | publish读取当前资料和配置；refresh仅更新模板时间，DB原selection/不可用选项/限额保持，publication及旧链接不改；sync仅切目标模板active卡，cfg-only正确计数且重复同版为0。模板/商户所有权、inactive门禁及原URL/token边界保持。 |
| K 旧数据回填 | 在store对外返回前，以事务补齐全部旧publication的cfg；已有合法叶值优先，缺项使用迁移时有效配置，未重新解析当前正文。原ID/指纹/链接/正文/私有revision保留；重复启动和普通GET零publication写入。损坏JSON、snapshot或私有identity结构现在明确拒绝并回滚，不返回半初始化store。 |
| M–N 联系与授权 | GET contact和QR的可选 `v` 先验当前active revision；POST先验body.revision，再执行off/visitor/答案规则。required/optional/off与同revision公开配置一致；联系JSON维持revision/questions/contact三键；grant仍按card+revision约束，无v保留旧调用兼容性。旧v不能取已被替换的旧私有版本。 |
| L 前台换版 | 联系GET、QR带版本；GET/POST结果、QR和详情迟到通过card/epoch/revision或视图/媒体实例门禁隔离。换版经同卡公开projection协调，不使用owner接口；GET/POST/自动QR链共享一轮恢复预算，连续更新后停止并显示重试。草稿保留兼容题型、删除失效题目/选项和变类型答案，重新提示确认，不自动POST。 |
| O 生命周期 | 账号停用/到期继续阻断owner，旧公开分享按历史契约可读；card.active仍为所有公开读取、联系/QR/提交的统一门禁。未引入public撤销新规则。 |
| P 标题 | owner单项查看/草稿预览优先trim后的当前内容名称，访客先用列表名称、有效详情返回后优先详情名称，缺名中性/按可靠场景兜底。整卡仍模板名优先，fallback为“预览名片”；返回和分享路径未改。 |

原实时mode旧测试已按本轮明确新规则替换为“未sync全投影不变、显式sync换版、旧grant失效”的更严格断言；原私有数据、幂等、跨卡、过期、媒体及身份边界覆盖保留。没有发现通过删除断言、占位数据或假接口掩盖任务结果。新增迁移校验仅做读取和拒绝，不把坏历史内容归一化成当前资料。

## 本角色确认的问题及复验

| 问题 | 影响和优先级 | 文件/复现证据 | 复审条件与当前状态 |
| --- | --- | --- | --- |
| QR 409反复自动刷新 | P2，连续sync时GET内部虽有次数限制，自动QR又开启新刷新，整次操作可无限循环。 | `card/contact.js` 的applyContactResult→loadContactQr→refreshContact链；[初次探针](qr-retry-results.json)单次操作自动6次QR/5次projection/11次联系，靠测试guard截停。 | 已增加整次GET/POST/自动QR共用预算。[复验](qr-retry-results-after.json)为2次QR/1次projection/2次联系，page仍live、loading落下、出现“名片更新频繁，请重试。”；正式回归也独立通过。**关闭**。 |
| 无效旧snapshot形状被写入cfg后继续服务 | P2，`[]`、`{}`、JSON字符串等不可信publication原先被当成已迁移，公开读取才TypeError；与失败回滚要求不符。 | `local-cards.mjs:205`附近启动cfg事务；[初次探针](malformed-legacy-results.json)三种输入均startupAccepted=true、snapshotChanged=true。 | 事务内新增原snapshot及私有identity结构校验，失败抛 `invalid_card_snapshot`。[复验](malformed-legacy-results-after.json)三种均拒绝启动且snapshot不变；正式5种损坏/批次回滚子用例也独立通过。**关闭**。 |
| 旧gallery图片失败写入新卡错误 | P3，旧revision图片请求迟到失败会给新revision加媒体错误，无授权/内容泄露。 | `card/index.js:381`的changeCompanyItemMedia catch；[初次Page探针](page-boundaries-results.json)第4项。 | catch补齐媒体实例一致门禁。[复验](page-boundaries-results-after.json)第4项及正式回归均通过。**关闭**。 |

全部修复由主控实施。本角色未参与正式实现；复验针对更新后的源码执行。初次红灯文件保留，未被新结果覆盖。

## 实际执行与证据

- 最终候选纯store/UI配置回归：**20项通过，0失败**，见 [store-independent-final.log](store-independent-final.log)。覆盖配置冻结/新发/sync/legacy等价、partial、写失败/损坏批次回滚、三mode/旧grant、停用到期。
- 最终候选纯Page回归：**6项通过，0失败**，见 [page-independent-final.log](page-independent-final.log)。仅筛选无网络用例，覆盖草稿兼容、有限重试、QR版本、旧POST及gallery迟到。
- 自有隔离store边界探针6项观察通过，见 [store-boundaries-results.json](store-boundaries-results.json)：字段白名单、disabled/expired旧卡回填、重复启动/GET零写、不可用selection保留、legacy优选链接和v2载荷冲突拒绝。
- 自有三mode版本探针全部通过，见 [contact-version-results.json](contact-version-results.json)：不同token形态下旧v均先409、当前版本规则一致、off拒提及三键联系JSON。
- 自有Page探针最终5项观察通过，见 [page-boundaries-results-after.json](page-boundaries-results-after.json)：迟到GET/QR/详情/gallery和单项名称优先；恢复预算与损坏legacy探针分别见上表。
- 已读取主控最终候选全量 [full-developer-final.log](../full-developer-final.log)：**140项、139通过、0失败、1可选PostgreSQL跳过**。较早 `full-developer.log` 的132项原记录保留；本角色不把主控的成功全量冒称为自己独立执行。
- 已读取主控官方离线编译结果：14 WXML、15 WXSS及24 JS检查成功，最终contact/index JS哈希与编译证据一致。本角色未重跑官方编译，不将离线编译称作原生运行。

本角色尝试的独立全量因随机本机端口 `EACCES` 受限；解除沙箱运行也被自动审批拒绝，原因为无法确认全量测试不会触及现有服务。未绕过或重复提权，保留原失败日志；详情见 [environment-limits.md](environment-limits.md)。这些环境失败不计作代码回归失败，也不能以纯Page/store成功替代独立HTTP验证。

## 限制与交接

未知历史cfg只能固化迁移时有效值，不能还原未保存的发布当时配置；完整旧私有修订缺失的既有兼容回填也没有获得额外历史恢复能力。正式库未读取或迁移，真实数据规模、异常分布及备份恢复仍需正式迁移前另验。

本角色未操作真实数据库/现有服务/微信/GUI/外发/部署，未验证原生、真机、真实微信身份/转发、通知、可选PostgreSQL或正式运行入口。保持RL-02、RL-05等历史未闭环事项，不将其扩大为本次任务或误报已修复。

本轮已确认代码问题全部关闭；剩余工作为独立实测、主控文档交接。若后续业务源码改变，应更新候选哈希，并对实际变化补充复审。
