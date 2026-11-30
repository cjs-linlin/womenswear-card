# 第8A独立操作测试

- 角色：L3独立测试 Agent；未参与本轮分析、裁决、实施或代码审查。日期：2026-11-30。
- 受测目录：`D:\AI-Workspace\Projects\服装平台`；基线 `f0d071c`，当前 `feat/miniprogram-scenes` 未提交候选。最终模块及网页候选哈希见 `independent-final-candidate-hashes.json`。
- 环境：Windows / PowerShell / Node v24.19.0 / `node:sqlite`。仅新建 OS 临时目录、合成管理员和数据库；网络测试用独立服务、随机回环端口，退出关闭并清理。
- 本角色仅新增 `tests/server/admin-auth-storage.test.mjs` 及本证据目录文件；没有改现有源码或测试，没有访问真实数据库、现有服务、微信、云环境或原浏览器。

## 结论：已执行的认证与网页验收通过

API独立运行13/13通过；发现的外来视图库误写已由实施角色修复，独立最终存储测试13项：12通过、0失败、1因Windows不允许创建临时文件符号链接而跳过。实际隔离浏览器1/1通过，含16个操作/状态检查；5张截图均已用图像工具实际查看。

API13项是在schema保护修复前独立运行；最终存储复测覆盖其修改范围。浏览器执行期间认证模块加强了一行schema查询，网页三份资产及服务入口哈希均保持；随后已对最终认证模块完整重跑独立存储测试。这里不宣称全项目、真机或真实HTTPS部署通过。

| 验收条件 | 步骤与输入 | 预期结果 | 实际结果 | 证据 | 结果 |
| --- | --- | --- | --- | --- | --- |
| API认证与真实Cookie写入 | 执行 `node --test tests/server/admin-auth.test.mjs`，全新临时库与随机端口 | 登录/退出/重启/绝对到期、Origin、旧旁路、限流、静态路径、迟到写入均受控 | 13项全部通过 | `independent-api.log` | 通过 |
| 共享库两个工厂立即撤销 | 两工厂打开同一临时认证库；A登录、B撤销；A/B与重新打开C读同token | 全部401，数据库无旧会话 | 符合预期 | `independent-storage-initial.log` | 通过 |
| 跨实例凭据epoch轮换 | 新工厂更换密码；旧工厂登录/会话；新工厂旧密码/新密码 | 旧会话401，旧工厂不发token，新凭据可用 | 符合预期；旧工厂登录503 | 同上 | 通过 |
| KDF途中凭据轮换 | 旧实例开始异步密码校验，立即用预先生成的新hash开新工厂 | 旧登录不可在新epoch下签发token | 503，库内无被签发旧会话 | 同上 | 通过 |
| 身份与会话策略轮换 | 分别改变公开Origin、TTL和用户名 | 旧epoch立即失效，新TTL绝对到期 | 符合预期 | 同上 | 通过 |
| 非认证表库及业务alias不误写 | 其他业务表库、非本应用application_id、业务库直指和hardlink别名 | 拒绝且原字节不变 | 符合预期 | 同上 | 通过 |
| 只有VIEW的已有SQLite不误写 | 创建application_id=0、只有 `independent_business_view` 的新临时数据库，指定为认证库 | 拒绝、字节不变 | 首轮复现误写；修复后实际拒绝且字节不变 | `independent-view-only-repro.log`、`independent-storage-final-candidate.log` | 修复后通过 |
| sqliteX前缀对象不误识别 | 分别创建 `sqliteXbusiness_table` 与 `sqliteXbusiness_view` 临时库 | 都拒绝且字节不变 | 最终版本全部符合；覆盖LIKE下划线通配符漏检 | `independent-storage-final-candidate.log` | 通过 |
| 文件symlink业务alias | 在新临时目录创建文件symlink再检查 | 拒绝且业务库不变 | 系统EPERM/EACCES，无法创建夹具 | `independent-storage-initial.log` | 跳过，未宣称通过 |
| 生产与严格配置 | 缺凭据/缺HTTPS来源/内存库、非法Origin/hash/TTL/环境变量矩阵 | 全部拒绝 | 符合预期 | 同上 | 通过 |
| 配置校验无目录副作用 | 对尚不存在目录传部分配置/弱密码/未知项/冲突hash/非法Origin | 不创建业务或会话目录 | 符合预期 | 同上 | 通过 |
| 持久数据与Cookie标志 | 回读认证库字段、普通HTTP及socket encrypted=true的Cookie字符串 | salted scrypt、token摘要、无明文/裸token；HttpOnly/Lax/Path及Secure准确 | 符合预期 | 同上 | 通过（标志检查） |
| 实际网页操作和视觉 | 独立运行真实服务、实际DOM输入和鼠标事件，查看1440/390/320截图 | 登录、错误、账号配置、刷新、401、跨标签退出可用 | 1/1与16checks通过；配置保存后重读相符，到期草稿不落库/不重放，旧迟到401不踢新会话；退出两标签清空且旧Cookie重放401，外部调用0/异常0 | `independent-browser.log`、`independent-browser-results.json`、5张 `independent-admin-*.png` | 通过 |

## 失败复现与影响

`admin-auth-storage.test.mjs` 的 `independent view-only SQLite...` 可单独执行：

```text
node --test --test-name-pattern='view-only' tests/server/admin-auth-storage.test.mjs
```

初始模块初始化仅检查非系统table，不包含已有view；因此把非空外来SQLite当成空白认证库。独立探针实查新增schema及文件字节变化，未使用真实资料。原始失败保存在 `independent-storage-initial.log` 与 `independent-view-only-repro.log`，未覆盖。

实施角色先改查schema对象，复审又识别到 `NOT LIKE 'sqlite_%'` 的下划线通配符可能漏掉合法sqliteX前缀。最终实现读取完整sqlite_schema，再按application_id与是否空库判断。测试角色保留原失败断言，并新增sqliteX前缀table/view的文件字节检查。最终 `independent-storage-final-candidate.log`：13项、12通过、0失败、1跳过。

## 浏览器及视觉记录

运行命令为 `node --test tests/admin-web/admin-auth-browser.test.mjs`。沿用项目现有直接CDP测试辅助器，只spawn全新无头Chrome和全新临时profile，未接入已有浏览器。独立执行用例已按可见性、动画结束、控件可用与实际点击命中等待。

已实际查看登录1440×900、390×900、320×900、错误390×900与登录后1440×900五张截图。页面无横向溢出；登录表单与按钮在窗口内，焦点清楚，错误文字可见，桌面账号行与退出入口无截断或遮挡。网页操作含真实配置PATCH、重读、完整刷新、401恢复、跨标签Cookie恢复和退出；迟到旧401这一项使用受控页面fetch响应验证前端代次隔离，不冒充真实网络故障。

## 候选版本与并行工作

最终认证模块SHA-256：`a0286fc2a298d46381e516a965be97e04baaf10a060d85214cdf853e86146688`。浏览器读取的网页资产SHA-256为：

- app.js：`9f675bc609d745ce476a2d31b27b34b5f5170ebe27c4bc52a0ee595422d941dd`
- styles.css：`40103b8ed59c0b11a16c14d8c1c49cbef1c2ff218a409675505786a21f56224a`
- index.html：`03383ee70af3a6b052e6655092679079204b754f11c2dc1ae2bff2c310a76049`

执行前后清单为 `independent-final-hashes-before.json`、`independent-final-hashes-after.json`；最终复测后清单为 `independent-final-candidate-hashes.json`。第一轮最终复测期间认证模块从 `481d592d…` 改到上述 `a0286fc2…`，仅schema查询由过滤非系统对象改为读取全部对象；按新版本补回归并重跑后通过。网页三份资产、服务入口和浏览器测试当时未变。

仓库同时有另一任务的platform-contact小程序、后台及服务端改动，截图也可见其“开通联系方式”导航。本角色未修改或回退这些文件；此处只证明所记录快照内的管理员认证/账号配置链路，不把并行功能列作本次通过项，也不声称小程序全部未变或固定29张业务表是最终要求。主控负责并行变更基线及全量回归。

## 环境限制及范围

首次API测试在沙箱中因 `connect EACCES 127.0.0.1:<随机端口>` 受阻（`independent-api-sandbox.log`，1通过/12环境失败），不计作功能失败或通过。随后仅对同一隔离测试申请精确提权，自动审核允许，实际13/13通过。

HTTP API测试中配置 `https://admin.example.test` 仅验证响应Cookie出现Secure；存储探针的 `socket.encrypted=true` 同样仅验证标志逻辑。没有运行真实TLS服务、HTTPS证书或TLS终止代理，不能据此声称真实HTTPS部署已验。

文件符号链接夹具因系统权限无法建立，保留明确跳过；直接路径和hardlink别名已实际拒绝并核对业务库原字节。

未运行全量测试；主控负责最终全部回归。没有执行生产部署或真实发送。本角色测试产生的服务/浏览器已关闭，临时库及profile由各自fixture清理；仅保留脱敏测试和证据文件。
