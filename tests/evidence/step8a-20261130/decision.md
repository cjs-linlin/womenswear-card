# 第8A独立裁决

基线：`f0d071c`。角色：独立分析 A、B 均已提交，裁决 Agent 另行核对 `local-server.mjs`、任务说明及两份分析。仅保存本文件，未修改实现、打开数据库或启动服务。

## 结论与范围

采用 A/B 组合方案，准予在用户已明确授权范围内实施，无须重复请求鉴权改造许可。只改 `src/server/`、`src/admin-web/` 与相关 `tests/`；不改小程序、真实数据库、现有服务、PG 或云资源。当前入口的 production 拒启、回环监听、Host 限制及真实认证防降级保持；本步不等于容器或公网运行入口完成。

## 确定的接线接口

`startLocalMerchantServer` 增加 `adminConfiguration`：

```text
{ username, password | passwordHash, sessionFilename, publicOrigin, sessionTtlMs }
```

- 仅 `adminConfiguration === undefined` 时读取环境变量。传入对象完全显式，不混入机器环境，供隔离测试和未来适配器使用。
- 环境变量：`ADMIN_USERNAME`、`ADMIN_PASSWORD` 或 `ADMIN_PASSWORD_HASH`，可选 `ADMIN_SESSION_DB_PATH`、`ADMIN_PUBLIC_ORIGIN`、`ADMIN_SESSION_TTL_SECONDS`。TTL 默认一小时，程序化参数使用毫秒。
- 用户名、凭据和配置格式先做纯校验，不产生目录或数据库副作用。用户名不超过100字符；密码按现有界面上限128字符并设置合理强度下限。两种密码形式同时提供、部分配置或非法配置拒绝。
- 开发模式完全未配置时不提供默认账号密码：管理员接口始终拒绝，登录返回明确的受控503配置说明；旧 `CARD_DEV_ADMIN_TOKEN`、`CARD_DEV_LOCAL_ADMIN` 不成为兜底后门。生产缺配置必须拒启；现有本机入口仍整体禁止 production。

## 独立会话存储

选择 A 的独立 SQLite，否决将管理员表接入业务 store 初始化链。原因：管理员会话属于独立安全边界，既有业务库、备份表数量和认证迁移不应因后台登录变化；独立文件仍能实现持久撤销，不增加依赖或云费用。

- 新模块独立管理连接，默认文件 `<业务filename>.admin-auth.sqlite`。禁止配置为业务库路径；测试可显式使用 `:memory:`，持久化专测必须用新临时磁盘库。未来生产模式不能使用内存会话承诺持久化。
- 先纯校验配置；由业务 store 既有防降级检查成功后才初始化独立认证库。初始化、监听失败及正常关闭都须关闭已打开的所有句柄。
- Cookie 仅保存随机32字节 opaque token；库内只保存 SHA-256摘要、管理员/凭据版本、创建与绝对到期时间。每次请求核验存在、到期及凭据版本；退出持久删除/撤销，再清Cookie；重复登录轮换已有token。
- 密码用内置异步 scrypt 与安全定长比较。可选 hash 只支持一个严格、受限成本的格式；不得接受任意高成本参数。建议固定 `scrypt$32768$8$3$<base64url-salt>$<base64url-key>`、至少16字节随机盐、64字节派生值、受控 maxmem。
- 明文配置重启时应通过持久化带盐慢速校验器判断是否为原凭据，相同配置保留 epoch；配置改变则更换 epoch、撤销旧会话。不能持久化 `SHA256(明文密码)`，也不能每次重启随机盐使全部合法会话无故失效。配置 hash 采用规范表示与管理员身份共同确定版本。
- 登录限流在KDF前执行：按 socket 地址和全局固定窗口，并限制同时运行的KDF数量；不信任XFF；错误用户名和密码统一401，不返回token或校验器，不打印凭据。单进程限流仅适用于当前入口，未来多副本需共享限流存储。

## HTTP契约与来源

- `POST /api/admin/auth/login` 接受 `{username,password}`；为旧壳兼容 `{account,password}` 可选，但同时给出两个不一致账号时拒绝。成功200，仅返回 `{admin:{id,displayName}}`，可附到期时间。
- `GET /api/admin/auth/session` 返回同样管理员对象；无效、伪造、过期、撤销或配置版本不符均401。
- `POST /api/admin/auth/logout` 必须有有效会话，成功204并清Cookie；无会话401，可同时清残留Cookie。
- 所有 `/api/admin/*` 先统一Cookie鉴权，只有确切的 POST login 例外；未知路径及错误方法也不能绕过该前缀。开发模式的 `/api/dev/sessions` 与 `/api/dev/cards` 管理操作同样用管理员Cookie；微信模式继续先返回 dev 404。
- Cookie 为 host-only，不设Domain，`Path=/; HttpOnly; SameSite=Lax`，有限Max-Age。原生TLS或显式HTTPS公开Origin增加Secure；不信任任意转发头来判定HTTPS。
- 采用严格Origin，不引入新的自定义请求头契约：所有管理员写请求含login/logout必须携带精确同源Origin；读取若携带Origin也须匹配。未登录受管请求仍先返回401；login单独做来源检查。测试夹具发送实际临时服务的 `Origin`。
- 当前允许Origin为当前严格回环Host对应的HTTP地址；未来TLS终止代理使用固定 `ADMIN_PUBLIC_ORIGIN=https://...`。生产公开Origin应是无路径、无凭据的规范HTTPS origin。此配置不解除现有回环/Host/production guard。
- 管理员写接口在 `await readJson()` 后、同步副作用前重新校验会话，拒绝已经退出/到期的迟到请求。

## 静态与Web

- 保留4条固定静态白名单与MIME；用原始origin-form路径（去query）精确匹配。对absolute-form、双斜杠、反斜杠、编码点段/分隔符、NUL和非法编码拒绝，禁止路径输入参与文件系统拼接。攻击测试用原始 `node:http` path，避免fetch预先归一化。
- 不再向HTML注入 `data-local-admin=true`；页面总是检查session。沿用现有黑白灰登录壳，改为标准用户名请求，登录成功进入账号管理，退出按钮文字明确。
- 密码读入局部变量后立即清空输入框；登出或401清掉列表、审计、开通码、配置草稿和弹窗。增加认证代次隔离迟到响应/旧401，不自动重试写请求。多标签页退出提示只传无凭据状态，服务端Cookie会话仍是唯一安全依据。

## 验收与回滚

必须实测：未登录401、错密码/正确登录、真实Cookie读写账号与配置、logout立即失效、重启持久化及退出后重放拒绝、到期与配置轮换、伪造/重复Cookie、旧Bearer和本机头失效、Origin/代理头、限流恢复、迟到写入、静态原始路径攻击、精确MIME；隔离浏览器登录/错误/刷新/业务401/退出与截图。所有旧业务断言保留，只将管理员fixture改为真正登录拿Cookie；不改小程序源码。专门鉴权测试不使用自动重新登录helper，以免隐藏认证缺陷。

主控基线 server+mini 152项：151通过，1个可选PG跳过。最终按 README 的全部测试列表执行并记录实际结果，独立审查和独立测试均在最终候选进行。

回滚仅恢复本轮源码，保留认证库和业务资料；旧代码会重新启用旧认证旁路，不能声称回滚仍安全。不得删除认证库或关闭真实服务作为本轮回滚演练。
