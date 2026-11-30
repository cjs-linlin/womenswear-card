# 第8A交付与联合验收记录

第8A代码、独立代码审查、独立测试及用户要求的联合验收已完成。已经等待聊天“新增管理员开通联系方式配置”（本机 `01a217dc-532b-7640-ac8a-da8b655e1b7a`）结束：`wait_threads` 实际返回 `turnCompleted`／线程 idle，完成时间 `2026-11-30T07:06:40Z`（北京时间15:06:40）。随后才执行最终共同版本回归与独立联合浏览器验收。

最终结果：204项测试，202通过、0失败、2项环境条件跳过；独立联合浏览器8组检查全部通过。详见 `unified-final.log` 和 `unified-acceptance.md`。此前中间失败／通过日志均保留，不以旧快照替代本次联合结果。

## 本轮实施

- 独立管理员配置和认证 SQLite；随机 Cookie token，仅持久化摘要、带盐密码校验器及凭据 epoch。默认一小时绝对有效期，重启保留、退出立即撤销，配置变化使旧会话失效。
- 登录、退出、会话检查；`/api/admin` 前缀集中校验，开发辅助管理入口也使用同一 Cookie。旧 Bearer 和本机浏览器标记不再绕过。管理写请求严格同源，读取异步 body 后写库前重新鉴权。
- 同源 `/admin/`、固定静态资源映射及原始路径穿越拦截；保留生产模式拒启、回环监听、Host 与真实微信防降级边界。
- Web 正式登录、错误反馈、401 清理、密码即时清空、迟到响应隔离、多标签退出及可见时会话复核。沿用原样式，无新增依赖。
- 独立测试发现的普通视图库和 `sqliteX...` 对象被错误接管问题，已改为检查所有 schema 对象；复审与存储测试已关闭该问题。

## 第8A文件清单

业务源码与说明：

- `src/server/local-admin-auth.mjs`（新增）
- `src/server/local-server.mjs`
- `src/server/ADMIN_AUTH.md`（新增，含完整环境配置）
- `src/admin-web/app.js`
- `src/admin-web/index.html`

新增测试／夹具：

- `tests/support/admin-fixture.mjs`
- `tests/server/admin-auth.test.mjs`
- `tests/server/admin-auth-storage.test.mjs`
- `tests/admin-web/admin-auth.test.mjs`
- `tests/admin-web/admin-auth-browser.test.mjs`
- `tests/admin-web/admin-contact-auth-browser.test.mjs`（用户确认后增加的联合验收）

既有测试仅适配真实登录 Cookie、Origin 与浏览器登录，保留业务断言；原本机旁路成功断言按新要求改为拒绝并补登录后的同等操作：

- `tests/server/local-backup.test.mjs`
- `tests/server/local-cards.test.mjs`
- `tests/server/local-content.test.mjs`
- `tests/server/local-leads.test.mjs`
- `tests/server/local-media-upload.test.mjs`
- `tests/server/local-notifications.test.mjs`
- `tests/server/local-ops.test.mjs`
- `tests/server/local-scene-config.test.mjs`
- `tests/server/local-server.test.mjs`
- `tests/server/wechat-auth.test.mjs`
- `tests/server/wecom-notifications.test.mjs`
- `tests/miniprogram/catalog-filters.test.mjs`
- `tests/miniprogram/local-pages.test.mjs`
- `tests/miniprogram/scene-fixture.mjs`
- `tests/admin-web/scene-config-browser.test.mjs`

本目录其余 Markdown/JSON/截图/日志是方案、审查和验证证据。未提交、合并、推送、部署，未修改任何真实运行配置。

## 实际验证

- 基线服务端＋小程序：152项，151通过、0失败、1可选PG跳过，见 `baseline.log`。
- 新接口首个失败基线：原服务登录路由404，不满足错误凭据401，见 `red-auth.log`。
- 中间当前工作树全量：202项，200通过、0失败、2跳过，见 `full-final.log`。两跳过为未安装PGlite的可选PG执行验证、Windows未授予新建临时文件符号链接权限；硬链接和直接路径拒绝已实际验证。
- 该次运行前后82份代码／样式／模板文件哈希一致，见 `final-source-before.json`、`final-source-after.json`，随后核对无新增遗漏源码路径。
- 独立API 13/13；独立存储13项中12通过、1符号链接权限跳过；独立浏览器1项含16组检查通过，实际查看5张截图。见 `independent-tests.md` 与 `independent-review.md`。
- 原后台场景浏览器69项检查、14张截图通过，新输出在本目录 `scene-regression/`，未覆盖旧阶段证据。

上述202项日志包含当时并行“开通联系方式”的13项测试，执行时该聊天尚未完成，因此只保留为中间稳定快照；最终交付采用下方对方完成后的204项结果。

### 另一聊天完成后的最终联合验证

- 主控按 `rg --files tests -g '*.test.mjs'` 获取全部测试并执行：**204项／202通过／0失败／2跳过**，退出码0，见 `unified-final.log`。两跳过仍为可选PG/PGlite和Windows新建文件符号链接权限。
- 运行前后代码、模板、样式及JSON配置哈希完全一致，见 `unified-source-before.json`、`unified-source-after.json`；共同最终版本在验收期间稳定。
- 独立测试角色在对方完成后实际执行联合用例，8组检查通过：未登录入口／接口拒绝；真实登录及联系方式保存；到期后真实PUT401触发 `admin-session-expired`；抽屉、表单及主列表清空；重新登录无自动重放、已保存内容保持；退出后账号、联系方式和私有媒体拒绝旧Cookie；公开联系资料与当前公开QR仍可读、公开写入被拒绝。外发和浏览器异常均0，3张截图已实际查看。
- `src/miniprogram/` 的并行变化来自上述另一聊天。本轮没有编辑小程序源码；联合全量包含其回归。该聊天完成了官方离线编译、27个布局场景及自己的独立复审，相关记录保留在 `../platform-contact-20261130/`，不冒充本轮原生／真机验收。
- 本轮负责范围的差异空白检查通过。未自动提交、合并、推送或部署，没有修改真实数据库或重启原服务。

## 新PG环境权限

`ethnic-takin-d0ggi8k3n6caca438` 的 `queryEnv(info)` 被 `tcb:DescribeEnvInfo` 权限拒绝；当前 MCP 仍为只绑定旧 `cloud1-d4guddz4j7a457803` 的 `single_env` 授权。需要重新执行 `codex mcp login cloudbase` 并选择新环境。没有替用户发起授权或操作云资源。

新环境的 TCP/VPC 或 SHARED 形态、关联小程序、CloudRun 和云存储状态均未实际回读，不能沿用旧环境结论。

## 范围与交接

- 用户仅允许本轮修改服务端、Web后台和相关测试，因此本轮记录集中在本目录，没有修改项目 `docs/`。
- 本轮没有修改 `src/miniprogram/`；当前工作树的小程序与平台联系方式源码变化来自用户确认的另一个聊天，已保留。共同文件里的并行功能插入也未回滚。
- 真实数据库、微信工具、既有8787/18877/18878服务、原浏览器均未访问或重启；所有执行使用临时测试库、随机端口、模拟外发和全新无头浏览器配置。
- Cookie Secure 标志和固定 HTTPS Origin 逻辑已验证，真实TLS／反向代理与CloudRun生产入口未部署验证。会话独立SQLite在未来容器部署中需可靠持久存储，多副本限流须另设计。
- 回滚源码会恢复旧的管理员旁路，不应当作保有新鉴权的安全回退。不要为回滚恢复含旧会话的认证库快照。
