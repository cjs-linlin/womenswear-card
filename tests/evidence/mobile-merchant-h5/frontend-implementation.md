# 手机工作台前端实施

日期：2026-12-12。范围：`src/mobile-web/**`，新增本目录 `frontend-*` 专项证据；不修改小程序、mini-formal、云服务、真实资料、server/admin 源码，不提交。

已读取工作区/项目 AGENTS、软件开发技能及长期开发偏好、项目索引/记忆、任务说明和独立裁决完整 HTTP 契约，以及 UI 设计技能、个人规范、母版手册与 tokens。旧 `Skills/ui-design/preferences/preferences.md` 路径实际缺失，按任务明确授权与最新移动规范实施，未伪造已读取。用户已授权本次直接实施，无 Pen/选型等待。

## 实际实现

- `/m/` 独立 ES Module 应用：默认款式、底部款式/首页/联系；冷灰白单列，完整复用 `/admin/ui-kit/ui-kit.css`，以移动覆盖适配 44px 控件和安全区，复用本地 Lucide。
- 手机号/密码登录；同源请求与 HttpOnly Cookie 会话；不读写 Token、localStorage 或 sessionStorage；退出和 401 清理私有内存、ObjectURL、网络请求和上传队列。
- 款式搜索/分类/分页、上架/下架、软删除；新增编辑完整提交可见字段并保留 sku/tagIds。分类采用居中自定义选择/新增/重命名/删除，支持 Esc、焦点锁定和选择键盘导航。
- 相册 `multiple accept=image/*` 与独立相机 `capture=environment`。最多 9 张；按既有 v2 策略转 JPEG 并限制 300 KiB；Safari Image 解码后备；HEIC 给出换图提示。并发最多 2，真实 XHR 上传百分比，单图失败重试/取消/移除/设首图，成功的 mediaId 保留，不重传成功项。未完成队列禁用保存。
- 六个首页底层模块全部支持 enabled 与原字段编辑；业务图标、条目增删、媒体队列复用；工厂历史视频保留可读，手机仅新增图片。首页 CAS 409 保留草稿，读取最新内容后需用户明确选择使用草稿继续保存，不自动覆盖。
- 联系修改 name/phone/wechatId/address，保留原 qrMediaId。自定义居中确认/录入弹窗、Toast 与字段错误；所有表单 novalidate，无 alert/confirm/prompt/reportValidity 或浏览器离开确认。
- PWA standalone manifest、现有 Lucide shirt 转出的 192/512 PNG、apple-mobile-web-app-capable；SW scope `/m/`。v3 仅缓存 46 项明确公共壳/图标/母版样式与字体；不缓存私有 API/媒体/凭据，不重放写入。离线重载只呈公共壳与离线登录状态。
- 详情加载用页面代次、来源 screen 和商家对象隔离；API 在 response body 与网络错误边界先核对代次，取消不被翻译成旧账号的可见错误。

## 已执行验证

1. `node --test tests/evidence/mobile-merchant-h5/frontend-api.test.mjs tests/evidence/mobile-merchant-h5/frontend-navigation.test.mjs`：8/8 通过。覆盖 A→B、A→已编辑联系、退出清理后迟到详情、reset 后 JSON 成功/解析失败/AbortError/网络失败，以及当前代次格式错误。
2. `frontend-check.mjs`：全新独立临时 profile 的隐藏 headless，采用只允许回环的 preload，访问合成本地 `127.0.0.1:18985`。320/390/430 宽款式列表无横溢、单实心焦点、主要控件 ≥44px；相册/相机属性正确、分类弹窗垂直居中、六模块/门面/联系实际显示；已查看代表截图并修复编辑图标白名单协作问题。
3. 实际 Canvas 压缩合成 2400×3200 PNG → 1200×1600 JPEG、12010 字节；禁用 createImageBitmap 后 Image 后备仍通过，HEIC 明确拒绝。该结果验证浏览器路径，不代表 Safari/iPhone 真机已测。
4. 实际 SW 控制生效、46 项缓存依赖全部 HTTP 200；读取私有联系与媒体后 `/api/*` 缓存数为 0；完全离线重载显示离线公共壳且不显示商家私有内容。证据见 `frontend-check-results.json`、`frontend-offline-390.png`。
5. root 提供的 `build-check.mjs` 已运行通过：13 份 JS 语法、12 个静态引用、192/512 PNG 尺寸、隔离构建与两个受保护目录全量哈希未变。根整合后应以最终版本复跑。

实际上传/重试/保存/主打联动、完整业务和账号 E2E 由根调度及独立测试角色运行，以其最终报告为准；本记录不把开发侧静态/压缩检查扩大为完整业务已验收。

## 六项自检

1. 主题与焦点：冷灰白，44px 控件，单视图一个实心主操作。
2. 布局与对齐：320/390/430 宽度检查，无横向溢出；少量卡片自然排列。
3. 层级与滚动：主体单层文档滚动，固定导航/操作条；居中弹窗独立一层滚动及焦点锁定。
4. 状态与文案：加载/空/错误/禁用/上传状态明确，文案采用“上架”和“合作须知”。
5. 数据与竞态：草稿保留、CAS 明确重试，成功媒体不重传，取消/会话/页面代次隔离已回归。
6. 边界与交付：无生产、桌面控制、现有用户浏览器或小程序修改；未 commit。桌面母版 L1–L5 布局不适用于本次手机单列。

未验证：真实手机拍照、iOS/微信浏览器行为、实际 PWA 安装、所有 HEIC 解码。上传响应丢失后重试仍可能生成未关联媒体并计入配额，本轮未做幂等去重或物理垃圾清理。首页 hero 隐藏只保证本地 H5 当前资料，不扩大为小程序/新发布全端支持。
