# 独立分析 B：readFile 返回值识别

## 结论与证据边界

发现并用本地真实 JavaScript 对象复现了一个确定缺陷：`actualFileFormat` 将跨 realm 的真实 `ArrayBuffer` 误判为不可读取。它有合法 JPEG 文件头、`byteLength=32`，本地 `new Uint8Array(data)` 可正确访问；但 `data instanceof ArrayBuffer` 为 false，`ArrayBuffer.isView(data)` 也为 false，因而抛出与用户截图逐字相同的“文件实际格式无法读取，请重新选择。”。

**这证明当前代码存在跨 realm 二进制兼容缺陷，不证明用户当前微信原生/开发者工具实际返回的就是这种对象。** 没有连接或操作微信工具，也没有取得真实 `readFile` 回调的类型诊断。因此，“第二图失败的原生根因已确认”不能作为本报告结论。

推荐裁决采用：修正已证实的二进制识别缺陷，增加可辨认的返回值类型诊断，保留原生待验门槛；不要继续按图片格式种类或第二张队列序号猜测并扩大业务改造。

## 基线与权限

- 仅新增本目录的 `reproduce.mjs`、`reproduction-results.json` 与本报告；业务、正式测试源未修改；无 Git 写、云端、真实消息、部署或桌面操作。
- 执行时 `src/miniprogram/lib/image-compress.js` SHA-256 为 `8205b3217923e459da818c8a87ed7daf375a8b420ba4577e91cafcd9fb146274`，脚本末尾复核一致。
- 已读工作区/项目 AGENTS、项目索引与记忆、软件开发 SKILL、debugging、multi-agent、analyst、开发长期偏好和 systematic-debugging。
- 旧 `Skills/ui-design/preferences/preferences.md` 实际不存在；搜索后实际读取当前 `Skills/ui-design/01-规范与流程/01-个人规范.md`，没有声称读到旧路径。
- 分析过程未查看或接收另一分析者结论。doubt-driven 原件明确面向主控，本子任务未启动嵌套审查或外部 CLI；结论交由主控另设独立裁决。

## 数据流和报错定位

1. 首页编辑器 `createQueue()` 为图片传入 `prepareFile=requestImageCrop`，首屏比例为 3:4。
2. `queue.choose` 选择后逐张等待裁切；`requestImageCrop` 只验证裁切文件实测大小，再回传文件路径；它不读取图片头。
3. 排队后 `drain` 对每个 job 串行调用 `uploadFile`。图片进入 `compressImage`，后者依次验证压缩输出路径、尺寸、文件大小。
4. ≤300KiB 时调用 `actualFileFormat(output,'image')`。只有扩展名需规范时，后续复制校验会再次调用它。
5. `actualFileFormat` 通过 `platformCall` 等待 `readFile({position:0,length:32,success,fail})`，再读取 `result.data`。
6. 指定文案的唯一源码出口是 image-compress.js:70：两种类型识别均失败，`bytes=null`。`headerFormat` 尚未执行，上传传输尚未开始。
7. 该异常沿 `compressImage → uploadFile → drain.catch` 被保留为失败 job 的 `error`，界面直接显示。成功 job 已移出队列，并通过 `onUploaded` 回填，不会因下一 job 失败而自动丢失。

精确报错所能推导的是：**`platformCall` 走了 success，而返回的 `result.data` 不通过当前两种识别。** 它不能单独区分异域真实 ArrayBuffer、undefined、字符串、普通数组、序列化对象等情况。

反证：文件不存在/readFile fail、同步抛错、超时均会得到“图片实际格式读取失败……”一类文案；真实空 ArrayBuffer 或错误魔数会得到“图片实际格式不支持……”；它们不会自然产生本次指定文案。裁切/压缩临时文件清理竞态可能引发读取失败，但单靠文件被删除不足以解释当前这条 success 后的类型错误。

`platformCall` 自身没有转换或展开结果，只把第一次 success 参数原样 resolve；迟到 success 不会替换已 settled 的结果。现有代码没有证据表明它会把正常 data 丢弃。不能把 callback 转 Promise 本身定为根因。

## 可复现结果

在项目根目录执行：

```powershell
node tests/evidence/v2-phase3-header-read/analysis-b/reproduce.mjs
```

本次实跑退出码 0。机器可读原件见 [reproduction-results.json](reproduction-results.json)，脚本见 [reproduce.mjs](reproduce.mjs)。

### 13 项直接读取对照

| 回调 data | 当前实现结果 |
| --- | --- |
| 本域真实 ArrayBuffer，合法 JPEG 32 字节 | 正常识别 JPEG |
| `vm.runInNewContext` 生成的异域真实 ArrayBuffer，相同 32 字节 | **截图同文案** |
| 本域 Uint8Array / 异域 Uint8Array / Node Buffer | 正常识别 JPEG |
| undefined / base64 string / 普通数字数组 / JSON Buffer 对象 | **截图同文案** |
| readFile fail / readFile 同步抛错 | 图片实际格式读取失败（不同文案） |
| 空真实 ArrayBuffer / 错误魔数真实 ArrayBuffer | 图片实际格式不支持（不同文案） |

异域 ArrayBuffer 来自真实 Node `vm` realm，没有伪造 `instanceof`、`Symbol.hasInstance` 或 ArrayBuffer 标记。测试只替换平台接口回调，实际运行原版 `actualFileFormat`、`platformCall` 与 `headerFormat`。

### 3 组真实应用队列与裁切请求对照

实际运行原版 `createMediaQueue → requestImageCrop → compressImage → actualFileFormat → uploadFile`。平台相册/裁切结果、文件系统与上传回调是本地受控适配；输入使用仓库真实 JPEG fixture；没有调用真实原生 Canvas、原生相册或任何 HTTP。

| 单一变化 | 结果 |
| --- | --- |
| 连续选择相同 JPEG 两次，头部均以本域 ArrayBuffer 回调 | 两图成功；无错误 |
| 第二图头部改为异域 ArrayBuffer，其余字节/流程相同 | 第1图成功，第2图失败，job 错误逐字匹配截图；改回本域后 retry 成功，首图保留 |
| 反过来只让第1图头部以异域 ArrayBuffer 回调 | 第1图失败，第2图成功；证明触发取决于表示形态，不是第2序号 |

因此队列可传播该错误并呈现截图模式，但本次证据没有发现由队列串行状态自行制造 data 类型变化的路径。**“第二张失败”是观察到的顺序，尚不是因果。**

### 最小可移植识别提案验证

只在证据脚本实现候选 `portableBytes`：先保留 `ArrayBuffer.isView` 对 byteOffset/byteLength 的准确处理；否则用本域 `ArrayBuffer.prototype.byteLength` getter 对 data 做内部槽验证，再 `new Uint8Array(data)`。没有修改正式源。

候选对异域真实 JPEG/PNG/WebP/MP4/MOV 文件头均正确识别；普通对象、字符串、数组、伪造 `Symbol.toStringTag='ArrayBuffer'` 对象均拒绝；子视图只读取其自身范围。说明可以通过小范围边界修正解决这个已证实缺陷，不必放宽魔数/MIME/体积限制或回退上传原图。

## 为什么已有测试没有识别

- image-compress.test.mjs:33、media-upload.test.mjs:11/45、upload-format.test.mjs:43、scene-harness.mjs:94，都用当前 Node realm 的 `Uint8Array.from(...).buffer` 构造二进制回调。
- 这些测试对编码、体积、复制路径和传输链路有价值，但其平台形状固定满足当前 `instanceof`；连续 JPEG/PNG/WebP 测试改变字节与 MIME，没有改变回调 data 的 realm 或形态。
- image-compress.test.mjs 中存在 `vm`，但用于纯 media-policy 浏览器导出，不是读文件 data；它没有覆盖本缺陷。
- 因而“231 项通过”和“多种格式实测通过”不能推出原生二进制对象边界正确。新增测试应改变平台返回对象的真实来源，而不只是新增另一种图片 fixture。
- 本分析另尝试现有三文件回归：image-compress/media-upload 已输出用例及 upload-format 前3个纯本地用例通过；后续 loopback HTTP 例在本沙箱遇 `connect EACCES 127.0.0.1`，整次命令退出1。未把无法连接的 HTTP 例计为业务通过，也未把它们误归为本问题的新缺陷；未重试或扩大 HTTP 回归。

## 最小修复建议、备选及风险

### 推荐

1. 只修实际文件头数据归一化：接受真实 ArrayBuffer，不依赖与本域构造器的原型链一致；保持所有视图的 byteOffset/byteLength；继续拒绝未经明确编码约定的字符串、数组、普通对象。
2. 用本报告异域 ArrayBuffer 失败用例先落实正式失败回归，补上各格式、offset、错误形态、连续 job 和 retry 验证，然后再最小修改源。
3. 对仍不支持的返回类型附低敏诊断：阶段、kind、`typeof data`、内建 tag、isView、本域 instanceof、可读 byteLength、是否有 data 字段、平台/基础库版本。禁止记录文件路径、图片字节、token 或个人资料；诊断不应展示大段实现信息给普通用户。

风险：内建 getter 在目标小程序 JS 环境中仍需做离线语法与原生兼容验收；对异常 proxy/被撤销或 detached buffer 必须捕获并保持失败关闭。复制规范路径会再次读头部，不能只修第一处调用。视频主体也复用该函数，须补 MP4/MOV 回归。

### 可选替代

显式以 `encoding:'hex'` 读取有界32字节，并严格把十六进制字符串转字节，可避免跨 realm 构造器依赖。但这是读取协议变更，需核对目标基础库和长度语义，不应把任意未知字符串默认当 base64/hex 自动猜测。它并非本轮必须的架构改造。

不建议：按第2图序号重建队列、关闭格式校验、只看后缀/getImageInfo.type、读取整文件后上传原图、无证据添加自动多次重试。这些改动不能针对已定位的类型识别出口证明有效。

## 必要验收与原生根因确认条件

1. 正式回归：本域/异域真实 ArrayBuffer、同域/异域 view、带 offset 的 view；5种支持格式；缺失/错误形态、错误魔数仍失败关闭。
2. 连续首屏3图：至少一组第2图为异域真实 ArrayBuffer；第一成功项保留，第2重试恢复；复制后再次校验路径同样覆盖；失败/取消不上传原图。
3. 维持≤300KiB、新生成压缩文件、尺寸不放大、MIME/真实字节/规范后缀一致，以及生成文件清理；视频16MiB与海报独立处理不回退。
4. 按授权刷新独立候选并校对源指纹，不能只证明源码修好而待验包仍旧。
5. 用户原生复测同一组输入，并核对低敏类型诊断：如果看到 `[object ArrayBuffer]`、byteLength>0、`instanceof=false`、isView=false，且候选修复后成功，才支持此假设解释用户现场；如果 data 缺失/字符串/其他对象，继续追踪真实桥接返回，不能宣称跨 realm 已证实是现场根因。
6. 原生未复测前，只能交付“已修确定兼容缺陷、现场待验”，不得称问题已在微信原生彻底解决。

回滚范围为归一化函数及其新增回归/诊断，不需要改队列、裁切规格、服务端格式契约或历史媒体数据。

## 外部参考

JavaScript realm 会具有不同内建构造器，因此跨 realm 对象的 instanceof 可能为 false，见 [MDN：instanceof and multiple realms](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/instanceof#instanceof_and_multiple_realms)。本报告的 ArrayBuffer 结论主要由本地实跑支撑。

微信 readFile 官方页本次工具无法访问，未冒充已读官方原文；搜索取得的 [W3Cschool 文档镜像](https://m.w3cschool.cn/weixinapp/weixinapp-93z638i6.html)说明未指定 encoding 时返回 ArrayBuffer，属于辅助契约参考，不作为用户现场类型证据。
