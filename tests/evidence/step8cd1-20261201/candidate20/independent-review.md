# 第20候选独立审查

2026-12-01；独立 reviewer `/root/review_large_read20`，未参与正式实现。

**审查通过，未关闭 P0/P1/P2 为 0。精确20 SQL可由主控 apply，限作为已授权的隔离 Native 验证下一步。** 本结论不代表约213 MB整包、Native SQL12秒、正式工厂50秒、HTTP55秒、最大preview或RSS已经验收，更不代表容器或上线准入。

可应用文件：`cloudbase/migrations/20261201153000_card_public_read.sql`，**29,374字节**，SHA256 **`a89f83c2a27eeafc233bd079d8cb01b303638d4ae3034f36ecf97e179fb2a183`**。

## 输入、独立性与精确版本

已读工作空间/项目AGENTS、软件开发SKILL及reviewer/L3/review-rules、项目索引及记忆、A/B全文与owner附录、`large-read-decision20.md`、19独立报告与冻结，实查生产SQL、schema/typed overlay、client/bus/core/factory、preview/public适配器及测试。

裁决SHA256为 `8f61e92c4003861e3302181098ce99e2123bd567be935846a169c301866c6278`。公共开发7文件冻结、preview `post-review-p2` 4文件冻结、主控3接线文件共14份，被审文件集合SHA256为 **`845682334c1b9ec58ecc47e6d7e67bf767a39d1c2168b3f6e2866908264f1168`**；精确逐文件数据见 `20-independent-review.hashes.json`。自编probe执行前后14文件无漂移，结束后再回读全部一致。

独立重算19七冻结文件、来自19独立证据的旧18份SQL、原60项保护资产均匹配；因此SQL1–19、19原七文件与断言保持。未修改正式业务源码、正式测试或19冻结。仅新增自己的ignored审查记录及probe；无云工具、`.private`、真实SQLite、现有服务、UI/CUA/浏览器、Git写操作、大WASM容量或full运行。

## 需求与跨层结论

- 新RPC只接整卡，严格 `{card,version}`，返回既有 `{kind:'card',value}`；使用active share与publication的merchant/template/revision三元归属。只读取snapshot及冻结contact，没有取整行publication/canonical/questions、重算旧指纹或变更主权威。STABLE、invoker、service_role首guard、固定search_path/generic plan/12s及执行ACL实际目录一致。
- 三档冻结contact、两种scene、显式标题、Unicode旧token/旧revision与legacy fingerprint经实际小SQL和旧Node全字段oracle通过。当前商户停用、过期、联系修改及owner撤销不取消既有active公开分享；卡自身inactive及错revision仍404。公开DTO不泄露private snapshot、questions、sourceMediaId、bucket/objectKey，QR仍按原媒体入口控制。
- 只更新v1 readiness；实际19→20目录对比确认media_inspect起的v1业务正文原样、v2及其余函数元数据原样，表/关系/两CHECK等全部相同。最终精确20账、79公共RPC、111私有函数、21业务表；没有新表、helper、owner RPC或缓存。
- 新whole400 MiB传输上限与SQL完整envelope419,364,864字节封顶单独生效；旧8 MiB普通RPC、4 MiB帧、owner128等保持。实际PG小文本1710字节恰界成功、减一受控503，多字节/控制字符按UTF8序列化核对；decoded流按实际字节计数、假小头/gzip声明不能绕过cap。没有用压缩长度或TOAST大小替代wire。
- exact20 typed wrapper只在clone上映射旧v1的10/76、旧v2的19/78；完整外壳仍交冻结validator，旧合法页保持。重复/冻结输入无变化。新schema overlay先精确核验新增层，才clone还原19并走完整旧validator；独立20种有意义的漂移，包括计数不变的未知公共/私有函数、两CHECK丢失、签名/ACL/grantable/GUC/strict/parallel/正文/账本损坏，全部拒绝。公共专项另实测新增函数volatility损坏拒绝。
- preview仅生产20启用compact分支，默认false；首末相同完整私有draft继续走原SQL manifest全验证。中间不回传groups/IDs，profile/category为小合法draft；terms/products同dataVersion，tags从全部source products过滤并保留SQL顺序，limit之外候选仍保留。130商品跨128窗、新旧source和投影完全一致，外部await间改草稿及同时两个draft不串源。正式factory的preview实际请求轨迹也确认两个full manifest、零groups/group_products/owner_tags。
- normalize/输入捕获/source/最终projection复用同50秒scope并终验；whole经同scope→可信bus→原生产client。没有改原client拓扑；identity proxy第三参数合并是防御维护。实际正式factory验证了外部取消到body reader、无续发RPC；core缩短预算套件覆盖预取消、fetch/body、backoff、迟到响应，受控结束。accepted-close独立probe确认既有请求排空、新请求拒绝。

## 实际执行的验证

均带 `--import ./tests/support/offline-network.mjs`，使用已存在本地PGlite，仅临时小合成库；定向套件串行运行。

| 本角色亲自运行 | 结果 | 证据 |
| --- | --- | --- |
| 自编fresh19→20 SQL/目录/typed/130商品source/三mode whole/正式factory/取消/关闭probe | 13组通过，20种目录漂移全部拒绝，11.603秒 | `review20-independent-probe.mjs/.json/.log` |
| 公共20专项 | 12/12，20.331秒 | `review20-public-focused.tap` |
| 正式production factory | 13/13，43.774秒 | `review20-production-factory.tap` |
| P2修复后preview专项 | 17/17，21.404秒 | `review20-preview-focused.tap` |
| 结束前精确14源码、19七冻、SQL1–19及原60回读 | 全部一致 | `review20-finalize.mjs`、`20-independent-review.hashes.json` |

上述正式测试共42项，0失败/取消/skip；自编13组另计，不把内部断言凑成业务测试数量。开发者日志仅用于定位，未替代本角色运行结果。

公共12项及factory13项运行在P2修复前；之后只改变preview入口安全捕获与其专项断言，公共7文件/主控3接线没有漂移。修复后实际重跑17项preview，并用自编13组probe重新覆盖正式factory的whole、compact preview、accepted-close及body取消，未无意义重跑不受影响套件。

自编probe编制中纠正过两项错误负例：对`<owner>`ACL grantable的修改原本会被既有normalizer正常过滤；PG18独立NOT NULL constraint行也由column属性权威化，删除该冗余行不应拒绝。已改为service_role grantable及两条真实canonical CHECK损坏。另补齐临时fixture要求的service-role claim和显式时间字段。初次失败记录分别保留为`review20-independent-probe-owner-acl-assertion.*`、`-constraint-assertion.*`、`-role-setup.*`、`-required-fixture.*`；这些是审查probe设置/断言问题，没有修改正式合同来迎合测试。

## 发现与复审关闭

| 发现 | 影响 | 实证与关闭条件 | 状态 |
| --- | --- | --- | --- |
| P2：正式preview入口先normalize原对象，晚于ownerInput才安全copy | JS存储调用者getter会执行副作用；HTTP JSON不含getter，但不满足20安全捕获合同 | 原adapter SHA `0bfe7328…`；独立负例getter4次、ownerInput1次，见`review20-preview-capture-before-fix.json`。现adapter在同scope内先copyBusinessJson(body)再normalize，SHA `4d415046…`；独立正式adapter负例0getter/0ownerCalls，17项复审通过 | 已关闭 |

未发现其他可证阻断项。商品/模块详情仍走原linear路径；其最大Native性能不由小fixture通过推定。

## 单独请求：Native20控制器静态检查

额外只读审查`native-stream-observer.mjs`、`native-public-http20-child.mjs`、`native-public-http20.mjs`、`native-capacity20.mjs`和dispatcher；本角色没有执行它们、读取private或访问云。

初轮指出并由主控修复：preflight期间shutdown/disconnect可先标closed随后又开新listener；以及whole/HTTP仅自比而未与独立Node projection全字段核对。当前child在两次构造await后检查stopping并关闭新对象、禁ready；parent处理spawn error、150秒只终止自身fork，每次HTTP独立55秒至EOF。capacity20捕获实际preview并与原Node projection及whole双deepEqual，保留canonical/DB fingerprint及attemptId精确ACK。对应精确源码hash另列hashes文件。

**这些控制器静态可执行，范围仅主控既有合成namespace与授权；不是Native通过结论。** streaming observer只流读计数/hash，无大body clone，错误最多16 KiB、日志不含key/完整headers/args。独立HTTP子进程readOnly allowlist拒绝p_request，WeCom/worker/真实微信交换关闭，父子RSS分开且child记录lifetime maxRSS。public20只可记传输阶段；完整oracle、preview等价和正式容量仍须capacity20实际通过。

后续Native单次/重复/双并发、12/50/55秒、真实目标内存余量、最大详情、清场、全目录双回读、独立tester及UI授权门禁由主控继续分别记录。任何源码/hash变更或Native受控失败都须保留事实，不能将本报告的本地准入解释成8C/8D-1全部完成。
