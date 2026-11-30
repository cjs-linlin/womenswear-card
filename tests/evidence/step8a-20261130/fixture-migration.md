# 第8A旧管理员测试夹具适配

基线：`f0d071c`。本角色仅修改下列既有测试与本记录；不修改源码、共享管理员夹具、小程序源码或项目文档。未接触真实库、现有服务、云资源或既有浏览器。

## 文件清单

| 文件 | 调整 |
| --- | --- |
| `tests/server/local-backup.test.mjs` | 备份前及恢复后服务显式配置内存管理员会话，请求函数通过真实登录取Cookie |
| `tests/server/local-cards.test.mjs` | 同上，保留发布、旧版与主动同步断言 |
| `tests/server/local-content.test.mjs` | 同上，保留媒体、租户和持久化断言 |
| `tests/server/local-leads.test.mjs` | 同上，保留问卷、联系人授权和提交幂等断言 |
| `tests/server/local-media-upload.test.mjs` | 同上，仅管理员准备请求适配，实际媒体上传与访问仍原生请求 |
| `tests/server/local-notifications.test.mjs` | 同上，本机模拟通知接收端的fetch保持原样 |
| `tests/server/local-ops.test.mjs` | 同上，未认证、未知token、查询串token与脱敏断言保持 |
| `tests/server/local-scene-config.test.mjs` | 同上，场景、文案、有效期等断言保持 |
| `tests/server/local-server.test.mjs` | 通用业务夹具适配；旧本机管理员旁路成功预期改为无Cookie的401，并实际登录后验证原读写 |
| `tests/server/wechat-auth.test.mjs` | 微信及开发夹具均显式配置管理员；缺微信配置、非法开发配置、防降级拒绝原因保持 |
| `tests/server/wecom-notifications.test.mjs` | 管理员准备请求适配，隔离WeCom模拟通道和加密断言保持 |
| `tests/miniprogram/catalog-filters.test.mjs` | 仅管理员准备夹具适配；小程序请求桥和筛选断言保持 |
| `tests/miniprogram/local-pages.test.mjs` | 仅管理员准备夹具适配；身份模拟桥、媒体与业务流程保持 |
| `tests/miniprogram/scene-fixture.mjs` | 共享场景夹具通过真实Cookie管理账号；小程序请求桥保持原生fetch |
| `tests/admin-web/scene-config-browser.test.mjs` | Node准备请求适配；浏览器实际填写用户名密码并提交，移除localAdminBrowser配置 |

所有服务启动使用主控提供的`adminTestOptions`，显式`sessionFilename: ':memory:'`。既有临时业务库清理流程不新增磁盘认证文件。只在请求辅助函数调用`fetchAsFixtureAdmin`，没有全局替换fetch；该辅助函数仅识别已注册的管理员夹具标识，并实际登录获取Cookie，不给应用重新赋予Bearer权限。

## 断言调整依据

- 独立裁决明确取消Bearer及本机请求头旁路。因此`local-server.test.mjs`保留旧`localAdminBrowser: true`输入作为无效配置回归，读取无Cookie、旧本机头、跨站头、转发头和旧Bearer均要求401；同源写入和开发session管理也不能仅凭旧头成功。
- 该段所有负向请求直接使用原生fetch，避免测试适配器把应被拒绝的旧Bearer转成Cookie。随后通过真实login接口取Cookie，验证空列表、创建账号、发放开通码及开发session成功；管理员Cookie不能充当商户会话，内存会话在重启后失效。
- 原微信缺配置及防降级检查只增加明确的管理员配置，未放宽原错误匹配，避免机器环境或管理员缺配置抢先遮蔽原失败原因。
- 其他业务、租户、版本、通知和场景断言不改。除上述专门重写的文件外，其余14份文件的`assert.*`和`check(...)`行已与基线逐行比较（仅规范化新增的启动配置），保持一致。
- 浏览器截图及结果改写`tests/evidence/step8a-20261130/scene-regression/`，保留2026-11-29历史证据。浏览器使用新临时无头配置，未连接既有浏览器。

## 验证状态

- `node --check`：本角色修改的15份测试/夹具全部通过。
- 基线断言静态比较：14份非旧旁路文件通过。
- 后端接线就绪后执行`node --test tests/server/local-server.test.mjs`：2项均在首次fetch连接新建临时回环端口时被沙箱`connect EACCES 127.0.0.1`拒绝（端口10653、10655），没有进入鉴权或业务断言。退出码1，不能记为业务验证通过或业务失败。
- 已按主控要求停止，不重复连接、不提权、不继续全量。浏览器场景本角色未执行；主控统一进行最终集成及视觉验证。
