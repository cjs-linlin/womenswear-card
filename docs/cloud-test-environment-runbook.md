# 独立云端测试环境操作清单（/m 手机工作台 30–32 迁移、双镜像与真实 PG 并发）

> 状态：2026-12-15 准备稿，**未执行任何云端操作**。所有 `<...>` 必须替换为独立云端测试环境的真实参数。
> 硬红线：严禁连接正式生产环境 `ethnic-takin-d0ggi8k3n6caca438`、正式服务 `card-serve` / `card-serve-014`、正式域名 `card.zisen.work`、正式 PG 与正式桶。测试环境必须使用独立环境 ID、独立 PG 实例、独立私有桶和独立 CloudRun 服务；凭据只放被 Git 忽略的 `.private/`，不进文档、日志、截图或提交。

## 0. 目标与前置条件

本清单覆盖三项门禁准备：

1. **退路开关**：32 链代码通过 `CARD_MOBILE_ENABLED` 一键关闭 `/m` 与手机端接口。默认未设置或 `1` = 正常版；`0` = 关闭 `/m`、`/m/*`、`/api/mobile`、`/api/mobile/*` 及 `/api/admin/merchants/:id/mobile-credentials`（统一返回 HTTP 503 `{"error":{"code":"mobile_disabled","message":"手机工作台暂未开放。"}}`）。关闭模式仍要求并兼容 32 链 schema（32 迁移 / 84 公共 RPC / 27 应用表），后台、微信小程序、公开名片及通知逻辑不变。
2. **独立云端测试环境**：应用 30–32 号迁移；构建并验证正常版与关闭 `/m` 退路版两个镜像；运行真实 PG 多连接并发验证。
3. **等待授权**：收到测试环境参数与明确授权前，不执行本清单中的任何云端、部署、推送或迁移动作。

前置条件：

- 测试环境已具备 CloudBase PG（SHARED 或等价测试实例）与私有桶 `card-business-private`（`public=false`、RLS 开启、前缀 `business/v1/`）。应用不会自动建桶或迁移；桶/权限未就绪时服务按设计拒绝启动。
- 测试环境已有 1–29 号迁移。若测试环境是全新的，先按 `cloudbase/migrations/` 文件名顺序依次应用 1–29，再应用 30–32；不得在空库只执行 30–32（迁移内置链长度守卫会拒绝）。
- 本地/测试主机具备 Node 24 与 Docker（本机当前无 Docker，镜像构建需在获授权的测试主机或云端构建环境执行）。
- 待构建代码包含本次 `CARD_MOBILE_ENABLED` 开关（可用 `grep -n "CARD_MOBILE_ENABLED" src/server/production-config.mjs src/server/local-server.mjs` 自检）。记录构建提交号：`git rev-parse HEAD`（记作 `<COMMIT>`）。

## 1. 变量与私有文件约定

在测试主机创建 Git 忽略目录 `.private/cloud-test/`（仅当前用户可读），分别准备两份完整环境变量文件和一份并发脚本环境：

```text
.private/cloud-test/
  normal.env        # CARD_MOBILE_ENABLED=1
  rollback.env      # CARD_MOBILE_ENABLED=0
  concurrency.env   # 并发脚本所需变量（含测试管理员凭据，不用于容器）
```

两份容器 env 文件必须包含以下全部变量（值仅为占位符，真实值由授权方提供并保存在私有文件）：

```dotenv
NODE_ENV=production
PORT=8080
CARD_STORAGE_BACKEND=cloudbase-pg
CARD_CLOUDBASE_PG_ENABLED=1
CARD_CLOUDBASE_ENV_ID=<TEST_ENV_ID>
CARD_CLOUDBASE_REGION=<TEST_REGION>
CARD_CLOUDBASE_BASE_URL=https://<TEST_ENV_ID>.api.tcloudbasegateway.com
CARD_CLOUDBASE_STORAGE_BUCKET=card-business-private
CLOUDBASE_APIKEY=<TEST_SERVICE_ROLE_APIKEY>
CARD_AUTH_MODE=wechat
CARD_WECHAT_APP_ID=wxf7eea856245f7128
CARD_WECHAT_APP_SECRET=<TEST_OR_ISOLATED_APP_SECRET>
ADMIN_USERNAME=<TEST_ADMIN_USERNAME>
ADMIN_PASSWORD=<TEST_ADMIN_PASSWORD_12_PLUS_CHARS>
ADMIN_PUBLIC_ORIGIN=https://<TEST_SERVICE_ORIGIN_HOST>
CARD_WECOM_ENCRYPTION_KEY=<CANONICAL_32_BYTE_BASE64URL_KEY>
CARD_NOTIFICATION_WORKER_ENABLED=0
CARD_NOTIFICATION_SEND_ENABLED=0
# normal.env 为 1；rollback.env 为 0。
CARD_MOBILE_ENABLED=1
CARD_SHUTDOWN_TIMEOUT_MS=20000
```

说明：

- `CARD_WECHAT_APP_ID` 必须等于根 `project.config.json` 的 `wxf7eea856245f7128`（不能换成嵌套 AppID）。
- `ADMIN_PUBLIC_ORIGIN` 必须是测试服务的固定 HTTPS Origin（无路径、无尾斜杠）；容器/服务的 Host 必须与它一致，否则所有请求返回 400 `production_host_required`。
- 通知两个开关必须成对为 `0`（或授权后成对为 `1`）；不一致会拒绝启动。
- `CARD_MOBILE_ENABLED` 只接受未设置/`1`/`0`，其他值在启动配置校验阶段拒绝（不会进入存储工厂）。

## 2. 开发侧离线门禁（本地执行，不联网）

在测试主机或开发机执行（任选；PGlite 预置路径按实际替换）：

```bash
# 2.1 退路开关启动单测（配置、规则、生产启动）与并发脚本目标守卫
node --import ./tests/support/offline-network.mjs --test \
  tests/server/cloud-test-target-guard.test.mjs \
  tests/server/production-config.test.mjs \
  tests/server/production-configuration-rules.test.mjs \
  tests/server/production-server.test.mjs

# 2.2 手机 HTTP / 存储与 PGlite 生产工厂回归
CARD_PGLITE_MODULE="$PWD/.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js" \
node --import ./tests/support/offline-network.mjs --test \
  tests/server/mobile-merchant-http.test.mjs \
  tests/server/mobile-merchant-storage.test.mjs \
  tests/server/cloudbase-pg-production-factory.test.mjs \
  tests/server/cloudbase-pg-mobile-runtime.test.mjs
```

预期：全部 `pass`、0 `fail`、0 `skipped`（本次本地基线：2.1 为 24/24；手机 HTTP/存储 14/14；生产工厂 + 手机运行时共 20/20；手机 SQL 12/12；以实际输出为准）。

## 3. 测试环境只读核对与迁移准备

### 3.1 先确认 MCP/工具指向测试环境（只读）

当前 CloudBase MCP 可能绑定正式环境；授权后、任何写操作前必须：

1. 将 MCP 切到测试环境（或确认环境级凭据仅限测试环境）：`auth(action="set_env", envId="<TEST_ENV_ID>")`（按工具当前语义操作），再做只读确认。
2. 只读查询：`queryEnv(action="info", envId="<TEST_ENV_ID>")`，核对：
   - 环境 ID 为 `<TEST_ENV_ID>` 且**不是** `ethnic-takin-d0ggi8k3n6caca438`；
   - 地域/实例/资源属于测试环境；
   - PG 已开通为 PostgreSQL 后端。
3. 所有 `managePgDatabase` / `queryPgDatabase` 调用都显式传 `envId: "<TEST_ENV_ID>"`，绝不省略依赖默认绑定。
4. 确认测试环境私有桶 `card-business-private` 存在且私有（不要读取或改动生产桶）。

### 3.2 核对迁移基线（只读）

使用 `managePgDatabase(action="listMigrations", envId="<TEST_ENV_ID>")`，或用 `queryPgDatabase(action="sql", envId="<TEST_ENV_ID>")` 执行：

```sql
SELECT version, name, schema_contract_version, application_table_count
FROM card_meta.schema_migrations
ORDER BY version;
```

- 期望已有 1–29 共 29 条，且不含 `20261214010000/20261214011000/20261214012000`。
- 若环境全新（无 29 条），先按 `cloudbase/migrations/` 顺序把 1–29 迁移补齐并逐条确认落账。
- 记录测试库当前状态/快照（独立环境建议先做测试库快照或确认为可丢弃库）。

### 3.3 依次应用 30–32 号迁移（顺序不可换、不可跳、不可改文件）

迁移文件与本地 SHA-256（文件字节冻结，不得在测试环境改写后回传仓库）：

| 顺序 | 版本 | migrationName | 文件 | SHA-256 |
| --- | --- | --- | --- | --- |
| 30 | `20261214010000` | `card_mobile_identity` | `cloudbase/migrations/20261214010000_card_mobile_identity.sql` | `bb023c3cc3ca2d3830959e8d59eebfa8a4d43b07635c40a68e22482c7ecda34a` |
| 31 | `20261214011000` | `card_mobile_content_media` | `cloudbase/migrations/20261214011000_card_mobile_content_media.sql` | `e4a396ecaea803390338db5b94ae0c0ff1e9bed17da0cb8a6166188d8e5991c8` |
| 32 | `20261214012000` | `card_mobile_runtime` | `cloudbase/migrations/20261214012000_card_mobile_runtime.sql` | `5f4c95610054235362b15a7c021020d799fa193e03b6cb0c3e2db299820c21c7` |

执行前复核文件哈希：

```bash
sha256sum cloudbase/migrations/20261214010000_card_mobile_identity.sql \
          cloudbase/migrations/20261214011000_card_mobile_content_media.sql \
          cloudbase/migrations/20261214012000_card_mobile_runtime.sql
```

对每个文件按 10000 → 11000 → 12000 顺序，使用 CloudBase MCP `managePgDatabase`：

1. **预览**：`action: "planMigration"`，参数：
   - `envId: "<TEST_ENV_ID>"`
   - `migrationVersion: "<14位版本，如 20261214010000>"`
   - `migrationName: "<上表 migrationName>"`
   - `sql: "<该文件完整 UTF-8 原文>"`（从文件读取原文传入，不要手工删改/拼接）
2. 确认预览无冲突（版本匹配/无意外对象碰撞）后**应用**：`action: "applyMigration"`，同上四个参数，`waitForTask: true`（或 `false` 后用 `action: "describeMigrationTask", taskId` 轮询到终态）。不要用 `execute` 绕过迁移账，不要并行应用三条迁移。
3. 每条应用后核对终态：`managePgDatabase(action="listMigrations", envId="<TEST_ENV_ID>")` 与 `managePgDatabase(action="migrationDetail", envId="<TEST_ENV_ID>", migrationVersion="<版本>")`。若超时/未知结果：先查任务/list，禁止重发同版本、换名或 repair；明确失败且未落账时先停下查明原因，再决定是否以新版本重发（本清单默认停查）。
4. 三条全部成功后，执行只读核验（`queryPgDatabase(action="sql", envId="<TEST_ENV_ID>")`）：

```sql
SELECT
  (SELECT count(*) FROM card_meta.schema_migrations) AS migrations,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='public' AND p.proname ~ '^card_') AS public_rpcs,
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname IN ('card_app','card_admin') AND c.relkind='r' AND NOT c.relispartition) AS app_tables;

SELECT version, name, schema_contract_version, application_table_count
FROM card_meta.schema_migrations
ORDER BY version DESC
LIMIT 3;
```

期望：`migrations=32`、`public_rpcs=84`、`app_tables=27`；最后三条为 `20261214012000 card_mobile_runtime`、`20261214011000 card_mobile_content_media`、`20261214010000 card_mobile_identity`，且各 `schema_contract_version=2`、`application_table_count=27`。服务启动时还会再次以 readiness 精确校验（32 迁移向量 / 84 RPC / 27 表）并校验私有桶。

## 4. 构建并验证「正常版镜像」与「关闭 /m 退路版镜像」

切到包含开关的代码目录并确认工作区/提交：

```bash
cd <REPO_DIR>
git rev-parse HEAD                  # 记作 <COMMIT>
grep -n "CARD_MOBILE_ENABLED" src/server/production-config.mjs src/server/local-server.mjs
docker --version
```

### 4.1 构建两个镜像标签（同一源码，两个可部署标签）

```bash
docker build --pull --no-cache -t "<REGISTRY>/card-mobile:<COMMIT>-on"  .
docker build --pull --no-cache -t "<REGISTRY>/card-mobile:<COMMIT>-off" .
docker push "<REGISTRY>/card-mobile:<COMMIT>-on"
docker push "<REGISTRY>/card-mobile:<COMMIT>-off"
```

说明：两个标签只是同一 32 链源码的可部署标识；行为差异来自运行时环境变量 `CARD_MOBILE_ENABLED=1/0`。构建上下文由 `.dockerignore` 白名单控制（不含 `.private`、`.tmp`、数据库、测试与凭据）。如需要静态核对白名单与 Dockerfile COPY：

```bash
node tests/evidence/mobile-h5-production-prep/container-context-check.mjs   # 会更新同名 JSON 证据，注意工作区状态
```

### 4.2 本机容器冒烟（测试主机，连测试环境 PG/桶）

先确认 `.private/cloud-test/normal.env` 与 `rollback.env` 中 `ADMIN_PUBLIC_ORIGIN` 的 host 为 `<TEST_SERVICE_HOST>`。启动正常版：

```bash
docker run --rm --name card-mobile-on --env-file .private/cloud-test/normal.env -p 18080:8080 \
  "<REGISTRY>/card-mobile:<COMMIT>-on"
```

另开终端（`HOST=<TEST_SERVICE_HOST>`，例如测试域名 host；注意必须带精确 Host）：

```bash
HOST="<TEST_SERVICE_HOST>"
curl -sS -H "Host: $HOST" http://127.0.0.1:18080/healthz          # 期望 {"status":"ok"} 200
curl -sS -H "Host: $HOST" http://127.0.0.1:18080/readyz           # 期望 {"status":"ok"} 200（证明 32/84/27 与私有桶均通过）
curl -sS -o /dev/null -w '%{http_code}\n' -H "Host: $HOST" http://127.0.0.1:18080/m/        # 200
curl -sS -o /dev/null -w '%{http_code}\n' -H "Host: $HOST" http://127.0.0.1:18080/m         # 302 -> /m/
curl -sS -H "Host: $HOST" http://127.0.0.1:18080/api/mobile/auth/session                    # 401 mobile_session_required
curl -sS -o /dev/null -w '%{http_code}\n' -H "Host: $HOST" http://127.0.0.1:18080/admin/    # 200
```

停止后启动关闭退路版（同一测试 PG/桶，环境变量 `CARD_MOBILE_ENABLED=0`）：

```bash
docker run --rm --name card-mobile-off --env-file .private/cloud-test/rollback.env -p 18081:8080 \
  "<REGISTRY>/card-mobile:<COMMIT>-off"
```

```bash
HOST="<TEST_SERVICE_HOST>"
curl -sS -H "Host: $HOST" http://127.0.0.1:18081/healthz          # 200 {"status":"ok"}
curl -sS -H "Host: $HOST" http://127.0.0.1:18081/readyz           # 200 {"status":"ok"}（证明兼容 32 链 schema）
curl -sS -o /dev/null -w '%{http_code}\n' -H "Host: $HOST" http://127.0.0.1:18081/m/        # 503
curl -sS -H "Host: $HOST" http://127.0.0.1:18081/m/                                         # {"error":{"code":"mobile_disabled","message":"手机工作台暂未开放。"}}
curl -sS -H "Host: $HOST" -H "Content-Type: application/json" -H "Origin: https://$HOST" \
  -X POST --data '{"phone":"13800000000","password":"Synthetic-password-2026!"}' \
  http://127.0.0.1:18081/api/mobile/auth/login                                               # 503 mobile_disabled
curl -sS -H "Host: $HOST" http://127.0.0.1:18081/api/mobile/products                         # 503 mobile_disabled
curl -sS -H "Host: $HOST" http://127.0.0.1:18081/api/admin/merchants/synthetic/mobile-credentials  # 503 mobile_disabled（即使带管理员 Cookie 亦关闭）
curl -sS -o /dev/null -w '%{http_code}\n' -H "Host: $HOST" http://127.0.0.1:18081/admin/    # 200
docker run --rm --entrypoint id "<REGISTRY>/card-mobile:<COMMIT>-on"                        # uid=1000(node) 非 root
```

验收判据：正常版 `/m` 可进入且手机接口按原契约响应；退路版 `/readyz` 200 且 `/m`、`/api/mobile/*`、管理端手机凭据接口全部 503 `mobile_disabled`，后台/健康/检查正常。

## 5. 在独立云端测试服务上部署并验证

在已绑定测试环境的 CloudBase MCP 中操作（先用 `auth` 切到 `<TEST_ENV_ID>` 并只读核对，见 3.1；`manageCloudRun` 的 `envId` 仅 `initEnv` 生效，部署/更新以当前绑定环境为准），或使用测试环境控制台：

1. **部署正常版**：`manageCloudRun(action="deploy", serverName="<TEST_SERVER_NAME>", imageUrl="<REGISTRY>/card-mobile:<COMMIT>-on", serverConfig={Port: 8080, Cpu: <...,>, Mem: <...>, MinNum: 1, MaxNum: 1, EnvParams: "<normal.env 对应的 JSON 字符串>"})`；环境变量完整包含 `CARD_MOBILE_ENABLED=1`、通知两个开关为 `0`，无定时维护任务。部署前确认两个镜像标签已 `docker push` 到测试环境可拉取的私有仓库（仓库登录凭据只放本机，不入库）。
2. 部署后用 `queryCloudRun(action="detail", detailServerName="<TEST_SERVER_NAME>")` 只读核对镜像、配置键是否存在与运行状态（不要输出明文秘密）。
3. 从测试环境外部访问 `<TEST_SERVICE_ORIGIN>`（无需手工改 Host）：

```bash
BASE="https://<TEST_SERVICE_ORIGIN_HOST>"
curl -sS "$BASE/healthz"
curl -sS "$BASE/readyz"
curl -sS -o /dev/null -w '%{http_code}\n' "$BASE/m/"          # 200
curl -sS "$BASE/api/mobile/auth/session"                      # 401 mobile_session_required
```

- **真机验收**：在手机浏览器打开测试环境 `/m/`，用测试管理员为合成测试账号设置的手机号/密码登录，验收款式/首页/联系/访客预览/上传（按用户既有真机验收范围）。不把测试环境结果写成正式上线。验收完毕记录合成商家前缀（`mconc_...` 或手工设置的前缀）；测试环境验收后应销毁或重建，不把测试数据带入正式环境。
- **验证退路版**：将测试服务切换到退路版镜像/配置（`imageUrl: "...-off"`，`CARD_MOBILE_ENABLED=0`，其余变量不变），重复第 4.2 节的 `/readyz`、`/m/`、`/m`、`/api/mobile/*`、`/api/admin/merchants/.../mobile-credentials` 503 `mobile_disabled`、`/admin/` 200 检查。验证完成后切回正常版（`CARD_MOBILE_ENABLED=1`）以便继续真机/并发验收，或按需保持关闭。

## 6. 真实 PG 多连接并发验证

仓库提供受保护脚本 `tests/cloud/cloudbase-pg-mobile-concurrency.mjs`（**不属于离线 `*.test.mjs` 自动集**，不会在普通测试中执行）：

- 直接对测试服务发起真实 HTTPS 请求；每个并发请求经网关独立进入 PG 会话，验证多连接下的全局锁、CAS、会话撤销与幂等/审计行为。
- 启动前强制校验：`CARD_TEST_ENV_ID` 必须等于 `CARD_TEST_CONFIRM`，`CARD_TEST_EXPECTED_HOST` 必须等于 URL host；拒绝正式环境 ID `ethnic-takin-d0ggi8k3n6caca438` 与已知正式域名 `card.zisen.work` / `card-serve-357656-...`；云端必须 HTTPS。任何不满足都会在发请求前退出 1。
- 目标必须是**正常版**服务（`CARD_MOBILE_ENABLED=1`）且单实例；退路版会在 `mobile-shell` 检查处安全失败。
- 报告只输出检查项、状态计数与合成商家 ID/前缀，不含密码、Token、Cookie；写入 `.tmp/mobile-concurrency/run-*.json`（Git 忽略）。

准备 `.private/cloud-test/concurrency.env`（不要提交）：

```dotenv
CARD_TEST_BASE_URL=https://<TEST_SERVICE_ORIGIN_HOST>
CARD_TEST_ENV_ID=<TEST_ENV_ID>
CARD_TEST_CONFIRM=<TEST_ENV_ID>
CARD_TEST_EXPECTED_HOST=<TEST_SERVICE_ORIGIN_HOST>
CARD_TEST_ADMIN_USERNAME=<TEST_ADMIN_USERNAME>
CARD_TEST_ADMIN_PASSWORD=<TEST_ADMIN_PASSWORD_12_PLUS_CHARS>
# 可选，仅本机回环 fixture 自测时设置；云端测试请省略
# CARD_TEST_ADMIN_ORIGIN=
CARD_TEST_OUTPUT=.tmp/mobile-concurrency/<RUN_ID>.json
```

执行：

```bash
set -a; . ./.private/cloud-test/concurrency.env; set +a
node tests/cloud/cloudbase-pg-mobile-concurrency.mjs
```

脚本执行的并发场景与期望：

| 检查 | 期望结果 |
| --- | --- |
| `/healthz`、`/readyz` | 均 200 `{"status":"ok"}` |
| `/m/` | 200（确认目标为正常版） |
| 管理员登录、建合成商家 `mconc_...`、设置手机凭据 | 成功；响应不含密码/verifier/scrypt |
| 4 路并发手机登录（KDF 并发预算 4） | 全部 200，返回 4 个不同会话 Token，均可读 `/api/mobile/auth/session` |
| 注销其中 1 个会话 | 仅该会话 401 `mobile_session_required`，其他会话仍 200 |
| 8 路并发创建唯一分类 | 全部 201；列表持久化 8 个唯一 ID |
| 8 路并发保存联系信息（无版本条件） | 全部 200；`merchants.data_version` 精确增加 8（无丢失更新）；最终可读 |
| 8 路并发首页布局保存（同一 `expectedDataVersion`） | 恰好 1 个 200，其余 7 个 409 `business_source_changed`；之后 `dataVersion` 恰好 +1，最终布局等于胜者 |
| 管理员并发重置手机密码 + 5 路旧会话写入竞态 | 管理员 200；旧会话写入只出现 200 或 401（无 5xx/部分写）；重置后所有旧会话 401；旧密码登录 401 `mobile_login_failed`；新密码登录 200 且可写入 |

本地离线 fixture 自测（不连云端；用 PGlite 完整 32 链 + 生产 HTTP handler 驱动同一脚本，当前已通过 34 项检查）可用等价回环环境；云端执行时只使用真实测试服务 URL。

运行注意：

- 手机号/管理员限流是单进程内存，建议测试服务保持 `MaxNum=1`、`MinNum=1`；脚本每次会发起 6 次手机登录（含失败一次），同一进程 60 秒内连续多次执行可能触发 IP 限流（20/分钟），两次运行之间等待或重启测试实例。
- 并发 Home CAS 断言依赖 PG 全局事务锁与 `business_source_changed` 409；若出现 5xx、超时或不同状态分布，保存报告和测试服务 `getProcessLog`（仅只读、勿打印凭据），停止继续压测并按问题排查，不重试硬压。
- 本脚本验证 HTTP 层真实多连接；不替代自动化测试中的完整权限/媒体矩阵，也不替代真机验收。

## 7. 回滚步骤

### 7.1 应用层回滚（推荐，保留 32 链数据与表）

1. 将测试服务配置改为 `CARD_MOBILE_ENABLED=0`（可同时部署 `<COMMIT>-off` 镜像）。
2. 等待旧实例按 `CARD_SHUTDOWN_TIMEOUT_MS` 优雅退出；确认新实例 `/readyz` 200、`/admin/` 200。
3. 验证 `/m`、`/m/*`、`/api/mobile/*`、`/api/admin/merchants/:id/mobile-credentials` 返回 503 `mobile_disabled`；旧手机会话保留在库中但入口已关，不再可达。
4. 不删除 `merchant_mobile_credentials`、`merchant_mobile_sessions`、`mobile_featured_links` 三张新表，不执行 down/drop，不改写 30–32 迁移文件，不清空测试库既有业务数据；修复或排期完成后把 `CARD_MOBILE_ENABLED` 切回 `1`（或部署 `<COMMIT>-on`）。

### 7.2 应用层禁止的回滚方式

- **禁止**把测试服务直接切回旧的 29 链（UI4）镜像：旧镜像 readiness 只接受 29 条迁移向量，面对已应用 30–32 的 32 链 schema 会拒绝启动（503 `storage_backend_unavailable`），不会自动降级，也不能回落 SQLite。
- **禁止**在线上/测试库执行 `DROP TABLE`、删除迁移账、改应用表结构或反向覆写历史数据。
- **禁止**把 `CARD_MOBILE_ENABLED=0` 当成数据库回滚：它只关闭入口/接口；数据表与行保留，重新开启后数据仍在。

### 7.3 数据层回滚（仅独立测试环境，按授权）

- 独立云端测试环境为可丢弃环境。若需要撤销 30–32 的对象，优先销毁并重建测试环境，或从第 3.2 步记录的快照恢复整个测试库；恢复后从第 3.3 步重新验证迁移。
- 正式环境未来若已应用 30–32，任何数据库回滚都必须另行授权、备份、停写与对账；不能直接执行本测试清单的回滚步骤。
- 迁移应用失败时：查 `describeMigrationTask`、`listMigrations`、`migrationDetail` 与实际 catalog；确认无落账且无残留对象后再决策，不自动删表或 repair。

## 8. 执行后记录与清场

- 保存证据（不含秘密）：迁移 list/detail 回执与 32/84/27 校验输出、两份容器冒烟输出、正常/退路 HTTP 状态码、并发脚本报告 `.tmp/mobile-concurrency/run-*.json`、真机验收截图与说明。
- 合成测试商家前缀 `mconc_...` 及其测试会话/凭据仅存在于独立测试环境；验收后销毁/重建测试环境，或记录清单留待测试环境统一清场；不得导入正式环境。
- 更新项目文档与项目记忆：明确区分“本地离线测试通过 / 测试环境容器冒烟 / 真实 PG 多连接并发 / 真机验收 / 正式迁移与上线”，不得把测试环境通过写成已上线或审核通过。
