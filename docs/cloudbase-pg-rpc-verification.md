# 8B 第二阶段：隔离 RPC 链路实测

状态：2026-11-30 已完成。目标 `ethnic-takin-d0ggi8k3n6caca438` / `postgres-nunj91fm`，上海 SHARED；Node.js `v24.19.0` 原生 fetch。最小 HTTP/RPC 通道畅通，探针已清理；业务 PG 适配器、21 表及正式迁移尚未实施。

本页保留B-2当时的实测与边界。后续另获授权的B-3已完成传输/错误协议和21应用表基础迁移（另1张元数据表），见[当前基础层交付](../tests/evidence/step8b3-pg-foundation-20261130/delivery.md)；B-2探针始终保持已删除，未复用为业务RPC。

## 本地存档与边界

- 分支 `chore/async-storage-interface`；重构存档 **`5b0897f14716ca1196777c7d9ebaa345ec10445b`**，父提交 `ac9206b73d03faef86b56b2d6ff54a1ea4b6bc89`。提交后工作区曾核验干净，未推送或合并。
- 提交前核对 14 份实现/测试文件 SHA256，与上一轮实际通过的候选完全一致：222 项，221 通过、0 失败、1 项 Windows 文件符号链接权限跳过。此次未改业务源码或重跑未变化的全量测试。
- 按用户补充要求创建 `.private/cloudbase-pg-verification.json`，只供验证脚本读取；`.private/`、`.tmp/` 均被忽略，提交候选及索引未检出所用 Key。凭据不写入本文或公开模板。
- 仅临时合成数据；未打开真实 SQLite、重启现有服务、创建业务表/存储桶、开通云托管或发送真实通知。此次实测记录与方案补充保留为工作区文档，没有混入上述重构提交。

## 实际结果

调用：`POST https://ethnic-takin-d0ggi8k3n6caca438.api.tcloudbasegateway.com/v1/rdb/rest/rpc/<探针函数>`，JSON 入参，`Authorization: Bearer <服务端 API Key>`。无需 TCP、数据库密码或 SecretId/SecretKey。

| 检查 | 实测 |
| --- | --- |
| 正常往返 | HTTP 200；中文、emoji、嵌套对象/数组、null、空对象/数组、布尔、换行转义、数字均深比较一致；RPC 内 `auth.role()` 为 `service_role`。 |
| 指纹基础 | PG 内建 `sha256(convert_to(canonicalText,'UTF8'))` 与 Node SHA256 相同；输入是既定字符串字节，未对 JSONB 重新序列化计算指纹。 |
| 事务控制组 | 合成标记写入后，下一次独立 RPC 读到 count=1，证明成功请求实际提交。 |
| 故意抛错/回滚 | INSERT 后抛 `PT409 / CARD_PROBE_ROLLBACK`；HTTP **409**，返回下列结构；异常标记在调用前/后均为 **0**。回滚结论同时要求指定异常、控制组提交及异常行不存在，不能用任意非2xx代替。 |
| 缺少 Key | HTTP **401**，`MISSING_CREDENTIALS`，由网关拒绝。 |
| 错误 Key | HTTP **401**，`INVALID_CREDENTIALS`，由网关拒绝。 |
| 首次正常调用 | 307.22 ms，含客户端连接建立等开销；不能解释为数据库冷启动耗时。 |
| 顺序样本 | 8/8 成功；min 67.41、p50 75.15、p95/max 103.05 ms。 |
| 并发样本 | 两轮各4并发，8/8成功且内容一致；min 64.27、p50 75.31、p95/max 179.48 ms；两轮总墙钟257.42 ms。仅小样本连通检查，不是容量或SLA承诺。 |

异常响应实录（全部为合成信息）：

```json
{
  "code": "DATABASE_PT409",
  "message": "CARD_PROBE_ROLLBACK",
  "requestId": "31b7b9ff-a7c0-4f1b-b183-758e1ef514fd"
}
```

本次 SQL 同时设置的 DETAIL/HINT **未出现在 HTTP 响应中**。未来适配器应按 HTTP 状态、受控 `DATABASE_*` 码和业务消息白名单映射现有错误，保留 requestId 排查；不能依赖原始 SQLSTATE 位于 `code`、或必有 details/hint，也不能直接向业务调用者透传任意数据库错误。

实测主脚本24次请求、10项断言全部通过，时间为 `2026-11-30T08:59:25.081Z` 至 `08:59:26.905Z`。预连通两轮各3次（第二轮收紧断言）、清理后1次也符合预期，合计31次到达网关；首轮文件曾被第二轮覆盖，已从主控当次工具记录另存为 `preflight-initial-results.json`，可与其他三份请求结果合计复核。更早的3次连通检查因沙箱DNS限制未到达网关，放行指定HTTPS脚本后成功，不计作服务错误或成功样本。

## 清理与证据

临时对象只有 `card_probe_20261130_98b6e1` schema、其中 `witness` 表（含自动主键索引/行类型），以及 `public.card_probe_echo_20261130_98b6e1(jsonb,text,text)`。没有执行旧 `001-card-stage.sql` 或正式迁移。

创建为单个 DO 事务；碰撞先停，创建时为三个对象写入本次唯一 marker 并在随后记录 OID。清理前核对 marker，按精确签名删除，全部 RESTRICT。创建/清理使用 MCP `execute + allowDdlViaExecute` 的一次性运维通道，避免为临时探针留下正式迁移版本；**未来业务 DDL 仍必须使用 applyMigration**。

清理于 `2026-11-30T08:59:32.207Z` 成功。catalog 核对：探针 schema、函数、列数量均0；public/card_app/card_admin 关系与函数仍为空，非系统 schema 名单与测试前一致。清理后再以有效 Key 调用得到 **404 / DATABASE_PGRST202**，双重确认已不可执行。正常平台审计/用量记录不属于待清理对象。

可复查的本机材料全部留在忽略目录 `.tmp/step8b-rpc-20261130/`：SQL、原生fetch脚本、脱敏结果、创建OID及前后catalog；`active-probe.json` 状态为 `cleaned_verified`。这些临时文件不纳入 Git。执行版SHA256：

- create SQL：`523ef4a0664de63c250d5ae6d4d2b13a2b18c07bab0dcddd1d707d506c9af43e`
- cleanup SQL：`1816da58742e81c2284da48d6c861299b3c8d976273deff3fb81a350e75c3731`
- fetch 脚本：`5c6c8304761146b2e47b0f976fbea68e06d19e1ff2a106eb4292157800fd2a7a`

L2独立审查由未参与编写的 `rpc_probe_review` 完成：最终版本语法及14个全内存正反例通过；曾发现并关闭回滚/认证/删除判定的假阳性、清理归属和无效mode输出路径问题。审查者未联网、未读取私钥或执行SQL；真实调用和清理由主控执行。

收尾独立核对另从实际响应重算了17份echo深比较、UTF8 SHA256、10项断言及顺序/并发分位数，并核对catalog前后相同与清理后404，结论通过。257.42ms总墙钟为脚本存档值；结果未记录逐请求起始时刻，独立核对未重算该总墙钟。

## 第三阶段拆分建议

后续进展：B-3基础表/传输层与B-4首个业务切片已按追加授权完成，当前为基础版本20261130093226加身份版本20261130113000。B-4真实HTTP的admin/商户/微信会话/核销/平台联系10组全过，8并发为1成功7个400，同身份异码为1成功1个409；另经管理DO子事务调用真实RPC证明两组晚失败全回滚。精确清场21表0，保留19RPC/23新增helper及两条迁移历史；有效低权限JWT仍未live验证，运行时入口继续关闭。当前结果与后续B-5建议见[身份切片记录](cloudbase-pg-identity-verification.md)；以下为B-2时的原始拆分，不作为重新执行旧探针的指令。

1. **传输与离线契约**：实现 HTTP 适配器的超时、错误白名单、响应类型/分页、受控RPC名称与 Key加载；用假网关覆盖提交成功但响应丢失。写操作通过 `operation_requests` 幂等，不能因超时盲目重试。
2. **版本化 schema / RPC**：先离线完成21表、新迁移及约束测试，再按阶段授权用 applyMigration 部署；核查角色/私有schema、RLS和函数内拒绝。补用真正有效的 anon/authenticated 凭据验证，不能把本次401网关拒绝算作低权限RPC已验收。
3. **逐业务切片对接**：开通/登录 → 资料/目录 → 发布/同步 → 问卷/解锁/outbox → 管理员/平台联系；每片同时交付RPC、存储命令映射、与SQLite相同输入/输出/错误的对照测试。场景/到期/uiConfig/自定义标题、旧revision/链接与v2字节指纹均是验收项。未覆盖命令不可回退SQLite或开放云端业务入口。
4. **媒体与集成门槛**：BlobStore、私有桶及媒体迁移按原后续计划另行授权；真实数据前补验最大快照/20000项选择、网关限额、日期/大整数、并发核销/发布/问卷、幂等重放、备份恢复。通知Worker保持禁用。完成隔离验证后再申请正式迁移窗口，不在本阶段读取或导入真实库。

本次未观察到推翻V1接入方式或21表设计的阻断；需补充的实测约束已同步到[方案](cloudbase-pg-plan.md)。尚未测试大报文、长事务/锁等待、真实低权限JWT、幂等业务竞态或持续负载；本次 JSONB/哈希样本通过不代表全部历史指纹迁移已通过。
