# preview20 开发者实施与自检

日期：2026-12-01。范围：第20候选的 Node-only preview、共享读取预算和身份 proxy 防御性补全。独立裁决输入为 `large-read-decision20.md`（已实读）。本报告不是独立审查、独立测试、Native 最大容量或生产上线结论。

## 实施

- `createLinearRuntimeQuery({bus,timeoutMs,concurrency,compactPreview=false})` 新增显式开关，默认保留旧编排。主控负责在20正式工厂传入 `compactPreview:true`。
- `query.withReadScope(fn)` 复用原 `work()`、同一 AsyncLocalStorage state、一个期限/队列。可信内部回调只拿到冻结的 `{signal,check,schedule}`，不能更改预算。入口与返回前检查期限，嵌套 work 不重置计时。
- `page()` 调用公共开发新增的 `isPublicReadCompatibleLinearPage`；没有修改冻结19 registry。
- compact 仅限 `mode==='preview'`。第一次 await 前用既有 `copyBusinessJson` 深复制并冻结标准草稿；首末 `owner_manifest` 均使用同一完整私有草稿和首 owner version，保留原完整 SQL 校验。首返回 name/sections 另与捕获草稿核对。
- preview 不再调用 owner_groups/group_products。按捕获草稿原顺序复制分组、limit 和全部 ID。profile 两个数据集发送合法空草稿；categories 发送只含原 categoryId/limit、空 productIds 的合法草稿，保留 SQL 分类顺序和不存在分类过滤。
- products 继续同 dataVersion、每组全部候选、128 ID 窗口与 `limit=null`，不提前按 display limit 缩源。content_terms 的 tags 读同 contentVersion，按所有实际 source.products.tagIds 并集过滤并保留 SQL 原顺序；不增加 tags 总量业务限制或缓存。
- preview adapter 在同一 scope 内先用 `copyBusinessJson(body)` 安全捕获原始输入，再 normalize、ownerInput、snapshotFromSource 和 publicProjection。同步 CPU 无法被 timer 抢占，返回前检查能拒绝超时成功结果，不宣称硬实时期限。
- identity proxy 接收第三 requestOptions，合并其中 signal 与 HTTP scope signal 后转发。经主控复核，runtime bus 本来直连原 client，逻辑信号没有经过此身份 proxy；本次没有改变 client 拓扑、epoch 处理或关闭归属。该改动是接口防御性补全，不能宣称修复了已发生的 whole 信号吞失。当前身份调用方不提供第三 budget 参数，未为造测试改变运行链。

## 新专项自检

命令：`node --test --test-concurrency=1 tests/server/cloudbase-pg-preview20.test.mjs`

P2补修后最终源版本结果：17/17 通过；原始日志为 `preview20-selftest.log`。

- 一个新的内存小型 SQL 数据库：132 个原候选、多个分类、未分类/空组/不存在分类、归档/错分类/跨商户/缺商品、500 个无关标签、中文同名跨商户标签、ASCII 与中文数据库排序、QR-only、display limit=1 仍保留全部源候选。
- merchant/personal × required/optional/off 六组合，完整新旧 ownerInput 和最终公开投影深等；全部字段比较，不只比较首末 ID 或数量。
- 明确断言首末完整草稿规范字节相等、末次首版 owner version；中间 groups/group_products/tags 旧数据集调用为零；profile/category 的合法紧凑 selector；terms/products 的同 contentVersion；128 ID 与 source 非 display-limit 截断。
- 首验后外部修改原草稿不污染；同 owner 不同草稿与不同 owner 并发不串源。ownerInput 标准草稿与正式 preview adapter 原始 body 两层均检查；adapter 顶层/嵌套 getter、foreign prototype、unsafe number 六负例全部零访问器执行、零 RPC。SQL 对重复分类、非法 limit/ID、超20k 继续拒绝。
- profile/terms/products 三阶段分别注入 dataVersion、停用、到期和撤销会话，共12组合整体拒绝；未选中的 profile 媒体和展示 limit 外商品媒体仍验证。
- 当前冻结内容契约要求至少一张 media，原始无媒体商品属于非法脏数据；新旧两路均受控拒绝。无公开媒体的合法 QR-only 商品仍留在完整源与标签集合中，不放宽旧 validator。
- 独立缩短 scope 的安全捕获/normalize/最终同步投影超时成功拒绝；normalize 预算样本为合法20k ID纯 Node 输入，不访问大容量 SQL。嵌套 scope 共享同 signal/期限与并发2。
- core 的真实 client → fetch 注入链测试 fetch 卡住、body 卡住、safe-read backoff、迟到 response、外层取消和预取消；验证实际 fetch signal、reader.cancel、无新尝试、在途归零。身份 proxy 测现有 HTTP signal 与共享 client 仅关闭一次。

## 旧行为有限回归

| 原命令/范围 | 结果 |
| --- | --- |
| runtime-linear 原文件，name-pattern=`linear (shared deadline\|one queue\|invalidation\|protocol validator)` | 4/4 通过 |
| production-bus 原完整文件 | 2/2 通过 |
| business-runtime 原完整文件 | 7/8 在默认沙箱通过；唯一 HTTP case 因 connect EACCES 127.0.0.1:11507 失败 |
| business-runtime 原 HTTP case，name-pattern=`isolated HTTP bridge`，同原文件 require_escalated | 自动审阅允许，1/1 通过；未改旧测试或期望 |

有限旧回归最终14/14通过。没有运行包含1000满字段样本的整个 linear 文件，没有 full suite、云工具、`.private`、真实 SQLite、现有服务、Git 写、Computer Use/CUA、桌面或浏览器窗口控制。旧19七冻结文件另按原 freeze 核对，结果见新 `preview20-developer-freeze.json`。

## 独立审查 P2 及补修

独立 reviewer 的 `review20-preview-capture-before-fix.json` 证明旧 adapter 在 normalize 前未捕获原始 body：name getter 执行4次、ownerInput进入1次。开发者新增正式 adapter 负例后，在修复前实跑得到同一 `4 !== 0` 失败，原日志保存在 `preview20-entry-capture-before-fix.log`。这是实际遗漏，审查前只覆盖 ownerInput 的标准草稿不足以证明 adapter 入口安全。

最小正式差异是在原共享 scope 内先 `copyBusinessJson(body)` 再 normalize；保留 ownerInput 自身的标准草稿捕获，不改变 SQL、冻结19或 runtime client 拓扑。旧的原始 getter 计时样本已替换为合法20k ID的纯 Node 输入，访问器改为明确拒绝用例。

审查前 freeze/report/完整专项日志分别保存为 `preview20-developer-freeze.pre-review.json`、`preview20-developer-report.pre-review.md`、`preview20-selftest.pre-review.log`，原4文件摘要为 `8236e0c409e7e0affeceef5d3b11f8f54eac5003e60af5a4924f66d7ed9ce8f2`。新17项在补修后整体重跑；14项有限旧回归保留前轮实测结果。新4文件 freeze 用于 reviewer 复审，旧失败证据没有覆盖或删除。

## 交接与待验

主控整合 production-runtime、factory 与20目录。公共开发负责20 SQL、registry、whole reader、schema overlay 与独立20 DB harness。独立审查/独立测试应在主控冻结候选上执行；正式 Native 最大 preview、selected20k、完整 source/oracle、50秒投影、55秒 HTTP EOF 和 RSS 均由主控另验。本次小SQL/注入 transport 通过不能替代这些门禁。
