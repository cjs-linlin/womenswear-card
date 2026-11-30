# 8B-4：身份、管理员、商户与开通码切片

根目录 D:/AI-Workspace/Projects/服装平台。当前分支 chore/cloudbase-pg-foundation，已确认基线 7d3027dc08d207c7ba01aeb25bf7f7cb262e4b97。目标 ethnic-takin-d0ggi8k3n6caca438 / postgres-nunj91fm / SHARED / ap-shanghai，基础迁移20261130093226已应用，21业务表预期全0。

用户授权：版本化RPC迁移及本切片异步适配器、离线契约测试和目标云端合成集成测试（含并发/幂等/异常回滚）、强制清场21表归零、全量回归与当前分支一次本地commit。禁止push/merge、真实SQLite/资料、重启现有服务、云托管、真实微信code2Session或通知。只有主控有界脚本读取.private中的CloudBase Key，不打印任何Key/密码/原始会话或开通码，其他角色不得读取.private或执行云写入。

运行时硬门槛：全部66命令未完成前createStore/createAdminAuth的cloudbase-pg仍拒启。只通过显式测试夹具构造本切片；未实现命令明确未实现，不回退/混写SQLite。SQLite既有行为和断言不改。

## 已确认输入

docs/cloudbase-pg-plan.md、docs/cloudbase-pg-rpc-verification.md、cloudbase/README.md、当前 foundation SQL/schema-contract/client/error-protocol；local-merchant-store、local-wechat-auth、local-admin-auth、local-ops、local-platform-contact与其路由/测试。现有264项测试263过0失败1Windows文件symlink权限条件跳过。

目标域：管理员凭据/epoch/登录会话/限流/Origin与Cookie/退出、审计写查；平台联系方式（SQLite platform_settings在V1合入PG system_settings，不新增同名重复业务表）；商户建档/列表详情/配置/状态与到期；邀请生成及状态/微信AppID/核销；未绑定身份、摘要会话签发/校验/过期/撤销、并发核销绑定。平台媒体本轮无真实上传，未实现媒体命令不得伪装完成。

## L3同一独立分析任务

两位新上下文分析者只读同一输入，不看对方结果，各写唯一专属.tmp报告。在限定范围内提出可直接实施的方案，重点裁决以下接口与风险，不设计后续资料/目录/问卷/媒体业务：

1. 精确盘点SQLite各命令输入/输出/错误类/code/status、时间与排序、配置默认与更新字段、管理员epoch/密码验证/Origin/Cookie/限流同步接口；哪些纯校验可复用/抽出且不引入SQLite/磁盘依赖。
2. 具体public RPC/私有helpers和适配器命令映射；service_role guard、业务会话与管理员权限校验、scrypt放Node、CAS/锁顺序；admin错误如何在CARD_ERROR_V1中保持既有AdminAuthError身份而不混成MerchantStoreError。限流要求如何与现有同步checkLoginAttempt及21表归零边界兼容。
3. 开通码并发核销、自然唯一键、幂等scope/key/hash/result（不得缓存明文token/码/密码）、重放当前权限复核、失败回滚；保留实际SQLite的400/409区分，不能仅为“冲突”文案改断言。
4. 可清理的云合成夹具方案（基线21表0，测试限定唯一前缀/记录清单，finally清理精确测试行并确认21表0，保留2条迁移历史）；故障注入应如何做到不留生产后门，原子迁移及完整离线/云验收清单。

L3顺序：A/B独立结果→新裁决→分路径开发→独立审查/独立测试→主控部署与真实云并发/清理→本地提交。常规实现选择已获授权，自主决定，不重复询问；不得借新函数开放万能SQL或放宽错误/权限门槛。完整验证后才报完成。
