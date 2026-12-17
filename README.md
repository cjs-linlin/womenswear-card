# 名片工具

面向纯网页（H5）三端的名片工具：总控后台 `/admin/`、商家手机工作台 `/m/`、访客端 `/c/:slug`。商家用于整理介绍资料、展示图片或作品、维护联系方式并生成可分享的名片；访客按名片范围浏览，按名片发布版本的联系规则填写问卷或直接联系。

## 当前版本

2026-12-17 纯 H5 主线已上线并合并为稳定基线：`main` 分支标签 `v1.0.0-h5-live`（提交 `c82a1a8`）。生产运行于 CloudRun `card-serve`（当前版本 `card-serve-026`，域名 https://card.zisen.work），后端使用 CloudBase PG（37 份迁移）与私有媒体桶 `card-business-private`（图片上限 5 MiB、视频上限 18 MiB），访客静态缓存为 `card-mobile-public-shell-v17`。

当前主线包含：

- 总控后台 `/admin/`：管理员登录、商家账号与手机凭据、内容与展示配置管理；
- 商家手机工作台 `/m/`：手机号登录、首页模块维护、款式/分类/媒体上传、联系信息与只读预览；品牌门面支持多图自动轮播，生产品类、主打款式与工厂媒体支持自动轮播；
- 访客端 `/c/:slug`：实时名片展示、问卷解锁联系方式、媒体鉴权读取与名片海报二维码引流。

2026-12-15 起小程序封存（ARCHIVED / FROZEN）：`src/miniprogram/` 与 `.tmp/v2-phase4-release/mini-formal/` 保留原目录与字节，不删、不改、不挪目录，不再投入开发；后续需求只面向网页端与后端演进。详见 [H5 主线与小程序封存决策](docs/H5主线与小程序封存决策.md)。

历史记录见 [项目记忆](docs/项目记忆.md) 与 [里程碑](docs/里程碑.md)；历史阶段文档、小程序测试与证据保留，不作为当前主线验收门禁。项目外的旧资料归档位于工作区根目录 `.archive/plain-card-20261128/`。

## 目录

| 目录 | 内容 |
| --- | --- |
| src/admin-web | 总控后台 `/admin/` |
| src/mobile-web | 商家手机工作台 `/m/`、访客预览与 Service Worker |
| src/visitor-web | 访客端 H5 `/c/:slug` |
| src/server | 本机与生产接口、认证、数据、内容、通知和存储适配 |
| cloudbase | 云端 PG 迁移、RPC 与部署说明 |
| design | 通用文案版交互原型及来源 |
| docs | 索引、需求、技术决策、交接与项目记录 |
| tests | 服务端、前端与无头浏览器回归及证据 |
| src/miniprogram | 已封存小程序源码（保留原字节，不参与主线迭代） |

`company`、`merchant`、`enterprise` 等历史字段、文件名和路由是兼容标识，不作为产品显示名称。

## 入口与登录

- 生产环境：总控后台 https://card.zisen.work/admin/ ，商家工作台 https://card.zisen.work/m/ ，访客名片 `https://card.zisen.work/c/:slug`。
- 总控后台使用管理员账号；商家手机工作台使用手机号与管理员发放/重置的密码登录；访客通过分享链接进入，无须注册。
- 凭据、数据库、微信配置、真实群地址和通知密钥仅保存在被 Git 忽略的私有位置或部署环境变量，不纳入版本控制。生产真实企微群发送需单独授权；测试与冒烟不触发真实消息。
- 本地开发默认使用本地/临时 SQLite 与无头隔离验证，生产运行时为 CloudBase PG 与私有存储桶。本地启动与环境变量见 [CloudRun 部署准备](docs/cloudrun-deploy-checklist.md) 与 [`.env.production.example`](.env.production.example)。

## 验证与接续

全量服务端回归（需预先准备 PGlite，离线运行、不访问真实网络）：

```powershell
$env:CARD_PGLITE_MODULE = (Resolve-Path '.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js').Path
$allTests = @(rg --files tests -g '*.test.mjs')
node --import ./tests/support/offline-network.mjs --test --test-concurrency=1 @allTests
```

前端与无头浏览器定向回归示例：

```powershell
node --test tests/evidence/mobile-h5-production-prep/frontend-preview.test.mjs tests/server/mobile-web-static.test.mjs tests/server/visitor-h5-static.test.mjs
node tests/evidence/visitor-h5/browser-check.mjs
node tests/evidence/mobile-merchant-h5/browser-redesign-e2e.mjs
```

无头脚本使用全新临时配置与合成数据，不操作现有桌面、鼠标键盘、已有浏览器或微信，不写入日常资料，也不触发真实企微通知。

接续入口：[项目索引](docs/项目索引.md)、[项目记忆](docs/项目记忆.md)、[里程碑](docs/里程碑.md)、[H5 主线与小程序封存决策](docs/H5主线与小程序封存决策.md)、[通知功能说明](docs/通知功能说明.md)。
