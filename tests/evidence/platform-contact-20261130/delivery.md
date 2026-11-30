# 平台开通联系方式交付

2026-11-30。开发、隔离验证与独立复审完成；无新增P1/P2。[使用说明](../../../docs/平台开通联系方式.md)、[独立复审](independent-review.md)。本轮完成停止，不重启、部署或自动提交。

## 本轮源码清单

| 文件 | 修改 |
| --- | --- |
| `src/server/local-platform-contact.mjs`（新增） | 安全初始化平台配置/图片表，字段校验、环境变量回退、保存及当前二维码公开权限 |
| `src/server/local-platform-contact-routes.mjs`（新增） | 公开只读、管理员GET/PUT/上传及图片预览路由 |
| `src/server/local-merchant-store.mjs` | 初始化并组合平台存储能力，不改商户数据/权限规则 |
| `src/server/local-merchant-content.mjs` | 仅导出现有IMAGE_BYTES/detectMedia供平台复用，原校验行为不变 |
| `src/server/local-server.mjs` | 注册路由、静态模块及默认参数，保留第8A集中Cookie/Origin鉴权 |
| `src/admin-web/platform-contact.js`（新增） | 独立DOM表单、上传/预览/清空/保存、重试和会话失效处理 |
| `src/admin-web/index.html` | 顶部开通联系方式入口及抽屉表单 |
| `src/admin-web/styles.css` | 沿用后台规格的响应式抽屉和二维码预览 |
| `src/admin-web/app.js` | 新模块401接入原logout清理流程，其余认证行为保持 |
| `src/miniprogram/components/platform-contact/index.js`（新增） | 无登录态读取、同源二维码地址、复制/拨号及关闭/重试代次隔离 |
| `src/miniprogram/components/platform-contact/index.json`（新增） | 注册共享组件 |
| `src/miniprogram/components/platform-contact/index.wxml`（新增） | 精简底部卡、长按图片菜单、按需联系方式及空/失败状态 |
| `src/miniprogram/components/platform-contact/index.wxss`（新增） | 极简画册风格、窄屏/长文本/安全区适配 |
| `src/miniprogram/pages/index/index.js` | 双入口统一开关、保留开通码草稿、隐藏键盘及登录成功关闭卡片；旧编译客服错误回调保留兼容 |
| `src/miniprogram/pages/index/index.json` | 引用新组件 |
| `src/miniprogram/pages/index/index.wxml` | 两入口从原生客服改为统一卡片，卡片打开时禁止背景滚动 |

新增测试：`tests/server/platform-contact.test.mjs`、`tests/miniprogram/platform-contact.test.mjs`、`tests/admin-web/platform-contact-browser.test.mjs`；相关项目文档和本目录测试/编译/截图证据同步保存。

## 数据与权限

已有merchant_media强制关联商户，不适用于无商户的平台联系方式。本次采用独立platform_media及platform_settings外键；复用原图片格式签名、5MB校验、multipart解析和BLOB存储方式，不创建虚构商户、不重建旧媒体表、不直接公开任意商户素材。平台迁移仅CREATE TABLE IF NOT EXISTS，可重复启动，测试验证已有资料保持。

公开GET仅返回`wechatId/phone/qrUrl/note`，无权限/会话/其他账号信息。未保存时使用环境变量；主动保存空配置后尊重清空，不再回退。未绑定、已替换、已清空及商户图片ID的公开图片请求均404，只有当前绑定的平台二维码公开，响应no-store/nosniff。

管理员读写和上传均走现有集中鉴权；PUT/上传读取请求体后再次验证会话。Web退出/过期清空并关闭抽屉，丢弃迟到响应；小程序不缓存到商户或名片配置，关闭/卸载后不回填。配置不进入任何名片快照，也不影响问卷校验。

## 测试

- [最终全量](full-tests.log)：204项，202通过、0失败、2跳过。跳过为未安装可选PGlite的PostgreSQL测试和Windows未允许创建临时文件符号链接的能力测试。没有放宽既有断言。
- [新增接口/小程序](focused-tests.log)：13/13通过；[独立复审](independent-review.md)另外独立重跑13/13通过。
- [Web真实运行](admin-browser-results.json)：同一个临时服务/数据库贯通真实Cookie登录、空配置、图片上传（保存前不公开）、保存、重新打开、替换并撤销旧URL、清空、保存空值、401恢复与清空私有表单。11组检查，1440/390两张截图，0浏览器异常；合成示意图片标明不可扫码。
- [官方离线编译](compile-results.json)：16 WXML、17 WXSS、25 JS全部通过；Web脚本语法及Git whitespace检查通过。
- [小程序网页映射](mini-visual-results.json)：320/390/430三宽度共27场景/27张截图，无溢出、缺图和运行异常；覆盖完整/空/单项/长文字/加载/失败/二维码失败和开通码弹窗叠层。原生长按属性及复制/拨号参数有渲染/逻辑核对。
- 已实际查看Web宽窄两张、小程序完整/空/开通码三张截图；独立复审实看五张，无本轮明显对齐或遮挡问题。所有小程序图片明确标“网页映射·非微信原生”，真实微信识码、系统剪贴板和拨号观感待人工验收。

## 基线与边界

本轮在`f0d071c`后的已有第8A未提交工作树上接续；[baseline.json](baseline.json)有开工哈希及字节备份。自身改9份既有源码、新增7份；第8A并发修改的`src/server/ADMIN_AUTH.md`和`local-admin-auth.mjs`原样保留，非本轮写入。其余102份源码保持，快照、指纹、问卷核心文件均与开工基线一致。[candidate.json](candidate.json)指纹`90795eea4628f67d220355f0adf5f364b76840ba2c81750cc2699e770e8aa1f9`，小程序编译哈希匹配当前源文件。

未读写真实库、修改真实平台联系方式、连接真实微信/群机器人、操控已有浏览器或微信工具、更新隔离验收副本、重启现有服务、访问云资源、部署或Git提交。仅测试新建临时库和进程已关闭清理。

**现有服务尚未加载新增接口。** 后续获准更新服务后，后台顶部“开通联系方式”填写保存，小程序登录页点击“联系管理员”即可使用。生产网络入口仍按原计划接入，不因本功能完成而视为已上线。
