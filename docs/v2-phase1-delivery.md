# 2.0 阶段1交付与人工验收

> 2026-12-11：用户已明确确认阶段1人工验收通过，并另行授权阶段2。以下保留阶段1交付时的验证记录；阶段2最新状态见[阶段2交付](v2-phase2-delivery.md)。
>
> 用户已授权直接沿用当前分支；本轮未 commit/push/merge，未改生产环境变量、API域名、AppID、认证、数据库、企微绑定或云资源。原有未提交工作保留。

## 契约冻结

[已确认开发契约](development-plan.md) 已记录本轮六项拍板及当前分支例外。品牌门面必显、wechatId、分组总上限、删除保留旧链接、代建显式同步、500MB服务端配额均已冻结；其中涉及业务/数据库的实现仍按阶段2/3/4办理，本轮没有提前写入。

## 实际改动文件清单

完整逐文件 SHA-256 清单见 [changed-files.json](../tests/evidence/v2-phase1-20261211/changed-files.json)，比较基准为**本轮开始前工作区**，不是旧 main 或 HEAD，避免将用户原有18项改动归入本轮。

| 文件 / 路径 | 改动 |
| --- | --- |
| `src/miniprogram/app.wxss`、`app.json` | 四色Token、系统中文衬线栈、英文品牌字体、冷灰背景、官方返回图标样式。 |
| `src/miniprogram/app.js`、`lib/fonts.js` | 非阻塞加载开源英文字体；失败/不支持回退，8秒超时。正式资源尚未部署，不能宣称当前线上小程序已加载新字体。 |
| `src/miniprogram/lib/icons.js`、`src/admin-web/icon-catalog.js` | 一致的20个业务图标清单；官方Lucide 1.5px，含搜索/返回/关闭等操作素材。 |
| 两端 `assets/lucide/`、Web `assets/fonts/`、`assets/manifest.json` | 37个官方图标分别供两端使用、许可、字体及来源/哈希。78份资源加manifest共79文件。字体从官方TTF经FontTools保留拉丁字符子集，约167KiB，附OFL；中文无打包字库。 |
| `src/miniprogram/components/ui-modal/index.{js,json,wxml,wxss}` | 自定义居中确认、输入、异步忙碌/错误，单一黑主操作，卸载取消。 |
| `src/miniprogram/components/ui-sheet/index.{js,json,wxml,wxss}` | 自定义半屏菜单、禁用/取消/长列表、安全区和背景触摸阻断。 |
| `src/miniprogram/components/ui-empty/index.{js,json,wxml,wxss}` | 内容自然高度空态，官方Lucide图标，可选说明与操作。 |
| `src/miniprogram/lib/ui-dialog.js` | 宿主与全局弹层栈、Promise/原callback兼容、取消/卸载/异步处理；没有猴补wx。 |
| `pages/index/index.{js,json,wxml}`、`pages/card/index.{js,json,wxml}` | 接入公共层、静态后缀清理、访客预览退出文字、一级不出现返回箭头。 |
| `pages/catalog/product.{js,json,wxml}`、`pages/templates/editor.{js,json,wxml}`、`model.js`、`limit.wxml`、`picker.wxml` | 迁移确认交互、注册公共层、次要动作降级及原有选款/草稿兼容；下钻箭头改用官方素材。 |
| `components/merchant-{catalog,contact,cards,notification}/index.{js,json,wxml}` | 原9处原生业务弹窗实际迁移，名片同步共用sheet；保持原接口和业务判断。 |
| `pages/enterprise/model.js`、`lib/question-menu.wxml` | 只移除产品生成的必填/选填括号装饰，题目真实校验和历史文本不改。 |
| `lib/media-policy.js`、`lib/image-compress.js` | 两端共享纯策略；1200/80→1200/75→1080/75有界尝试；真实尺寸/字节复检、取消/超时清理；非JPEG离屏转JPEG，失败关闭。 |
| `lib/media-upload.js` | native与JSON入口、视频封面统一预处理；实际视频≤16MiB；不回退传原图。500MB只是冻结默认常量，不是已实现服务器配额。 |
| `lib/image-crop.js`、`pages/media/crop.js/crop.wxss` | 3:4默认、16:9业务参数，旧显式比例可兼容；不放大裁切区域，取消/超时及真实文件大小检测。 |
| `src/admin-web/ui-dialog.js`、`app.js`、`platform-contact.js` | 共用自定义样式HTML dialog控制器（不是浏览器alert/confirm/prompt）；忙碌阻断、滚动锁、焦点恢复，移除重复遮罩监听。 |
| `src/admin-web/styles.css`、`index.html` | 冷灰白/衬线字体，居中设置弹窗，必填选填后缀清理，普通选择控件样式保留switch尺寸。完整后台改版未提前进行。 |
| `src/admin-web/media-upload.js`、`image-crop.js` | 共享策略的浏览器适配、真实JPEG编码、固定比例裁切/拖动/缩放、取消/无效图/16MiB门禁；平台联系二维码已接入压缩。 |
| `src/server/local-server.mjs` | **仅静态资源**：Buffer二进制输出、准确MIME与字体CORS、精确白名单映射；没有改业务路由/认证/存储。 |
| `.dockerignore`、`Dockerfile` | 仅新增资源打包白名单与共享策略单文件COPY；不放开整个工程、.private或数据库。没有构建/发布生产镜像。 |
| `tests/miniprogram/{image-compress,image-crop,media-upload,lookbook-presentation,local-pages,ui-dialog,template-sync-menu}.test.mjs`、`scene-harness.mjs` | 压缩/裁切/视频/取消/超时/弹层/兼容回归，保留用户已有测试改动，更新真实文件测量和新弹层的旧测试夹具。 |
| `tests/admin-web/{v2-foundation,admin-auth,scene-config,platform-contact-lifecycle}.test.mjs`、`tests/support/admin-ui-module-fixture.mjs` | 真实静态资源、字体哈希、实际裁切/压缩、QR解码、开关尺寸、焦点与忙碌验证；VM依赖边界与真实浏览器测试分开。 |
| `scripts/{prepare-v2-assets,package-v2-phase1,check-v2-phase1}.mjs` | 官方资源准备、独立候选打包、官方离线WCC/WCSC与JS/JSON检查；非自动部署脚本。 |
| `tests/fixtures/v2/` | 独立组件验收页、真实QR测试图与纯本机模拟媒体接收服务；不进入正式app.json。 |
| `docs/development-plan.md`、`v2-refactor-plan.md`、本文件及项目记忆/索引/里程碑 | 冻结当前契约、交付、证据和停止点。 |

## 自动化与隔离验证

| 检查 | 最终结果 / 证据 |
| --- | --- |
| 小程序全部 + Web全部 + 受影响服务端4份定向测试 | **149/149通过，0失败/取消/跳过**；[最终日志](../tests/evidence/v2-phase1-20261211/regression.log)。 |
| 独立审查者复核 | 独立运行媒体/上传/裁切/弹层 **38/38通过**，与149项有重叠，不相加。忙碌遮罩和checkbox覆盖switch两问题已修复复审关闭；[审查记录](../tests/evidence/v2-phase1-20261211/review.md)。 |
| 原源码官方离线编译 | WCC 19、WCSC 20全部通过；34个JS语法通过。不是微信原生运行。 |
| 最终独立候选（含验收页） | WCC **20**、WCSC **21**、JS **35**、JSON **18**全部通过；[candidate-checks.json](../tests/evidence/v2-phase1-20261211/candidate-checks.json)。 |
| 小程序公共层网页映射 | 官方WCC节点与实际WXSS映射，320/390/430宽下正常/长文/忙碌/错误/长菜单/空态 **21场景通过**，含唯一主按钮和背景点击阻断；[结果](../tests/evidence/v2-phase1-20261211/mini-dialogs/visual-results.json)。已查看截图；不是原生WeChat截图。 |
| Web实际隔离浏览器 | 字体真实加载且HTTP字节与TTF一致、20图标、1200×1600压缩、小图240×320不放大、16:9确认导出240×135、取消/无效图/视频超限、焦点恢复、忙碌遮罩/Esc、switch32px均通过；[结果](../tests/evidence/v2-phase1-20261211/foundation-results.json)。 |
| QR可读性 | 测试PNG经真实浏览器转JPEG后，OpenCV解码回 `V2-ISOLATED-CONTACT-QR`，通过；微信原生转换与长按识别仍待手测。 |
| 独立手测服务 | 8个资源入口及本机模拟媒体接收通过，进程已停止；[结果](../tests/evidence/v2-phase1-20261211/preview-results.json)。 |
| 边界与差异 | 业务服务端除静态接线外未变，cloudbase迁移未变、文件无删除；当前分支与HEAD保持原值，未暂存或提交；`git diff --check`通过。 |

复现主回归（只允许回环网络，真实发送器不可用）：

```powershell
$taskTests = @(rg --files tests/miniprogram tests/admin-web -g '*.test.mjs')
$taskTests += @('tests/server/local-content.test.mjs','tests/server/local-cards.test.mjs','tests/server/local-leads.test.mjs','tests/server/local-media-upload.test.mjs')
node --import ./tests/support/offline-network.mjs --test --test-concurrency=1 @taskTests
node scripts/check-v2-phase1.mjs
node --import ./tests/support/offline-network.mjs tests/evidence/v2-phase1-20261211/mini-dialogs/visual-check.mjs
```

现有环境使用Node 24、已安装的官方WCC/WCSC、隔离无头Chrome；二维码识别专项使用现有Python/OpenCV/Numpy，资源子集准备使用现有FontTools，没有安装新运行依赖。回环连接受沙箱限制的测试已用自动审批通过的命令权限运行；未接管用户桌面、浏览器或微信工具。

## 独立手测包

- 目录：`D:\AI-Workspace\Projects\服装平台\.tmp\v2-phase1-20261211\acceptance`
- ZIP：[名片工具-2.0阶段1验收.zip](../.tmp/v2-phase1-20261211/名片工具-2.0阶段1验收.zip)
- 先运行目录内 `启动隔离验收.ps1`（需要本机Node），再自行打开 `http://127.0.0.1:18981`。
- 微信开发者工具导入该目录。**副本**保留根AppID，仅将其API指向本机模拟服务、`urlCheck=false`，默认进入“公共组件验收”。原正式配置和源码API不改。
- 样例媒体只在内存解析并回执，不落业务数据库、不发送通知、不接真实账号。Ctrl+C停止。此回环包不供手机直连；不要据此判断正式HTTPS/合法域名或全部业务验收已通过。

### 微信开发者工具需你验收

1. 确认中文字体可读，20个线框图标清晰、无缺图；英文DAYOU能加载开源字体或在失败时正常回退，无阻塞。字体线上资源发布尚未执行。
2. 打开确认、异步确认、半屏菜单：确认/取消各一次；忙碌时重复点、点遮罩，检查只执行一次，背景不能滚动或触发。
3. 分别选3:4、16:9图片，拖动/缩放，取消一次再完成；比例固定、无黑边和放大原图；小图仍保持清晰且不过度放大。
4. 选择较大JPEG及PNG，确认本机回执≤307200字节；试损坏图、取消选择、取消上传、失败重试，不能悄悄传原图。iOS PNG离屏转换需后续原生/真机确认。
5. “二维码压缩”入口不裁切二维码：上传可识别测试二维码，检查转换后长按识别。业务3:4裁切入口不用于二维码。
6. 选择≤16MiB与>16MiB视频各一次，检查后者拒绝且无上传；视频封面也经过图片策略。500MB服务端配额本阶段尚未实施。
7. 源工程的一级商家/访客Tab与预览根不应显示返回箭头，预览使用退出文字；下钻/裁切有返回。正式业务访问与真机检查请你按已有账号手动进行，独立样例没有真实身份。

### 浏览器需你验收

1. 打开本机验收页，确认灰底白卡、炭黑主按钮、细边框、衬线字体与20图标。
2. 试确认弹窗的Esc/遮罩/取消及焦点恢复；在980与1440宽下没有横向溢出。
3. 3:4/16:9裁切分别拖动、调整缩放、取消、确认；输出为≤300KiB JPEG，小图不放大。
4. 正式后台源页面的配置已居中；保存忙碌不可被遮罩/Esc打断，开关尺寸正常。真实账号操作由你自行验收；此包的Web页面只是隔离组件样例。

## 六项自检日志

1. **规范**：颜色/字体/图标与已确认公共板参数对应；英文许可和来源已保存。
2. **结构**：公共层在实际调用方挂载；一级导航无箭头，次操作降级。六模块业务还原留在后续阶段。
3. **布局**：21个小程序映射场景、Web1440/980截图无溢出；长文可滚动、空态不拉伸。
4. **交互**：背景阻断、取消/卸载、异步忙碌、唯一黑主操作、Web焦点恢复均有验证。
5. **工程**：149回归和官方离线编译通过；资源二进制/白名单/打包完整，未改生产配置或数据库；WPF/STA不适用。
6. **交付**：独立目录和ZIP、不替换正式包；微信原生/真机字体与扫码明确待验。本阶段停在人工验收，不进入阶段2。
