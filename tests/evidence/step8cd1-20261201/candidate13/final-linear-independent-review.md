# 最终第 13 版候选独立审查

结论：当前冻结版本通过本阶段独立源码/DDL/驱动审查。**准入主控应用第 13 迁移并执行隔离 Native 验证**。本次实证 P2 已修复并独立关闭，当前没有阻断落库验收的 P1/P2。此结论不是最大容量、35s 函数预算、真实锁竞争、CloudRun 或微信验收通过结论。

## 基线、范围和冻结

设计基线为 `.tmp/capacity-redecision.md`，实际 SHA256 `7c694341724f08891acde5dc0e7781dcc4d85bb65f5f4ff2055d0dfc373a94db`。本角色没有参与该轮分析、裁决或实现，未读取 A/B 报告。本次继续原独立审查角色，已有九迁移、十迁移、GC 修复和 timeout probe 报告全部保留。

开始时锁定 278 文件，`runtime-freeze.json` 文件 SHA 为 `6dfc630e6e98e91186f115deff7add6b6e1401d943a9e62410f05174254e74fa`，278/278 匹配；期间主控补 preview，P 修复目录校验器，均已重冻并复审。最终该清单文件 SHA 为 **`33899eb54beeae9835b8748fe86983715c0a1240b0dfd1fa3e0c6c04351656e2`**，278/278 全匹配，证据 `review-linear-manifest.json` / `review-linear-final-manifest.json`。

关键最终 SHA256：

| 文件 | SHA256 |
| --- | --- |
| `20261201120000_card_runtime_linear.sql` | `5e4a75f831b7f7bb24da2e7fb357f2266a6f9875895b8d1556f2b1c76bfcb6a0` |
| `runtime-schema-contract.mjs` | `14e1cc69fa5ffc2191aac2d36e0d702be65cd7f4b9697972879507e8b917e300` |
| 新 `cloudbase-pg-runtime-linear.test.mjs` | `18cc24f559616b326e0dac0850fe0fcc6fe79d934a699c995021a54ffc417877` |
| `cloudbase-pg-capacity.mjs` | `3972815a040e89e5940eaba82a23e1dc54d50e2a335d253815c2a998bc3a0794` |

P 的十文件内容冻结标识为 `7ec7bb029465b95a90ac5d5091679fb15385e1af3365908753771f616dfac534`；其 JSON 文件本身 SHA 为 `72ae0cf441eff9e5fe60eda9a779ac853cd695a8393e2a17259efd9fb92136a7`，两者口径不同。旧 53 测试/7 SQL 共 60 文件，逐项与先前本角色十迁移独立 manifest 比较，全部原字节不变；不只采用开发者的 unchanged 声明。前十份 SQL、GC 已审哈希也保持不变。见 `review-linear-originals-drivers.json`。

仅写 `.tmp/step8cd1-20261201/` 的独立证据；未改正式源码、测试、迁移或原断言，未用 Git、真实 SQLite、云、`.private`、既有服务、桌面、微信或真实发送。

## 本次发现的 P2：目录校验修改输入，已关闭

初冻 `runtime-schema-contract.mjs:127–138` 先 spread 深拷贝，再以 `raw.functions.filter(...)` 覆盖函数数组，导致恢复旧 revision 定义时实际改写原实测对象。独立原库 probe 的同一 raw 第一次 validate=[]，函数定义 SHA 随即变化；同一对象第二次 validate 返回 revision.definition 错误。数据库未改变，但目录原文证据和重复验证语义被破坏。

已反馈主控/P。最终 127–139 行先完整 `structuredClone(raw)`，所有筛选均作用于 base，替换只触及 clone。独立再次运行同一 probe，第一次与第二次均 []，输入 SHA 前后相同，数据库仍不变；新增回归的完整输入 JSON/SHA、重复验证及深冻结输入检查也通过。历史失败保留于 `review-linear-catalog-probe-before-fix.json`，最终结果在 `review-linear-catalog-probe.json`，修复后精准测试 `review-linear-catalog-fixed.tap` 为 2/2 通过。没有以删除严格哈希检查修复此问题。

## SQL、原子性和兼容

实际阅读新 SQL 795 行、调用方、严格 registry/validator 和相关测试。新增 2 public/3 private，五个明确旧签名 overlay；实际目录 **78 public / 109 private / 13 ledger / 21 业务表**。新函数均 INVOKER、首句服务角色检查、固定 search_path、精确 service_role EXECUTE，无 PUBLIC/低角色或 grant option。仅 v3 prepare 与 v2 commit 具函数级 35s；普通 query/helper 不加时。没有 role/global 配置、表列、压缩策略或大包临时持久化变更。

`cards_v3_identity:26–88` 从关系字段编码 products/assets，小模块仍走原空 categories 快照，字符串使用 to_json/array_to_json，固定对象键顺序和原全串 UTF8 SHA。商品先 category/rank cap 后去 QR-only，资产按模块/产品首次使用去重；没有 hash-of-hashes。原 canonical 内容/hash CHECK、inline revision、legacy full-content 比较仍在。`cards_v1_revision:402–417` 只给 legacy 路径增加已有 canonical_fingerprint 索引谓词，保留 active/最早链接/card/revision 优先次序和 v2 完整冲突比较。

`card_cards_v3_prepare:144–177`：先检查输入及所属来源，单条 SELECT 中 STABLE 构造与 data/template version 一起读取；锁外不写大包或 intent。获取原全局 advisory lock 后 fresh_context，再核 scope、有效期限、已有 intent、data/template version 和 sync active 状态，交原 v2 小 intent 状态机处理。重放直接复用首次 intent；重放新的 envelope 不覆盖首次 revision/card。

`card_cards_v2_commit:185–256`：锁外只读构造 canonical/hash/一次解析；写顺序保持 global lock→revision/唯一键→分享指针→committed 小回执。锁后 fresh_context/auth/scope/期限、intent/hash/action 和来源版本重新检查；首次 committed 状态优先于构造中暂存错误，aborted/expired 等封存状态不会迟到写入。OTHERS 暂存普通构造错误，query_canceled 不被其吞下。原多个 share 指针和小回执仍同一事务，晚异常全部回滚。旧 opaque handle/recover/abort/首次结果合同保留。

## 分页、DTO、并发和生命周期

新 query 按 dataset 精确区分 selector/window/version/row。selected/owner 商品每窗最多 128 ID，一次去重/展开；局部 topN 后用原时间 DESC/字节 ID DESC 做全局排序取 N，未直接拼窗，也未在 owner source 提前套 publication cap。公开 products=128、assets=8192 的 ordinal 窗只访问该窗口；每页重核 active/current revision，不能靠固定 revision 绕权限。最终检查连续 ordinal、数量、唯一 ID 与原 DTO。

4MiB 页、8MiB 请求/接收防线、20k 选择和181520资产容量保留。窄模板 detail/summary 直接保持原 DTO，不为 save/refresh/get/list/prepare 回读完整商品正文。实际原 Node 等价结果见下节。

`linear-runtime-query.mjs:33–55` 一个逻辑读取共用队列、50s 截止、AbortController；默认并发2、最大4，所有 dataset/window 共用该队列。失败会拒绝 pending/清空队列并取消在途信号，不返回部分数据；外层信号与 budget signal 由 bus:155–159 合并，不能覆盖请求取消；safe-read 重试/backoff 继续沿用同一 signal，写仍不重试。已取消后不派发新写。close 跟踪仍由既有 bus/core 收口，默认不 claim 的通知及停止 claim/等待已接收发送的退出逻辑保留。

`production-runtime.mjs:65–94` 显式构造 Linear facade，readiness 严格13/78，并在管理员配置前拒绝旧/不足状态；新 descriptor 明确拼接两项，无 RPC 失败后回退。validator 精确接纳13账，包括两 probe 历史；只在新 overlay 定义/配置/ACL 已验证后，向原基线 validator 提供原 revision 定义。未知版本、重载、额外函数、配置/ACL漂移继续拒绝。九/十 fixture 与原十版本导出保留；production harness 默认13，但原选项可明确构造旧夹具。

## 本角色实际验证

1. 初冻新 linear + production factory 全部 **21/21 通过**，0 skip/cancel/fail，耗时 33,863.0535ms，见 `review-linear-targeted.tap`。覆盖六 scene/mode、原 Node canonical/窄 DTO、1000满字段/10520资产完整 commit/public、首次回执、新会话/重建、legacy优先/v2冲突、sync无活跃/损坏来源、晚回滚、锁后来源/owner/封存门禁、错版/撤销/取消、单队列和工厂拒启。是实际运行结果，不以函数存在当覆盖。
2. 最终 P2 修复后精准目录/不变性回归 **2/2 通过**，0 skip/fail，耗时 5,572.0616ms；另用独立 probe 再次验证同一 raw 两次 [] 且输入不变。未重复整套测试伪增覆盖数。
3. 自编独立合成 probe：260 商品，三分类含未分类、三种选择顺序 × null/1/2/MAX_SAFE_INTEGER cap，共12场景；交错同时间、共享媒体、QR-only 先 cap 后去除、缺失选择、ASCII/控制字符/引号/反斜线/astral/U+2028/U+2029。每场景取旧 v1 full-source 读取交原 Node snapshot/identity/detail oracle，与新关系 canonical 逐字节相等，窄 detail/最终 list 深相等；每次实际 prepare→commit→原 CHECK 落盘，canonical_text/fingerprint 逐值一致，完整 public products/assets 相等。另 actual anon/authenticated × 两新 RPC 四次 SQL 调用均42501拒绝。见 `review-linear-equivalence-probe.mjs/.json`；这不是最大容量证明。
4. 哈希与旧字节核对见 manifest；本轮没有启动完整旧全量测试，主控待 Native 关键阶段后另行进行，不能把上述目标测试写成全量通过。

## 授权云验收驱动与清理审查

仅审源码，未执行以下驱动或读取其私密配置：

| ignored 驱动 | SHA256 |
| --- | --- |
| `final-live-driver.mjs` | `cdeb0569bb85e0e79f71919842366bbe29297630fe1a3b7dbde8451d0c86e365` |
| `run-cloud-acceptance.mjs` | `99c734ef5a4fe69f88ab9a21e11a7e34d0c60803699e3d213fa35a344453a576` |
| `prepare-final-seed.mjs` | `aab22f058fcc6bb9abeb3da8f6ae20bd1b8c3278d4cb702e0bf2bd57932accc0` |

云 fixture 189 行只把 actor/environment 传给主控 callback，未放入 m/report/日志；report 保留受控错误和数字度量，不保存原 API reply、token/key/env。新 prepare 的 operationId 仍由原 wrappedFetch 捕获；容量数据按已记录 merchantId 清理，真实微型 Storage 上传按精确 objectKeys、key hash/fence requestIds 先记录后发送。原固定 GC checkpoint 时间窗口和全部 merchant 依赖清理保留，最终 cleanup.sql 仍需主控管理通道实际执行/回读。

`verifyCapacity` 保留20000有效满字段商品、每商品30标签/9独立媒体及181520资产，不缩样；补 get/list/preview，save/refresh/selected/prepare/commit/public 等逐阶段 finally 保存失败耗时并要求<55s。Node RSS 明确为客户端 lifetime，不冒称 PostgreSQL/单阶段峰值。

主控 driver 在正式 server 的真正 HTTP 响应上流式统计完整 JSON bytes/SHA，并与同一完整 store DTO 的 JSON 字节相比。复审建议已落实：29–31 行以绝对55s AbortSignal 限制整个收取，完成结果先 persist 再断言，request error 保存受控失败/耗时。不会只在 EOF 之后才检查时长。

HTTP 关闭共享 bundle 后，oracle 使用新的官方只读 transport 和原 Node snapshotFromSource/publicationIdentity/publicationFingerprint，读取固定来源版本窗口生成预期 fp/bytes；主控再只读 DB 对账。48–53 行不再只凭 ready 标记宣称匹配，而逐值核 revision/fingerprint/canonicalBytes，保存 databaseActual 后才写 matched。environment 仍只在内存 callback 中使用，未落控制文件。

Seed driver 只生成管理通道26个有精确 namespace/merchant归属 guard 的批次：19媒体、terms、4×5000产品、profile、ANALYZE；合计保持原181520/20000。没有新增业务 RPC 或大包缓存。部分批次失败也可按既有 merchant manifest 精确清理。统计分析作用于隔离验收目标的既有表；此脚本不进入生产。

## 后续 Native 门槛

本阶段准入不越过裁决 G2–G5。主控仍须实测1000接线、原20k/181520完整事务和读回、55s含最终大JSON序列化/传输、普通约8s预算下的无关 owner 写，以及同 intent/双发布/abort/到期/sync晚失败的真实多连接锁竞争。pg_locks只读采样可辅助定位，不能单独替代并发写成功/结果语义证据；原CHECK/TOAST仍在全局锁内。

已观察的12s长短探针对照支持有限 hoist 这一输入事实，并不证明本候选35s或最大行持锁成本已通过。目标商品/模块详情、legacy/v2复用及最终精确表/对象/账本清场也应保留真实证据。任何 Native 预算失败继续记为未通过，不用中样、PGlite、提高所有写预算、缩容量或宽化目录校验替代。

截至本报告初稿，未读取或宣称第13 Native结果。该阶段结论为：**源码/DDL/测试驱动准入通过，允许主控执行第13候选验收；最大容量与整体交付仍验收中。**

## 后续 Native 状态补记

主控随后报告第13 Native 核心六组通过，但最大 save 写入后的 owner_template_detail HTTP503，完整投影只读 EXPLAIN 为9273.343ms，超普通读取预算。最大容量仍未通过；前述准入保留为该冻结版本的历史源码审查结论，不能解释为该容量已完成。具体独立定位和第14候选待审状态见 projection-independent-diagnosis.md。本角色未访问真云或读取 .private。
