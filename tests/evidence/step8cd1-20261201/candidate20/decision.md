# 第20次大读取独立裁决

日期：2026-12-01。角色：L3 fresh 独立裁决。项目：`D:/AI-Workspace/Projects/服装平台`。本裁决没有实施生产代码、调用云工具、读取 `.private`、真实 SQLite 或现有服务，没有执行 Computer Use/CUA/桌面浏览器操作，没有运行大容量内核。只读检查与小整数容量运算之外，仅新增本文件。

## 一、明确准入开发结论

**准入第20候选开发，选 A/B 的最小组合：公共整卡增加一个精简 whole 只读 RPC；owner preview 仅优化 Node 编排，保留首末完整 SQL 验证。准入开发不等于 Native 验收通过，更不等于 CloudRun 上线准入。**

本次选定：

- 新迁移固定为 `cloudbase/migrations/20261201153000_card_public_read.sql`，版本 `20261201153000`、名称 `card_public_read`、schema contract version 1、application table count 21。
- 只新增 `public.card_cards_v4_public_read(p_context jsonb,p_args jsonb) RETURNS jsonb`；只负责整卡，输入 `{card,version}`，version 为 null 或字符串，输出沿用 `{kind:'card',value:完整既有公开DTO}`。
- SQL 只另行覆写 `public.card_runtime_v1_query` 的 readiness 元数据与新函数安全检查；所有 owner/public/content 业务 arm 保持19语义及正文。`card_runtime_v2_query` 继续使用19原定义，它的 readiness 已委托 v1，不需要为增加账本再覆写一次。
- 预期最终为 **20条平台/应用双账、79个公共RPC、111个私有函数、21张业务表+1张既有元数据表**；新增私有 helper、表、索引、缓存和 owner RPC 均为零。
- 仅新 whole descriptor 的解码后响应上限为 **400 MiB = 419,430,400字节**。SQL 对完整返回 envelope 的 `octet_length(result::text)` 封顶 **419,364,864字节 = 400 MiB−64 KiB**。原 canonical 384 MiB 上限不变，不能拿它直接拒绝合法的 PG JSONB 文本响应。
- SQL 12秒、一个逻辑读50秒、生产HTTP55秒不变。原4 MiB帧、8 MiB普通RPC上限、16,384条帧上限、owner/selected商品窗128、20,000商品及181,520公开资产不变。
- preview 从 normalize/捕获输入到最终公开投影共用一次50秒 scope。identity proxy可补全第三参数signal的合并转发作为接口防御性维护；它不在当前whole/preview业务bus调用链上，不能把其缺参归因为既有Native50秒失败。

用户已持续授权必要版本化 RPC 增量，无须重复询问 DDL 权限。禁止修改21表主权威/原两CHECK、降低产品容量、改变旧分享或停用/到期契约、增加付费资源；不操作真实 SQLite、现有服务、云托管计费，不推送、不合并。

## 二、输入版本与独立性

已完整阅读两份原件及其 owner 附录，实际 SHA256 与主控输入一致：

| 输入 | SHA256 |
| --- | --- |
| `public-read-analysis-a.md` | `4528eb27a10945ce24de3da239d6702ec28b8a6580aaaf3ff5a930aff2407633` |
| `public-read-analysis-b.md` | `fd02365dac1a830a43190eb7bad25e20825a47b458950cb69fe075dbf54bc494` |

另读了工作空间/项目 AGENTS、项目索引与项目记忆、软件开发技能及多Agent/裁决手册；查看两方自己的轻量证据、实际 reader/descriptor/client/bus/factory/core proxy、19 SQL及冻结清单。A/B 一致只作为线索，以下结论依实际路径、既有 Native 事实及容量约束作出。

主控基线：19已独立审查/测试通过并云应用（10:35:21，task `task-a6f6a618d45e460a`），严格全目录连续两次 `[]` 且输入不变。18最大真实首次 prepare21.198秒、commit40.408秒均200，PGRST003同nonce/body重试、同SQL锁等待均已有独立证据。本裁决没有重跑这些已通过项。

本裁决重新读取的脱敏记录确认：

- `final-live/public-read18.json` 共21条RPC记录，manifest 4.112秒，读取最终受控失败，不能当作完整公共读通过。121,827,328字节峰值RSS只覆盖未完成读。
- `final-live/owner-capacity19.json` 列表15.511秒200、2项；preview50.103秒取消，共22条RPC记录。首manifest6.396秒、groups/group_products约10.36/11.15秒；不能用列表成功代替preview成功。
- `public-draft-validation-native19.json` 的完整原draft校验为2318.448ms，temp read/write各734块。重复校验有实际成本，不只是在上传2.6MB文本。
- 主控提供的 Native whole主体转text3092.916ms、JSONPath128/512/2048片段563/607/714ms和旧v1默认8秒取消，均只支持路线可行性判断；不证明新正式函数、完整网关、50秒读、55秒HTTP或RSS已过。

## 三、为何采用这个组合

| 路线 | 根因覆盖与成本 | 本次裁决 |
| --- | --- | --- |
| 精简公共whole | 一次读取权威快照，移除反复整数组提取与大量RPC；需证明SQL、网关和集中缓冲RSS | 第一候选，20实施 |
| JSONPath小片+宽公共窗 | 减少每页大值中间复制；4 MiB帧下仍需数十至上百RPC，双并发已有争用 | whole失败后的独立后继候选，不与20同时改云端 |
| 派生缓存 | 减少反复JSONB读，但增加冷读、版本、安全、预热、生命周期与写预算成本 | 两种直接读均实证失败后重新裁决 |
| Node-only preview | 消除已经由完整首验确认的分组/ID回传及多次大draft校验；保留既有SQL鉴权和版本 | 第一候选，20实施 |
| preview句柄/整份owner源RPC | 增加协议、状态/TTL或另一个200MB级响应，当前必要性未证 | 不准入20 |

A/B均建议384 MiB whole上限，但这混同了canonical和wire，本裁决改为有结构开销证明的400 MiB；均有直接修改19冻结registry/schema/harness的建议，本裁决不采纳，改为新文件overlay。A建议同时优化公共详情，B建议先只接整卡；本次选后者，现有商品/模块详情保持原路径并做最大详情回归。若真实详情单独失败，记录并按独立必要增量处理，不把未授权的全面public重写藏入20。

## 四、公共整卡的具体合同

### 4.1 SQL、安全与旧链接

新函数为 `SECURITY INVOKER STABLE`，固定 `search_path=pg_catalog,pg_temp`、`plan_cache_mode=force_generic_plan`、函数局部 `statement_timeout=12s`。首条guard为 `assert_service_role`，再校验真实context和参数严格形状。撤销PUBLIC/anon/authenticated执行权，只grant service_role；前端不得取得服务密钥。

输入严格限定card与version，不添加只接受新token格式或新fingerprint前缀的限制。通过active shared_card与publication的 `(merchant_id,template_id,revision_id)` 三元归属读取。错误card、归属不符、显式version不匹配继续原 `card_not_found/card_inactive`；不改成联系入口409。

只选必要的snapshot、冻结private contact及card/revision，不调用 `cards_v1_current`，不取整行publication、canonical_text、questions或完整private_snapshot。先生成小overlay，再对snapshot做一次最终拼接和外层 `{kind,value}` 构造；不为新reader重新canonical化、重算fingerprint、迁移旧revision或写业务数据。

required按该publication冻结的问卷模式继续返回原locked/maskedPhone；optional/off只用同revision冻结private contact及maskedPhone/locked=false。不得查询商户当前ui_config/contact替换旧版。无private_snapshot/questions/canonical/sourceMediaId/bucket/objectKey进入公开DTO，二维码媒体白名单及联系GET/POST/QR仍走原授权入口。

不新增merchant enabled/expiry或owner会话条件撤销旧active分享；保存/refresh不动旧快照，主动sync才换分享指针。whole保持单条STABLE读取的既有事务语义，不承诺已经开始的响应会因稍后撤销而被追溯收回。

### 4.2 固定400 MiB响应界限及拒绝语义

`RUNTIME_CANONICAL_BYTES=384*1024*1024`限制的是 `[snapshot,contact,questions,cardName]` 的紧凑规范身份。PG `jsonb::text`在冒号/逗号后加空格，公开响应另加card/revision和envelope。`pg_column_size`、TOAST压缩大小、字符数及Content-Length声明都不能替代实际解码字节数。

本裁决只做了小整数运算，未生成大对象。对当前固定DTO形状按每个分隔符最多增加一个空格保守计数：

| 部分 | 额外空格保守上界 |
| --- | ---: |
| 20,000商品：8字段、最多9媒体/30标签及外层逗号 | 1,060,000 |
| 181,520公开assets：5字段及外层逗号 | 1,815,200 |
| 120模块项：4字段、统一按最多20媒体计及外层逗号 | 3,240 |
| 根/公司/intro/模块/ui/contact固定结构余量 | 65,536 |
| 合计 | 2,943,976 |

现有canonical字符串编码来自 `to_json(text)`，公开字段为既有规范化安全整数/布尔/字符串；不把压缩或短英文假设用于本上界。optional/off替换公开locked contact所需的私有contact已经包含在canonical身份中，不能再重复算成一份巨大私有对象。给新card/revision、maskedPhone/locked和envelope另留16,384字节，得到当前合法发布合同下：

`402,653,184 + 2,943,976 + 16,384 = 405,613,544 < 419,364,864 < 419,430,400`。

因此选定：

- SQL对完整result envelope的实际UTF-8 text字节数做防御封顶 **419,364,864**；该额外序列化的成本必须计入新正式函数12秒验收，不能测试时移除。
- 仅新whole descriptor的 `maxResponseBytes` 为 **419,430,400**，余64 KiB覆盖标量RPC的受控外层表示/尾部空白；正式Native必须证明实际网关形状符合这个合同。
- client对Content-Length及实际解码流累计同时有界，gzip也按解码后流量计；不能只信头部或压缩大小。超过上界立即取消reader并返回既有小型 `storage_backend_unavailable`，transport reason为 `response_limit`；SQL防御超限可用既有503受控tuple，禁止抛自由文本或伪装成用户应减少内容的400/413。
- 超限不截断数组、不返回部分成功、不删除字段、不回写快照、不重置预算自动重跑分页。若一份满足当前原发布合同的数据确实触发上界，判候选/容量证明失败，补查表示差异后重新审查；不得把它改称业务上限或要求用户减量。
- 原384 MiB canonical写入校验、其他8 MiB/4 MiB/16 KiB错误体上限和旧v1 descriptor均不变。400 MiB是技术响应封顶，不是允许客户端上传400 MiB，也不是进程内存规格。

结构余量依赖当前固定字段和规范化数字编码；未来扩展DTO、允许任意JSON或改变数字表示时须重算，不得沿用本结论。开发/独立测试须用单行字节算术与小型实际PG序列化交叉核对中文、控制字符、引号、反斜杠、UTF8及边界，不能只复述本表。

## 五、owner preview专用编排

此项只改 `mode==='preview'`；get/publish/sync/list及19 owner-list token算法不动。

1. 开始本次逻辑读、第一次await之前，用既有 `copyBusinessJson` 等拒绝accessor/外来prototype/unsafe number的复制器捕获标准化完整draft，作为请求内私有不可变值。后续所有请求和本地组装仅依该值；不建跨请求Map、句柄或缓存。
2. 首次 `owner_manifest` 继续携带完整原draft，执行原 `cards_v1_template(fullDraft,true)` 全量SQL验证、owner权限和版本检查。完整Node normalize也保留。取得root与首owner version；name/sections应与捕获draft一致。
3. preview不再调用 `owner_groups/owner_group_products`。直接按捕获draft原顺序重建template.categories，保留categoryId、全部productIds、limit及不存在的选择值；它们原本只是传入数据的回传，不是商品存在性验证。
4. profile items/assets仍真实读取全部owner profile源并执行既有媒体校验，但传合法最小空draft（标准sections、空name、categories=[]）；每页仍pin首owner version。
5. owner_categories传categoryId与原limit、各productIds=[]的最小合法draft，继续让SQL取真实分类及C排序/未分类置末。template group顺序与source.categories的数据库顺序不可混淆。
6. products继续按实际source.categories顺序、每组全部原IDs、`selected(...,limit=null,...,'owner_products')`、128ID窗和同contentVersion读取。原missing/foreign/archived/错分类过滤、key排序、去重、媒体校验与4 MiB封帧不变；source必须保留超过display limit的候选，不能先缩成最终公开商品。
7. 用 `{kind:'content',merchantId,dataVersion:first.root.dataVersion}` 显式pin现有 `content_terms`，selector为 `{merchantId,operation:'terms_list',args:{type:'tags'}}`；不可通过会重新读版本的store.listTerms代替。产品读完后，以全部实际source products.tagIds并集过滤terms，保留SQL原顺序，不在Node用localeCompare重排，不只按最终展示商品过滤。
8. 最后仍将同一完整原draft送入 `owner_manifest`、pin并比较首次owner version，完成完整末验。保持最终源DTO/唯一性与源到公开投影语义。不得把末验换成空draft、小fence、未pinmanifest或仅Node校验。

各RPC继续真实owner鉴权；首验成功不构成未来50秒的授权缓存。profile使用owner version，terms/products使用同dataVersion contentVersion，加完整末验防止中途变更混读。多个draft、owner和并发请求不能互相引用捕获值或terms。

此路径最多把现有最大计划的9次完整draft降到首末2次；“9次”是旧完整计划推算，旧Native在末验前已取消，不得写成9次已完成测量。原2.6MB重复传输与2.318秒SQL校验同时被减少，但157个产品窗及最终投影仍可能耗尽预算，收益不能按相减或最小RPC耗时宣布。

全catalog tags可能远大于选择。首选不添加新标签数量上限；以原分页/预算真实读后过滤。若无关terms成为可归因瓶颈，才另裁决按已读tag IDs有界查询的必要新协议，不在20临时加owner RPC/metadata bundle。

## 六、50/55秒预算与正式signal链

`business-runtime.mjs`的proxy当前签名是 `rpc(name,parameters)`，仅转发 `busRuntime.currentSignal()`。**完整调用处确认：proxy只传给identity fixture；业务runtime由 `createBusinessBus({client,...})`直接使用原client，production guardedClient也转发第三参数。因此proxy缺少第三参数不是当前whole/preview signal被吞的证据，也不是既有Native50秒失败的归因。** 裁决最初只看到proxy定义时曾过度推断，现依据调用处纠正。

proxy可在本次已登记维护面中补全第三参数signal的合并转发并验证identity，保留原scope signal；其防御性修改不能替代公共/preview真实调用链测试。新reader仍必须将逻辑读signal送入bus，与原HTTP断连/55秒signal合并；预取消不开始fetch，禁止用预算signal替换外层signal。正式factory路径要有缩短的可控预算测试，捕获实际fetch signal与reader取消，不能只测试一个绕过真实组合层的单bus。

建议最小共享接口为 `linearQuery.withReadScope(fn)`，内部复用原 `work()`；给可信内部回调只暴露signal/check/schedule等必要能力，结束时再次check。该接口不创建第二套计时器、全局缓存或新的50秒预算：

- whole helper在此scope内经 `schedule -> bus.callRuntime(newRPC,{card,version},{signal})`，完整client读取/JSON解析/descriptor校验/bus copy/返回值校验后终验，再返回value。
- preview adapter在同一scope中完成normalize、不可变输入、ownerInput、首末验证、source组装、`snapshotFromSource/publicProjection`与最终校验；ownerInput内嵌work继承现有scope。
- 非preview流程不因此被重写；排队、重试、backoff、fetch、body reader、bus copy和最终组装同享剩余时间。不能whole失败后获得另一个50秒走fallback。

解析/复制/stringify为同步CPU，timer不能抢占。终验可拒绝超时成功结果，但不能把软期限宣称硬实时上限。实际HTTP必须在55秒内完成完整body的drain；不能只记录业务promise返回或响应头200。

## 七、19冻结文件与20闭合overlay接线

本裁决重新计算以下7文件SHA/字节，全部与 `template-visibility19-developer-freeze.json` 一致，**20实施不得修改这些文件**：

- `cloudbase/migrations/20261201150000_card_template_visibility.sql`
- `src/server/storage/cloudbase-pg/template-visibility-schema-contract.mjs`
- `src/server/storage/cloudbase-pg/runtime-schema-contract.mjs`
- `src/server/storage/cloudbase-pg/runtime-registry.mjs`
- `src/server/storage/cloudbase-pg/linear-runtime-registry.mjs`
- `tests/support/cloudbase-pg-runtime-harness.mjs`
- `tests/server/cloudbase-pg-runtime-template-visibility.test.mjs`

所有1–19 SQL、19冻结原件/原断言及更早保留资产继续原字节。不能以给20接线为由重签19 freeze。

### 7.1 新typed页兼容层

新增 `public-read-registry.mjs`，复用既有完整公开DTO validator，限定whole的kind必须card。用独立新导出显式扩展readiness，不编辑冻结registry：

- v2：仅对readiness完整核对原始页严格keys、v=2、null window、version={kind:'readiness'}、单item、null after、done=true、ready=true、**exact20版本列表/79**及原4 MiB帧。通过后在clone上将item metadata映射为19/78，再调用冻结 `isLinearPage` 复核完整旧外壳。其他dataset完全委托原 `isLinearPage`，不得宽化owner128/public128、version或cursor。
- v1：冻结 `isRuntimePage` 的readiness本来只接受9/10账+76，不能错误映射19/78。若显式支持v1 readiness20，则先同样完整核对exact20/79，再在clone上映射到冻结v1实际接受的10账/76作旧外壳复核；其他行为完全委托原validator。它不意味着真实20目录可按10或19启动。
- 生产client/bus按name替换v1/v2 query descriptor的validator，保留原8 MiB等配置，不能追加重复name或把79统一写进所有历史fixture。`linear-runtime-query.page()`内部也必须用同一个闭合兼容validator；只换descriptor会在第二次校验被19拒绝。
- 新wrapper仍接受原本有效的旧页，历史76/78计数不漂移；20真工厂另外严格要求20/79。raw及嵌套数组不变，兼容映射不污染调用者或下一次校验。

### 7.2 新目录overlay与工厂

新增 `public-read-schema-contract.mjs`：导出 `RUNTIME_PUBLIC_READ_MIGRATION_CONTRACT`、`validatePublicReadCatalog(raw)` 等20入口，从冻结19导入历史合同。先精确核验20 marker、完整新函数签名/定义hash/ACL/GUC/volatility、安全guard、readiness v1新定义及其metadata、20双账与79/111/21+meta，再clone恢复19 v1定义、只删除已精确核验的新whole函数及20 marker，交冻结 `validateRuntimeCatalog` 走完整19及历史校验。

未知函数/重载/多marker/少marker/ACL/GUC/hash/表或双账漂移必须拒绝；不能按前缀过滤未知对象，不能只核对总数。连续两次同raw及深冻结raw校验均为 `[]`，其序列化/hash前后不变。

20 SQL readiness新增版本和79计数，将原15项运行时安全清单扩为包括whole的精确16项，并单独精确检验其STABLE/12秒/参数/ACL。原36写函数GUC/锁配置和storage private/RLS检查不动，v1旧业务arms不得夹带变更。

`production-runtime.mjs`同时接入新descriptor、closed readiness validator、新20版本合同和whole helper；preflight严格20/79，核心runtime及正式两工厂不通过测试注入绕过。保持旧v1 public_view不重新进入production client；新增name进入business-bus compact runtime allowlist，由bus附可信actor/clock，不手拼URL绕过bus。

whole helper固定为 `createPublicReadQuery({bus,linearQuery})`，仅替换 `query.publicView('card',...)`。除既有完整DTO校验外，检查返回card等于请求card、显式非null version等于返回revision，不匹配受控protocol失败。product/section转原linear reader，其余query能力和 `capability:'linear-v2'` 保持。`readPublishedCard/findPublishedProduct/findPublishedSectionItem`、HTTP路径和外部DTO不变。

preview编排通过 `compactPreview:true` 仅在production20及20独立harness启用，constructor默认false维持历史fixture路线；共享scope本身可复用，不能靠开关省掉首末完整验证。主控负责正式20入口确实启用，防止测试通过新分支、生产仍跑旧分支。

测试新增独立 `tests/support/cloudbase-pg-public-read-harness.mjs`：调用冻结19数据库构造后仅应用20，组合新的descriptor/query；不修改19 harness的参数、导出或期望。新production harness/factory样本单独认识20，旧版本测试保留，缺19/缺20/未知21及部分升级均拒启。

## 八、开发写入责任与冻结

按主控确认的分工可立即实施，写入不得相互交叉：

| 所有者 | 写入范围 |
| --- | --- |
| 公共开发 | 新20 SQL、新schema/registry/whole helper、business-bus新name allowlist、新独立DB20 harness及公共专项tests |
| preview开发 | `linear-runtime-query.mjs`的共享scope/closed page validator接线/preview专用编排、`production-card-adapter.mjs` preview完整预算、`business-runtime.mjs` identity proxy第三参数防御性维护及独立preview/signal tests |
| 主控集成 | `production-runtime.mjs`、production harness/factory的20/79接线、缺19/20等拒启用例、现有验收工具的20入口、必要文档与候选冻结 |

共享scope回调接口先对齐，公共helper依此接入；不得各自复制另一套deadline。新测试分别命名，原19专项测试不扩写。若必须超出本表，先由主控登记新增审查面；新增owner RPC/私有helper/缓存不属本裁决范围。

完成后独立冻结20候选的全部新增/修改文件、定义hash、迁移列表与测试入口，再执行未参与实现的独立审查和独立测试。独立角色自身核实代码与实际结果，开发自检或A/B小probe不能代替。

## 九、本地独立审查和测试门禁

### 9.1 公共合同与传输

- 三档问卷、merchant/personal、显式标题、legacy fingerprint、旧token/version、停用/到期旧分享、active=false、归属不匹配及sync前后；完整旧publicProjection oracle全字段比较，禁止私有字段/QR泄漏。
- 0/1/最大边界的完整DTO，首末/不存在商品和模块详情，媒体及Range授权回归。详情现有路径慢不被整卡新路径掩盖。
- 新响应bound的Content-Length缺失/错误/过大、chunked越界、恰界/加一、截断/坏UTF8/断流/慢validator/迟到响应；边界可用低cap注入/小块计数流验证相同实现，不为单元测试分配400 MiB。
- 不改变其他descriptor上限；typed20 exact列表、count=78/80、漏版本/重复版本、额外keys、混v1/v2、frame overflow、deep frozen输入与纯函数性均显式断言。

### 9.2 preview等价与取消

- 新旧完整owner source与最终公开投影深比较：draft组顺序和SQL分类顺序、uncategorized、空组/空draft、多分类、missing/foreign/archived/错分类、display limit=1但source仍>1、缺tag、仅超limit商品使用的tag、无公开媒体/QR-only产品、未选profile和媒体校验、ASCII大小写/中文terms顺序。
- 非法/超20k/重复分类/非法limit/坏ID继续原拒绝；捕获后外部修改原draft、getter/foreign prototype/unsafe number不能改变本次私有输入或意外执行访问器。
- 首末完整draft规范字节相等、首末owner version相等；中间groups/group_products调用数=0、profile/category小selector不包含20k IDs；terms/product页均pin首dataVersion。
- 在profile/terms/products阶段改变dataVersion、停用/到期/撤销owner会话，整体失败并取消队列；多个owner/不同draft并发不串源。保持128IDs、4 MiB帧和原全局并发2。
- 经正式factory/core proxy进行缩短逻辑预算、外部断连、预取消、慢body、safe-read重试/backoff和迟到响应测试；实际fetch/reader signal被取消，在途归零、无新排队RPC。只看Promise timeout不算。
- save/get/refresh/publish/sync及19 owner-list token原回归通过；不以修改旧断言迎合新行为。

### 9.3 全目录与治理

旧1–19 SQL、19七冻结文件、原21表/两CHECK、JSONB+canonical主权威、原错误协议、SQLite默认与拒启策略逐项保持。20目录完整严格两次 `[]`且raw不变，冻结raw通过；注入所有受控漂移应失败。20新目录不依赖修改旧validator来通过。

## 十、真实Native公共读取门禁

仅由主控在持续授权下操作真实云端，本裁决未执行：

1. 本地独立审查/测试通过及候选冻结后再应用20；单候选，不并投whole与分页。应用后完整目录严格两次验证、双账与79/111/21+meta精确，raw输入不变。
2. 正式新函数真实Native调用包含所有guard、contact overlay、envelope及SQL字节封顶；单读SQL在12秒内。EXPLAIN有助定位但不替代完整响应；context deadline只记未完成。
3. 对既有约213MB、20,000商品/181,520资产的准确合成revision，经正式网关HTTP真实200到EOF，记录实际解码字节、headers/首块/EOF时点、完整响应SHA及压缩情况。流式诊断可先降自身RSS，但不能取代正式client解析/校验。
4. 新鲜隔离Node进程使用真实production factory/client/bus/descriptor/readiness，完整 `readPublishedCard`（解析、复制、验证、返回终验均含）<50秒；正式新隔离生产HTTP完整发送并由客户端收到EOF <55秒。完整DTO与独立Node oracle全字段一致，不能只核首末ID/长度；包含30标签/9媒体/1000描述、全部模块顺序、每项asset唯一及准确contact规则。
5. 第一请求完成后做少量重复和2个有界并发完整读抽样，记录每次完成耗时/失败与RSS。不得因并发2失败改并发/时限后仍把原预算记通过。
6. 缩短可控预算的取消链通过后，保留必要Native取消证据；取消后确认无新RPC、body reader取消及无遗留活动读。

仅管理内核length(snapshot)、3.093秒主体text、前几MB、响应头200、MCP展示或小probe都不算第3/4项通过。

## 十一、真实Native owner preview门禁

与公共读分开记录，任何一方成功不替另一方：

1. 正式factory完整最大preview，首末完整原draft各一次、确实执行原完整SQLmanifest校验；产品仍128窗。记录逐阶段时间/请求数/selector字节，不将少量产品窗0.26秒推算为完整成功。
2. selected20k和完整source按既有SQL oracle全字段/顺序核验，最终snapshot/publicProjection与独立Node oracle一致；校验包含limit之外、无公开媒体产品的标签和媒体规则。
3. 从normalize/捕获输入开始至完整preview最终投影终验<50秒；真实新隔离生产HTTP完整响应EOF<55秒。只ownerInput返回、listTemplates成功、SQL模板校验成功不算完整preview通过。
4. 测有大量无关tags的catalog、并发不同draft/owner和版本/授权变更；不得因全量terms变大而静默新增业务tag上限。
5. 记录首验/metadata/terms/products/末验/投影耗时及完整RSS，区分剩余瓶颈后再裁决必要增量。禁止跳过末验、替换小fence、扩大owner128或总预算来通过。

## 十二、RSS、资源与容器准备门禁

公共whole现有client有chunks、concat Buffer、decoded text、parsed DTO、bus深复制及HTTP stringify；preview也有完整source与投影。400 MiB响应封顶不是400 MiB进程峰值保证。

新鲜可销毁Node进程分别记录preflight基线、read/source/parse/copy/projection/HTTP阶段rss、heapUsed、external/arrayBuffers及进程lifetime maxRSS。定时采样可能漏掉同步峰值，必须配合lifetime maximum。生产工厂测量不能被流式hash诊断器的低RSS替代；PG服务端内存与Node内存分开报告。

记录单请求及两个有界并发完整读的资源需求，与**已存在/已授权目标资源的实际可用内存和余量**比较。资源规格未知可继续本地开发和Native功能实测，但内存/部署准入保持待验；不得捏造512 MiB/1 GiB足够，不自行购买或升级。whole超出目标既有资源则该路线资源门禁失败。

容器文件准备、真实POSIX信号/镜像运行、CloudRun配置与正式部署分别结论。当前没有Docker/Podman/WSL的事实不因本次通过而消失；不得把Windows新隔离HTTP或native DB读通过写成容器/云托管上线通过。全程不操作现有桌面、浏览器窗口、微信或真实通知。

## 十三、失败处理、回滚与交接

whole如出现可归因的真实SQL12秒、完整网关表示/大小、50/55秒或RSS失败，20公共读仍未验收通过。保存精确证据，再进入JSONPath小片+独立宽公共窗口候选；不能同一请求续开预算重跑，也不能把现有失败分页宣称稳定后备。后继候选的商品逻辑窗与小候选上限、done/lookahead/ordinal协议需另一次具体冻结；本次未授权其顺手上线。

preview首选如失败，按首末校验、terms体量、157窗、Node组装分别归因。没有必要性证据前，不加状态句柄、占用operation_requests、放宽表数或改原末验。

保留历史读代码和已应用数据库账本。新增RPC可以保留；需要回退数据库定义时用后续正向补偿迁移，不能改写/删除1–20。只把应用二进制退到19会因20账/79RPC拒启，不是可用回滚；回退应用须仍严格认识20目录并指向已验证的读路由。未验证成功的分页不可标为可用回退。

本裁决只交付开发准入与验收条件，没有20代码、云应用或新Native通过结论。主控继续按L3流程组织开发、fresh独立审查和fresh独立测试，再完成准确manifest清场、全目录及项目文档接续。用户既有RPC授权持续有效；只有改变主权威/21表/产品上限、付费或其他已定产品边界才需要新的明确决策。
