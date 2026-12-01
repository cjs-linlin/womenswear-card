# 最终20原UI失败：独立只读分析

2026-12-01；角色 `/root/review_large_read20`。**确认一项既存的前端close/reopen生命周期竞态。主控提出的close回调首行 `if (dialog.open) return;` 最小候选准入实施，风险低。当前真实full失败的具体事件交错没有被原测试直接记录，不能宣称已经抓取该次现场根因，也不能把原负结果改记为通过。**

## 输入与边界

- 最终363文件manifest SHA256：`33cab38e2a4fb5d8842a805e806aa61174c64cb4ebca4c57d50c121a4e603f3a`。本次实读的UI脚本、原test、原helper、平台联系路由及local-server均与此manifest一致。
- UI脚本SHA：`c54397485ec7de6bf232cde54ceab525c68f9973c626206cca87762fb767dd07`；原test SHA：`a7b7a68ce4fe9ab71655218ce765e9ba4f6f380c514dd0c2c99aad71ff2aa5db`；原helper SHA：`d77f62790bce67da056a8abb8b6bcf9f731e8ea73609af73abd4a1af545eb7b6`。只读Git差异显示这三处没有正式修改。
- 实读原full TAP、原test保存的JSON、UI/路由/存储/helper及新增perimeter源码。仅运行纯Node VM可控交错；无浏览器/UI/CUA、full重跑、私密文件、真实SQLite、现有服务、云或新外部资源。另只读核对公开HTML规范和Chromium源码，以确认异步close语义；没有操控任何浏览器。

## 原失败已经证明的事实

`final20-independent-tests-final-full.tap:45` 的第8项失败，堆栈定位原test第69行的 `page.waitFor(visible)`。原谓词在test第26行：dialog必须open且fields不disabled。**该合取为false不能区分“没打开”和“已打开但被禁用”。** 原finally没有保存失败时open/fields/busy/generation、最后一次请求结果或close事件顺序。

`tests/evidence/platform-contact-20261130/admin-browser-results.json` 已记录9个成功检查，最后是 `saved empty config`，并且 `exceptions: []`。原test第68行已逐字段确认public接口返回 `{wechatId:'',phone:'',note:'',qrUrl:''}`。因此这次不能归因于“空配置没有成功保存”。第70行的主动logout还没有执行，失败也不是测试已经主动注销后的正常关闭。

原helper `visual-headless-helper.mjs:52–58` 的条件等待默认是**10秒**，轮询间隔40ms；其CDP调用单独有15秒超时。TAP的15,931ms是整个test耗时，当前错误为 `Headless condition timed out`，不能把它写成已测得该谓词等待15秒。

## 可证的生命周期缺陷

实际served脚本 `src/admin-web/platform-contact.js`：

1. 第114行保存成功调用 `dialog.close()`；原test第67行只等open=false，第69行再次点击打开。
2. 第68–71行open处理立即showModal并load；第45–50行load给新一轮创建controller、增加generation、禁用fields；完成后第66行只在current(turn)成立时恢复。
3. 第76–84行close监听器不区分所属轮次，无条件增加generation、abort**当前**controller、清空form/loaded，再调用controls(false)。第15行的实际规则是 `fields.disabled = pending || !loaded`，所以loaded=false时仍禁用。

浏览器close事件与open属性变false不是同一个同步动作。HTML规范把close事件排队；Chromium当前官方源码在移除open后调用ScheduleCloseEvent，其实现进入animation-frame事件队列。这支持主控可控交错的模型；该公开main分支源码不冒充本机Chrome精确build的运行现场。[HTML规范](https://html.spec.whatwg.org/multipage/interactive-elements.html#close-the-dialog)、[Chromium实现](https://raw.githubusercontent.com/chromium/chromium/main/third_party/blink/renderer/core/html/html_dialog_element.cc)。

因此存在两条确定的坏路径：旧close事件晚于新load完成时，会把已经读到的新值清空并禁用当前抽屉；晚于新load开始、早于完成时，会abort新controller并改变generation，新请求即使随后返回也因current(turn)=false被丢弃，finally无法恢复。两者都能留下open=true、fields/save disabled=true；AbortError被原逻辑正常忽略，不要求出现browser exception。

这是一项产品UI生命周期问题，原test的快速重开暴露了它。仅延长waitFor并不能让已经被错误置为disabled的状态自动恢复。

## 对路由及perimeter的判断

- `local-platform-contact-routes.mjs:7–20` 的public/admin GET和PUT仍是原授权后读取/保存分支，没有按“空配置”引入不同读取策略。此次路由实质增量是媒体GET/HEAD和sendHttpMedia；当前失败已在QR清空后的无图片重开阶段，此谓词不等待图片naturalWidth。未发现这些媒体改动直接把fields禁用的链路。
- 原test访问的是其port:0新服务返回的127.0.0.1地址；页面/API/QR均同源。perimeter只改原helper的spawn参数，proxy-bypass与host-resolver exclusions显式包含127.0.0.1/localhost/[::1]，没有改页面fetch、UI脚本、原assertions或waitFor。前面登录、上传、替换、清空及public空配置读取已经成功，不能据此把最后一次同源GET无证归咎于外网代理/DNS。
- 仍然没有最后一次GET的网络/DOM快照，故不能绝对排除另一次网络或点击问题。当前证据**不支持认定perimeter直接破坏回环，也不支持认定新增SQL/空值保存业务失败**。已确证的UI竞态与原失败位置吻合，但两者的现场绑定仍需后续验证；不以“偶现”代替证据。

## 独立验证与最小候选准入

主控复现 `platform-contact-lifecycle-reproduction.mjs` 直接在Node VM执行真实served源码；新建最小DOM把原生close事件延迟到显式派发，网络为可控Promise，无浏览器、服务或真实数据库。此fixture没有把close监听器伪造成同步事件；它覆盖新读已完成/仍在途两个交错及真正关闭时的清理。

本角色先审读再亲自运行，原源码结果：**2失败、1通过**，证据 `final20-ui-lifecycle-repro.tap`，退出码1。不是重跑原UI，也没有替换原full负日志。

随后仅把served source在内存中增加 `if (dialog.open) return;`，复用主控原三项断言原样运行：**3/3通过**，0skip，证据 `final20-ui-guard-candidate-probe.mjs/.tap`。磁盘上的正式src、原test、helper和主控复现均未修改。

该guard只拒绝“事件到达时抽屉已经重新打开”的过期close清理；真正当前close的open=false分支仍执行abort、generation失效、私有值清空及fields禁用。原每次load主动abort旧controller、每请求的current(turn)检查、401关闭并通知主应用的权限处理都保留。未发现它放宽授权或接纳旧响应的路径。

准入范围：等待首轮full自然结束并保留完整负证据后，由主控仅加入这一行及说明注释，新增三项生命周期测试，原4个UI测试及断言原样保留。修改会改变冻结版本，须新freeze并针对修复后版本完成必要复审；不能继续用原363的SHA代表修改后候选。

剩余风险：纯Node模型不等同于实际原生dialog/鼠标/布局验收，原真实timeout的确切交错未直接捕获；若最小修复后原UI仍失败，需要保留新的失败并记录open/fields、close/load代次及最后GET/abort状态定位，不得继续加等待或以一次通过抹除本次full失败。
