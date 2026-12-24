# 名片工具自托管部署（tencent-ti8h）

Server layout: `/opt/apps/card/`

| 路径 | 内容 |
| --- | --- |
| `/opt/apps/card/repo/` | 本仓库检出（含 `deploy/selfhost/`、`cloudbase/migrations/`、`src/`、`Dockerfile`） |
| `/opt/apps/card/.env` | 由 `.env.selfhost.example` 复制填写（不入库） |
| `/opt/apps/card/pg-data/` | PostgreSQL 17 数据目录 |
| `/opt/apps/card/media/` | 本地媒体持久化目录（挂到 `card-serve` 的 `/data/media`） |
| `/opt/backups/card/` | 每日备份（`db/` 为 pg_dump 压缩，`media/` 为硬链接增量快照） |
| `/opt/apps/studio/` | 生图工作台（后续） |

## 组件

- `postgres`（`postgres:17`）：不映射宿主端口。首次初始化（空 `pg-data`）时按顺序执行 `pg-init/00-auth.sql`（`anon`/`authenticated`/`service_role BYPASSRLS` 角色 + `auth.*` 函数，与 CloudBase PG 17.11 一致）和 `pg-init/10-apply-migrations.sh`（按文件名顺序应用 37 份迁移）。
- `pg-gateway`（`card-pg-gateway:local`）：不映射宿主端口。仅提供 `POST /v1/rdb/rest/rpc/<fn>`；Bearer 令牌常量时间校验；`^card_[a-z0-9_]+$` 白名单（启动时从 `pg_proc` 读取，未知函数 404）；每次 RPC 在单事务内 `set_config('request.jwt.claims','{"role":"service_role"}',true)` + `SET LOCAL ROLE service_role`，PTxxx 业务错误原样映射为 HTTP 状态码。
- `card-serve`：仅绑定 `127.0.0.1:${CARD_BIND_PORT:-18080}`，由 Caddy 反代到 `card.zisen.work`。

## 启动 / 更新

```bash
cd /opt/apps/card
docker compose --env-file /opt/apps/card/.env \
  -f /opt/apps/card/repo/deploy/selfhost/docker-compose.yml up -d --build
curl -fsS -H "Host: card.zisen.work" http://127.0.0.1:18080/readyz
```

`pg-data` 为空时才会执行 `pg-init`；已有数据后重启不会重跑迁移。

## 备份

```bash
apt-get install -y rsync   # 首次
/opt/apps/card/repo/deploy/selfhost/backup.sh
# 每日 03:15：
# 15 3 * * * /opt/apps/card/repo/deploy/selfhost/backup.sh >> /var/log/card-backup.log 2>&1
```

保留最近 14 份（`KEEP=14` 可覆盖）。
