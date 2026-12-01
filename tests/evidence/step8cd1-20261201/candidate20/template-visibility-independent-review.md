# 冻结19独立审查结论

2026-12-01；独立审查角色 `/root/review_template19_final`。**审查通过，未发现冻结19候选的 P0/P1/P2 阻断项。可云 apply：是，限本报告的精确19 SQL，作为后续隔离 Native 验证步骤。** 此结论不代表 8C/8D-1 全部验收完成，也不把18公共大快照读取50秒失败记为解决。

## 身份、输入与边界

- 本角色未参与19正式实现；实际读取了工作区/项目 AGENTS、软件开发 SKILL、多 Agent 与 reviewer/review-rules，项目索引及相关项目记忆、A/B完整分析、独立裁决、开发说明及冻结。
- 输入为 `template-version-decision19.md`、`19-analysis-a.md`、`19-analysis-b.md`、`developer-template-visibility19.md`、`template-visibility19-developer-freeze.json`，以及7个冻结文件和主控3个生产接线文件。
- 全部实跑仅使用新建内存 PGlite、合成数据和 `--import ./tests/support/offline-network.mjs`。未访问云端、`.private`、真实SQLite、现有服务或桌面浏览器；未进行Git写操作，未修改正式业务源码或正式测试。
- 逐行审读了主控提供、此前尚未执行的 `review19-independent-probe.mjs`，确认边界后由本角色亲自执行。脚本作者注释与开发者自测不作为独立通过证据。

## 冻结与历史原字节检查

- 实际重算7文件 `SHA256(JSON.stringify(files))` 为 `7f16ed1f624d69f190f5cdbf0ea5b2ee8cfbdb8918c0a854411b9a94e5c651ad`。
- 新SQL SHA256 为 `17b3aac54ad01ab512e5e1eda7ecf0f6e8856b8eabfa22e27c3f4f7c2565823b`，40122字节。
- 实跑前后 `review19-freeze-check.mjs` 均通过：开发7、主控3、原保护60、SQL1～18共18份均匹配。被审10文件集合SHA256为 `974721e8539f70e1c22df3b7306974dbd9f8b98794174fdbbcfe4b606f42ba51`。
- 另独立对比 `review-lock18-final-hashes.json` 的294文件：全部18份旧迁移原字节相同；现有文件仅批准的7处接线/合同改动，未发现其它差异。3个新文件均在19冻结内。当前 `runtime-freeze.json` 为297文件；本报告不将其后文档更新误当已审源码。
- 详细证据：`review19-freeze-checked.json`、`review19-independent-prior18-hashes.json`、`19-independent-review-final.hashes.json`。

## 精确token与版本形态检查

- 实际SQL两处均采用 `owner-list-v1:` + SHA256小写hex；预像精确为 PG JSONB 文本 `['owner-list-v1',merchantId,全部模板的[id,version,name,EXTRACT(EPOCH FROM updated_at),该商户/该模板active计数]按id COLLATE C排序]` 的UTF8字节。空集为 `[]`。
- 独立探针从单行元组读取精确PG numeric JSON，由Node按UTF8字节C序组装预像并独立SHA256，对照v1/v2结果一致；空集及每类变更后继续核对。没有使用JS浮点代替微秒时间。
- 商户过滤与每模板active计数过滤均存在；摘要片段没有selection/snapshot/canonical/产品投影取值。继续保留外层dataVersion、同一STABLE RPC视图内的摘要和本页、逐页比较与Node末次栅栏。
- 新tag仅接受owner且templateId/templateVersion双null，必须78个ASCII字符、64位小写hex。错误namespace、短长hash、大写hex、末换行、额外字段及具体template版本使用均拒绝；旧MVCC fixture形态仍接受。

## 稳定性与冲突检查

- 真实typed store的17模板按8+8+1三页并末fence，共4次RPC；分别插入无关XID、外商户模板更新、无关prepare intent，完整列表无丢重且成功。
- 空列表、同时间模板、Unicode/引号/反斜线名称、UTC/上海/纽约与不同DateStyle均通过；增加1微秒准确触发旧版本409。
- 两协议携旧version，在同dataVersion下仅改name、version、updated_at、增删成员、正式save/refresh，以及首次有效publish、active停用/启用/删除时均409；source dataVersion变化仍409。
- first receipt重放/复用、inactive行变化、active计数不变但sync真实移动revision均稳定；逐模板计数由[1,1]重分配为[2,0]时总数仍2，旧版本仍409。
- 本商户变化发生在页间或最后数据页之后，typed完整列表均报409；没有删除fence、吞409或重新拼混合结果。
- 正式19测试另覆盖两份20k productIds selection的分页；其数据仍是小商品fixture，不等同20,000商品/181,520媒体最大容量测试。

## 严格catalog与旧合同检查

- 在同一新内存18库施加实际19 SQL，完整catalog仅两个query definition和新增19账变化。两函数全部ACL/config/签名/volatility/security/language/返回元数据一致；其它函数、schemas/relations/tables/sequences/default ACL及重复identity inventory一致。
- 正式定向测试把两处窄表达式恢复为snapshot、只去除v1新增19 readiness账后，实际18正文逐字节相等；存储的18 base definition也与真实18一致。
- 公共RPC78、私有函数111、业务表21及19账保持；1～18 ledger保留。19 normalizer先验精确marker和两完整normalized definition，再在新clone恢复18并交全量18 validator；未覆盖ACL/GUC等真实metadata。
- 独立实跑17种有意义的目录损坏全部拒绝：缺/重19、丢18、错19名称/时间、两协议namespace漂移、19账配18正文、正文token变化、错/重read GUC、ACL扩大、签名漂移、非目标私有/写函数与identity副本漂移。重复验证、输入JSON原样及深冻结输入均通过。
- 原写35s/commit45s/lock30s/read12s、逻辑50s/HTTP55s、21 inline/两CHECK/LZ4与写函数锁序没有被19改变。

## 生产接线与实跑结果

| 本角色实际运行 | 结果 |
| --- | --- |
| `review19-independent-probe-checked.mjs` | 24项通过，约9.7秒 |
| `cloudbase-pg-runtime-template-visibility.test.mjs` | 6/6通过 |
| `cloudbase-pg-production-factory.test.mjs` | 12/12通过 |
| 后两文件同次串行离线运行 | 18通过、0失败/取消/skip，61324.5012ms |
| 冻结、原60与独立18历史字节复核 | 全部通过，0越界差异 |

生产默认harness级联19；显式旧版本选项保持原版本。正式production runtime要求精确19，旧18及更早版本在管理员初始化/持久化写入前拒启，真实数据库中admin_credentials仍0；默认19能完成正式工厂链路。离线日志为 `review19-independent-focused-factory.tap`。

实际命令（均使用 `CARD_PGLITE_MODULE=.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js`）：

```text
node --import ./tests/support/offline-network.mjs .tmp/step8cd1-20261201/review19-independent-probe-checked.mjs
node --import ./tests/support/offline-network.mjs --test --test-concurrency=1 tests/server/cloudbase-pg-runtime-template-visibility.test.mjs tests/server/cloudbase-pg-production-factory.test.mjs
node .tmp/step8cd1-20261201/review19-freeze-check.mjs
```

## 预写探针首跑记录

原探针第一次实际执行在 `bodyWhitespace` 处失败：仅在DECLARE后增加空格仍得到合法目录。源码核实既有 `normalizeFoundationCatalog` 本来按normalized tokens处理非字面量空白，裁决要求的是精确normalized definition；该负例的期待错误，不能据此判定候选缺陷。

原脚本、失败log与JSON完整保留为 `review19-independent-probe.mjs/.log/.json`。另存 `review19-independent-probe-checked.mjs`，仅把该空白负例及随后3个仅追加换行的负例替换为新增SQL token的正文损坏，保留全部其它断言并实际重跑24项通过。正式测试及冻结7+3文件未改；不把初次失败抹除或计为通过。

## 云apply结论及尚待验证

精确19可进入主控已授权的云apply及隔离Native列表验证。本角色未执行apply，也未执行大WASM容量或全量测试。独立tester的最终全量离线/生产/GC门禁、Native v1小样、最大list/full resume、各HTTP/SQL预算、Node oracle与最终双账及精确清场仍由主控按原裁决完成。

18公共大快照读取50秒失败仍是单独未解决问题。19只修模板列表token；本地PGlite通过不能替代Native最大场景或将8C/8D-1判为全部完成。若正式源码哈希变化、Native仍有409或预算失败，应停止后续准入并对新证据重新定向复核。
