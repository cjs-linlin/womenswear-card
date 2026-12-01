# 公共大快照读取独立分析 A

角色：L3 独立分析 A。范围为 8C / 8D-1 大快照公共只读链路；2026-12-01 源码现场。没有阅读分析 B 或其输出，没有访问云端、`.private`、真实 SQLite、现有服务、Git 写操作。正式代码、迁移及公共文档均未修改。

## 结论与实施顺序

**首选：下一独立增量增加一个精简 whole 公共只读 RPC，直接读取权威 `card_publications.snapshot` 并附加安全的公开投影，保留完整现有 DTO，响应上限 384 MiB，SQL 12 秒、逻辑 50 秒、HTTP 55 秒均保持。只在正式 Native 约 213 MB 完整网关响应、正式工厂、端到端 HTTP 和 RSS 门禁全部通过后采用。** 这是方案选择，不是已通过 Native 的结论。

**失败回退：JSONPath 先取小片，再用原 4 MiB / 16,384 项封帧。公有逻辑窗口与 owner 128 独立，建议商品逻辑窗 16,384、每次候选小片最多 512，资产逻辑窗 16,384；保持原公共 revision 与 ordinal / after 协议。** 不建议只改成公有 512 窗口，也不建议把 16,384 个最大商品先整体复制出来。回退方案同样须在 50 / 55 秒内实测通过，不能因其每帧小就直接准入。

可重建技术缓存仅是两种只读方案均有实证失败后的第三选择。本轮没有足够证据证明它必要，不能以此改造 21 个主业务表、迁移快照主权威，或给已接近写预算的 commit 增加同步工作。

建议先完成一个候选方案的本地目录 / 契约及小样，再做 Native SQL 与完整 HTTP 门禁。不要同时往云端试投多个未经冻结的候选，也不要一次请求 whole 失败后重新获得 50 秒预算走分页。

## 已知 Native 事实与边界

本段由主控中性任务提供；A 未另行调用云端复核。

| 事实 | 能支持的结论 | 不能支持的结论 |
| --- | --- | --- |
| `final-live/public-read18.json`：50 秒逻辑读内共 21 个 RPC 记录，其中两个受控取消；manifest 4.112 秒；商品窗常见 3.4–4.0 秒、后续约 6.4–6.8 秒 | 当前链路不满足最大公共读，双并发没有线性加速 | 不是所有窗口总耗时的完成测量，也不是 gateway 大包上限证据 |
| 原快照约 213 MB、20,000 个满字段商品、181,520 个 assets，已持久化 | 当前目标是完整最大 DTO，不可削减商品上限或字段 | 不能以“已写入”替代“已完整读回” |
| Native `array_length(snapshot->products)` 759.362 ms，4,847 hits / 0 reads | 大 JSONB 的解压、提取或复制在热缓存中仍有 CPU 成本 | hits 不等于无大值处理，也不证明任何单一根因占比 |
| 完整 `snapshot || card/revision` 再转 text 长度 3,092.916 ms | whole 的 SQL 组装 / 一次序列化有可行信号，值得优先验证 | 没有覆盖 RPC 全部 guard、contact overlay、SQL 封顶检查、PostgREST 序列化、网关传输、Node 校验与 HTTP 回传 |
| 直接 JSONPath 商品小片转 text：128 / 512 / 2048 行分别 563.441 / 607.162 / 714.134 ms | 避免先提取整份 products 有实际优化信号；扩大候选并非按行数等比增长 | 不是正式分页函数的完成时长，也不是双并发、50 秒整读已过 |
| MATERIALIZED 巨数组加 128 索引诊断仅 context deadline，之后活动读为 0 | 那个诊断未完成、当前没有残留活动读 | 不能给它补造完成耗时，不能把 MATERIALIZED 巨数组当已验证修复 |
| 旧 `card_cards_v1_public_view` HTTP 于 8.324 秒 `DATABASE_57014`；旧 descriptor 上限为 256 MiB | 首先遇到数据库默认 8 秒取消 | 没有证明 8 MiB 或其它 gateway 大包硬限；不是 whole 200 MB 传输失败证明 |

19 owner 列表 token 切片已经独立冻结并准入。A 只阅读了冻结清单作为范围输入，没有扩写其中任何文件或把公共读问题归入 19。新工作须独立增量，1–19 已应用 SQL 原字节保持。

## 源码检查

1. `cloudbase/migrations/20261201120000_card_runtime_linear.sql:627–634` 中 `runtime_v2_rows` 对每个公有商品 / 资产页先 `SELECT p.snapshot->'products' / 'assets' INTO arr`，再在 cursor 中 `arr->g.n`。一次逻辑读取会反复提取同一不可变 revision 的大数组。`WITH ... MATERIALIZED` 只把已经大的结果保存一次，不能消除这个大值的提取与复制。
2. 最新 19 的 `card_runtime_v2_query` 公有 arm 仍读取同一 share / publication，检查 active、请求 revision、跨页 revision 和三元归属；商品查找仍是把整份 products 取到 arr 后逐项索引。此逐项循环不能作为最大商品详情的最终方案。
3. `linear-runtime-registry.mjs` 把 owner、selected 和 public 商品共用 `LINEAR_PRODUCT_WINDOW = 128`；assets 为 8192。`isLinearPage` 另有 4 MiB 与 16,384 项强约束。这三个限制不是同一层：逻辑窗口放宽不等于放宽单帧。
4. `linear-runtime-query.mjs:152–170` 为整个公有 DTO 先读 manifest，再用同一全局队列排所有 section、商品和资产窗，最后 `.flat()`、查重及旧 `public_view` DTO 校验。所有排队、重试、解析、业务 bus 校验与复制，均应纳入同一个 50 秒读预算。当前不能把某个单窗的快作为整读通过。
5. `card-registry.mjs:51–55,78–81,93–94` 已准确表达完整公共 DTO：最多 20,000 商品、181,520 资产，计数相符，asset 不含 `sourceMediaId`。可以复用这个 validator，不需要创造另一套宽松 public 类型。
6. `client.mjs` 的 `readBody` 在 Content-Length 与实际流字节两处按 descriptor 有界，随后连接 Buffer、UTF-8 解码、带 reviver 的 JSON.parse、结果校验。`business-bus.mjs:159–160` 又校验并 `copyBusinessJson(result)`。因此 whole 的额外峰值是真实问题，descriptor 384 MiB 只是字节上限，不能证明内存够用。
7. `production-runtime.mjs` 使用 55 秒 RPC client，正式 public_v1 已从可用 client descriptor 排除；增加 whole 必须显式接入新 descriptor / allowlist，不能经 URL 直连绕过 trusted bus。`production-server.mjs` 请求取消信号覆盖响应完成，55 秒还包含最终 `local-server.mjs` 的 JSON.stringify / response.end。同步 parse / stringify 不能被定时器抢占，必须看实际墙钟和完整 drain。
8. 旧 `cards_v1_current` 会构造带完整 snapshot、contact、questions 等的大对象，再 public_view 取其中 snapshot 并多次拼接。直接复用它不属于“精简 whole”，还会把无需返回的私有字段带进中间大对象。

上述文件均为 `.mjs` 的运行时类型校验，实施不需要引入 TypeScript 或新框架。

## 轻量内核检查

诊断文件：`public-read-a-light.mjs` / `public-read-a-light.json`。使用已有本地 PGlite，空的临时表和合成数据；没有加载项目业务迁移。内核报告 PostgreSQL 18.7，单个合成 snapshot 的 text 3,294,948 字节，2,048 商品与 2,048 资产。执行结束已关闭内核。它只能证明语法、语义和小样趋势，不是 Native 性能替身。

| 实验 | 本地结果 |
| --- | --- |
| `strict $.products[$lo to $hi].id`，lo=7，hi=10 | `[8,9,10,11]`；变量数字区间可用，区间为 0 起始且端点包含 |
| `strict $.assets.size()` | 数字 2048；可取得数量而不把整个 assets 作为结果复制出来 |
| `strict $.products[2047 to last].id` | 仅末项 2048 |
| strict 上界 2050、起点 2048、反向 2 to 1 | 均 SQLSTATE 22033，不能靠 strict 隐式截断或把空区间当空数组 |
| 先整 products 再 cursor / 先 JSONPath 小片再 cursor，128 行 | 后两轮约 4.994 / 2.610 ms、3.714 / 2.329 ms，结果内容字节一致 |
| 同上，512 行 | 后两轮约 7.816 / 5.375 ms、6.120 / 4.924 ms |
| 同上，2048 行 | 后两轮约 18.379 / 16.389 ms、13.060 / 14.400 ms；小切片没有普遍固定倍数优势 |
| whole overlay 转 text | 10.645 ms；不能外推为 Native 213 MB 的耗时 |

第一次诊断因 `jsonb_build_object` 中 `$1` 未显式 cast 导致 42P18，已在诊断内补为 integer 并完整重跑成功。没有修改生产 SQL 或利用失败耗时作性能结论。

官方源码也限制了对 JSONPath 的解读：`jsonb_path_query_array_internal` 先 `PG_GETARG_JSONB_P`，该宏走 `PG_DETOAST_DATUM`；结果才包装为小数组。它减少提取整份子数组和后续循环所携带的大值，**不是从 TOAST 磁盘只随机读几行 JSON 的接口**。这是官方实现推断，不是本轮 Native CPU 分解结果。[PostgreSQL JSONPath 实现](https://github.com/postgres/postgres/blob/REL_17_STABLE/src/backend/utils/adt/jsonpath_exec.c)、[JSONB 宏实现](https://github.com/postgres/postgres/blob/REL_17_STABLE/src/include/utils/jsonb.h)。严格模式的越界行为亦见 [PostgreSQL JSON 函数文档](https://www.postgresql.org/docs/17/functions-json.html)。

## 帧容量检查

诊断文件：`public-read-a-frame-probe.mjs` / `public-read-a-frame-probe.json`。只编码一个与容量夹具字段长度一致的合成满字段商品和资产，按 PostgreSQL JSON text 空格及当前 envelope 计算字节；只做小整数循环，没有大 snapshot、数据库或服务。不同真实值、转义和 envelope 会改变结果，以下不是实际云端快照的精确字节计数。

- 商品值约 8,782 字节；加 ordinal wrapper 后 4 MiB 一帧约 476 商品。
- 20,000 商品在逻辑窗 128 / 512 / 1024 / 2048 / 16,384 下分别需约 157 / 79 / 59 / 49 / 43 帧。
- 181,520 资产在逻辑窗 8192 / 16,384 下分别约 23 / 12 帧。
- 商品逻辑窗 16,384、每次候选小片最多 512，仍约 43 帧；资产 12 帧，再加 manifest / section，约 57 次 RPC。
- 合成 products+assets text 约 215 MB，与本任务体量同数量级，但不是原快照大小证明。

这解释了选择：只把公共商品窗从 128 改为 512，满字段仍被 4 MiB 拆成约两页一个窗口，留下大量小尾帧。57 次方案的 JSONPath 固定处理与网络开销仍可能耗尽 50 秒；不能把 0.607 秒简单除以并发 2，既有 Native 数据已经显示明显争用。whole 把重复处理和 RPC 往返降到一次，有更大的时间余量，所以列为首选；其网关与 RSS 风险则是必须先过的准入门禁。

## 首选 whole 的具体最小切片

### SQL 与迁移边界

新增独立 20 号迁移，最终时间戳由主控分配，例如 `*_card_public_read.sql`，不修改旧 1–19 SQL。建议只增加 `public.card_public_v1_view(p_context jsonb,p_args jsonb) RETURNS jsonb`，无新表、索引、缓存或主业务写入。以一个新 RPC、零新私有 helper 设计，目录预期为 **79 public / 111 private / 21 业务表 / 20 双账**，实际仍须完整严格对账。

函数保持 `SECURITY INVOKER STABLE`、固定 search_path、generic plan、函数局部 `statement_timeout=12s`，第一条 guard 为 `assert_service_role`；PUBLIC / anon / authenticated 全撤权，仅 service_role 可执行。RPC 的参数形状和原 `public_view` 一致，返回仍为 `{kind,value}`。

- 直接检查 active share，并按 `(merchant_id,template_id,revision_id)` 联到 publication；指定 revision 不匹配沿用 card_not_found。
- 读取一份权威 public snapshot 和必要的冻结 private contact；不调用 `cards_v1_current`，不取整个 publication 行，不附带 private_snapshot 或 questions。
- 先构造只含 card / revision / 必要 contact 的小 overlay，再对 snapshot 做一次最终拼接和一次 envelope 构造。避免大对象多次 `||`、减字段或 canonical 规范化。返回前以实际 text 字节有界到 384 MiB；这个封顶检查本身的一次序列化须纳入 12 秒性能实测，不能偷偷省略进验收样本。
- 商品详情用带 vars 的直接 JSONPath 匹配 id，避免 20k 次对大 arr 逐项取值；section 只取相应已冻结模块。`jsonb_path_query_first` 可只返回一个匹配值，但官方实现仍收集匹配序列，不应宣称天然 first-match 提前终止。唯一 id 由既有发布数据契约保障。
- 只改变 runtime_v1_query 的 readiness 元数据 / 严格新增签名配置计数，不修改任何 owner arm。v2 的 owner token、owner 128、public 旧分页函数继续保留，可作为经过验证后的回退基础。

### Node、类型与目录

建议新增 `src/server/storage/cloudbase-pg/public-read-registry.mjs`、`public-read-query.mjs`、`public-read-schema-contract.mjs`；新增 `tests/server/cloudbase-pg-public-read.test.mjs` 及独立 Native 证据。不要把新工作写回 19 的冻结报告或 template-visibility 专属测试。

- 新 RPC descriptor：effect=read、bounded safe-read、`maxResponseBytes = 384 * 1024 * 1024`，复用 `CARD_RPC_DESCRIPTORS` 的 public_view 结构 validator。只是这个新 descriptor 允许大响应；其它 8 MiB client cap、4 MiB 分页 cap、16 KiB 错误 cap 均不扩大。
- `business-bus.mjs` 的 runtime allowlist 加一个具名新入口；仍由 bus 附可信 actor / clock，并传播外层 signal。不可手工从环境拼 URL 规避 bus。
- public query 从进入到返回后检查同一个 50 秒 deadline，合并 HTTP 外层 signal，向 fetch、body reader、retry/backoff 和 bus 传递；返回后检查包含 bus copy 的耗时。复用既有受控错误。不得只在 SQL 调用前计时，也不得 whole 失败后给 fallback 重置计时器。
- `production-runtime.mjs` 在 production / bus descriptors 接入新入口，构造 public reader；可用 `{...linearQuery,publicView:publicReader.publicView}` 保留 owner/content 方法和 linear capability，不重写 owner 调度器。对外 store 的 `readPublishedCard / findPublishedProduct / findPublishedSectionItem`、返回字段和 URL 均不变。
- runtime schema contract 新增精确 overlay：校验新 RPC 的签名、函数体 hash、ACL、volatility、12 秒配置及 readiness 更新，然后在克隆上归一化给旧 19 验证器。必须连续两次验证同一 raw，冻住 raw 也可通过；不得通过“多接受一个未知函数”或删掉严格 hash 检查放行。
- readiness 的 SQL、实际适用的 v1/v2 validators、迁移版本集合和 production factory 必须一起显式认识“精确 20 账 + 79 RPC”。旧版本继续按原精确计数校验（9/10层为76，13–19层为78），不能简单把所有版本的 rpcCount 改 79。
- 测试 harness 添加独立 `includePublicRead` 层；旧19及历史 fixture 不漂移。若实际增加 helper 或改动范围超过上述，要先重新登记实际目录和审查面，不能用本文预计计数掩盖差异。

### RSS 与 wire 条件

现有 `readBody` 会同时经历 chunks、Buffer.concat、解码 text、JSON.parse 结果；bus 还做对象树复制，最后 HTTP 还会 JSON.stringify 完整 DTO。单个 213 MB wire 的峰值可能显著超过 213 MB。没有取得进程内存限额与最大 Node RSS 前，不得把 384 MiB cap 解释为可安全容纳 384 MiB。

本轮 public-read18 的约 122 MB Node peak 只对应读到少数窗口就取消，不能作为完整读的内存证据。57 帧方案也最终持有整个 DTO，仍需 RSS 门禁；它主要减少传输中间整包的峰值，不解决最终产品本身的完整 DTO 大小。不得据此偷偷删字段或降容量。

用独立可销毁 Node 进程测 preflight 后基线、阶段峰值、端点回传峰值和 lifetime maxRSS，记录 heap / external / arrayBuffers。定时采样不能单独捕获同步 parse/stringify 的峰值，需进程 lifetime maximum 配合阶段记录。Node RSS 不等于 PostgreSQL 服务端 RSS；两者分开报告。

## 失败回退：JSONPath 小片与较宽公共窗

当 whole 的真实 gateway 响应被明确拒绝 / 截断，或精简 SQL 无法进入 12 秒，或 RSS 超过实际可用预算时，转独立分页候选；不要根据臆测的 8 MiB gateway 上限提前排除 whole。

最小写入面为新增迁移覆写公有 rows / query arms 与 readiness，加单独 schema overlay，并修改公有窗口常量与校验。不要把 `LINEAR_PRODUCT_WINDOW` 全局改大。新增例如 `PUBLIC_PRODUCT_WINDOW=16384`、`PUBLIC_ASSET_WINDOW=16384`，owner / selected 仍严格 128。

关键实现要求：

1. 对权威 snapshot **直接** JSONPath 取候选小数组，再 `jsonb_array_elements(small_slice) WITH ORDINALITY`。不先 `snapshot->products/assets INTO arr`，也不对完整巨大 arr 做 generate_series 索引。商品候选最多 512，避免每页为了返回 4 MiB 先拷贝约 140 MB 的 16,384 满商品。
2. `first0 = max(window.start, after[0] or 0)`，小片结束最多 `min(first0+512-1, window.start+window.count-1)`；对全局 ordinal，首个是 `first0+1`。after 是“上一条 1 起始 ordinal”，数值恰好等于下次 0 起始索引；不要再加一跳过商品。
3. **区分小候选耗尽与逻辑窗口完成。** 只取到 512 候选但逻辑窗还有内容时，即便没填满 4 MiB，仍须 `done=false, after=[last_emitted_ordinal]`。只有整个请求窗口确已结束才 done=true。4 MiB 满而下条尚未装入时，after 也只能指向最后成功装入的条目，不能指向 cursor 已 fetch 的溢出条目。
4. strict 区间必须先处理 `first0 >= endExclusive` 的空区间和末尾越界。正式客户端 count 根据 manifest 的 total 截断；对直接非法调用必须返回受控错误或保持既有空页语义，不能露出 22033。若为兼容空窗口用 lax 数字 range 截断，必须限定固定 products/assets 路径和发布数据结构，测试 malformed source 不得被当作合法单条商品；不能全局 silent 吞结构错误。不要为取得数组长度再次提取完整巨大数组；需要数量时用冻结 manifest / 标量 productCount / JSONPath size，并实测有无重复 detoast。
5. 保留最终 text 字节复核 ≤4 MiB、items ≤16,384、version/selector/window 精确匹配、每行 ordinal 连续、首末 after、全体唯一 id、总数与 manifest 相符。分页 facade 返回的完整 DTO 仍用旧 validator 校验。
6. 公有 manifest 中 contact、uiConfig、product/asset 总数及 section 小 DTO 仍要真实测量。当前 manifest 4.1 秒虽在 12 秒内，消耗整读预算；仅优化 rows 不等于整个路径已满足。商品末项详情的旧 arr 循环也需要相应 JSONPath 修复。
7. 全局并发仍为 2，队列、重试与外层取消继续使用原 50 秒 scope。禁止各 dataset / 窗口单独重置 50 秒。不要为了某一份最大快照把并发提高到 4 作为未经验证的掩盖。

所有公共函数的版本 guard 必须保留：中途 share 被主动 sync 到新 revision，应拒绝混合结果；撤销后后续读拒绝。无需把 owner 的列表 token 添加到 public 版本里，public revision 已是独立不可变版本。

## 技术缓存的启用条件和代价

只有 whole 完整网关 / RSS 与优化分页整读都出现可归因、可重复的门禁失败，才建议第三方重新裁决缓存。缓存可位于独立技术 schema 或私有对象前缀，按 `(revision,formatVersion,sourceFingerprint)` 保存可删除重建的有界 public parts；不能替代 `snapshot / private_snapshot / canonical_text`、不能拆掉原两 CHECK、不能伪装增加主业务第 22 张表。

- public parts 只含允许公开的数据；private contact / questions 不进缓存，依 share guard 和冻结模式在 manifest/read 时投影。每次读取仍先验证 active share / 当前 revision / 三元归属；不能拿 revision 或 blob URL 绕过撤销。
- 缓存必须有 source hash、format version、总条数、段顺序和完整提交标记。未完整缓存不发布 ready 指针，命中也不能混 revision。缓存丢失可重建，不影响主表事实；损坏不能当空数据成功。
- 发布原子性与冷启动是最大成本。当前首次 commit 40.4 秒，不能随手在 45 秒写预算里再建全部段；历史旧卡也必须有预热或已证明 50 秒内的冷缺失路径，不能让首次旧链接变成无限等待或“先读到一半”。异步 503 等缓存不应被当作原完整可读契约的等价实现。
- 缓存若需要写入 / 后台任务 / 清理协议，必须有独立范围与审测；它不再是本轮最小只读修复。先给出不可绕过的必要性证据，再增加复杂度。

## 安全、旧链接与问卷检查

- 不增加账号 active / expires_at / owner 会话条件限制 public：既有停用 / 到期后已发分享仍可读及留言的契约保持。卡自身 active=false、share/pub 不匹配或请求旧 revision 不匹配仍拒绝。
- 不依据 fingerprint 的 v1/v2/v3 前缀筛 publication，不迁移旧 revision，不为新 reader 改旧 card token / URL / canonical 字节。旧保存、刷新模板不改已发内容；只有主动 sync 更新分享指针。
- 根据**该 publication 冻结的** `snapshot.uiConfig.contact.questionnaireMode` 决定 projection：required 只返回原 locked / maskedPhone；optional/off 才使用冻结 private contact 组成 unlocked 公共 contact。不得读取商户当前 ui_config 或当前联系方式替换历史快照。
- required 不能泄露 name / phone / address / qrMediaId；whole 不能返回 private_snapshot、questions、存储对象引用或真实 objectKey。公共 assets 继续无 sourceMediaId，二维码不因大包路径进入公共媒体白名单。媒体 / QR 授权保持既有独立入口。
- 问卷定义、lead_context、revision 冲突提示、成功持久化后解锁和独立通知投递不因 reader 改变。新 whole 只读不生成 lead / outbox，不发 WeCom。覆盖 required / optional / off 和冻结配置与当前配置不同时的测试。
- 全部新 RPC 仍仅 service_role 可执行，anon/authenticated/public 不能直接读；前端不拿 service key。私有桶依旧 private、Range 路径不改。

## 必须完成的准入与失败门禁

### 独立本地与目录门禁

1. 旧 1–19 SQL SHA、19 owner-list 算法及冻结样本保持；原 21 表定义、两 CHECK、旧错误与 SQLite 默认保持。只列出新增 / 明确覆写函数。
2. 精确 catalog：签名、ACL、security invoker、STABLE、generic plan、函数局部 12 秒，20 双账、无未知对象；连续两次纯校验和 frozen 输入校验，漂移主动拒绝。whole 预计79/111，分页预计78/111，不能混用计数。
3. 三档 contact 与旧链接：card active=false、错误 revision、跨 merchant/template、停用/过期商户、legacy 发布、保存/刷新不动旧快照、主动 sync 前后、一致性及 QR / sourceMediaId 泄露检查。
4. 小 / 中样本用现有 `publicProjection` 与旧 DTO oracle 比全字段；商品详情首 / 末 / 未选中 / 不存在、section 及媒体授权不退化。whole 大 descriptor 的边界用模拟流测 Content-Length 超限、chunked 超限、坏 UTF-8、半包断流、校验慢、外层取消，错误内容保持小且受控。
5. 分页回退另测 4 MiB 前一条 / 恰好边界 / 下一条、16,384 项边界、小候选未到窗口末、after=窗口末空页、最后短窗、首条/末条多字节、重复/跳号、非递增 after，以及 share sync / revoke 时取消排队读。owner128 和 owner token 用既有19测试回归。

### Native SQL 与完整网关门禁

必须由主控在已有授权下做，A 没有做过以下验收：

1. 精确正式函数 EXPLAIN/实际调用包含 guard、contact overlay 和封顶检查，单读 SQL <12 秒。MCP 查询 context deadline 只记录未完成，不推断完成耗时。whole 不能只用 length(snapshot) 或127行小片替代。
2. **真实直接 HTTP 到正式 gateway**，经过新 descriptor、bus、50 秒 logical reader，完整收到约213 MB的20k /181520 DTO并校验，不以 MCP 展示截断、Content-Length 声明、响应头或 EXPLAIN 成功代替。记录实际字节、头部/首字节/末字节时间、完整内容校验、RPC 次数与取消。
3. 正式生产工厂 public reader 完成 <50 秒；正式新隔离 HTTP 服务发送完整响应 <55 秒，客户端 drain / parse 后与 oracle 一致。最大商品列表所有30tags/9media/1000描述、全部 assets唯一且顺序精确，counts 相等，contact模式准确。不要只验首末ID和长度。
4. 独立新 Node 进程记录阶段和生命周期 RSS；超过实际可用预算则 whole 不能准入。无内存规格时明确仍待资源门禁，不捏造“213 MB足够小”。不购买、不开 CloudRun，不用现有服务做该验收。
5. 用缩短的可控预算测 abort：排队、fetch、body reader、重试睡眠都停止；已完成窗口不能被当作成功完整 DTO；没有后台继续跑的活动读。Native 50 秒取消场景另保留证据。
6. 仅在首次完整成功后做少量重复与1/2并发争用抽样，报告完成时长而非只报均值。whole 的 gateway 成功只证明当前配置，不把它扩写为所有运行环境无限响应。

如果新 whole 在第1/2/4项失败，用相同量级、相同预算验证 JSONPath 回退；不要调高SQL/逻辑/HTTP时限，不降20k或181520，不在同一个 HTTP 请求中启动第二个完整预算。两者都失败，记录证据进入缓存裁决；不能把部分可读标完成。

## 回滚与交接

保留旧分页代码和SQL，whole 新增入口不改发布主权威。回退选择必须在请求开始前确定，且工厂严格认识已应用的最新迁移；仅把二进制退回19会因20账/79RPC而拒启，不是有效回滚。若关闭 whole，可用认识20严格目录但将 publicView 指回已验证分页的代码，或通过后续正向补偿迁移恢复函数定义；禁止改写或删除已应用历史。未经分页最大门禁通过，关闭whole只能如实标为仍未解决，不能声称稳定回退可用。

本次仅产生以下 A 独立分析资产：

- `public-read-analysis-a.md`
- `public-read-a-light.mjs` / `public-read-a-light.json`
- `public-read-a-frame-probe.mjs` / `public-read-a-frame-probe.json`

正式实现、云端应用、实际完整200MB网关/RSS/HTTP验收、独立审查与测试均未由A执行。19独立通过不覆盖本公共读方案，原公共最大读失败状态保持，直至以上门禁有真实证据。

## 新增独立检查：owner preview 重复 draft 传输

本节是主控后续独立提出的检查，不归入或改写19列表token切片。浏览器、Computer Use、已有服务及任何云写操作均未启用。

### 新事实与来源边界

主控提供的 Native19 正式读记录：listTemplates 15.511秒200；preview 在50.103秒取消，仅22个RPC；owner_manifest 6.396秒，二并发 owner_groups / owner_group_products 为10.36 / 11.15秒，profile items / assets / categories / tags 各6.3–7.3秒，group products第二页10.26秒。进入 owner_products 后，每个最多128 IDs的小 selector 为0.26–0.83秒。前8个owner数据集请求都携带约2.6MB完整draft，产品窗约16KB。

管理内核对原表同一 max selection 调用 `cards_v1_template(...,true)` 的完整 EXPLAIN 为2,318.448ms，527 shared hits / 0 reads，temp read/write各734块；测试后无活动SQL。该事实证明每次重复模板验证本身有实质成本，**不能只归因为2.6MB网络上传**，也不能把管理内核EXPLAIN当作DataAPI端到端耗时。A没有重新执行此Native测量。

### 推荐：preview 分支内的无新表、无新 RPC 传输优化

**首选不增加技术draft句柄或整份owner源RPC。只在 `createLinearRuntimeQuery.ownerInput` 的 `mode==='preview'` 分支使用不可变draft一次完整首验、必要最小选择器、一次完整末验；利用首验后本地已有的精确categories/productIds，消除两类纯回传RPC。** 当前SQL和数据集已经支持这些合法的紧凑draft，因此owner切片本身可只改Node与测试，不必给20再增加函数或表。

具体顺序：

1. **进入预览时、第一次 await 前**，用 `copyBusinessJson` 一类不会调用accessor的既有JSON复制器捕获完整draft，作为本次读取的私有不可变值。所有后续派生选择器和最终fence都来自这份值；不要依赖调用者之后不修改传入数组。不能在异步过程中复用外部可变对象，也不能把draft挂到跨请求Map或bus全局缓存。原 Node normalize 与首次 SQL `cards_v1_template(fullDraft,true)` 均保留，格式错误、重复分类、非法ID、limit和20k总量验证均不省略。
2. 用完整draft调用原 `owner_manifest`。这一步按原SQL完整验证所有选择，并取得owner授权、merchant dataVersion、根profile、contact、questions、name/sections。可检查返回name/sections与捕获draft一致。不要预先用精简draft替换这次完整首验。
3. **不再为preview调用 `owner_groups` / `owner_group_products`。** 它们的SQL只是从已完整验证的 `p_template.categories` 以原顺序返回categoryId/limit/productId/ordinal，没有额外资料过滤。直接从私有捕获draft重建相同template.categories，保留每组顺序、完整ID与limit。20k场景原group_products有两页；消除的不是业务校验，而是已验证请求内容的往返回传。其他 get/publish/sync 等依赖持久模板的路径不适用这一省回传逻辑，保持原流程。
4. `owner_profile_items` 与 `owner_profile_assets` 继续实际调用，仍返回**完整owner源profile**并执行既有媒体校验；但selector改为合法最小draft，例如空name、标准空sections、categories=[]。源码的这两个rows只依赖merchant/profile，不读取template选择。当前每次SQL仍做owner鉴权和紧凑模板完整合法性验证，再用同一首验owner version pin；没有跨账号或跨dataVersion读。
5. `owner_categories` 的紧凑draft保留所有原categoryId及合法limit，把各组productIds置[]；name/sections可用标准空值。源码 `cards_v2_categories` 仅用categoryId联结商户category terms，再按原C排序并将未分类置末；返回的id/name不依赖productIds或limit。不要在Node重排成draft顺序，也不要把已删除分类强行加回source.categories。直接复用该SQL输出可以精确保留这些细节。
6. 产品读取继续现有 `selected(...,limit=null,...,'owner_products')`，每窗最多128 IDs、原SQL过滤当前merchant / archive / category，原key排序、查重和4MiB封帧全部保持。template每组display limit不用于削减owner source.products；source必须包括展示上限以外的全部有效选择，最后 `snapshotFromSource` 再应用展示上限。
7. **把 `owner_tags` 的大draft请求替换成按相同content版本读取 `content_terms`，`args:{type:'tags'}`。** selector为 `{merchantId,operation:'terms_list',args:{type:'tags'}}`，version使用从首验dataVersion构造的contentVersion，不能调用会重新取新版本的无pin独立store.listTerms。可在其他小数据集期间并行预取terms；产品全部返回后，以全部owner products.tagIds的并集过滤terms，保持SQL返回顺序，不在Node做localeCompare排序。这得到与原 `owner_tags` 相同的选中产品所引用有效标签集合，包含超过展示limit、无公开媒体及只有QR商品的标签；不要只按最终公共snapshot中的商品过滤。
8. 全部数据装配、唯一性、category membership、源DTO校验保持。最后仍用**同一完整原draft**调用 `owner_manifest`、比较**首验owner version**完成最终fence；不得用紧凑draft、未pin的manifest，或跳过最后一次SQL完整验证。所有队列/重试/分页共享原50秒scope，首次与末次不能各有50秒。

数据依赖与完整性依据：`runtime_v1_rows` 的owner_groups只回传分组元信息；group_products只展开原IDs；profile两支只读merchant.profile；owner_categories只按categoryId取term；owner_tags对 `cards_v2_products` 的所有有效选中产品取tag_ids，再join有效terms。新计划的owner_products同样对每组全部IDs且limit=null，`content_v1_product`本身已把tagIds按有效terms与name_key/id顺序投影，所以依全体产品tagIds过滤已pin的terms集合与原SQL等价。最后dataVersion fence继续覆盖资料/分类/标签/商品在中途发生的变更。不存在“用第一次成功授权永久复用后续请求”的机制，各RPC仍独立按当前owner权限验证。

### 轻量计划检查与收益的限度

新增 `public-read-a-preview-plan-probe.mjs` / `.json`，只运行纯Node合成值，不启动内核或服务。2,620,292字节、20,000 IDs、display limit=1的合法draft，经私有复制后外部原数组被故意修改，本地捕获值和重建categories仍精确一致；profile紧凑draft224字节、category紧凑draft275字节。示例过滤确认保持SQL terms顺序并保留展示limit之外、无媒体商品引用的tags。

按当前最大夹具的分页形状，完整流程原本预计发送9次完整draft（首manifest、groups、group_products两页、profile items/assets、categories、tags、末manifest）；新计划只发送首末两次。**原Native19在最终fence之前已经取消，“9次”是原完整计划的推算，不是已完成的Native轨迹。** 这些纯Node检查不等于SQL/全流程等价性已验，更不能推出Native一定快多少秒。

Native2.3秒模板验证与前8次大selector说明，这一优化同时减少重复完整SQL校验、上传、解析及回传；不应只记成节省网络。产品157窗仍存在，0.26–0.83秒不能用最小值代替全程，双并发与Node最终大source/快照组装仍可能耗预算。必须实测优化后完整preview，不能按节省的RPC时长简单相减宣布通过。

一个明确风险：`content_terms`读取全部商户tags再过滤，若目录有大量完全无关tags，可能比原owner_tags多传输很多数据，仍受原4MiB分页、version、50秒预算控制。先用含大量无关terms的用例实测；不得加任意tags总量新上限。只有这成为实证瓶颈，才考虑具名的“按已取产品tag IDs批次读取terms”的小RPC，同样按merchant/dataVersion验证，而非一开始就引入draft缓存或整个owner source大包。

### Owner 独立门禁

- 第一与最后必须各一次完整draft、完整SQL模板验证；中间只允许明确数据依赖裁剪，绝不把大draft校验移到只有Node一侧。首末传入draft的规范字节应相等，返回version完全相等。
- 新旧ownerInput.source与最终publicProjection做全字段深比较：全部categories及未分类C排序、原template group顺序、limit=1但source仍含>1产品、选中后删档/归档/改分类、缺失与跨商户IDs、空分类、0产品、QR-only/no-public-media、缺失tag、ASCII大小写同名与中文标签、profile未选中内容及媒体校验、required/optional/off，均保持。
- 两个同owner不同draft并发、两个不同owner并发，不能混捕获值或terms；first manifest后外部改draft，必须仍只读同一被首验的值。getter、foreign prototype、unsafe number沿用受控拒绝，不能用structuredClone或JSON.stringify直接触发外部getter。
- 在profile页、terms页、owner_products窗口后分别模拟dataVersion改变、owner停用/到期/撤销会话；不得交付旧根与新项混合结果。最终full fence失败必须取消剩余队列并整体失败。预览不得以旧分享的公开豁免绕过owner授权。
- 错误、取消及并发上限仍用原控制，不跨scope复用缓存。4MiB帧、owner128、20k选择、准确完整source、最终fence均有显式断言。还须回归19列表token及既有save/get/refresh/publish/sync，确保preview专用分支没有扩散。
- 主控Native正式工厂执行最大preview、selected20k及完整源/投影oracle比较；实际完整墙钟<50秒（并覆盖最终投影/字节组装的耗时），终端HTTP<55秒，RSS独立记录。不得把仅ownerInput返回或listTemplates成功当作preview通过。

### 与 public20 的实施范围建议及后备

建议同轮20候选内明确分成两个可独立审测的切片：**A. 公共read新增whole RPC及严格目录接入；B. Node-only preview传输优化。** B不需要新的owner SQL、表或RPC，整体预计目录仍为whole的79 public /111 private /21表。19 token代码、19迁移原字节与冻结原件全部保留；新测试独立命名，不能“补扩大”19的原结论。若主控决定将A/B拆成后续两个版本，按实际最终迁移严格登记，本文编号不构成并包要求。

如果B在最大完整Native仍未达标，应先区分剩余商品窗口、无关terms体量、最终source/快照组装以及首末完整验证分别占时，再选择有界的必要增量。技术draft句柄需要新的scope/nonce、owner绑定、不可变hash、dataVersion、TTL/清理、并发与过期状态；借用现有operation_requests写入也会改变只读性质。单RPC owner source会产生另一个200MB量级的大源响应，需新12秒SQL与whole wire/RSS门禁，且不能复用会同时构造snapshot/canonical的旧owner_inputs大聚合。两者都比先消除已验证draft的重复回传更重，当前不列首选。
