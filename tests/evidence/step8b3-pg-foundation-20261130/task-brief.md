# 8B-3：传输、错误协议与21表基础迁移

## 用户授权与保留边界

根目录 D:/AI-Workspace/Projects/服装平台。基线提交 5b0897f14716ca1196777c7d9ebaa345ec10445b；既有4份实测/方案/记忆/里程碑文档修改须保留并纳入最终本地提交。目标 ethnic-takin-d0ggi8k3n6caca438 / postgres-nunj91fm，SHARED，上海。

已确认输入：docs/cloudbase-pg-plan.md（V1）、docs/cloudbase-pg-rpc-verification.md，当前SQLite业务源码和异步门面；原221项适用离线测试及1项Windows权限条件跳过。用户现明确授权完成原生fetch客户端、业务错误协议、完整21应用表DDL/约束/索引/迁移记录/辅助错误函数，经确认目标无业务数据后用版本化迁移落库、只读结构核验、回归与一次本地commit。

禁止push/merge、真实SQLite读写、现有服务重启、云托管、真实通知、真实数据导入。业务RPC切片尚不在本步实施范围；不为未完成切片启用云业务store，不回退或混写SQLite。不得打印凭据；只有主控的有界云验证脚本可读取.private配置，其他角色不读.private、不执行云写入。

## 复杂度与角色

本步按L3实施（新协议与21表基础架构落云）：两个新独立分析上下文收到本说明及同一输入，分别只读提出实现/兼容/测试方案；两份提交后由新独立裁决角色定案，再由开发角色实施、另行独立审查与独立测试。主控负责集成、云环境与迁移执行、脱敏证据和提交。设计已获用户确认；本步常规实现选择自主完成，不重复申请已有授权。

## 分析问题（同一中性输入）

1. 如何保留MerchantStoreError(code,status,message)身份和现有400/401/403/404/409/429/503语义；MESSAGE协议、白名单、错误信息脱敏、网关DATABASE_*包装与无DETAIL/HINT的具体约定。
2. 原生fetch客户端接口、Key/域名配置校验、超时覆盖响应体、取消/有限重试；哪些HTTP或RPC可证明安全读或幂等，如何避免提交后丢响应导致重复写，如何离线测试。
3. V1的21表与当前SQLite字段/可空性/唯一性/复合FK/JSONB、旧revision/v2 fingerprint/分享链接的精确DDL；独立于应用21表的迁移记录如何与CloudBase applyMigration历史配合；私有schema/角色/RLS/辅助错误函数的最小部署边界。
4. 目标空库核查、版本化迁移安全预检/失败处理、只读核验清单；离线PGlite与现有全量测试如何覆盖这些约束。旧001-card-stage.sql如何标记过时但保留旧测试。

分析者不得读取另一个分析结果，不修改正式源码，不读.private；报告回主控并写各自专属报告文件。关键差异须对照真实源码/测试/官方文档，不凭SQL惯例臆测字段。不擅自缩减业务限制或新增约束改变兼容行为。

## 验收

- 新客户端/协议独立可测，SQLite路径无联网/依赖副作用；超时/重试/未知错误/中文/密钥不泄漏有真实离线测试。
- 21应用表与独立元数据计数明确；PK、复合FK/唯一键、关键索引、JSON类型、RLS/权限、辅助错误协议与迁移记录离线验证后才部署。
- 目标当前无业务数据、迁移由applyMigration按本地相同SQL文件执行，远端记录和实际catalog符合预期；核验SQL只读，无真实业务写入。
- 原测试不放宽断言，适用221项保持通过，新增测试通过，Windows原权限跳过单列；独立审查/测试有证据。
- .private/.tmp/真实库不入Git，旧文档及本轮改动形成一个本地commit，不push/merge。

## 实际角色与裁决

独立分析A、B均在无继承上下文完成：b3_analysis_a先提交，b3_analysis_b后提交；主控收到两份完整结果后才启动新的b3_arbiter。分析报告及正式裁决保存在本项目忽略目录 `.tmp/step8b3-pg-foundation-20261130/`，主控未向任一分析者透露对方结论。裁决通过后才启动独立开发者b3_client_developer和b3_schema_developer，各自唯一写路径，无共享文件写入；共同协议tuple由client开发者先冻结，再由schema开发者镜像。

裁决摘要：CARD_ERROR_V1的code/messageKey静态tuple协议；复用现有MerchantStoreError；异常HTTP状态/网关码/tuple一致才映射。所有写1次，已证明safe-read至多2次；没有生产写幂等描述符。19张card_app+2张card_admin应用表，另card_meta元数据1表；2个private invoker helper，无public业务RPC。全部变更及记账用单DO迁移并经applyMigration执行。保留旧指纹（包括补齐后不再等于canonical的旧v2）、同内容多revision/旧分享、可空contact/questionnaire/grant、旧binding历史任务。旧SQL只增加弃用注释并改README，执行正文和原测试不改。

主控截至裁决仅完成了元数据查询和私有配置本地受控校验，尚未执行云DDL。后续独立审查/测试和实际落库结果以交付记录为准。
