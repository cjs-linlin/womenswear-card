# 管理员登录配置

管理员登录与小程序微信身份完全独立，使用同源 Cookie；没有默认账号或密码。

| 环境变量 | 说明 |
| --- | --- |
| `ADMIN_USERNAME` | 管理员用户名，去除两端空格后为 1–100 字符。 |
| `ADMIN_PASSWORD` | 12–128 字符密码，不含控制字符；与下面的 hash 二选一。只在启动环境提供，不写进源码或日志。 |
| `ADMIN_PASSWORD_HASH` | 固定格式 `scrypt$32768$8$3$<salt>$<key>`；salt 为 16 字节、key 为 64 字节，均为无填充 base64url。可由 `local-admin-auth.mjs` 导出的异步 `hashAdminPassword(password)` 生成；不接受任意成本参数。 |
| `ADMIN_SESSION_DB_PATH` | 独立会话 SQLite 路径，默认 `<业务数据库完整路径>.admin-auth.sqlite`。不能与业务库相同或指向其链接；不能使用已有的其他业务数据库。部署时需要可靠的持久存储。 |
| `ADMIN_PUBLIC_ORIGIN` | 精确来源，例如 `https://admin.example.com`，不带末尾斜杠、子路径或登录信息。HTTPS 反向代理场景必须明确配置，Cookie 才带 `Secure`；不信任客户端自填的 `X-Forwarded-*`。本机未设置时按实际回环 HTTP 来源校验。 |
| `ADMIN_SESSION_TTL_SECONDS` | 会话绝对有效期，默认 3600 秒，范围 1–86400。访问不会续期。 |

本机完全未配置管理员时，业务服务仍可按原认证规则启动；管理 API 返回 401，登录接口返回 503 并提示配置。部分配置、明文与 hash 同时配置、非法参数均拒绝启动。原 `CARD_DEV_ADMIN_TOKEN`、`CARD_DEV_LOCAL_ADMIN` 以及 `adminToken` / `localAdminBrowser` 调用参数不再提供管理员权限。

程序化隔离测试可以传入完整配置对象，避免混入本机环境：

```js
adminConfiguration: {
  username: '<管理员用户名>',
  passwordHash: '<上述格式的密码校验器>',
  sessionFilename: '<独立认证库的绝对路径>',
  publicOrigin: 'https://admin.example.com',
  sessionTtlMs: 3_600_000,
}
```

`sessionFilename: ':memory:'` 仅供隔离测试；生产配置校验拒绝内存会话。显式空对象 `{}` 表示本机禁用管理员登录，不生成认证库。

## HTTP 契约

- `POST /api/admin/auth/login`：JSON `{username,password}`；兼容 `{account,password}`，两个用户名字段同时出现时必须一致。成功 200，返回 `{admin:{id,displayName},expiresAt}`，令牌只通过 `Set-Cookie` 下发。
- `GET /api/admin/auth/session`：有效会话返回相同管理员信息；缺失、到期、撤销或凭据版本改变返回 401。
- `POST /api/admin/auth/logout`：要求有效会话，持久撤销后返回 204 并清 Cookie；旧 Cookie 在重启后也无法使用。
- 除 POST login 外，整个 `/api/admin` 前缀先校验会话，再匹配具体接口。开发模式的 `/api/dev/sessions` 与 `/api/dev/cards` 创建动作也要求同一管理员 Cookie；真实微信模式继续禁用开发接口。
- 所有管理员写请求（包括 login/logout）必须带精确同源 `Origin`；GET 若带 Origin 也必须匹配。不开放跨源 Cookie 或 CORS。
- Cookie 为 host-only、`Path=/; HttpOnly; SameSite=Lax`，HTTPS 时加 `Secure`；不返回令牌到 JSON，不使用 LocalStorage。认证库仅保存 token 摘要和带盐密码校验器。
- 每个进程按 socket 地址限制 10 次登录/分钟、全局 30 次/分钟，同时最多 2 次 scrypt。错误用户名与密码使用相同响应；客户端自填代理 IP 不改变预算。多副本部署前需另配共享限流与会话存储策略。

## 托管与运行边界

`/admin` 重定向到 `/admin/`；`index.html`、`app.js`、`styles.css` 等静态资源采用固定白名单映射，同源调用 `/api/`。原始路径穿越、编码分隔符、绝对 URL、反斜杠和未知资源被拒绝，不读取任意目录文件。

本步保留本机服务的生产模式拒启、回环监听、Host 检查和真实微信认证防降级保护。配置管理员登录不等于完成 PostgreSQL 适配或容器生产入口；当前不能直接将 `local-server.mjs` 作为已完成的 CloudRun 生产入口。未操作任何静态托管平台预置目录。

认证库需独立保护和备份；更改用户名、密码/hash、来源或会话有效期会撤销旧会话。不得为回滚而恢复含旧有效会话的认证库快照。业务资料库结构不因本步增加管理员表。
