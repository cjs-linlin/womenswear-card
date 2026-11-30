# 8B-3 交付：传输/错误协议与21表基础层

2026-11-30 完成。根目录 `D:/AI-Workspace/Projects/服装平台`，分支 `chore/cloudbase-pg-foundation`，父基线 `5b0897f14716ca1196777c7d9ebaa345ec10445b`。本轮将B-2未提交实测文档与B-3一起作一次本地存档，最终commit见本分支git log；未推送、未合并。

## 已实现

- 新增 `src/server/storage/cloudbase-pg/{config,error-protocol,rpc-registry,client,schema-contract}.mjs`。配置/导入无文件或网络副作用；精确目标HTTPS/Bearer服务端Key；总deadline覆盖请求/完整body/等待/解析，按真实字节限额、取消/晚到结果清理。可信safe-read最多2次；write仅1次，无幂等写描述符或自动回退。
- 201个静态错误tuple严格对应现有code/status/中文，以 `CARD_ERROR_V1:{code,messageKey}` MESSAGE + PT状态传输，不依赖DETAIL/HINT。真实SQL→已实测DATABASE_PT封装→真实client离线逐项通过。复用原MerchantStoreError，保留413/415及历史500；动态题目文案仍由原Node校验产生。未知网关/数据库/Key401/缺RPC404均为受控backend503，不引发用户误重新登录。
- 版本化单DO迁移 `cloudbase/migrations/20261130093226_card_foundation.sql`；19张card_app+2张card_admin应用表，另card_meta.schema_migrations一表及2个private invoker helper。迁移碰撞拒绝、全部DDL/ACL/记账同事务；旧指纹/分享保留，canonical辅助摘要非唯一且校验字节/内容，NULL及历史关联语义保留。
- `cloudbase/verify/foundation.sql` 与纯schema-contract模块提供同一只读catalog查询、精确合同、显式21表计数与独立迁移账查询。新SQL固定LF，避免跨平台换行漂移。
- `src/server/cloud/001-card-stage.sql`仅新增废弃头注释，执行正文逐字节等同父基线，旧测试断言未改；README明确禁用于当前SHARED部署。业务store的cloudbase-pg分支仍拒启，没有部分切片混入SQLite。

## 目标落库与只读核验

环境 `ethnic-takin-d0ggi8k3n6caca438` / `postgres-nunj91fm`，ap-shanghai，SHARED，PG17.11。写前再次确认无应用表/schema/function/column、平台迁移0；25个平台系统表不是业务数据，未读取其内容。

`applyMigration`任务 **task-2e712ab5f97f4656** 于北京时间 **2026-11-30 18:54:33** 终态Succeed。平台历史和card_meta均只记录版本 `20261130093226 / card_foundation`；meta合同1、应用表数21。不是只凭task受理宣称完成。

| 实际核验 | 结果 |
| --- | --- |
| 表与业务数据 | 21应用表逐表0行；独立meta表1行 |
| 字段 | 应用137列，含meta共142列，类型/NN/默认/生成/排序规则匹配 |
| 约束 | 22PK、11UNIQUE、51CHECK、21FK，共105；列序/引用/表达式/有效态全部匹配 |
| 索引/序列 | 52索引（含唯一键索引）、2 identity序列；方向/谓词/GIN/operator class等匹配 |
| 权限/函数 | 22表RLS、无匿名policy；显式schema/table/sequence/helper ACL匹配，meta不授运行角色；2私有helper完整正文匹配，public新增RPC为0 |
| 完整比较 | 云catalog合同校验`[]`，规范化后与同文件离线catalog深比较完全一致；并非只对数量或guard片段 |
| 真实新client | 有效Key到不存在RPC：HTTP404→受控503；合成无效签名：HTTP401→受控503；各1次，无业务写入 |

本地文件32639字节，SHA256 `e734375e771a7c35abe4da46a9b85fc4bf99cd93a349adf55400214ff4edb580`。平台Query回读32638字节，SHA256 `81b2122c43744dd498dbb8fe4e30a8f6ae7fa5fde7633c177acdb5df0edad4b7`；**只差最后1个LF**。比较脚本仅接受原字节相同或这一精确差异，不用一般trim。再次只读plan为applied/version_matched、无冲突、Checksum空，不能称checksum_matched；未改已应用SQL、重推或repair。

完整新增/修改/废弃标记清单及实现文件SHA见 [candidate.json](candidate.json)；脱敏云核验结果见 [cloud-verification.json](cloud-verification.json)，测试文件清单见 [test-files.txt](test-files.txt)。

当前权限显式处理；schema级默认REVOKE不能取消全局默认函数EXECUTE，因此未改全局默认权限。后续每个迁移仍须显式ACL与guard核验。[PG17官方说明](https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html)

## 验证与独立性

- L3真实角色：b3_analysis_a、b3_analysis_b分别在新独立上下文分析；两者完成后新b3_arbiter裁决；client/schema开发独占路径；未参与实现的b3_reviewer广审和b3_tester全量。关键修正已落实：历史v2不能被新canonical约束误拒、默认权限语义、监听器清理异常不能覆盖成功/业务错误或泄漏原消息。
- 开发者：传输/协议33/33；foundation9/9；旧原型1/1。独立审查另跑40项专项与15类实质漂移/保密反例，无P0/P1/P2。主控补证只读云查询后，审查者独立对存档重算完整catalog、单LF差异和双账一致，不称其本人联网测试。
- **独立全量：264 tests，263 pass，0 fail，0 cancelled，1 skipped，193257.9638ms，exit0。** 原221适用项保持，新增42项通过；唯一原Windows文件symlink权限条件跳过，未放宽断言。42个测试文件、179逻辑文件测试前后hash无变更，13开发冻结hash均匹配。
- 全量预置PGlite0.5.17（内核PG18.7），Node24.19.0，Chrome158.0.8127.38；offline-network拒绝非回环TCP。仅为测试新建回环服务/独立headless实例；沙箱EACCES后相同命令通过require_escalated自动审核，仍禁外网。实际云PG17.11完整结构对比另行通过。
- 全量仅覆盖了一份旧step8a JSON，已把生成字节归档本轮.tmp后恢复父基线；截图未变。测试后仅规范旧SQL新增3行注释的LF，原正文bytes不变；plain git diff --check及旧原型1/1再次通过，关闭P3。正式首迁移/客户端逻辑均未改动。

完整命令：

```powershell
$env:CARD_PGLITE_MODULE = (Resolve-Path '.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js').Path
$files = @(rg --files tests -g '*.test.mjs')
node --import ./tests/support/offline-network.mjs --test --test-concurrency=1 @files
```

raw日志、分析/裁决/开发/独立报告、云catalog/双迁移账/Query回读、执行前后hash与临时验证脚本均在忽略目录 `.tmp/step8b3-pg-foundation-20261130/`；只将本摘要、脱敏核验摘要、候选hash和测试清单纳入本地存档，不提交临时文件或私有配置。

## 范围和B-4建议

本轮未打开真实SQLite、不读导真实资料、不重启现有服务、不改小程序/AppID、不建存储桶/云托管、不发真实通知、不Git推送/合并。Key仅从本地.private读取用于两次明确只读HTTP验证，业务启动不加载；它不出现在日志、报告或提交中。

B-4首片建议限定为 **账号建档/查询、发码与审计、微信身份/摘要会话创建撤销、开通码核销绑定**：code2Session继续Node完成，数据库原子RPC校验当前会话/AppID/账号状态/到期/未绑定/未核销，邀请核销及绑定与审计同事务。operation_requests与该写入同事务实现后才考虑同key/hash幂等重放；须验证并发只成功一次、跨账号拒绝、到期/撤销、响应丢失与重放，以及真实网关业务400/401/403/409和有效低权限JWT拒绝。先合成数据对照SQLite，不开放未覆盖的完整云业务入口。

资料目录/媒体、发布同步、问卷/联系/outbox、后台平台设置按后续切片；媒体/备份恢复/真实迁移窗口另行启动。新helper本轮未live HTTP逐状态回放，动态问卷参数、大报文/20000项选择、持续负载、生产幂等和完整云store不属于当前已验收能力。
