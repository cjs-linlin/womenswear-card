# 8C / 8D-1 私有媒体与生产运行时验收

目标：`ethnic-takin-d0ggi8k3n6caca438`，上海 SHARED PG。分支 `chore/cloudbase-pg-foundation`，基线 `5f6c91a2cf4f6d3b9c1bf289ad0347f621b44af0`。**按用户确认的核心范围完成；极限读取门禁明确保留。**

用户已确认必要的版本化 RPC 增量，并确认本轮按核心业务收尾，将极限完整读取、完整 Node 快照／指纹核对与目标规格峰值 RSS 留作同区域部署前门禁。没有降低原 20,000 商品上限、放宽旧断言或把极限失败记成通过。原 4 项隔离无头 UI 回归另已明确授权，只使用新临时 profile 与测试回环服务。确认范围见 [accepted-scope.json](../tests/evidence/step8cd1-20261201/accepted-scope.json)。

本轮未推送、合并、打开真实 SQLite、重启原有服务、开通／部署 CloudRun、操作既有桌面／浏览器／微信，未发送真实微信或 WeCom 通知。生产不自动读取本机 `.private`。

## 实现与正式入口

- `createStorageServices` 组合 63 个业务命令、管理员认证与 BlobStore；3 个开发身份命令按 V1 返回生产策略拒绝。SQLite 仍为默认；PG 必须完整配置且显式 `CARD_CLOUDBASE_PG_ENABLED=1`，缺项或目录不符拒启，不回退 SQLite。
- 专用私有桶 `card-business-private`，`public=false`，前缀 `business/v1/`，单对象 16 MiB。桶与对象启用 RLS，没有低权限公开策略。未开启 FORCE RLS 不代表允许公开读。
- 云端先持久化操作清单并上传不可变对象，再校验类型、长度、SHA-256 和 PG 归属后提交元数据；ID 稳定。提交结果未知时保留字节并对账，不凭一次失败响应删除。
- 5 个媒体命令及 7 条原图／裁剪图／视频／封面／公开资产／联系二维码／平台二维码路径保留后端鉴权。支持上游 Range、HEAD、206 和 416；部分读取不冒称完成全文件 SHA 校验。快照只存稳定 ID 和元数据，不存临时签名 URL。
- 安全孤儿回收仅扫描对象元数据，通过 PG 权威引用核对和封存围栏后删除；持久 CAS 检查点支持重启和有限回绕。维护入口 `node src/server/media-maintenance.mjs --once --limit=100`，没有新建定时资源。
- 发布使用分段准备和事务提交，持久操作句柄支持源已变化、新会话／新进程后恢复首次回执，abort 围栏阻止迟到提交。保留 `v2:`、旧 revision／指纹／分享链接与到期契约。

## 最终云端核心验收

原生 Node fetch 通过正式工厂访问真实 HTTP Data API 和私有存储，run `7854e4d4-d739-45b8-acfc-1e2409b52cab`，**6 组全过，107 RPC**；此次样本 p50 84.93ms、p95 201.02ms。只代表该轮本机链路测量，不构成生产 SLA。见 [final-core.json](../tests/evidence/step8cd1-20261201/final-core.json)。

1. 私有图片原图／裁剪图、视频／封面上传及精确字节读取，匿名和跨账号拒绝，Range。
2. 封面上传故障后的操作封存与对象补偿，无半写媒体或误删已提交对象。
3. 四并发发布只产生同一 revision／链接；标题冻结，required 问卷后才读私有联系 QR，平台联系读取；通知关闭。
4. 两个孤儿被回收，重启后较小新键仍被收集；正常业务对象完整 GET 为 0。
5. 提交响应丢失后修改源，新运行时／新会话仍恢复首次结果；abort 后迟到 commit 被拒绝。
6. 新隔离生产 HTTP 服务的 `/admin/`、健康接口、授权视频闭区间／开放末尾／后缀／HEAD／416。

图片是真实 PNG 字节；视频是合成 MP4 协议夹具，不能宣称真机解码播放已验。测试管理员、身份和通知配置均为合成值，真实外发为 0。

## 版本与清场

最终第 20 版 `20261201153000_card_public_read.sql` 已应用，任务 `task-b4de1fb2bfef446a`，11:33:19+08 成功；本地 SHA-256 `a89f83c2a27eeafc233bd079d8cb01b303638d4ae3034f36ecf97e179fb2a183`。历史迁移只追加，不重写。临时超时探针已通过第 12 版删除。

最后核心测试清场后，全目录校验连续两次返回空差异且不改变输入：**20 条迁移、79 公共 RPC、111 私有函数、21 业务表及 1 元数据表**。不是只核条数，包含精确函数定义、ACL、RLS、列、约束和索引；见 [final-catalog20-verification.json](../tests/evidence/step8cd1-20261201/final-catalog20-verification.json)。

原极限夹具与最终 core 夹具均按各自 manifest／精确 ID 与摘要清理，带归属 guard，没有 TRUNCATE、级联删除或删除桶。最终只读查询逐一确认 **21 张业务表全 0、全部 storage.objects 为 0、业务桶仍私有、20 条迁移保留**，见 [逐表清场记录](../tests/evidence/step8cd1-20261201/final-cloud-cleanup.json)。

## 大内容实测与保留门禁

最大夹具保留 20,000 个满字段商品和 181,520 个独立公开媒体元数据；大量数据仅为合成 PG 元数据，代表性实际对象另做真实存储测试。没有上传 181,520 个文件。

- 第 18 版首次新指纹／新快照真实生产 HTTP 准备 21.198s、提交 40.408s 均 200，规范快照约 213MB。两条原快照 CHECK 保留，压缩只在函数内局部使用 LZ4。
- 普通并发写在连接池获取阶段收到完整 `DATABASE_PGRST003` 后，同 requestId 和相同报文有限重试成功。另有独立锁见证：同一阻塞关系持续约 9.95s，写 RPC 一次 10.619s 返回 200，去重记录恰一行，结束锁为 0。不能把短锁样本冒称超过 8 秒。
- 第 20 版最大公共整卡读取返回 HTTP 200，9.291s 收到头，声明 **215,875,334B**、未压缩；50.006s 总预算仅收到 **77,259,496B**，受控失败，未完成 JSON／完整 Node oracle／生产 HTTP 峰值 RSS。显式 gzip 请求仍未协商压缩。保留 [原失败](../tests/evidence/step8cd1-20261201/candidate20/maximum-public-read-failed.json)。
- 四个 8192 资产小页并发均 200，共 8,083,613B／7.421s，按秒合计峰值约 1.98MB/s。该结果仅是本机到目标网关观测，**不是官方带宽限制，也不能推断同区域 CloudRun 吞吐**。
- 按用户确认，本轮不继续极限读取架构改造。上线前须在同区域目标规格完成原容量完整读取／预览、完整 Node 快照与 `v2:` 指纹核对、峰值 RSS 和 50s／55s 预算验收；当前门禁明确为未通过。

当前预算：首次 commit SQL 45s，其余指定写 SQL 35s；同 36 个写函数局部锁等待 30s；指定只读 RPC 12s；整个逻辑读取 50s，正式 HTTP／单客户端请求 55s。锁等待包含在总期限内，不作相加，没有修改数据库／角色全局参数。仅对完整解码且尚未取得连接的 `DATABASE_PGRST003` 连接池获取失败有限重试；其它结果未知的写入用恢复协议对账。

## 本地回归与部署准备

首轮最终全量 541 项：539 通过、1 失败、1 原 Windows symlink 权限跳过（714.966s）。唯一失败是平台联系方式保存后快速重开抽屉的等待超时，原日志保留在 [first-full-failed.tap](../tests/evidence/step8cd1-20261201/candidate20/first-full-failed.tap)。独立可控复现确认旧 close 事件会清掉重开的新读取状态；实际失败现场的具体交错未直接抓取，不冒称已证明偶现。最小修复只增加忽略已重开旧 close 的 guard 与注释，当前真正关闭时仍中止读取并清私有值。3 个新竞态用例独立全过，原 4 个 UI 测试／helper／断言不变；见 [修复复审](../tests/evidence/step8cd1-20261201/candidate20/ui-fix-review.md)。

最终独立全量 **544 项：543 通过、0 失败、1 项原 Windows symlink 权限跳过**；独立生产 HTTP **7/7**；原 GC 随机用例重复 **5/5**。原 4 项真实浏览器回归通过，104 个检查、24 张截图，4 个全新受限 profile，没有额外第 8 项 UI。 [最终测试报告](../tests/evidence/step8cd1-20261201/final-tests/final20r1-independent-tests-report.md)。364 文件与全部 20 条迁移在测试前后匹配，旧 53 个测试模块和 7 条历史迁移逐字节不变；正式源码及测试harness端点无漂移。第 10 轮 GC 原负结果和本次首轮 UI 负结果均永久保留。新冻结 364 文件，SHA `2cbeaae0b21e2bd4f602fa27f86bb5e8fcb7634982f69268e66885680ecfbf87`，独立复审未关闭 P0／P1／P2 为 0。

`Dockerfile`、`.dockerignore`、生产入口、同源 `/admin/`、`PORT`、健康／就绪、强配置检查、通知开关和有界优雅退出已实现。通知默认不 claim、不 timer、不发送。关闭先撤就绪并停止新请求／claim，等待已接收操作和已认领发送后再关闭共享运行时。

本机无 Docker／Podman／WSL，**未构建或运行镜像，未验证真实 POSIX 容器信号**；Windows 新进程 `process.emit` 回调不能替代。没有开通 CloudRun 或触发部署。下一步环境变量见 [部署清单](cloudrun-deploy-checklist.md)及根目录 `.env.production.example`。
