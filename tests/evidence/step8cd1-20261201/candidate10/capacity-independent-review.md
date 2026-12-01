# 第10容量迁移独立增量审查

**源码 / DDL 增量审查通过。未发现新的已确认 P1 / P2，可在既有授权范围内应用本候选第10迁移并执行目标云最大合成验证。20k最大容量、上游SQL期限与55s终端预算尚未通过，不由本结论替代。**

审查者延续全新独立review角色，未参与本轮实现/容量修复。基线 `5f6c91a2cf4f6d3b9c1bf289ad0347f621b44af0`，分支 `chore/cloudbase-pg-foundation`。此前9迁移报告 `independent-review.md` 保留其适用冻结版本、R-01/02/03关闭及60项目标测试记录；本报告仅审查其后的容量增量。

## 冻结范围与复核

- `runtime-freeze.json` **271 / 271** 文件复审前后全部匹配，清单 SHA256 `3fab4e7e693210b84fa57566c4a754656412a110a00a76a5bf65752ce9349a2f`。
- 第10 SQL：`cloudbase/migrations/20261201093000_card_runtime_capacity.sql`，SHA256 **`56c3fd083909d92bbffa5e29f6d367c8288b931d8372dc3d7dc7d77a4013f1ca`**。
- 第8/9 SQL仍分别为 `07a0b87facd1c39787ffd9e118bbe95091e66119e934728171a79013ff3c6a31` / `b9d5972a4fd9815136c40488c7cdf70e6dc6646a3c8e59eaea95ebe34dc97d61`。原7迁移和已跟踪旧测试代码无差异，未改旧断言。
- hash证据：`review-manifest-capacity.json`（完整271文件）、`review-capacity-final-hash-check.json`（复审结束再次匹配）；`git diff --check`通过。

## 六个覆盖函数与权限

- 第10只按既有签名覆盖 `cards_v2_snapshot`、`runtime_v1_canonical_value`、`cards_v2_canonical`、`runtime_v1_rows`、`card_runtime_v1_query`、`card_cards_v2_commit`，并新增一条明确ledger版本。没有新增表、public RPC、动态SQL、存储权限或业务数据写入；总数仍21应用表、76 public RPC、106 helpers。
- 六函数继续SECURITY INVOKER、固定search_path、首行服务角色检查，显式撤销PUBLIC/anon/authenticated执行权，仅授权service_role。commit仍先统一事务锁，再刷新上下文和当前身份。
- `plan_cache_mode=force_generic_plan` 仅绑定六函数，严格catalog按该精确GUC列表验证。独立探针以调用者 `force_custom_plan` 调用新函数并制造晚异常，函数退出后仍为 `force_custom_plan`，没有改全局配置。
- 独立程序逐字比较：**新commit的业务body与9迁移版本完全相同**；rows的body仅将候选/ordinal窗口从2048改16384。当前授权、同ID异材料、issuedAt/24h、封存、首次已提交回执、来源版本和旧 `cards_v1_revision` 原子写入没有被性能修复改写。

## Snapshot与canonical

- snapshot拆成产品、资产、主体三个STABLE查询阶段，按原分类/创建时间/ID顺序、cap规则、私有QR过滤、模块可用项和资产首次出现顺序构造。各阶段仍用同一语句快照，提交仍在原锁内；未引入部分提交或operation_requests大内容暂存。
- 资产合成仍检验缺失媒体；既有foundation精确约束要求每个已有media row的 `objects.main` 为object，缺行则LEFT JOIN的kind为空被拒绝。没有用聚合NULL语义绕开合法表状态的ready要求。
- scalar字符串改用PG `to_json(text)` 的JSON转义，保留安全整数规范和ASCII键白名单；数组/对象按原顺序生成受控事件流并聚合，外层四元组按固定合法snapshot字段顺序输出。384MiB canonical保护预算保留，未使用 `jsonb::text` 冒充canonical，也没有变化原Node指纹算法。
- 独立执行新增测试中的scalar/整数/控制符与6种scene/questionnaire模式；另自行生成**80组嵌套对象/数组/空值/Unicode与控制符**逐字比较原Node canonical，全部一致。
- 自行增加5组多分类/未分类、倒序选择、失效/归档选择、QR-only产品先cap后过滤、资格QR项过滤与大cap场景；完整snapshot和canonical均与原Node算法一致。

## 4MiB线性分页

- SQL按真实JSONB输出字节计算metadata、cursor、每行和分隔符，32行一批构造文本数组，最后一次组装为JSONB；最多16384候选且完整响应再次检查≤4MiB。最后页/空页语义和无进展拒绝保持，没有较小总页数/总条数截断。
- Node `RUNTIME_PAGE_BYTES=4MiB`、`RUNTIME_PAGE_ITEMS=16384`，query传输解码预算8MiB；请求预算仍8MiB。dataset/version与selector绑定、游标进展、row顺序及去重检查保留。
- 独立目标测试验证20001个term分成16384+3617，完整覆盖且不重复；1000个满字段产品+10520资产的完整save/owner分页/原Node指纹/小commit/公开读取通过，确有>1MiB页且全部≤4MiB。该中样不能替代最大20k native验证。

## 严格9/10目录与生产入口

- `runtime-schema-contract.mjs:97-123` 仅根据精确第10ledger标记选择已知六覆盖定义/GUC哈希；随后完整比较9或10迁移的版本/名称/契约版本/应用表数及时间。没有标记的新body、有标记的旧/混合body、未知重载、旧revision漂移均拒绝，不宽泛忽略任何对象。
- validator仍在新publication/media精确验证成功后才剥离明确接受的签名，交原business validator验证其余目录；card_meta仍仅service_role USAGE/SELECT，无ledger写权限扩大。
- `production-runtime.mjs:65-70` 在bucket/readiness检查后，按 `RUNTIME_MIGRATION_CONTRACT` 精确比较全部10版本，之后才初始化身份/管理员凭据。registry为历史9迁移离线核验保留形状兼容，不使生产误启；独立factory测试确认9版本拒启，admin_credentials=0且未发configure RPC。
- `createProductionHarness` 默认明确includeCapacity=true，仍为真实离线PG+生产client/provider组合，仅HTTP输送模拟；普通runtime harness保留显式9/10选项，避免旧目录测试悄悄改基线。

## 新容量报告指标

- `verifyCapacity` 在开始创建目标夹具描述，timed在finally记录每个成功/失败阶段耗时且await persist，最外层finally保存总耗时。
- 结束RSS现称 `endNodeRssBytes`；`processLifetimeMaxNodeRssBytes` 明确为Node客户端进程整个生命周期的最大RSS，文字明确不能当作PG服务端或capacity-only峰值。没有以结束时单点伪称真正峰值。
- 20k有效商品、30标签、9独立资产与181520资产的断言仍保留。失败阶段前置写入的容量数字是夹具目标描述，需结合failure/progress与最终逐值断言判断，不能将开始写报告当作成功完成。

## 实际执行与证据

1. `node --test --test-timeout=120000 --test-reporter=tap tests/server/cloudbase-pg-runtime-capacity.test.mjs tests/server/cloudbase-pg-production-factory.test.mjs`：**8/8 pass、0 fail/skip，18448ms**。包括严格目录、scalar/snapshot、16384页界、中样完整commit/public、生产拒9、关闭停claim与私有provider组合。
2. `review-capacity-probe.mjs` / 同名JSON：80组独立嵌套canonical、5组snapshot差异场景、commit/rows源码精确比较全部通过。
3. 同probe在新10commit末端安装仅临时PG触发器制造业务异常：publication=0、share=0、intent仍prepared；晚异常仍全事务回滚。调用者自定义plan_cache_mode在异常后恢复。
4. 复审前后271 hash一致，旧9 SQL文件保持原字节。没有为本审查改正式源码、旧测试、SQL文件或断言。

## 结论的适用范围

- **可应用本hash的第10迁移并进入已授权target/native合成最大验证；当前没有新的已确认源码/DDL阻断项。** 应保留本轮精确runId/manifest及既有合成数据归属核验，完成后精确清理并回读21表、私有桶和10迁移/目录/远端原文。
- native最大仍必须单列prepare总耗时（此前约160s源分页）、commit实际SQL期限（此前57014约8s）、公开全页与selected全量、每RPC字节/页数、完整canonical字节和客户端55s是否真正可用。不能用局部函数降低耗时、调大本地timeout或上述1000中样替代；SQL服务端最大内存/期限仍未在此审查中测量。
- 不读取 `.private`、不访问云、不运行native脚本、不打开真实SQLite、不操作旧服务/桌面/微信、不真实发送、不Git提交/推送/合并；仅写本目录报告、hash和离线probe。正式全量回归与最终文档/云证据另行收口。
