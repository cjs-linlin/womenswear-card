# 第8A独立代码与安全审查

最新结论：第8A范围及认证库保护的最终定向复审通过，未留下已确认的 P0/P1/P2。此前 view-only 外部库识别问题及本角色追加发现的 SQL 前缀过滤遗漏均已修复并复验，历史事实保留如下。当前共享工作区同时出现另一任务的 platform-contact 功能，整体工作区不属于本报告的完整通过范围；最终独立浏览器测试和整体验收以相应测试记录及主控确认的基线为准。

## 身份、范围与版本

- 角色：第8A独立审查 Agent，未参与本轮分析、裁决或实现；只新增本报告，未修改源码和测试。
- 基准：`f0d071c`，当前仍为该 HEAD 加未提交差异；已读取项目规则、项目索引/记忆、审查角色、审查规则、task-brief 与 decision。
- 实际审查：新 `local-admin-auth.mjs`；`local-server.mjs`、后台 HTML/JS 的完整相关入口与差异；新增鉴权/浏览器测试；全部既有测试适配差异及 `tests/support/admin-fixture.mjs`；补读 `src/server/ADMIN_AUTH.md`。
- 未访问真实数据库、私有配置、现有服务、微信、云资源或用户浏览器；本角色未启动监听服务、未运行全量回归。临时数据库验证只使用本角色新建的系统临时目录，结束后关闭句柄并逐文件清理。

初审对应的源码 SHA-256（原始文件字节，历史候选）：

| 文件 | SHA-256 |
| --- | --- |
| `src/server/local-admin-auth.mjs` | `40623059bfc28567f430dada075437607d7a311df82136f6c6adf1ec5f2baa5f` |
| `src/server/local-server.mjs` | `45c425c5814ecd929262cdb412fe1482c807de26221a8a9595c5313d79f077dd` |
| `src/admin-web/index.html` | `f9ca6db6e7ca7c9f1d157eda5bdfb7d091ec9d2bf57958eefdbf6f591b124bb9` |
| `src/admin-web/app.js` | `d649f9097b5b8ffc3044be2a0f94f5a4df448f710ffb6cd1f1f30ff3a4e93057` |

第一次定向复审的 auth 原始字节 SHA-256 为 `481d592da076bd462296895b3102f687f140b7ea971dfa17ce95c64fb254b04c`，该版本仍有下述 R1，未获通过。

最终定向复审通过的 `src/server/local-admin-auth.mjs` SHA-256 为 `a0286fc2a298d46381e516a965be97e04baaf10a060d85214cdf853e86146688`；存储回归 `tests/server/admin-auth-storage.test.mjs` SHA-256 为 `8e5a7459c2198123561aa0a7be1bb8a015065164ed511df86747e3a2042bb072`。

定向复审期间 server 为 `9b96c44bf6185cb474cafc16fb49da24357f4b8a8d6976e76753f80c98940cfc`、app.js 为 `9f675bc609d745ce476a2d31b27b34b5f5170ebe27c4bc52a0ee595422d941dd`、index.html 为 `03383ee70af3a6b052e6655092679079204b754f11c2dc1ae2bff2c310a76049`。这些文件包含并行任务插入：server 新增 platform-contact 静态资源及分派，index 新增对应模块和对话框，app 也有集成代码；不能将全部差异解释为换行。该功能及新业务存储/小程序/样式不纳入本角色本次定向复审，本报告不为其独立安全和回归结果背书。

## 初审范围的需求、安全与回归核对

- 配置在打开业务库前作纯格式校验，显式对象不混入环境变量。未配置时无默认账号或旧令牌兜底；部分/冲突/非法配置拒启。认证库另存，检查同路径、符号链接、硬链接；已有非认证库识别经下述最终修复后检查全部 schema 对象，初始化或监听失败关闭已开句柄。
- `local-admin-auth.mjs:32–58,220–247`：固定参数异步 scrypt、16 字节随机盐、64 字节结果与定长安全比较；相同明文配置重启通过慢校验器确认原凭据并保留 epoch，不持久化明文或快速密码摘要。配置改变通过事务更换 epoch 并清空会话。
- `local-admin-auth.mjs:298–332`：32 字节随机 opaque token，认证库仅存 SHA-256 摘要。登录轮换来访 Cookie 对应的旧 token；退出持久删除；请求同时核对过期时间和数据库中的当前 epoch。旧实例在另一实例轮换凭据后不能继续授权或签发会话。期限为绝对期限，读取不续期。
- `local-admin-auth.mjs:144–171,252–269,284–293`：重复 Cookie 拒绝；Cookie 为 host-only、HttpOnly、SameSite=Lax、Path=/ 与有限 Max-Age。Secure 来自原生 TLS 或固定 HTTPS publicOrigin，不信任转发头。写操作包含登录/退出必须有精确 Origin；读操作若带 Origin 也校验。KDF 前有 socket/global 窗口预算，最多 2 个并发 KDF，错误用户名/密码统一响应。
- `local-server.mjs:176–193,246–284`：仅确切 POST login 例外，其余 `/api/admin` 与 `/api/admin/*` 先集中鉴权，未知路径/错误方法亦受保护。旧 Bearer、本机头、`data-local-admin` 注入与旧环境开关均不再提供管理员权限；开发管理 POST 同样要求 Cookie。所有使用 `await readJson()` 的管理员/开发管理写入口均在同步副作用前重新鉴权。无需读取请求体的发码/退出立即执行同步副作用。
- `local-server.mjs:60–71,237–243`：静态资源使用原始 origin-form 路径精确白名单，不将用户路径拼进文件系统。绝对 URL、双斜杠、反斜杠、点段/编码分隔符、NUL、非法编码被拒绝；HTML/CSS/JS MIME 与 nosniff 保留。
- `app.js:122–154,504–629,631–670`：初始只查服务端会话，密码在等待请求前清空；401/退出清空账号列表、开通码、审计、配置草稿与对话框。认证代次拒绝旧成功/旧 401，操作对象防止旧 finally 解除新请求锁，不重放写请求。BroadcastChannel 只传退出状态；恢复可见时重新核对服务端会话；无 JS 可读会话存储。
- 原 production 拒启、127.0.0.1 监听、严格 Host 校验、真实微信模式 dev 404 和业务库认证防降级仍保留。本步未把当前入口扩为生产 runtime，也未替换已确认 PostgreSQL 方向。

测试适配核对：既有业务断言除原本机管理员旁路用例按已批准的新契约改成拒绝并补充真实 Cookie 正例外均保留。夹具只为显式注册的合成管理员标识、受管管理员/开发管理路径调用真实登录；匿名、未知 token、使用者和访客请求保持原头。401 后重登录只发生在这些正向业务夹具；专门鉴权测试与旧旁路拒绝断言使用原生 fetch，未用适配器自动授权未登录负例。原场景浏览器测试增加实际登录操作，未放松业务断言。

## 本角色实际验证

| 检查 | 结果 |
| --- | --- |
| `git diff --check f0d071c` | 通过，无空白错误 |
| `node --test tests/admin-web/admin-auth.test.mjs` | 5/5 通过（纯内存 DOM/网络竞态） |
| 全新临时认证库直接调用 auth 模块 | 7/7 组通过，见下述清单 |
| 源码敏感前端 sink 检查 | 无 innerHTML/eval/动态外部脚本或 LocalStorage/SessionStorage 会话写入 |
| 定向复审的新临时 view-only 库 | 已复现 R1：对象 `sqliteXbusiness_view` 被过滤，认证初始化成功且原文件字节改变 |
| 最终 auth 的存储定向回归 | `node --test tests/server/admin-auth-storage.test.mjs`：13项，12通过、0失败、1跳过；Windows 不允许新建临时文件符号链接，其他断言均执行 |

上表 `git diff --check` 为初审时结果。最终补查当前共享差异时，该检查因并行任务 `src/admin-web/styles.css:121–130` 和 `src/miniprogram/pages/index/index.json:4` 的尾随空白失败；已通知主控，本角色未更改这些文件，也未将当前整个工作区声称为通过。

直接模块实验覆盖：随机盐及持久数据无明文密码/原 token；相同明文配置重开保留会话；两个连接之间登录轮换/退出即时失效；读取不延长绝对 TTL；另一实例变更凭据后旧实例读取 401、旧配置登录 503；3 个同时登录只有 2 个进入成功路径而另 1 个 429；10 次 socket 预算后拒绝伪造 XFF 的请求、窗口结束恢复。实验退出码 0，未打印生成的 token、Cookie 或校验器。

## 未通过项与复审条件

| 问题或建议 | 影响和优先级 | 文件／复现证据 | 复审条件 | 当前状态 |
| --- | --- | --- | --- | --- |
| R1：外部 SQLite 的合法 `sqliteX...` 对象被当作空库 | P2；若管理员配置把认证库路径误指向该外部库，启动会写入其 application_id 和认证表，违反已有资料保护。依赖配置误指向，不是远程鉴权绕过 | 原 `src/server/local-admin-auth.mjs:197`：`name NOT LIKE 'sqlite_%'` 的 `_` 是单字符通配符。独立实验创建仅有 `CREATE VIEW sqliteXbusiness_view AS SELECT 1 AS sentinel`、application_id=0 的新库；查询 `objects=[]`，初始化成功且 `bytesChanged=true` | 最终改为 `SELECT name FROM sqlite_schema`，application_id=0 且存在任一对象均拒绝；普通 view、sqliteX 表/view 拒绝且字节不变，空新库和既有认证库重开通过 | 已修复并由本角色定向复验关闭 |
| 新浏览器测试曾在到期链路超时 | 原为验收缺证；主控已定位测试点击未命中，尚无证据归因为产品 P1/P2 | 初次全量176项中174通过、1浏览器超时、1可选PG跳过。后续诊断为点击x1525超1440、hit=false、仍有5个动画且无PATCH；补等待可见/动画结束及命中断言后16checks通过。本角色后续读到结果JSON为 `passed:true`、`externalCalls:0`、`exceptions:[]`，app/index hash 对应上文当前文件 | 最终独立测试结果由独立 tester 记录；本角色没有重跑浏览器，不用读取证据代替独立运行 | 主控隔离自验通过；最终独立测试状态由其报告确定 |

## 定向复审发现与修复历史

1. 初审对原表级数据库检查未发现视图遗漏；独立测试随后在只有普通视图的外部 SQLite 中实证初始化成功并改写文件。
2. 主控将 `type='table'` 限制去掉，改为查询所有对象；新增 `tests/server/admin-auth-storage.test.mjs:140` 保留普通 view-only 库的拒绝及文件字节断言。本角色只读核查了修改和该回归，未放松测试。
3. 本角色进一步用全新系统临时库复现 R1。SQLite 允许 `sqliteXbusiness_view`，但当时的 `LIKE 'sqlite_%'` 将其当成内部对象排除。实验输出 `actual=[{name:'sqliteXbusiness_view'}], visible=[], opened=true, bytesChanged=true`；完成后关闭连接并仅删除新建临时文件，没有接触其他数据库。
4. 主控将查询改为无过滤的 `SELECT name FROM sqlite_schema`，独立 tester 新增 sqliteX 表/view 双样例，均保留拒绝与文件字节不变断言。本角色在最终 auth hash 上运行全部存储定向回归，12通过、1个临时符号链接权限跳过，R1 关闭。该修正没有放宽配置、Cookie、密码校验或会话版本边界。

本报告准予通过第8A认证库保护的最终修复；不扩展为并行 platform-contact 功能的审查结论，也不替代独立测试、人工验收、真机验收或发布授权。
