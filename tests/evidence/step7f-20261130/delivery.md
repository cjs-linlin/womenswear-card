# 第7F：首页卡片与同步入口收拢

2026-11-30。按UI设计/软件开发L2执行，保留此前未提交成果；范围以本轮工作区原字节基线为准。

## 实际修改

| 源码文件 | 修改 |
| --- | --- |
| `src/miniprogram/pages/enterprise/company-view.wxml` | 共享首页增加画册背景容器，原内容/事件/数据绑定保留 |
| `src/miniprogram/pages/enterprise/company-view.wxss` | #F7F7F5纸底、纯白卡、轻边/影；大卡16×20rpx、小卡14×18rpx文字留白，6rpx间隔、说明行高1.5，无文字区固定高度 |
| `src/miniprogram/pages/index/index.wxml` | 仅首页浏览/介绍预览的滚动区应用纸底，其余页面不改变 |
| `src/miniprogram/pages/card/index.wxml` | 访客/整卡预览首页应用同一纸底，不改变详情/展示/联系的背景 |
| `src/miniprogram/components/merchant-cards/index.wxml` | 每卡仅“转发/更新同步”两按钮；root-portal底部面板提供两个原同步入口及副标 |
| `src/miniprogram/components/merchant-cards/index.wxss` | 两列按钮，次按钮浅边，统一面板/遮罩/安全区与简短说明 |
| `src/miniprogram/components/merchant-cards/index.js` | 新增临时syncMenu状态与打开/关闭/分派方法；只把选中模板ID转交原方法，保护忙碌/失效/卸载和重复选择 |

模块白卡使用 `0 6rpx 20rpx rgba(0,0,0,.04)` 阴影及1rpx淡边；图库扣除边框占用后继续保持3:2设计比例，横向轨道为阴影留空间。简介引语装饰、章节标题和所有实际资料保留。

## 两种同步操作

| 新入口 | 原方法/API | 原行为 |
| --- | --- | --- |
| 更新已发名片 | `sync` → `POST /api/merchants/:id/cards/templates/:templateId/sync` | 原确认弹窗保留，确认后更新同模板旧链接；原成功/0张/失败/权限反馈保留 |
| 仅更新当前模板 | `refreshCurrent` → `POST /api/merchants/:id/cards/templates/:templateId/refresh` | 只刷新待发模板，旧发布版保持；原Toast与失败/权限反馈保留 |
| 转发 | 原 `open-type="share"`、按钮ID与`buildShareMessage` | 原发布/转发调用不变 |

`syncMenu`仅为前端临时界面状态，不写入数据库或API参数。选择后先关闭菜单，再调用原方法；打开/取消菜单不发请求。原分享与两个同步方法的整个代码尾部与基线规范化换行后完全相同，已由范围脚本自动比对。面板没有替代“更新已发”原确认弹窗。

## 验证

- [全量测试](full-tests.log)：157项，156通过、0失败、1项可选PostgreSQL/PGlite跳过。
- 新增 `tests/miniprogram/template-sync-menu.test.mjs`：6项通过，覆盖菜单无副作用、两入口ID/路由/POST/提示、已发确认及取消、忙碌/重复点击/失效/卸载/权限，以及独立临时库中旧链接与其他模板隔离。既有测试未删改或放宽。
- [官方离线编译](compile-results.json)：15 WXML、16 WXSS、24 JS全部通过。
- [视觉数据](visual-results.json)：320/390/430宽、54场景共96张官方WCC/WXSS网页映射，0横向溢出、缺图或JS异常；量测白卡/影/紧凑留白/说明行高、3:2、两按钮、面板的两个选项/长模板名/忙碌状态及底部安全区。代表画面已查看。
- [源码范围](candidate.json)：111份源码中7份变化、104份不变；后端/后台/配置快照/版本指纹/问卷/接口契约保持。唯一修改的JS仅组件新增UI方法和状态，原分享/refresh/sync方法体相同。
- [独立代码复审](independent-review.md)：通过，无P1/P2；独立回归6/6及补充状态检查5/5通过，原三方法和候选源码哈希一致。独立回归是全量用例的再次运行，不追加到157项总数。

代表截图：[首页卡片](merchant-home-390-modules-web-map.png)、[访客首页](guest-home-390-web-map.png)、[横滑小卡](multi-cards-390-modules-web-map.png)、[模板两按钮](cards-list-390-web-map.png)、[同步选项](cards-menu-390-web-map.png)、[长模板名/窄屏](cards-long-menu-320-web-map.png)。仅合成状态网页映射，不是微信原生或真机截图，触摸/原生分享与设备安全区仍待实看。

## 隔离预览与操作边界

两个既有第7A副本只同步这7份前端文件，保留各自API/AppID/私有目录。同步前确认无额外改动冲突并备份，记录见[同步哈希](preview-refresh-results.json)。两副本各自15 WXML/16 WXSS/24 JS离线编译结果见[副本编译](preview-compile-results.json)。用户手动点击“编译”（Ctrl+R）查看新版，不需要重启后台。

没有操作真实数据库、现有服务、微信或既有浏览器，没有部署或版本推送。测试只使用新临时库、随机端口、mock身份和新临时无头浏览器。原生/真机及既有上线问题不由本轮UI测试代替，本轮完成后停止。
