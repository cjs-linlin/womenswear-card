# CloudRun 生产部署准备清单

本轮提供部署文件及本机隔离验证，未创建或部署 CloudRun。没有 Docker、Podman 或 WSL，故镜像构建、容器启动与镜像层检查仍未执行。所有真实部署与真实 WeCom 发送须另按用户授权办理。

## 运行入口与配置

- [ ] 使用 `node src/server/production-server.mjs`，Node 24。`local-server.mjs` 继续仅供本机使用，在 `NODE_ENV=production` 下拒启。
- [ ] 按根目录 `.env.production.example` 通过环境变量和密钥管理注入配置。生产不读取 `.private`、本机微信配置或 SQLite 文件。
- [ ] 设置 `NODE_ENV=production`、`CARD_STORAGE_BACKEND=cloudbase-pg`、`CARD_CLOUDBASE_PG_ENABLED=1`；生产入口无 SQLite 回退。
- [ ] 目标环境固定 `ethnic-takin-d0ggi8k3n6caca438`、地域 `ap-shanghai`、对应网关 HTTPS URL；`CLOUDBASE_APIKEY` 必须是该环境有效的服务端 Key，不进入前端或日志。JWT 本地解析仅检查格式和角色，签名与环境仍由网关验证。
- [ ] 业务桶配置 `CARD_CLOUDBASE_STORAGE_BUCKET=card-business-private`。先核实桶严格私有、容量/MIME/RLS 等条件，以及 21 业务表及运行时要求的精确 20 条迁移、79 个公共 RPC、111 个私有函数。核心云测和最终清场已通过；极限完整读取按用户确认留作同区域部署前门禁，仅核条数不能替代完整版本/定义核验。生产不会自行建桶、迁移或改 ACL。
- [ ] `CARD_WECHAT_APP_ID` 精确等于根 `project.config.json` 的 `wxf7eea856245f7128`；配套 `CARD_WECHAT_APP_SECRET` 由密钥管理注入。不得替换为嵌套小程序 AppID。
- [ ] 设置 `ADMIN_USERNAME`，并且只设置 `ADMIN_PASSWORD` 或 `ADMIN_PASSWORD_HASH` 中的一项；密码遵循现有至少 12 字符规则。管理员会话存储由同一 PG 运行时提供，不设置 `ADMIN_SESSION_DB_PATH`。
- [ ] `ADMIN_PUBLIC_ORIGIN` 是固定完整 HTTPS Origin，不能带路径、末尾斜杠、查询或片段。反向代理必须转发该 Origin 的精确 `Host`。服务不信任 `Forwarded` / `X-Forwarded-*` 来确定 Host、身份或 Cookie 安全属性。
- [ ] `CARD_WECOM_ENCRYPTION_KEY` 为 32 字节规范无填充 base64url，跨重启保持稳定；即使通知关闭也必填。正式迁移已有加密绑定时须沿用原密钥，不能生成新值后直接导入旧密文；本轮未读取或更换真实发送密钥。

新增生产环境变量为 `CARD_WECHAT_APP_ID`、`CARD_WECHAT_APP_SECRET`、`CARD_NOTIFICATION_WORKER_ENABLED`、`CARD_NOTIFICATION_SEND_ENABLED`、`CARD_MOBILE_ENABLED`、`CARD_SHUTDOWN_TIMEOUT_MS`。`CARD_MOBILE_ENABLED` 默认 `1`，显式 `0` 时关闭 `/m`、`/m/*`、`/api/mobile/*` 与管理员手机凭据接口（503 `mobile_disabled`），仍要求 32 链 schema，作为不删除新表的回滚兜底；其他值拒启。私有桶的 `CARD_CLOUDBASE_STORAGE_BUCKET` 由生产存储模块使用。其他环境变量沿用既有命名。独立云端测试环境迁移/双镜像/并发/回滚步骤见[测试环境操作清单](cloud-test-environment-runbook.md)。

## HTTP 与就绪检查

- [ ] 配置 `PORT`（默认 8080，1～65535）；监听 `0.0.0.0`。后台 `/admin/` 与 `/api/` 同端口同源，静态资源仅允许原固定清单。
- [ ] 存活探针 GET `/healthz`（亦支持 `/livez`），就绪探针 GET `/readyz`；均支持 HEAD。探针须带 `Host: <ADMIN_PUBLIC_ORIGIN 的 host>`，不使用伪造转发头绕过。
- [ ] `/readyz` 仅在共享存储运行时完成目录及私有桶预检查、返回 `ready=true` 且未关闭时响应 200。健康响应只有 `status`，不返回 Key、路径、数据库错误、上游响应、对象或运行时细节；探针不写业务数据，也不每次扫描云目录。
- [ ] 后台写请求继续校验固定 Origin、Cookie、会话与权限；登录 Cookie 包含 Secure、HttpOnly 和 SameSite。伪造 Host、跨站 Origin、原始路径穿越以及开发身份接口应被拒绝。
- [ ] 业务响应携带 `X-Card-Publication-Protocol: v2`，客户端据此启用 prepare/恢复协议；不能将健康成功当作真实微信登录或真实通知已验证。
- [ ] 微信登录和会话核对携带仅用于本地隔离的 `X-Card-Owner-Scope`；该值由后端验证身份后生成、跨会话稳定。待核对发布句柄按此值保存，不按会话 token 保存；恢复仍逐次验证当前身份。
- [ ] 生产 HTTP 业务请求有 55 秒总响应软期限，调用方不能调高；断连或超时会中止共享请求信号并关闭连接，运行时将信号传递到后续 RPC。它不能抢占正在执行的同步 CPU；单次 RPC/对象操作还有各自期限，未知写结果继续按持久操作句柄恢复。本机 SQLite 开发入口不受该生产配置改动影响。
- [ ] 该本机软期限不能延长 [CloudRun 的 60 秒请求上限](https://docs.cloudbase.net/run/limitation)。单 RPC 客户端预算为 55 秒，小程序 PG 请求也为 55 秒；它们不等于多页方法的总时限。最大组合各阶段实际耗时必须另看本轮验收；超过平台时限时不得靠提高本机 timeout 宣称可部署，须先完成异步处理与轮询。旧候选原生 prepare 内约 225 次分页、合计约 160.6 秒；第 10 容量修复需单独复测。

## 副本、通知与关闭

- [ ] 首版设置单应用副本，最多一个进程内 worker；不要横向扩展。当前登录限流是进程内计数，不能宣称跨副本一致。
- [ ] 保持 `CARD_NOTIFICATION_WORKER_ENABLED=0` 和 `CARD_NOTIFICATION_SEND_ENABLED=0`。默认不建立轮询 timer、不调用 drain、不认领任务，不把缺发送器当作模拟成功；运行时同时防止直接测试发送或 drain 绕过。
- [ ] 仅在真实发送另获授权后同时设两项为 `1`；两项不一致或值不是 0/1 时拒启。真实群机器人通道为 WeCom，不是普通微信群。
- [ ] `CARD_SHUTDOWN_TIMEOUT_MS` 默认 20000，允许 100～60000 毫秒；平台终止宽限应大于该值。SIGTERM/SIGINT 只由 CLI 注册；模块导入不安装进程信号监听。
- [ ] 关闭先撤就绪、停止 timer/新 claim 与新 HTTP，再等待已经接受的请求、上传/分页/提交/补偿和当前通知 sender，最后仅关闭一次共享运行时。超出关闭期限会销毁连接、封闭运行时并让 CLI 非零退出；未确认的提交按原恢复协议核查，不能视作回滚或成功。
- [ ] 配置明确的媒体维护执行方式：以同一生产秘密环境运行 `node src/server/media-maintenance.mjs --once --limit=100`。正常服务不自动创建调度资源；维护只列对象元数据、经 PG 权威核对后处理孤儿，用持久 CAS 检查点续扫。正常业务对象不因维护被完整下载。定时执行和所需资源在正式部署时另行配置，不在本轮开通。

## 容器与剩余验证

- [ ] Docker 基础镜像锁定 `node:24.22.3-bookworm-slim`。该 tag 已按[Docker 官方镜像目录](https://github.com/docker-library/official-images/blob/master/library/node)与[Node 官方 Dockerfile](https://github.com/nodejs/docker-node/blob/main/24/bookworm-slim/Dockerfile)核实；本机自检版本是 24.19.0，镜像内补丁版本尚未运行验证。
- [ ] 仅 COPY `src/server/`、`src/admin-web/` 和根 AppID 配置；`.dockerignore` 仅放行运行期 `.mjs` 与四份后台静态文件。`.private`、`.tmp`、数据库、环境配置、微信私有配置及测试证据不进入构建上下文。
- [ ] 容器使用非 root 的 `node` 用户、exec 形式 CMD、SIGTERM 与带超时的 `/readyz` HEALTHCHECK；无 npm 依赖安装或虚构构建步骤。
- [ ] 在另行提供的 Docker 环境执行 build/run，检查最终镜像文件与层、非 root UID、Host/Origin、默认无 worker、健康探针、真实 OS 信号和有界关闭。Windows 本机新进程的 SIGTERM/SIGINT 回调测试通过 `process.emit` 驱动，不能冒称真实 POSIX 信号验证。
- [ ] 核心私有媒体/Range、原子发布、未知结果恢复及精确清场已在目标云端通过，见 `cloudbase-private-runtime-verification.md`。
- [ ] **同区域部署前门禁**：原 20,000 满字段商品与 181,520 个独立公开媒体元数据的完整读取/预览、完整 Node 快照与 v2 指纹核对、目标规格峰值 RSS。当前本机约 216MB 响应在 50 秒内未读完；不降低容量、放宽旧断言或把该失败算作通过。不能把当前本机链路吞吐当作同区域 CloudRun 性能。

回滚生产入口时恢复本轮前版本与部署配置；不删除业务表、桶或对象，不重写迁移。Dockerfile、生产入口及新测试可独立回退；已有本机默认保护保留。已应用 30–32 迁移后不能直接切回旧 29 链镜像（readiness 会拒绝启动），须使用同一 32 链源码的 `CARD_MOBILE_ENABLED=0` 退路模式或另行授权的数据库恢复方案。
