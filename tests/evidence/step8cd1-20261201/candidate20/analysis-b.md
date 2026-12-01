# 大快照公共读取：独立分析 B

日期：2026-12-01。角色：L3 独立分析 B。只读正式源码、既有脱敏事实及官方 PostgreSQL 17 文档；没有读取 A 的分析或输出。本文是方案，不是实施或 Native 验收结论。

## 建议与裁决边界

**首选先给精简整包只读 RPC 一个有边界的真实网关验证机会；验证完整 200MB+ 成功响应、正式工厂 50 秒与 RSS 后才准入。失败 fallback 是 JSONPath 小片加宽公共窗口；可重建缓存第三顺位。**

选择依据：既有 Native 完整 `snapshot || card/revision` 转文本约 3.093 秒，至少证明原 JSONB 可以在单次计算中生成完整公开数据的主体；旧 v1 在 8 秒取消没有测试到完整响应，不能宣判网关大小失败。分页虽然更易控制单次内存，但 4 MiB 限额使整份内容依然至少需要数十次 RPC；现有双并发 6.8 秒对单发 3.5 秒不支持“并发二必然耗时减半”的推断。严格固定的 12/50/55 秒下，先减少重复解压、提取和传输往返，比直接引入派生存储更小。

这不是认定 whole 已可用：网关响应体、网关 SQL 取消边界、Node RSS 和同步解析/复制耗时全部未知。若 whole 需要购买更大内存、放宽时间或改变完整 DTO 才成功，判该候选失败，不能把成本或产品边界变更当成技术修复。

## 已核查事实

- 正式 `createProductionCardExtension.readPublishedCard` → `query.publicView('card',...)` → `createLinearRuntimeQuery`。manifest 后两个数据集并行排队，全局默认并发二，共用一次 50 秒逻辑预算和外部取消信号。
- `linear-runtime-registry.mjs` 同一个 `LINEAR_PRODUCT_WINDOW=128` 用于 owner、selected 和 public 商品；public assets 为 8192。`isLinearPage` 限 16384 行、4 MiB，RPC descriptor 接收上限为 8 MiB。8 MiB 是本地传输配置，未证明是网关限制。
- 14 的 `runtime_v2_rows` 公有分支先 `SELECT p.snapshot->'products'/'assets' INTO arr`，每页重做整数组提取，再对 arr 的索引生成行；19 没有覆盖此 helper。当前 v2 公有 manifest 仍先取完整 snapshot 变量，再取 company/contact/ui/counts，product 单项仍遍历整个 products 数组。
- 19 的 owner visibility token 逻辑及其独立审测保持既定基线；公共读取优化不得扩大成 owner 列表或 token 重构。
- 既有 `public-read18.json` 50 秒内记录 21 次 RPC，其中 2 次在途取消，尚未完成大整卡。`public-direct18.json` 旧 v1 返回 HTTP 500 / DATABASE_57014，8324ms、133 字节错误体；这不是一次 213MB 成功响应测试。
- 旧 `card_cards_v1_public_view` 经 `cards_v1_current` 先包一次完整 snapshot 加私有上下文，再取 snapshot、覆盖 contact、追加 card/revision、再包 kind/value，有可去除的大对象构造。旧 descriptor 自身允许 256 MiB，不能归类为 8 MiB 接收失败。
- 本分析没有执行云工具、访问 `.private`、真实 SQLite、现有服务、Git 写操作或大 WASM。仅新增本文及同名前缀 Node 诊断文件。

## 轻量实验与限度

命令：`node .tmp/step8cd1-20261201/public-read-analysis-b-probe.mjs`。只使用当前 DTO validator 与 Node 字节算术；单行按 PostgreSQL 常见 JSONB 文本分隔空格计数，未构建完整 213MB 对象。源码哈希及完整输出在 `public-read-analysis-b-probe.json`。最后一轮本进程峰值 RSS 约 60.5MB，不代表正式完整读取 RSS。

合法中文满字段样本的商品行约 8811B，资产行约 246B。该样本两大数组解析大小的算术估算约 215.25MB，不冒充现有 Native 夹具的精确字节数。

| 公有商品窗口 | 公有资产窗口 | 商品页估算 | 资产页估算 | 数据 RPC 合计 |
| --- | --- | --- | --- | --- |
| 128 | 8192 | 157 | 23 | 180 |
| 512 | 16384 | 79 | 12 | 91 |
| 1024 | 16384 | 59 | 12 | 71 |
| 2048 | 16384 | 49 | 12 | 61 |
| 4096 | 16384 | 44 | 12 | 56 |
| 16384 | 16384 | 43 | 12 | 55 |

512 并不等于每页一定 512 行：该样本约 475 行就到 4 MiB，窗口末尾还要再发一次。更大窗口收益逐渐变小。表不包含 manifest、section、SQL 解压/构帧、重试或 Node 处理。

另以可接受的 `U+0001` 自由文字构造六字节转义样本（不是 PostgreSQL 禁止的 U+0000）。当前公开商品 DTO validator 接受，行约 16231B，4 MiB 约容 258 行；2048/4096/16384 窗口均约需 79 商品页，加 12 资产页为 91。该样本两数组估算约 363.65MB。它说明“放宽窗口即可完整通过固定预算”没有通用证明，也说明 256MiB 旧整包接收上限不足以覆盖所有当前合法文字组合；新整包单独采用 384MiB 有现实依据，仍须测精确边界。

实验也确认当前 validator 拒绝公有 count=512；不能只改 SQL 或只改查询端常量。游标最重要的映射是：after 为已返回的一基 ordinal k，下一次零基数组索引是 k，而非 k+1。

## 首选：精简整包只读 RPC

建议新增具名 RPC，例如 `card_cards_v4_public_read(p_context jsonb,p_args jsonb)`，仅整卡；不重新接入旧 v1，不改旧迁移。旧产品和模块详情继续既有 query 路径，后续可在相同公有优化迁移里做必要的 JSONPath 单项提取，但不可借机改详情 DTO。

1. 参数只需 card 与可空 version，严格 shape 和文本类型。先 `assert_service_role` 与 context 校验。直接通过 `(merchant_id,template_id,revision_id)` 三元归属 join 查 active shared_card 与 publication，不经 `cards_v1_current`，不 SELECT 全部 publication 行、canonical_text、questions、cardName 或对象存储引用。
2. 一条 STABLE 读取中生成现有完整公开 DTO：所有 company/section items、products、assets、sceneType、uiConfig、counts、card、revision 都保留。required 模式仍仅 locked contact；optional/off 仅将该 revision 的 private contact 覆盖公开 contact，包含原 maskedPhone/locked=false。不能回读当前 merchant contact 或问卷配置。
3. 只覆盖 contact/card/revision 一次，避免多次 `snapshot || ...` 大复制。保持既有精确 `card_not_found/card_inactive`（含 version 不匹配），不把它改为联系方式的 409。最外层可复用 `{kind:'card',value}` 及旧完整 validator，避免新 DTO。
4. SECURITY INVOKER/STABLE，固定 search_path，`statement_timeout=12s`；ACL 仅 service_role。新增函数不写业务表、不获取发布写锁、不修改 snapshot/canonical/fingerprint 或两条 CHECK。
5. 新 descriptor 单独 `maxResponseBytes=384*1024*1024`，不调高全部 RPC。内容字节限额以解码后实际流量累计生效；明确超限、缺/错误 Content-Length、截断 JSON、错误 UTF8 都受控失败。SQL 若增加完整 text 长度检查，必须将额外文本生成和返回序列化计入真实 12 秒；不要以 `pg_column_size` 代替传输字节。
6. 仍通过 business bus 的受信 actor 与 currentSignal；将新名加入 runtime compact allowlist、正式 client/bus descriptor。整卡调用放在与当前 `work()` 等价的共享 50 秒 scope 中，使用它的 signal；直接调用 `bus.read()` 只受 55 秒单 RPC 预算是不够的。解析、descriptor validator、bus copy 后再次按 performance.now 检查 50 秒。
7. 生产应用 HTTP 55 秒保持。当前解析、validator、`copyBusinessJson` 以及最终 `JSON.stringify` 是同步 CPU，timer 无法抢占；50/55 秒属于软期限。不得只观测 abort 定时器而宣称硬时限或 RSS 已过。

## Whole 必须通过的独立门禁

- **Native 网关传输门禁**：对准确合成大 revision，用新增精简 RPC 真正读到 HTTP 200 与 EOF，实际解码响应 >200MB，最大 384MiB 有界；记录 headers/首块/EOF 时间、解码字节、transport SHA、是否 gzip、取消原因。仅 EXPLAIN、SQL length、header 或前几 MB 都不算。先用流式 hash 避免诊断器本身额外保留数份大数据；内容完整性留下一门禁验证。
- **正式工厂门禁**：新鲜隔离进程用真实 production factory、真实 client/bus/descriptor，不绕过 readiness；完整 `readPublishedCard` <50 秒、生产 HTTP 完整 body <55 秒。核对 20000 商品、181520 assets、全部模块/顺序、随机及首尾商品、标签/媒体字段、唯一性、原 revision/旧 URL 与完整 DTO/指纹对照。
- **RSS 门禁**：同时记录峰值 rss、heapUsed、external/arrayBuffers、process maxRSS，区分数据库与 Node；先一请求，再至少两个有界并发完整读。流式 hash 低 RSS 不能替代正式 client 结果。当前 client 会保留 chunks、concat buffer、decoded text、parsed DTO，bus 再深复制，HTTP 再 stringify；384MiB 是响应封顶，不是进程内存封顶。不得无证声称峰值小于 512MiB/1GiB。若超过已有可用内存和余量，whole 失败，不自行升级付费配置。
- **取消门禁**：预取消、body 中途慢读、50 秒、HTTP 断连、迟到响应、RPC 安全重试都共用剩余预算；取消后无新 RPC、reader 被取消、请求归零。不得在 whole 失败后于同一次已经耗尽预算的请求里再偷偷跑完整分页。
- **权限/错误门禁**：错 Key/非 service_role 不可读；active=false 拒绝；归属不一致拒绝；错误 v 拒绝；merchant disabled/expired 的旧 active 分享仍按历史契约读；公开对象没有 private_snapshot、questions、canonical、sourceMediaId、bucket/objectKey。

## Whole 失败后的 fallback：JSONPath 小片和独立公有窗口

第一版建议 public product window=2048、public asset window=16384；owner/selected=128 不动。2048 已有 Native 路径基准，4096 尚无，不直接用 16384 商品大片规避往返。保持 SQL 帧 4MiB、16384 行、两条 CHECK、20k/181520 上限、global concurrency=2 与 12/50/55 秒。

- helper 先从原 `p.snapshot` 直接 `jsonb_path_query_array` 提取所需范围的小数组，再仅展开这个小数组；禁止先 `snapshot->'products' INTO arr` 或 materialize 巨数组再 LIMIT。不要对原 snapshot 逐行调用 JSONPath。一次小数组只在该 RPC 存活。
- `firstIndex=max(window.start, afterOrdinal or 0)`；`lastIndex=min(window.start+count-1, total-1)`；小数组 `WITH ORDINALITY` 的 row ordinal=`firstIndex+localOrdinal`。after 始终是最后**实际放进帧**的全局 ordinal，不是已 FETCH 的 lookahead、不采用窗口终点。字节溢出时下一次必须重取溢出的那行。
- strict JSONPath 对空数组/越界会报错，不能把 `start to start+count-1` 无条件套用。应保留原空/尾/耗尽行为，先用受控 scalar/`.size()` 查询取得总数并 clamp，空范围直接空游标。`.size()` 与 slice 的额外读取是否重复解压要 Native 测；不把它当作零成本。避免 silent=true 掩盖损坏 snapshot。
- 建议先保持“提取完整剩余 2048 窗口”的简单语义。若进一步固定只取 512 小片而逻辑窗口为 2048/16384，必须有显式 more/lookahead sentinel：小片结束不等于整个窗口 done。未经此处理会漏行。若从 SQL 返回 null 哨兵，需要 v2 query 明确消耗且不外泄，补 typed/after 反例；不要让其成为隐式协议。
- 公有 manifest 可随后在同一范围内直接提取 scalar 和 company 小值、assets.size()，不在 PL/pgSQL 变量中复制完整 snapshot；保留 frozen ui/contact 规则。它目前约4.112秒是实际成本，但先逐项 Native 证明额外优化收益，避免一次扩散全部owner分支。
- 完整 Native 真实 RPC（含 framing/toast/网络）必须重新测。中文样本约61数据RPC；扣掉manifest/section后，平均每个数据RPC的串行等效预算仅约0.7秒。既有2048提取714ms不等于完整RPC714ms，更不能直接除以二。若真实吞吐下加权下界已接近/超过50秒，及时判失败，不继续无界加并发、窗口或时限。

## 可重建技术缓存：仅在两条直接路径均有实证失败时

不能改为分表商品主权威、重算旧 publication、关闭两条 CHECK 或让 cache 成为第二个真实来源。21业务表与 publication JSONB/canonical 继续唯一权威。

最小边界可以是私有对象存储中的 revision/fingerprint/version 键，保存已验证的小段公开 snapshot 与最后原子发布的 manifest；不含 card token、private contact/questions、内部对象引用。每次仍从 PG 核对 active card/current revision/三元归属，然后覆盖本次 card/revision，并按冻结问卷模式处理 contact。不能让持有旧 cache URL 绕开 active 校验，不把桶改公开。

缓存段可独立校验 digest/row count/ordinal，缺失或损坏必须能从权威重建，清理不影响业务历史。若改用独立技术 schema/table，须单独定义 catalog/RLS/资源生命周期并裁决，不可借“技术表”名义绕过21表不变量，更不能偷占现有业务表存任务。

关键失败点是冷读：第一次生成213MB派生结果也要时间；只验证 warm hit 不成立。发布后异步预热不得延长已经40秒的 commit，也不能让旧冷链接等用户刷新。若冷 miss 不能在现有50/55秒完成重建或既有直接路径，则缓存没有满足原读取契约，应进入独立规划/产品确认，不能直接作为已修复交付。

## 迁移、类型与目录范围

| 位置 | 必需变化 |
| --- | --- |
| `cloudbase/migrations/20261201153000_card_public_read.sql`（示意，实际选未占用新版本） | 全新前向迁移；whole 候选新增只读 RPC，同时更新 readiness 的精确账本/函数数/GUC/ACL；fallback 才覆盖公有行 helper 和 v2 公有窗口/manifest。历史19及17/18文件不重写。 |
| 新 `src/server/storage/cloudbase-pg/public-read-schema-contract.mjs` | 记录新函数签名、完整定义哈希、ACL/GUC、迁移账本；新 overlay 精确核验后在 clone 上恢复19定义再交旧 validator。禁止忽略未知函数或删除旧准确校验。 |
| `runtime-schema-contract.mjs`、`production-runtime.mjs` | 新迁移常量与 overlay 入口，正式factory要求最新精确目录。whole 增一个public RPC时计数相应为79，private helper无新增则保持111；不可硬宣所有分支78。 |
| 新 `public-read-registry.mjs`（whole） | 新 descriptor 384MiB、完整 DTO 旧 validator；旧 v1 256MiB、runtime page8/4MiB不统一放大。 |
| `business-bus.mjs`、`linear-runtime-query.mjs`、`production-card-adapter.mjs` | 只接整卡新读RPC及共享50s信号/终验。public产品/模块详情、owner19和发布流程不改。 |
| `linear-runtime-registry.mjs`（fallback才需要） | 将 public window 常量与 owner/selected128拆开；SQL、selector/window validator、query ordinalJobs 三处同步；frame caps保持。19能力不重定义。 |
| `tests/support/cloudbase-pg-runtime-harness.mjs` | 新增版本开关，仅新fixture串最新migration，不改历史19fixture定义与期望。禁止为跑容量反复加载大WASM。 |
| 新 `tests/server/cloudbase-pg-runtime-public-read.test.mjs` 与 Native证据 | 独立覆盖whole或分页的新行为、漂移/ACL/目录反例、保持旧DTO与contract。Native与正式工厂门禁各自独立记录。 |

变更冻结为新的候选；19 migration、19 schema-contract 和原19专项测试仍保持原始资产。共享 query/registry 的新版本变动必须附19回归，不能将原19 freeze 哈希改写为新候选以冒充原版本未变。

## 安全、旧链接、问卷 contact 与 RSS 影响

- 两条路径都只从对应 publication 取 frozen 展示/UI/contact规则，保存/refresh 不更新旧分享，只有原 sync 才换旧 card 的 revision；不增 merchant enabled/expiry 的公开撤销策略。
- 公开 card active 与当前v检查不可缓存掉。分页任意页换版/撤销要失败，不能拼接旧 manifest 与新 arrays；whole 至少在单条 STABLE 读中保持一致。不额外声称响应发出前的并发撤销能追溯取消已经开始的请求，须保持既有事务读语义。
- 联系GET/POST/QR与持久化后grant保持原路径。required公开整卡仍不解锁；optional/off公开联系来自revision；旧v的联系/提交409规则不套到公开整卡404。新RPC不调用通知和问卷提交，不生成grant，不发送WeCom。
- whole 的集中大缓冲是主要 RSS 风险；分页的分帧只减少临时RPC缓冲，最终仍返回完整大DTO并在HTTP stringify，不代表总RSS常数或小程序真实可处理213MB。原生/真机交付不在本次微实验结论内。

## 测试与回滚门禁

1. 轻量 SQL/内核以0、1、窗口-1/窗口/窗口+1、末窗、after等于终点、空数组、UTF8/转义、4MiB前后一行、恰16384及lookahead为边界。核对不重、不漏、done/after一致、所有帧≤4MiB。
2. 旧新版完整 DTO 等价：三个问卷模式、merchant/personal、显式模块标题、排序、30标签/9媒体、私有QR排除、旧token/v、停用/过期历史契约、active=false、sync期间换版、contact POST/GET/QR。owner128与19同dataVersion的模板新增/删除/active计数变化回归仍过。
3. 新目录验证重复且输入纯；注入未知函数、定义/GUC/ACL/ledger漂移必须拒绝；21业务表、canonical CHECK/hash CHECK、旧迁移和全部历史freeze资产核对。不要把总数一致当定义一致。
4. Native完整正式链路必须由主控执行；本文Node样本或现有单条EXPLAIN没有替代效力。保留生产factory默认SQLite、未付费/未开CloudRun/不pushmerge/不重启边界。
5. 回滚应用时恢复原读路由和descriptor，新只读RPC/前向迁移可保留但ready版本需配套；数据库定义若回退需新前向迁移，不能删除历史账本或覆盖19脚本。缓存如曾引入只能清理准确派生前缀，绝不清理业务媒体/旧revision。

## 官方依据

PostgreSQL 17 文档说明 JSONPath 的数组范围含两端、零基索引，支持变量与 last；`jsonb_path_query_array` 将结果收成数组，strict 对结构/越界报错。这支持小片提取与边界设计，不证明本环境成本或网关容量。[JSONPath 类型与数组访问](https://www.postgresql.org/docs/17/datatype-json.html#DATATYPE-JSONPATH)、[JSON 函数与 strict/lax](https://www.postgresql.org/docs/17/functions-json.html#FUNCTIONS-SQLJSON-PATH)。

## 交付状态

完成独立源码分析和纯Node轻量诊断；生产代码/SQL未实施，Native整包、分页新RPC、完整DTO/RSS/50秒门禁均未通过或宣称通过。最终路线由独立裁决结合 A/B 证据选择。

## 附录：owner preview 重复草稿传输与验证

本附录依据主控补发的 Native19 事实、`final-live/owner-capacity19.json` 以及独立源码读取形成；没有阅读 A。已按主控转交的更新规则执行：不启用 ComputerUse/CUA、界面、已有浏览器或桌面接管。仍只新增本分析与自己的轻量诊断文件，不实施正式源或 SQL。

### owner 新事实与根因边界

- Native19 正式工厂 listTemplates 15.511秒、200、2项，作为19独立通过事实保留，不将本修复扩大为模板列表 token 改动。
- preview 50.103秒受控失败；前8次 owner metadata RPC 包含完整约2.6MB draft。manifest 6.396秒；groups/group_products 双并发约10.36/11.15秒；profile items/assets/categories/tags 约6.28～7.35秒；group_products第二页10.257秒。进入128-ID owner_products 后每次约0.256～0.828秒；不能据8个样本推断157窗必定能过总时限。
- 主控新增 Native `cards_v1_template(fullDraft,true)` EXPLAIN 2318.448ms，527shared hits/0reads、temp read/write各734块。19代码对每个 owner preview 数据集都完整调用此函数。因此重复SQL校验成本已获证实；网络上传、网关解析、Node复制仍可能叠加，不再写成单纯网络慢，也不把2.318秒当成整个RPC耗时或精确可节约秒数。
- `owner_groups` 与 `owner_group_products` 的输出只是传入 draft.categories 的原顺序字段/ID，并不查询真实产品有效性；`owner_profile_items/assets` 只依赖merchant profile和媒体；`owner_categories` 依赖选中的 categoryId集合，不依赖productIds；`owner_tags` 则会再次通过完整选择 join 所有候选产品，不能用空productIds代替而保留该数据集。

### owner 首选：无状态的小请求路径，先保持首末完整验证

**20候选优先只优化 `mode='preview'` 的 ownerInput 编排：固定不可变原草稿，保留首末两次完整 owner_manifest；中间不再回下载原分组/20k IDs；profile/category请求发送各自最小合法draft；tags通过同dataVersion的content_terms读取后只保留实际source products引用的项。** 这一路径可复用现有只读RPC和类型，不需要额外表、草稿句柄、写锁或21表例外。公有读取仍按正文独立评估，不把owner用例塞进whole公共RPC。

具体步骤：

1. `previewCard` 的现有 `rules.normalizeTemplate(body,{draft:true})` 不变。在 ownerInput 开始、第一次await前对标准化结果做内部深复制并固定，后续首末完整请求、源组装、selected IDs全从同一个快照取；不能保留调用者可变引用。完整首manifest原样接受SQL全量验证，并捕获owner version和root配置。
2. preview 的 `template.categories` 直接复制该不可变草稿的categories（保持草稿原顺序、limit、所有ID，包括当前不存在的category/商品）；省去 `owner_groups` 和全部 `owner_group_products` 请求。其他 get/publish/sync 的模板来源仍使用原数据库版本化读，不根据缓存或上次模板草稿自行复用。
3. `owner_profile_items` 与 `owner_profile_assets` 传标准化最小草稿：空name、五个合法section默认值、categories=[]。当前 helper 的这两个分支完全不读template，因此得到同一profile/媒体源。仍 mode=preview、merchantId不变、templateId=null，且每页带首manifest的原owner version；不改SQL严格校验，也不增加“跳过校验”开关。
4. `owner_categories` 传最小合法category草稿：只保留原categoryId及原limit，各productIds=[]，sections使用合法默认值。继续使用现有SQL的 `cards_v2_categories` 取真实名称、匹配category、C排序及uncategorized在末尾的规则；不要在Node重新实现数据库collation，也不要把不存在分类从原template.categories中删除。
5. 令contentVersion=`{kind:'content',merchantId,dataVersion:first.root.dataVersion}`。在共享work scope中，按这个显式version读取现有 `content_terms` tags（selector为merchantId/operation=terms_list/args.type=tags），不要采用当前版本重新开一轮read。之后按**全部source products**的tagIds并集过滤已按name_key/id排序的terms。原 `owner_tags` 也是全部合法候选产品的标签并集，未提前应用模板limit；因此不能只取最终展示的前N件。过滤保持terms原排序，不改变每件product.tagIds顺序。
6. 读取products沿用现有category顺序、`selected(...,limit=null,contentVersion,'owner_products')`、128IDs窗口、去重及created_at DESC/id C DESC合并。全部候选均检查媒体，包括limit之外的候选；找不到、已归档、错category的ID仍按原SQL过滤，不依草稿假定有效。
7. 最后仍对**同一完整不可变draft**调用原owner_manifest并比对首owner version；保留完整首末SQL模板验证、owner角色/会话/停用/过期检查和真实dataVersion变化fence。前面profile用小draft不会减弱最后的完整检查。原root的profile/contact/questions/scene/uiConfig与最终source结构保持，不以末次读取的可能新值拼接。

### owner 轻量验证与收益限度

独立脚本 `owner-preview-analysis-b-probe.mjs` / `.json` 只做Node纯数据验证与字节算术，没有PGlite/WASM、SQL或网络。使用当前normalizeTemplate和copyBusinessJson，20000个128字符ID、120模块ID的样本结果：

| 项目 | JSON字节数（selector，未计context/headers/压缩） |
| --- | --- |
| 完整草稿selector | 2,636,203 |
| profile最小selector | 300 |
| 单分类最小selector | 471 |
| 旧前8个metadata完整上传 | 21,089,624 |
| 旧含最终fence的9次完整上传 | 23,725,827 |
| 新含首末完整fence及最小metadata请求 | 5,273,557 |
| 减少的请求JSON文本 | 18,452,270 |
| 省去的原group/ID回传行文本 | 3,549,064 |

脚本确认：调用者后续修改不影响固定draft；最小draft仍可按现有规范标准化；本地复用categories与旧group往返重建结果等价；limit=1时仍保留第二件候选标签；过滤保持terms排序。Node normalize样本约34ms、进程峰值RSS约76.25MB均仅为该微实验，不代表Native/preview性能。

收益不应直接换算成“必省18秒/必过50秒”。最大20k真实商品仍需157个128-ID产品RPC，且Node最终需要完整source与publication投影。只凭8窗0.26～0.83秒样本不能宣布通过。应先Native完整preview与selected20k走正式工厂，校验source阶段<50秒、完整HTTP/投影输出<55秒、RSS与取消后在途归零。禁止因此调大owner128、总时限或降低20k。

### owner source等价、版本与过期检查

- `source`保持 merchant/profile/contact/questions/categories/products/tags七项。template.categories保留原选择；source.categories来自真实DB有序匹配集合；products按source.categories顺序逐组排列；source.tags只含全部已读source产品使用的真实标签。
- profile/meta每页owner version，products/terms每页contentVersion，末尾完整owner fence共同覆盖profile、媒体、分类/标签、商品、联系与问卷变化。每次RPC仍调用真实owner校验，最后也再验会话/身份/商户enabled/expiry；不得把第一次授权缓存为余下50秒的无条件通行证。
- 19的owner模板list token及same-dataVersion模板变化回归不动。非preview路径的最终templateVersion fence保持，不将preview templateId=null/version=0的规则推广到get/sync/publish。
- `content_terms`原始读取可能包含大量未选标签，只能在**过滤后**进入source DTO，不能扩大原source.tags。这是本最小路线的明确性能边界：若真实全catalog tags远大于选择，读取全部terms可能抵消收益，需走下一节的有界selected-tags fallback，不能假称所有租户都只有30标签。

### owner fallback：小型source metadata bundle或有界tags，不先引入持久句柄

如果正式Native首末完整请求仍占用过多预算，或全量terms过大，20第二顺位是新增**只读** preview metadata/fence协议：完整draft只在一次首bundle校验，返回小型profile源、contact/questions/merchant、category匹配元信息，不含大商品数组；最后用显式owner fence重新鉴权并核对捕获版本。draft仍为本次调用内部不可变值，其语法无需通过句柄重复存储。该变化必须有新dataset/RPC和严格结果validator，不能让普通owner_manifest的draft=null混入合法预览，更不能删掉最后的真实状态/过期检查。若裁决要求保首末两次完整语法验证，则采用首选并以失败如实记录，不能偷偷把小fence当完整验证。

tags若需避免全catalog扫描，可新增有界selected-tag元信息读取：仅从已获取source products.tagIds去重后分窗取值，按同一contentVersion与owner角色逐窗校验，最终用数据库name_key/C语义排序；现有source DTO不增加tagName字段。理论引用数最多20000×30=600000，不能把所有ID塞进8MiB单请求、用默认localeCompare冒充C排序或人为新增更小业务标签上限。若选新增bundle返回tag元信息，应只计算对应候选集合，不回到完整source products/181520assets一次大聚合。

不优先选择持久临时draft句柄：需要额外的actor/session/merchant绑定、不可变摘要、TTL、重试恢复、并发/过期清理、跨进程可用性与目录治理；占用operation_requests或新表会扩大目前21表与权威边界。Node进程内句柄又不能被PG直接信任，签名凭据还引入协议和密钥生命周期。单次完整source bundle会回到213MB级响应及12秒SQL聚合/RSS问题，不能因上传一次就默认优于小metadata方案。

### owner 新增实施与验收范围

首选只需在20的新 `linear-runtime-query.mjs` preview分支加入不可变输入/按数据集最小selector/复用categories/版本化terms过滤，并新增 `cloudbase-pg-runtime-preview-transport.test.mjs`；沿用现有registry和SQL。如whole公共RPC已经要求新migration/readiness，则目录仍一起进入20候选，但不得顺手重写19迁移或19原断言。fallback需要的新dataset/RPC才同步扩充20 SQL、catalog overlay、typed selector/result和精确readiness计数。

必须验证：新旧完整source及最终snapshot等价、category原顺序与DB排序区别、missing/foreign/archived IDs、重复ID原标准化、uncategorized、多个分类、标签仅在limit之外出现、空草稿、profile全部未选择仍执行原媒体检查、非法大草稿/超20k/重复分类/非法limits/坏ID仍拒绝；在profile/terms/products任意阶段改变dataVersion或撤销会话/到期/停用都拒绝；调用者await间修改原draft不能串改；首末完整manifest请求确实携带同一完整固定草稿；中间group数据集为0且小selector确实不含20k IDs。原owner128/4MiB frame/50s共享队列和19回归全部保留，不修改旧断言来迎合新实现。

本附录的方案与微实验已完成，尚未实施或执行新owner preview Native验证。最终20裁决应分别选定公共读与owner预览路径，并分别保留通过/失败门禁证据。
