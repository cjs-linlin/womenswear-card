# 临时函数超时探针 DDL 独立审查

结论：下列两份冻结 DDL 在本次最小、隔离超时探针范围内通过独立审查，未发现需要阻断落库的 P1/P2。可由主控执行 probe 迁移，使用原生 HTTP 验证两个固定探针，再执行 cleanup 迁移。此结论不证明 CloudBase 网关会提升函数级 statement_timeout，也不代表容量问题已解决。

## 范围和哈希

| 正式迁移 | SHA256 |
| --- | --- |
| `20261201100000_card_rpc_timeout_probe.sql` | `8f70e26803531efa4cd2eaf6864c4cf2dea628ddb5468875a5bac9d5ba7b2f74` |
| `20261201100100_card_rpc_timeout_probe_cleanup.sql` | `c58bd331b3aa8dbac6fc687a1df3b86345326dd95e5f23ec7b8c0bc49b12ec98` |

读取文件和离线验证结束时再次核对，均与主控冻结值相同。独立证据为 `review-timeout-probe.mjs`、`review-timeout-probe.json`、`review-timeout-probe.log` 和 `review-timeout-probe-manifest.json`。未改正式开发文件/迁移/测试，未读取 `.private`、容量 A/B 报告，未连接真实云或操作既有服务。只在自建 PGlite 临时数据库中执行离线 SQL，未执行两个探针的原始 pg_sleep 正常路径。

## DDL、权限和数据边界

Probe 迁移 5–9 行要求已有容量迁移标记，并拒绝任一既有确切无参签名、版本或名称碰撞。12–34 行只新增两个固定无参 jsonb 函数，均为 VOLATILE、SECURITY INVOKER，固定 `search_path=pg_catalog,pg_temp`。两个函数的第一条可执行语句都是既有 `card_app.assert_service_role()`（17、29 行），函数体只读时钟/GUC及固定 sleep，没有业务表读取或写入，也没有动态 SQL或调用方控制的时长/配置。

长探针固定 sleep 8.5 秒、函数配置 statement_timeout=12s；短探针固定 sleep 1.5 秒、函数配置 statement_timeout=1s。ACL 显式撤销 PUBLIC/anon/authenticated 并只授 service_role EXECUTE（23–24、33–34 行），无 grant option。没有 ALTER ROLE、ALTER DATABASE、ALTER SYSTEM、全局配置或服务重启动作。35–36 行唯一持久数据增量是一条 card_meta 迁移账。

Cleanup 5 行要求 probe 账记录；9–10 行只 DROP 两个确切 `public.name()` 无参签名，无 CASCADE、通配、业务 DELETE 或权限放宽。11–12 行新增 cleanup 账，保留 probe 和全部旧账。两份迁移均由 BEGIN/COMMIT 包住。

## 离线编译和目录恢复

独立运行 `node .tmp/step8cd1-20261201/review-timeout-probe.mjs`，成功退出：

- 实际按十迁移基线编译并执行两版，迁移账数量 10→11→12；原十条账记录包括 applied_at 逐值不变，新两条版本/名称/contract/table_count 精确匹配。
- Cleanup 后两个探针均不存在；以现有 `RUNTIME_CATALOG_SQL` 比较全部目录字段，除 ledger 外与原十迁移基线深度相等，包括旧函数定义、GUC、ACL、表、索引、策略和既有权限。不是只检查两个名称消失。
- 21 张业务表在执行前后逐表 count=0。`pg_db_role_setting` 执行前后完全一致。
- 缺容量标记、既有探针签名碰撞、重复 probe 均以 CARD_TIMEOUT_PROBE_GUARD 拒绝；probe 前直接 cleanup 以 CARD_TIMEOUT_PROBE_CLEANUP_GUARD 拒绝，目录/账本不变。
- 单独建立一个依赖 short 探针的离线 view 后执行 cleanup，第二个 DROP 实际返回 2BP01；事务回滚恢复已先执行 DROP 的 long 探针，两函数和 11 条账均保留。移除该离线 view 后再执行 cleanup 成功，验证了无 CASCADE 及晚失败原子回滚。

## 实际拒绝访问和函数 GUC 恢复

实际目录检查两个函数的非 owner ACL 精确等于 `{service_role,EXECUTE,grantable:false}`，不是只匹配 GRANT 文本。`has_function_privilege` 对 anon/authenticated 均 false，对 service_role 为 true。

实际执行 8 个拒绝场景：两个函数分别由 anon/authenticated 调用，即使 JWT role 字段人为设置 service_role，仍由 SQL ACL 以 42501 拒绝；数据库 role 为 service_role 时，JWT role 为 authenticated 或空值，均由首句 guard 以 42501/CARD_ROLE_REQUIRED 拒绝。这些调用不会进入 sleep。

调用方离线 session 的 statement_timeout 设为 17s，各拒绝调用后均仍为 17s，current_user/JWT role 值不被函数改变；最后恢复初始 session timeout=0。此项验证异常退出的 GUC 栈恢复及访问边界，没有用 PGlite 计时推断网关是否支持 hoist。

## 账本与正式运行合同的衔接

这是已确认的后续收口事项，不能把“目录已恢复”写成“当前正式 factory 可启动”：cleanup 刻意保留两条历史账，使 ledger=12，而现有 `runtime-schema-contract.mjs:101–106` 仍要求精确九/十迁移集合，`20261201093000_card_runtime_capacity.sql:396–399` 的 readiness SQL 仍要求十条版本，`production-runtime.mjs:66–70` 仍要求 exact10。

独立实际结果：十迁移基线使用正确 service 上下文 readiness 成功；cleanup 后其余目录相同而 validator 返回 `runtime.ledger.exactVersions`、`business.ledger.exactVersions`；同一正确 service 上下文实际 readiness 返回 PT400/business_rpc_invalid。后续统一正式迁移及合同更新须精确认可这两条保留历史，并保持对未知版本/额外函数的拒绝，不能宽泛跳过 ledger 检查。最小探针期间主控可通过原始隔离 RPC 验证，此衔接不阻断本次两份 DDL 的探针用途。

## Native 证据门槛

后续是否支持函数级预算提升，至少要同时观察原生 HTTP：长探针 200 且真实耗时约 8.5 秒，短探针返回 statement timeout 对应 DATABASE_57014 且真实耗时约 1 秒。仅看到返回体的 configuredTimeout/current_setting=12s 不足以证明；离线编译、函数 GUC 目录或本报告也不足以证明。

本审查未执行真实 HTTP，不预判结果。主控应在探针结束后执行已审查的确切 cleanup 并回读函数不存在、两条历史账存在、业务表保持原状态；完整容量验证及新的统一裁决继续按其独立流程办理。
