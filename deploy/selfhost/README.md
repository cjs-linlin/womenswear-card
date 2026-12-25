# 名片工具自托管部署（tencent-ti8h）

Server layout: `/opt/apps/card/`

| 路径 | 内容 |
| --- | --- |
| `/opt/apps/card/repo/` | 本仓库检出（含 `deploy/selfhost/`、`cloudbase/migrations/`、`src/`、`Dockerfile`） |
| `/opt/apps/card/.env` | 由 `.env.selfhost.example` 复制填写（不入库） |
| `/opt/apps/card/pg-data/` | PostgreSQL 17 数据目录 |
| `/opt/apps/card/media/` | 本地媒体持久化目录（挂到 `card-serve` 的 `/data/media`） |
| `/opt/backups/card/` | 每日备份（`db/` 为 pg_dump 压缩，`media/` 为硬链接增量快照） |
| `/opt/apps/studio/` | 生图工作台（同机独立容器，仅监听 127.0.0.1:18090；`card-serve` 经 `http://host.docker.internal:18090` 反代 `/admin/studio/`） |

## 组件

- `postgres`（`postgres:17`）：不映射宿主端口。首次初始化（空 `pg-data`）时按顺序执行 `pg-init/00-auth.sql`（`anon`/`authenticated`/`service_role BYPASSRLS` 角色 + `auth.*` 函数，与 CloudBase PG 17.11 一致）和 `pg-init/10-apply-migrations.sh`（按文件名顺序应用 37 份迁移）。
- `pg-gateway`（`card-pg-gateway:local`）：不映射宿主端口。仅提供 `POST /v1/rdb/rest/rpc/<fn>`；Bearer 令牌常量时间校验；`^card_[a-z0-9_]+$` 白名单（启动时从 `pg_proc` 读取，未知函数 404）；每次 RPC 在单事务内 `set_config('request.jwt.claims','{"role":"service_role"}',true)` + `SET LOCAL ROLE service_role`，PTxxx 业务错误原样映射为 HTTP 状态码。
- `card-serve`：仅绑定 `127.0.0.1:${CARD_BIND_PORT:-18080}`，由 Caddy 反代到 `card.zisen.work`。已配置 `extra_hosts: host.docker.internal:host-gateway`；在 `/opt/apps/card/.env` 同时填写 `STUDIO_UPSTREAM_URL=http://host.docker.internal:18090` 与 `STUDIO_INTERNAL_TOKEN`（取自 `/opt/apps/studio/.env` 的 `ST_INTERNAL_TOKEN`）后，经管理员会话鉴权反代 `/admin/studio/*`。任一缺失时 `/admin/studio/*` 返回 503，不影响核心名片服务。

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

## 从 CloudBase 迁移数据（一次性）

前置：`card-serve` 容器已起、`/readyz` 返回 200（37 迁移 / 88 RPC / 31 表），宿主已装 Node.js ≥ 22（`sudo apt-get install -y nodejs`）。

1. `node` 导入业务数据（27 张非空业务表，`operation_requests` 为运行时租约流水、无外键依赖，整表跳过）。导出文件放 `/opt/apps/card/transfer/data/<schema>.<table>.json`（每表一个 JSON 数组，含生产数据，勿入库）。脚本用单事务 `ON CONFLICT DO NOTHING`，可重复执行，并逐表打印 `table|export|before|after|inserted|status`：

   ```bash
   node /opt/apps/card/repo/deploy/selfhost/migrate/import-business-data.mjs
   ```

2. 私有桶 `card-business-private` 对象同步到 `/opt/apps/card/media`（每个对象写 `<key>` + `<key>.meta.json` 边车，与 `local-blob-store.mjs` 布局一致）并镜像 `storage.objects` 元数据。仅对 CloudBase 做 list + GET 只读调用。API Key 只放临时文件，不进命令行参数、不打印：

   ```bash
   install -m 600 /dev/null /opt/apps/card/.transfer.env
   # 编辑 /opt/apps/card/.transfer.env 写入一行：
   #   CLOUDBASE_APIKEY=<CloudBase 环境 API Key>
   node /opt/apps/card/repo/deploy/selfhost/migrate/sync-media.mjs
   ```

   脚本结束时校验：对象数 = 磁盘文件数 = `storage.objects` 行数，`ui2_media_objects` / `merchant_media` 的全部 `objectKey/bytes/contentType` 引用均命中。

3. 验收完成后删除临时文件与导出数据：

   ```bash
   shred -u /opt/apps/card/.transfer.env
   rm -rf /opt/apps/card/transfer
   ```
