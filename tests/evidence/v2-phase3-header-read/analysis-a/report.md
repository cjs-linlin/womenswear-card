# 阶段3连续上传：独立分析 A

日期：2026-12-11。任务：`v2-phase3-header-read`。角色：只读独立分析 A。未读取另一分析的结论，未改正式业务源码或测试源码，未操作桌面、微信工具、用户浏览器、生产、真实消息、部署或 Git 写入。

## 结论

当前精确文案“文件实际格式无法读取，请重新选择。”可以定位到 `src/miniprogram/lib/image-compress.js:70`：`readFile` 的 **success 回调已经完成**，但 `result.data` 没通过当前二进制类型判断。尚未进入 JPEG/PNG/WebP 魔数判定。这与“不支持某种图片实际格式”“读文件 API fail”“压缩失败”是不同分支，继续扩大 MIME/后缀支持不能直接解决该文案。

已用真实 JPEG 文件的相同32字节头构造一个确定性缺陷：**来自另一个 JavaScript realm 的有效 ArrayBuffer 被误拒绝**。该对象拥有真实 ArrayBuffer 内部品牌和32字节数据，`new Uint8Array(data)` 可以正确读取；但 `data instanceof ArrayBuffer` 和 `ArrayBuffer.isView(data)` 均为 false，因而触发用户截图的精确文案。同字节的当前 realm ArrayBuffer、当前/跨 realm Uint8Array、Buffer、带偏移 DataView 均通过。

这是已证实的代码兼容缺陷和原测试盲区，**不是微信原生根因已被证实**。没有取得用户发生故障时的 `result.data` 类型/realm/结果对象元数据。脚本中的“第1张成功、第2张失败”通过明确切换第二次平台回调的数据 realm 构造，证明当前实现和队列可呈现该症状，不证明原生会自然发生这种切换。字符串、缺失 data、错误 envelope 也会触发同一文案，仍待区分。

## 基线、规则与材料

已实际读取工作区和项目 AGENTS、项目索引/项目记忆、软件开发 SKILL、长期开发偏好、debugging、multi-agent、analyst 及 systematic-debugging 规则。

旧指定 `Skills/ui-design/preferences/preferences.md` 实际不存在，未声称读到；根据当前 `Skills/ui-design/SKILL.md` 已读取现行唯一正文 `Skills/ui-design/01-规范与流程/01-个人规范.md`。

关键源码/测试 SHA256 保存在 [results.json](results.json) 的 `sourceHashes`。其中 image-compress.js 为 `8205b3217923e459da818c8a87ed7daf375a8b420ba4577e91cafcd9fb146274`；只读核对 `.tmp/v2-phase3/acceptance/miniprogram/lib/image-compress.js` 同哈希。磁盘候选与源码一致，未验证微信工具实际加载的缓存版本。

## 真实链路与排除项

1. 首屏编辑 `pages/home/editor.js:createQueue` 将图片送入 `requestImageCrop`；裁剪页生成文件、测量大小，经 eventChannel 返回路径。该阶段没有调用 `actualFileFormat`。
2. `createMediaQueue.choose` 先串行完成准备/裁剪，再按文件建立 job；`drain` 每个 job 进入 `uploadFile`，后者调用 `compressImage`。
3. `compressImage` 获得压缩/Canvas输出后，验证新文件路径、尺寸、实际字节大小，再调用 `actualFileFormat(output, 'image')`。
4. 若后缀与实际格式不符，`normalizeFilePath` 复制文件，再测量、再次调用 `actualFileFormat(target, ...)`。**用户文案不能区分首次读压缩文件，还是复制后的复读**；后续诊断应区分这两个调用点。
5. `platformCall` 将 success 的 result 原样 resolve，没有序列化或修改 data；API fail、同步抛错和超时会产生“图片实际格式读取失败…”等其他文案。队列 catch 将原 error.message 放进失败 job，恰好对应截图的任务行反馈。
6. 队列不会因第1张成功而复用其字节/format。每个 job 各自处理和读取。因此本次精确文案优先调查平台 success 数据适配，不能仅因发生在第2张就归因并发/重复上传。
7. 本地空 ArrayBuffer 进入魔数阶段后得到“图片实际格式不支持…”，不产生本次精确文案。API fail 对照得到“图片实际格式读取失败，请重新选择。”。错误后缀、有效 PNG/WebP magic 等也不直接产生本次类型分支文案。

## 可运行证据

执行：

```powershell
node tests/evidence/v2-phase3-header-read/analysis-a/reproduce.mjs
```

- [reproduce.mjs](reproduce.mjs)：直接加载未修改的正式 `image-compress.js`、`media-upload.js`。只在本分析目录写合成文件与证据，不发网络请求。模拟 native 图像处理/上传，**不等同于真实微信编码器或网络端验收**。
- [results.json](results.json)：11种 success 返回形态矩阵、API fail/空头对照、最小候选转换的验证、队列前后状态、源码哈希。
- `local-files/`：由项目 JPEG fixture 复制的合成输入和裁剪路径；真实磁盘文件读取32字节头，压缩阶段模拟为复制有效 JPEG。

关键结果：

| success.data | 当前实现结果 |
| --- | --- |
| 同 realm ArrayBuffer，32字节真实JPEG头 | image/jpeg |
| 跨 realm ArrayBuffer，同样32字节 | 文件实际格式无法读取，请重新选择。 |
| 跨 realm Uint8Array，同样32字节 | image/jpeg |
| Buffer / 同 realm Uint8Array / 带偏移DataView | image/jpeg |
| 字符串、普通数组、缺失data、无envelope | 同一精确错误；这是反证集合，不是原生返回形态断言 |

真实生产队列与压缩逻辑在平台适配器下复现：

- 两个合成 JPEG 经过 prepareFile、压缩路径、实际文件测量和读头；第1个 success.data 为同 realm ArrayBuffer，第2个为跨 realm ArrayBuffer。
- 结果为1张成功、1个 failed job，`uploading:false`、第2个 job 文案与用户截图逐字相同；第二张未调用上传 transport。
- 仅将后续回调数据改成同 realm 并重试原失败 job，变为2张成功、0个 job；第1张未重传，原输入文件均保留。
- 仅在本脚本内验证最小转换候选：使用 `ArrayBuffer.prototype.byteLength` 的 intrinsic getter 做跨 realm 品牌检查后构造 Uint8Array，能解析该跨 realm JPEG；伪造 `byteLength` 和 `Symbol.toStringTag` 的普通对象被拒绝。

正式源码及相关原测试源码运行前后 SHA256 一致。

## 原测试为什么没有发现

`tests/miniprogram/image-compress.test.mjs:33`、`media-upload.test.mjs:45`、`upload-format.test.mjs:43`、`scene-harness.mjs:94` 均由宿主同一 realm 直接构造 `Uint8Array.from(...).buffer`，业务模块也是同 realm CommonJS require。即便读取了真实 PNG/JPEG/WebP fixture 并通过真实隔离 HTTP，**二进制对象通过 native 桥进入逻辑层的边界仍然被同 realm mock 替代**。

原“wrong magic”测试只覆盖成功取得二进制后的格式拒绝，未覆盖非本 realm ArrayBuffer，也未明确断言本次精确文案分支。Page/连续三图测试继承同一 readFile mock，不能补上该类型边界。

本轮实际重跑原38项：25通过；13个依赖本机HTTP的用例均在连接127.0.0.1时被沙箱拒绝 `EACCES`，未进入目标业务验证。本报告不声称本轮38/38，也不把环境失败解释为媒体回归失败。未继续提权重跑；核心独立复现无网络依赖并已通过。

## 建议及边界

### 推荐的最小修复

只收窄修改 `actualFileFormat` 的二进制规范化：保留 `ArrayBuffer.isView` 的 buffer/byteOffset/byteLength 路径；将本 realm `instanceof ArrayBuffer` 判断替换成可跨 realm 的真实 ArrayBuffer 品牌判断，再 `new Uint8Array(data)`。不要用任意对象的 `byteLength` 或裸 `new Uint8Array(data)` 宽松强转，也不要仅依靠可伪造的 `Object.prototype.toString` 放行。

该修复仍读取最多32字节，保留魔数/MIME/后缀匹配、300KiB/16MiB、原图不回退、临时文件清理和既有用户文案。无需修改队列、裁剪、服务端校验或扩大图片格式范围。

同时在候选包为“非支持的 success.data”保留最小诊断元数据，至少包含 kind、调用阶段（压缩输出/复制复读）、`typeof`、对象tag、isView、是否通过真实ArrayBuffer品牌检查和有界byteLength；不记录完整路径、文件内容、账号、token或个人资料。若原生复测仍失败，可据此区分 foreign ArrayBuffer 与缺失data/字符串/envelope等。诊断不得将失败内容默默当成功上传。

### 备选及代价

强制 base64 编码读取再解码，可绕开一部分二进制桥问题，但会新增编码、解码、旧运行时兼容和32字节边界验证；若微信解码API也返回跨 realm ArrayBuffer，仍要解决二进制适配。当前没有原生证据说明必须切换协议，暂不推荐同时引入该备选。

保持原代码只加入候选诊断，先取得用户运行时返回类型，也可进一步缩小原生根因；代价是用户需要再做一轮复测。已有跨 realm 兼容缺陷可独立修复，但必须保留“原生待验”的结论。

### 风险

- 当前证据不能解释微信为什么第1次与第2次会有不同数据对象；可能是导出/复制读取路径差异、运行环境边界，也可能是截图中的先前成功并非同一选择调用。均为未知。
- 若原生 success.data 实际是字符串/缺失值/代理对象，单独跨 realm修复不会覆盖；应读取诊断后再决策，不能盲目增加宽松兼容。
- 不应通过去掉魔数、信任扩展名、回退原图、跳过失败job来“修复”。

## 必要验收与回滚

1. 新增正式回归：同字节同/跨 realm ArrayBuffer与Uint8Array、DataView偏移、空/短头/错误magic、伪造对象；有效二进制通过、不可证明的对象继续失败。
2. 队列回归应覆盖第2个job跨realm读头、normalize复制后的跨realm复读；只重试失败项，首张保留、不重传，失败时无 transport、原文件不删除，取消/超时迟到结果不污染状态。
3. 保持真实PNG/JPEG/WebP、MP4/MOV及封面、native/JSON、大小门限与服务端严格MIME回归。环境允许后执行现有38项；受阻项必须准确列明。
4. 将源文件与原候选同步并核对SHA256后，由用户在现有微信工具重新编译并连续添加3张图片；需要观察第2张和第3张、保存并重进、失败后仅重试单项。Agent未获电脑控制授权，不代操作。
5. 至少一次微信原生/真机同流程通过后，才能关闭本轮用户故障；若还失败，取得脱敏类型元数据，并按该数据重新分析。离线通过不能写成原生已修复。

回滚仅恢复本次二进制适配及候选诊断文件，并按清单回同步候选；不回滚历史媒体格式、队列或用户资料。此分析未改正式代码，不存在正式实现回滚动作。
