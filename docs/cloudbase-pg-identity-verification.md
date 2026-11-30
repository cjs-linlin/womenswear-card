# 8B-4 身份、管理员、商户与开通码切片

状态：已完成隔离验收并清场。目标为 `ethnic-takin-d0ggi8k3n6caca438` / `postgres-nunj91fm`，继续使用已确认 V1 的 21 张业务表，不导入真实资料。

## 实现范围

新增版本 `20261130113000_card_identity`，在同一原子 DO 内创建 19 个具名 public RPC、23 个 private helper、精确对象 ACL 及第二条应用迁移记录。原基础迁移 `20261130093226_card_foundation`、201 个错误 tuple、原 2 个 helper 和原测试断言保持。新增函数为 SECURITY INVOKER，固定 `search_path=pg_catalog,pg_temp`、全限定对象名，首句校验 service_role；管理员业务还需持久会话摘要、当前凭据 epoch 与到期校验，owner 从会话确定身份及账号归属。

适配器仅由 `createCloudbasePgIdentityFixture({client,...})` 显式构造，所有方法异步，`runWithContext` 使用 AsyncLocalStorage 隔离每次请求。`createStore/createAdminAuth({backend:'cloudbase-pg'})` 仍在加载适配器前拒启，无自动读取 `.private`、SQLite 回退或混库。

本片完成 15/66 个命令：

- 商户：getMerchant、getMerchantDetails（带 appId）、createMerchant、updateMerchantConfig、setMerchantEnabled、issueInvite（微信 appId）。
- 微信：createWechatSession、getWechatSession、redeemWechatInvite、revokeWechatSession、revokeMerchantWechatSessions、listWechatMerchants。
- 平台及运营：getPlatformContact、savePlatformContact、getAdminOperations。

其余 51 个命令明确报 `storage_capability_unimplemented` / 503。listMerchants、redeemInvite、findMerchantForIdentity 及详情/发码的无 appId 分支具有开发身份语义，不用微信绑定结果冒充；平台二维码上传/字节读取仍属未实现媒体域。管理员另外实现 login/requireSession/revoke 三个持久命令及原五个同步 HTTP 方法。

## 事务、时间与幂等

19 RPC 使用固定 `card_identity_v1_` 前缀，读参数为 `p_context,p_args`，写增加 `p_request`，返回 JSONB。结果只含持久原值；Node 使用原纯函数解析 UI 预设、ISO 时间和公开投影。scene_type、expire_at、ui_config 的 PATCH 省略、覆盖、null 重置及停用/到期区分保持。

所有 12 个写 RPC 在读写业务表前取得事务锁 `8042026113001`，本阶段按顺序执行。此取舍降低写吞吐，避免身份跨商户核销、全局清会话、停用、退出及凭据轮换的锁顺序冲突；不代表生产容量已验收。

请求使用逻辑 `nowMs` 与真实墙钟 `clockSampleMs` 的双采样。读语句按 DB statement_timestamp 累计耗时；写 RPC 取得锁后用 clock_timestamp 重新校正逻辑时间，再鉴权和检查到期。显式重放每次重新采样，不固定旧的鉴权时间。Node 结果投影也累计耗时，保留离线可注入逻辑时钟，并修正正常请求等待后越过到期边界的问题；合法负毫秒到期日期仍可读写。

`newEnvelope()` 的 requestId、issuedAtMs、实体 ID、原始 token 与开通码只保留内存。SQL 只接收摘要，复核 canonical 请求的内容和 UTF-8 SHA256；scope 从 actor 推导，不能由调用方声明。`operation_requests` 与业务写入在同一事务提交，只存摘要与脱敏结果，不存 canonical 原文、密码、原始 token、开通码或密码校验器。

同一信封、同参数可显式重放；异参报 idempotency_conflict/409。重放仍检查当前会话、epoch、商户状态与到期；撤销后不从旧结果绕过权限。写 HTTP 仍只尝试一次，丢失信封时不盲换 requestId 重做未知写。发码/签发返回的明文只能由原内存信封恢复。

开通码核销在锁内校验有效会话、既有绑定、AppID、未使用和到期，再完成绑定 CAS、核销 CAS 及幂等结果。保持 SQLite 的错误区别：不同未绑定身份抢同一码，严格 1 成功、其余 invalid_invite/400；同身份再绑定为 identity_already_bound/409。

## 管理员与错误协议

scrypt 仍在 Node，固定 32768/8/3、64MiB；凭据来源、用户名、校验器或 policy 实质变化才 CAS 轮换 epoch 并撤销会话。KDF 后签发会话再次核对 epoch；旧实例 requireSession 为 401、login 为 503。Cookie、Origin、重复 Cookie 拒绝与绝对到期保持。

原同步限流仍是每进程 60 秒窗口：全局 30 次、socket IP 10 次，KDF 并发最多 2。没有把限流塞入 operation_requests，也没有声称已具备多副本共享限流。正式运行时入口继续关闭。

原 `CARD_ERROR_V1:{code,messageKey}` 及 HTTP/PT/DATABASE_PT 一致性检查不变。新增独立白名单：7 个原管理员错误恢复同一个 AdminAuthError；identity_rpc_invalid/400、idempotency_conflict/409、storage_capability_unimplemented/503 恢复 MerchantStoreError。默认 B-3 解码器及 201 项注册表不扩大；切片客户端只接受已登记扩展解码器。未知 SQL、网关凭据失败、损坏协议和传输故障为受控 503，不打印数据库原文或密钥。

## 验证记录

最终迁移 SHA256、独立审查、全量测试及真实云数据见本轮 [交付记录](../tests/evidence/step8b4-identity-20261130/delivery.md)：

| 检查 | 结果 |
| --- | --- |
| 本地共享场景、原 client/SQL/adapter、两次晚失败与精确清场 | 修复后由主控及独立审查/测试实际重跑，全部通过 |
| 迁移同文/任务终态/双账/完整 catalog | Succeed；回读仅省末尾单个 LF；双账各 2 条；严格 catalog 通过 |
| 真实 HTTP 8 人抢码、同身份两码、重放/注销/到期/平台/admin | 10 组全部通过；8 抢 1 为 1 成功/7 个 400；同身份两码为 1 成功/1 个 409 |
| 云端真实 RPC 写后抛错与完整回滚 | 建档/审计/幂等、绑定/核销/幂等两组通过，前后业务状态一致 |
| 全部在途结束后按精确 manifest 清理，21 表逐表 0 | 已清理并逐表确认；清场后完整 catalog 与迁移后逐值相同，无临时对象 |
| 原 264 项及新增离线回归、独立审查 | 301 项：300 通过、0 失败、1 原 Windows symlink 权限跳过；新增 37 项全过，审查无未关闭 P0/P1/P2 |

真实执行 runId 为 `3b22203d-fade-4069-b134-e172f806b3da`。93 次 RPC 的 p50/p95 为 89.78/532.16ms，最大 926.63ms；另有 2 次缺失/错误 Key 请求均为网关401。这里只是本次短样本，8 抢 1 的记录耗时含随后8次状态读取，不作为纯并发阶段耗时或容量指标。

云脚本 `tests/cloud/cloudbase-pg-identity.mjs` 必须显式带 `--run-cloud-identity`，不在离线 `*.test.mjs` 自动集合中。唯一私密文件为 `.private/cloudbase-pg-verification.json`；公开证据只保留合成统计和受控错误，不含 Key、密码、token、开通码或校验器。每次 run 的 ID/摘要清单和精确清理 SQL 位于忽略的 `.tmp`，失败也必须执行管理通道清理并只读确认全 21 表。

晚失败验证通过管理通道 DO 子事务调用本片真实 RPC，先确认业务/审计/幂等行已产生，再抛固定业务异常并精确捕获，断言所有行回滚；另测核销的绑定/used_at/幂等全回滚。HTTP 错误解码单独实测。没有把管理通道回滚冒称 HTTP 故障注入，没有部署测试故障开关或额外数据库对象。

有效低权限云 JWT 尚未提供时只能记“未 live 验证”；缺失/错误 Key 的 401 与内存角色模拟不能替代该项。PG 的 databaseBytes 使用 21 个应用关系及其索引的实际字节口径，区别于 SQLite 的页数口径；媒体统计读取对象元数据，不代表真实对象上传验收。

## 下一片建议

8B-5 沿 Content 接口拆为资料聚合草稿、分类/标签、商品三个增量：保持 profile.name 与管理名独立、模块自定义标题和 UI 场景规则；保留 ASCII NOCASE、原排序、引用归属、商品归档及分类/标签删除语义。草稿写入、引用检查、data_version 与去重在单个 RPC 中完成。问卷保存应保留三档模式和版本规则，访客提交/通知、发布快照与旧链接、真实媒体上传另片验收。继续使用显式夹具与合成数据清场，66 命令完成前不打开运行时入口。
