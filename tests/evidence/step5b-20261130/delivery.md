# 第5步B交付记录

日期：2026-11-30。**本轮修复、独立复审及隔离实测完成，当前无本轮阻断问题。** 范围限配置快照、访客联系换版及单项标题三项修复。分支 `feat/miniprogram-scenes`，HEAD `5377924` 加原第4步已验收差异及本轮未提交变更；候选以 [candidate.json](candidate.json) 的完整源码哈希为准，不能仅用HEAD重建。第5A不通过的结论与原证据保留；不代表正式上线或真实微信验收完成。

## 1. 文件清单

本轮相对 [开工基线](baseline.json) 修改8份正式源码，其余101份非忽略源码相同：

| 文件 | 本轮变化 |
| --- | --- |
| [local-cards.mjs](../../../src/server/local-cards.mjs) | 完整配置发布快照、canonical指纹、legacy补齐和回认、公开/联系配置共源 |
| [local-leads.mjs](../../../src/server/local-leads.mjs) | 联系/QR可选版本校验，提交先核对版本 |
| [local-lead-routes.mjs](../../../src/server/local-lead-routes.mjs) | contact/QR GET传入`v` |
| [local-merchant-store.mjs](../../../src/server/local-merchant-store.mjs) | 启动补齐失败关闭数据库，拒绝半初始化 |
| [card/index.js](../../../src/miniprogram/pages/card/index.js) | 已发布版配置不接受同版实时替换，统一换版、访客详情名称 |
| [card/contact.js](../../../src/miniprogram/pages/card/contact.js) | 联系/QR固定版本，兼容草稿、迟到响应隔离、整次操作共用一次自动恢复预算 |
| [catalog/product.js](../../../src/miniprogram/pages/catalog/product.js) | 单项详情/草稿预览名称优先，中性空名兜底 |
| [card/index.wxml](../../../src/miniprogram/pages/card/index.wxml) | 整卡仅缺省标题改为“预览名片”，模板名优先 |

新增正式回归：`tests/server/card-config-snapshots.test.mjs`、`tests/miniprogram/card-version-consistency.test.mjs`。修改既有回归：`tests/server/local-scene-config.test.mjs`、`tests/miniprogram/scene-flows.test.mjs`、`tests/miniprogram/ui-config.test.mjs`。原“后台配置立即改旧卡”的断言依据本轮新规则替换为更严格的未同步冻结、显式sync、旧grant失效；没有删除测试或放宽权限/幂等/媒体断言。

质量交接更新 `docs/quality-review.md`、`docs/项目记忆.md`、`docs/里程碑.md`；本目录新增任务、双分析、裁决、实现/复审/测试、编译和画面证据。Web、账号鉴权、AppID、真实库、私有配置、云端SQL及原有启动服务未改。

## 2. 快照存储及流转

无新表或列。`card_publications.snapshot`原JSON追加公开字段：

```js
{
  company, products, contact: { maskedPhone, locked: true }, assets,
  productCount, moduleCount,
  sceneType: 'merchant' | 'personal',
  uiConfig: {
    tabs: { company, products, contact },
    introModules: { intro, services, series, cases, qualifications },
    showcase: { showCode, codeLabel, codePlaceholder, searchPlaceholder },
    contact: { cardStyle, questionnaireMode }
  }
}
```

`uiConfig`是现有白名单解析器的完整有效值，含默认值，不是稀疏覆盖；已有完整快照直接读存值，后续调整预设默认文案不影响它。管理员权限、enabled/expireAt、会话、账号绑定和通知私有设置不进入公开快照。原私有联系人、QR、题目及模板内部名称仍在`card_contact_revisions`，不是一并拷到公共快照；optional/off按发布版规则允许公开的联系方式仍由原投影方法提供。

后台保存账号配置 → 工作台/profile及owner模板编辑/预览实时读取 → 转发或主动sync时按模板原选择范围构造完整发布版本 → 公开主页、产品/媒体及联系操作依有效revision读取。后台未sync的变化不单独改变旧卡的UI或服务端问卷规则。模板仍是选择配置，不新增模板正文冻结。

## 3. 版本指纹与链接关系

载荷是`[完整snapshot, privateContact, questions, cardName]`。递归排序对象键，保持数组顺序及JSON类型，序列化后SHA-256，新存储键为`v2:<digest>`。因此仅scene/uiConfig变化也形成不同版本；字段顺序不同或显式默认/省略覆盖得到的有效值相同不造新版本。正文、私有联系、题目、显式title、SKU和内部卡名仍参与判定。

先按模板+新键查找并核对完整canonical载荷，避免损坏键误复用；没有新键时同模板回认legacy等价载荷，稳定优先已有active链接、最早created_at/card及revision ID。只有无等价版本才插入新revision。旧fingerprint不重算，等价旧行不删除、不并ID、不改历史外键；兼容线性扫描只在publish/sync，不在公开读取。

| 操作/触发 | 修复后的实际行为 |
| --- | --- |
| 修改后台配置，不同步 | 工作台/owner预览最新；每条旧链接仍原revision及原配置/内容 |
| 转发，内容和配置都未变 | 复用同模板等价revision及该版已有active链接 |
| 转发，仅配置或内容变了 | 找/建相应新revision，取得该版链接；旧链接不换版 |
| 同步到当前名片 refresh | 重读模板当前范围、更新时间；ID/名称/选项/限额不变，不写publication或旧链接 |
| 同步到已发名片 sync | 找/建当前完整revision，只切该模板active链接；原token/URL不变，配置-only计数有效；重复同版updated=0 |
| 其他商户/模板或inactive卡 | 不进入本次同步范围；原数据及记录保留 |

恢复场景默认只改账号配置，不删正文/显式title/SKU/联系方式，不自动改旧卡。主动sync时按照原规则同步当前所选内容与配置，不强行用默认标题覆盖显式title。

## 4. 历史兼容与限制

store启动且对外服务前，在事务中检查所有发布版。完整合法scene/config不重写；已有可信配置叶值优先，缺项固化迁移时该账号的当前有效展示配置。未保存的原始历史配置无法追溯，**兼容落值不等于还原发布原值**。不重新构建正文、图片、产品、联系人或题目，不为兼容另建revision，不因公开GET创建版本。

保留旧唯一键解决同模板两条仅JSON键序不同的legacy版本发生等价碰撞的问题。重启/重复GET均不再更新已完整固化的配置。故障注入测试使第二条UPDATE失败，整个配置批次回滚；修复故障后能重新启动，外键检查正常。既有“缺私有修订时从当前联系资料回填”的历史机制未扩展；这类资料原始历史同样无法恢复，正式迁移需盘点并单独记录。

以上全部只在合成临时SQLite验证；真实库从未读取或迁移。若真实库存在损坏历史行，新版会拒绝启动，必须先在副本识别并按清单处理后重试，不会猜测重建正文。大型legacy历史的首次补齐及同模板回认扫描成本尚未以真实规模测量。

## 5. 联系/问卷版本一致性

- `GET /api/cards/:card/contact?v=:revision`和`GET /api/cards/:card/contact/qr?v=:revision`：先校验当前active版，旧v返回409 `card_revision_changed`，不返回新版私有资料或QR。省略v继续兼容旧调用。联系JSON保留`revision/questions/contact`原结构。
- `POST /api/cards/:card/contact`：先核对body.revision，再按该发布版required/optional/off及原题目验证、持久化、发grant；off同版返回409 `card_questionnaire_disabled`。旧提交不被静默写入新版。
- required仅同card+revision+visitor的有效grant能解锁；optional可直接联系且可留言；off直接联系、空题目且不提交。旧grant不迁移，新版QR即便是开放模式也校验v。原线索、问卷答案和通知记录不改。
- 前台响应版次不同、GET/POST/QR发生409时，清旧解锁/QR/待提交键，读**同卡公开投影**后再读相同revision联系；不访问工作台接口。保留同ID且类型兼容的草稿，过滤删题/变类型/失效选项，新必填留空；有表单则提示确认，不自动POST，新版off关闭表单。
- GET、POST恢复和自动QR下载共享同一轮预算；再次同步则停止自动重读、显示“名片更新频繁，请重试。”。原生用户点击重试才开始下一轮。迟到GET/POST/QR必须通过card+epoch+revision检查才能应用。
- 无服务器推送时，完全无操作的停留页面不能瞬时知道sync；在切联系、刷新、提交、QR读取或onShow发现换版。已经披露/缓存到设备的旧信息无法事后收回，本轮保证新的私有网络请求不跨版拼接或沿旧授权解锁新版。
- shared card.active与现有访问范围校验不变。账号停用/到期仍阻断owner及通知，旧公开分享按明确历史契约继续，不新增撤销政策。

## 6. 前后行为对照

| 场景 | 修复前 | 修复后 |
| --- | --- | --- |
| 后台修改场景/导航/编号/问卷，未sync | 旧卡立即变化，revision不变 | 旧卡配置及规则冻结 |
| 配置-only再次转发/sync | 可能复用旧版、错误updated=0 | 正确识别版本变化及目标链接数 |
| 前台off旧页遇到required新联系 | 旧UI无问卷入口，可陷死路 | 换到同版UI并显示必需入口 |
| 旧版本联系/QR请求 | 可能返回新版本资料给旧页 | 显式旧v拒绝，客户端协调后重试 |
| 连续sync发生在QR前 | 初版修复可能连续自动刷新 | 复审发现后修复，整个操作仅一轮恢复 |
| 单项展示查看 | “预览名片” | 当前内容名称优先，空名中性“内容详情” |
| 真正整卡预览 | 模板名或“名片预览” | 模板名或“预览名片” |

## 7. 验证与独立角色

- 双独立分析A/B → 新独立裁决 → 主控实现 → 独立复审 → 独立测试。角色原件、版本和结果保留在本目录。
- 主控最终全量：[140项，139通过、0失败、1可选PG/PGlite跳过](full-developer-final.log)。新增28个计数用例，原测试保留。不是只跑本轮测试。
- [独立复审通过](review/review.md)：实读8份变更及调用方，20项store+6项纯Page、自有边界探针复验通过，无阻断；109源码匹配候选。首次QR循环、损坏legacy及gallery迟到错误原件和修复后结果分别保留。
- [独立实测通过](independent-test/report.md)：6文件39项全通过，A–P矩阵通过；运行守卫记录440次HTTP仅访问15次自建port0服务，28个临时库目录/端口均清理，无越界/真实外发。该角色没有独立跑全部140项，准确区分主控与独立清单。
- 官方离线编译由主控和独立测试角色分别运行：14 WXML、15 WXSS、24 JS均通过，见`compile-results.json`及独立目录副本。
- 8张320/390宽标题检查为当前WCC节点与WXSS的**合成网页映射，非微信原生截图**；见`visual-results.json`及`*-web-map.png`。标题名称、空名和长文本省略、整卡区别均检查；没有控制现有浏览器/IDE。
- 8张映射由独立测试角色重跑并逐张查看，0运行异常/0横向溢出；自建无头Chrome退出、新profile删除。未作原生结论。
- 复审的一次全量回环运行被自动审批拒绝（无法确认隔离边界），没有绕过或计作业务回归结果；独立测试随后自行核查具体6文件并加端口守卫，其窄范围运行获准且39项实际通过。此前EACCES环境日志保留。

## 8. 尚未验证/不在本轮范围

真实微信登录、原生模拟器、真机、真实转发收件及真实通知未验，不使用网页映射替代。可选PostgreSQL/PGlite环境未提供；未改云端运行适配。历史RL-02手机/正式API入口和RL-05分享失败fallback仍待单独处理；本轮未新增商业功能或承诺可上线。未连接现有微信、未读取真实私有配置、未更改真实数据库、未重启既有服务、未部署/合并/推送。

## 9. 正式迁移与回滚方案（仅说明，尚未执行）

1. 另行获准正式发布后，确定真实部署入口/SQLite路径与历史cfg来源；若正式目标改为云数据库，先完成对应适配，不能直接把本地SQLite验证当云迁移验证。
2. 在副本盘点publication、private修订及外键；导出每revision原snapshot/fingerprint/链接映射与缺项清单，记录哪些字段来自可靠历史、哪些为兼容落值。配置先确定再固化，不臆造历史。
3. 维护窗口停止写入，做可恢复的一致性SQLite备份（含所需日志或使用SQLite备份API），备份代码及部署配置。先在副本启动新代码，核验内容/联系/题目/ID/链接不变、配置补齐、外键正常、重复启动零写及A–P抽样。
4. 经批准启用新版时，现有`openLocalMerchantStore()`自动在对外服务前完成一事务cfg补齐；没有ALTER TABLE或另外必须执行的SQL。出错整批回滚并拒绝启动，不用部分迁移状态服务。
5. 放量前失败且没有新业务写入：保持停写，恢复批准的前版代码/一致性备份，再核对链接与历史记录。当前HEAD未包含第4步全部已验收未提交成果，**不得用git reset/checkout HEAD替代精确版本备份**；正式发布前需保存准确候选和前版可恢复产物。仅退旧代码会恢复“UI实时变化”缺陷，不能称快照规则仍成立。
6. 已有新版本/新线索后禁止直接覆盖整库。优先前向修复；确需回滚须停写，依迁移清单定向恢复，并保全之后新增的revision/分享/线索/授权/通知，再独立验一致性。旧fingerprint和ID本轮均保留，便于追溯，不能以去重为由删旧行。

## 10. 本地验收接续

沿用[第5A隔离验收工具和指南](../step5a-20261130/本地真实验收指南.md)，用新名字（如`step5b-merchant`/`step5b-personal`）prepare当前源码副本及新测试库，勿复用先前复制的旧包或真实库。导入**副本根目录**，保持原工程两个AppID不变；启动只用副本库/独立端口。查看工作台最新、旧卡未同步、refresh、新发、sync以及问卷换版差异。实际微信登录/扫码/转发由用户另行进行，不是本轮执行记录；手机/正式域名入口仍需单独准备。本轮到此停止，不进入UI优化或部署。
