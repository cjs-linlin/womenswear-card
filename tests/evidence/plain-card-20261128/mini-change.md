# 小程序改动说明

2026-11-28，按已确认范围完成显示文案、字体和图标统一；30 个文件变更，未新增页面或功能。

- 名称统一“名片工具”；主栏为介绍、展示、联系、名片；模块为简介、相关内容、作品集、项目展示、补充资料。
- 编辑、预览、分享回退、提示、错误、搜索、分类、编号、归档、模板数量和通知示例采用通用文字。自填资料与内部标识保持。
- 通知标题采用“名片工具 · 新留言”，帮助准确说明 WeCom 群机器人；通道、绑定、测试及启停逻辑保持。
- `app.wxss` 的 body、heading、brand 统一系统无衬线字体，依次回退至 PingFang、Microsoft YaHei、Noto Sans。没有局部特殊字体覆盖。
- 介绍与展示图标分别复用 `guest-copy.png`、`guest-image.png`，保持原尺寸、位置及选中状态。展示空态复用 `media-image.png`，布局保持。

## 检查结果

- 现有登录、通知及裁剪测试：20 通过，0 失败。
- 23 份脚本语法通过；除显示文字、图标名及对应显示标志外，脚本逻辑与备份一致。
- 14 份页面结构与标签顺序一致；ID、条件、事件、数据绑定、禁用条件及输入限制一致。
- 15 份 JSON 均可解析；除显示 metadata 外结构与值一致，AppID 保持。
- 请求与认证适配文件原字节一致；25 张位图逐一检查，没有可见残留文案，位图文件原字节一致。
- 自带文字与字体扫描通过。未操作窗口、已有浏览器或微信工具，未读取私有配置，也未请求原运行服务或发送消息。
- 官方编译、隔离运行、网页映射截图及独立复审由主控集成；本记录不代表原生或真机验收。

## 素材归档交接

以下素材已无当前代码引用，开发角色未删除；主控后续已核对路径及哈希，将原字节保留在项目外归档的 unused-assets 目录：

- `src/miniprogram/assets/catalog-empty.png`
- `src/miniprogram/assets/shirt-dark.png`
- `src/miniprogram/assets/shirt-muted.png`
- `src/miniprogram/assets/building-dark.png`
- `src/miniprogram/assets/building-muted.png`

## 变更文件

- `src/miniprogram/app.wxss`
- `src/miniprogram/components/merchant-cards/index.js`
- `src/miniprogram/components/merchant-catalog/index.js`
- `src/miniprogram/components/merchant-catalog/index.wxml`
- `src/miniprogram/components/merchant-contact/index.js`
- `src/miniprogram/components/merchant-contact/index.wxml`
- `src/miniprogram/components/merchant-notification/index.wxml`
- `src/miniprogram/lib/card-share.js`
- `src/miniprogram/lib/media-upload.js`
- `src/miniprogram/lib/media.js`
- `src/miniprogram/pages/card/index.js`
- `src/miniprogram/pages/card/index.json`
- `src/miniprogram/pages/card/index.wxml`
- `src/miniprogram/pages/catalog/product.js`
- `src/miniprogram/pages/catalog/product.json`
- `src/miniprogram/pages/catalog/product.wxml`
- `src/miniprogram/pages/enterprise/company-view.wxml`
- `src/miniprogram/pages/enterprise/model.js`
- `src/miniprogram/pages/index/index.js`
- `src/miniprogram/pages/index/index.json`
- `src/miniprogram/pages/index/index.wxml`
- `src/miniprogram/pages/templates/editor.js`
- `src/miniprogram/pages/templates/editor.wxml`
- `src/miniprogram/pages/templates/model.js`
- `src/miniprogram/pages/templates/picker.js`
- `src/miniprogram/pages/templates/picker.json`
- `src/miniprogram/pages/templates/picker.wxml`
- `src/miniprogram/project.config.json`
- `src/miniprogram/project.private.config.json`
- `src/miniprogram/sitemap.json`
