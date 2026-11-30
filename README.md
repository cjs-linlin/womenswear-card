# 名片工具

用于整理介绍资料、展示图片或作品、维护联系方式，并生成可分享的微信小程序名片。使用者受邀开通账号，访客按名片范围浏览，按名片发布版本的联系规则填写问卷或直接联系。网页后台用于账号管理。

## 当前版本

2026-11-30 已完成商贸版／个人版的后端、Web 后台和小程序适配，以及第 5B 步配置快照修复和第 7B–7G 步 UI 精修。工作台读取实时配置，已发布名片保留完整公开配置快照；转发、仅更新当前模板、更新已发名片三个操作保留，三档问卷按名片有效发布版本执行。

本地 Git 仓库位于项目根目录，开发分支为 `feat/miniprogram-scenes`，`main` 保留初始基线；本次仅审计并提交到本地开发分支，不合并或推送。全量测试 157 项：156 通过、0 失败、1 项可选 PostgreSQL 测试跳过。详情见[本地存档审计](tests/evidence/local-git-audit-20261130/审计报告.md)。本地存档不代表已具备生产发布条件。

2026-11-28 已统一项目名称、页面文字、分享标题、通知模板、默认问卷与系统无衬线字体。现有功能、账号、保存资料、名片发布版本和登录绑定保留。原始记录存于项目外的[历史归档](D:/AI-Workspace/.archive/plain-card-20261128/)。

本机真实微信登录、首次绑定和会话恢复已接通，用户已手动进入“大有商贸”工作台。第 8A 已完成独立管理员 Cookie 登录和 `/admin/` 同源托管；当前仍在本机运行，正式业务入口和云端部署尚未完成。

新增[平台开通联系方式](docs/平台开通联系方式.md)：后台维护管理员微信/电话/二维码，登录页两处“联系管理员”共用底部卡。代码与隔离验证已完成，既有服务按要求未重启，待后续获准更新服务后使用；原生/真机及上线状态不因此改变。

CloudBase SHARED PG [方案 V1 已确认](docs/cloudbase-pg-plan.md)。本次接口重构前的[本地存档核验](tests/evidence/step8b-storage-20261130/prearchive.md)：204 项测试，203 通过、0 失败、1 项 Windows 符号链接权限跳过；未操作真实数据库、现有服务或云资源。

第8B第一阶段已完成本地[异步存储接口](src/server/storage/README.md)：SQLite可离线运行，cloudbase-pg此阶段明确拒启。当前全量222项221通过、0失败、1项Windows权限跳过；[交付及边界](tests/evidence/step8b-storage-20261130/delivery.md)包含复现命令、独立复审与下一阶段凭据准备。

## 目录

| 目录 | 内容 |
| --- | --- |
| src/miniprogram | 小程序；主栏为介绍、展示、联系、名片 |
| src/admin-web | 账号管理网页 |
| src/server | 本机接口、认证、数据、通知和备份 |
| design | 通用文案版交互原型及来源 |
| docs | 需求、界面、技术决定与进度 |
| tests/miniprogram、tests/server | 当前自动回归 |
| tests/evidence/plain-card-20261128 | 本轮变更、编译与隔离验证 |

工程路径保留 `D:\AI-Workspace\Projects\服装平台`，避免破坏已导入的工程。目录名及内部兼容标识不作为产品显示名称。

## 查看与登录

- 后台：浏览器访问 `http://127.0.0.1:8787/admin/`。
- 小程序：开发者工具打开本项目根目录，根配置已指向 `src/miniprogram/`。点“微信登录”，首次未开通才填管理员发放的新开通码；到期正常重登，无须重复开通。
- [交互原型](design/名片工具-交互原型.html)是本地设计演示，登录、转发、通知不连接真实业务。

需要重启服务时，先核实原进程，再沿用私有配置：

```powershell
& 'D:\AI-Workspace\.archive\wechat-login-20261128\start-wechat.ps1'
```

凭据、数据库、微信配置和通知密钥仅保存在被Git忽略的私有位置或项目外，不纳入版本控制。真实认证数据拒绝降级；隔离测试必须显式使用开发模式及独立临时库。

## 验证与接续

```powershell
$env:CARD_PGLITE_MODULE = (Resolve-Path '.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js').Path
$allTests = @(rg --files tests -g '*.test.mjs')
node --import ./tests/support/offline-network.mjs --test --test-concurrency=1 @allTests
```

PG基础迁移测试需事先预置PGlite（本机0.5.17，路径可替换为其他已验证预置位置），测试时不下载；关键PG测试缺依赖会明确失败。自动回归不写日常资料或调用真实群消息，预加载器拒绝非回环TCP。UI 修改还需官方离线编译与隔离运行；网页映射仅用于布局自查，原生和真机分别验证。

CloudBase SHARED PG基础层见 [迁移与核验说明](cloudbase/README.md)和[存储接口](src/server/storage/README.md)。传输/错误协议与21表基础schema独立于业务接入；当前云业务store仍拒启，SQLite路径不读取云端私有Key或联网。正式数据迁移、媒体桶、云托管和业务部署另行启动。

接续见[项目索引](docs/项目索引.md)、[项目记忆](docs/项目记忆.md)、[质量审查](docs/quality-review.md)和[通知说明](docs/通知功能说明.md)。公众平台的名称、简介和提审描述需在该平台单独更新，工程修改不会自动同步平台资料。
