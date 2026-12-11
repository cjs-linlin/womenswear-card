# 阶段3读头兼容缺陷：独立裁决

日期：2026-12-12。任务：`v2-phase3-header-read`。角色：独立第三方裁决 `/root/header_read_arbiter`。本裁决在 A、B 均提交后独立读取原件并实跑关键复现；未参与其分析，未实施业务源或正式测试修改。

## 裁决结论

采用 A/B 共同建议的**最小二进制归一化修复，加有界、低敏且不能影响业务的诊断**。保持 `readFile({ position:0, length:32 })` 不声明 encoding；以 `ArrayBuffer.prototype.byteLength` 的内建 getter 验证真实 ArrayBuffer 内部品牌，替换本域 `instanceof ArrayBuffer` 判定。保留 `ArrayBuffer.isView` 对视图 buffer、byteOffset、byteLength 的准确处理；取值、品牌验证及视图构造的异常统一捕获，继续失败关闭。

本轮不切换显式 hex/base64，不猜测未声明字符串编码，不改变队列/裁切/格式政策/服务端。**已证实的是可独立修复的跨 realm 兼容缺陷；用户微信现场的真实返回类型与直接根因仍未知。** 本地修复与回归通过后可交候选，须原生复测才能关闭用户故障。

## 基线与证据

- A 原件：[报告](analysis-a/report.md)、[复现脚本](analysis-a/reproduce.mjs)、[结果](analysis-a/results.json)。
- B 原件：[报告](analysis-b/report.md)、[复现脚本](analysis-b/reproduce.mjs)、[结果](analysis-b/reproduction-results.json)。
- 主控补充：[root-before.json](root-before.json)。
- 裁决独立证据：[arbiter-check.mjs](arbiter-check.mjs)、[arbiter-results.json](arbiter-results.json)。脚本仅在本证据目录保存结果，未改业务或正式测试源，无 HTTP、原生或桌面调用。
- 核验时正式 `src/miniprogram/lib/image-compress.js` 与原候选同文件 SHA256 均为 `8205b3217923e459da818c8a87ed7daf375a8b420ba4577e91cafcd9fb146274`。这证明磁盘文件一致，不证明微信工具已加载该版本。

实际读取工作区/项目 AGENTS、项目索引、项目记忆当前阶段3记录、软件开发 SKILL、长期开发偏好、debugging、multi-agent、arbiter 及裁决模板。旧指定个人偏好文件 `Skills/ui-design/preferences/preferences.md` 不存在；未声称读到该文件，已依现行 `Skills/ui-design/SKILL.md` 实读 `Skills/ui-design/01-规范与流程/01-个人规范.md`。本轮不涉及界面设计。

在项目根执行下列命令，三个脚本均退出 0：

```powershell
node tests/evidence/v2-phase3-header-read/analysis-a/reproduce.mjs
node tests/evidence/v2-phase3-header-read/analysis-b/reproduce.mjs
node tests/evidence/v2-phase3-header-read/arbiter-check.mjs
```

裁决关键发现：

1. 正式 `actualFileFormat` 在 `readFile` success 后，仅因真实 foreign ArrayBuffer 与本域构造器不匹配，抛出“文件实际格式无法读取，请重新选择。”。相同 JPEG 字节的本域 ArrayBuffer 正常。错误在魔数判断前发生，不能据此归因某种图片格式。
2. A/B 原队列复现均成立：仅切换第2次回调的 realm，出现第一张成功、第二张精确文案失败；改回合法本域表示再 retry 后恢复，第一张不重传。B 反转为第1次异域后，失败也随之反转，说明第2序号不是已证明的因果。
3. 本裁决另外直接运行原函数复现同域通过/异域失败；独立候选转换通过真实 JPEG、PNG、WebP、MP4、MOV 的异域 ArrayBuffer，以及同域/异域 Uint8Array、DataView 偏移与 Buffer。字节与视图范围均正确。
4. 独立候选拒绝字符串、数字数组、伪造 tag、伪造原型、代理、撤销代理、detached ArrayBuffer、detached DataView；空头与错误魔数继续失败。注意：两个分析脚本的视图分支在 try 外，不能直接照抄；实施须把视图取值及构造也放入异常边界。本轮独立候选已这样验证。
5. 原测试固定由本域构造 readFile 的 binary data，能验证格式和业务链路，却未覆盖原生桥所可能带来的 realm 边界。HTTP 大套不能替代该边界用例，本次不继续扩大 HTTP 测试。

## 方案比较与选择理由

| 方案 | 根因覆盖与风险 | 裁决 |
| --- | --- | --- |
| 真实品牌归一化 + 低敏诊断 | 直接修复已复现缺陷；保持现有32字节协议及魔数流程；小范围、易回滚。若原生实际返回缺失值/未知字符串仍会失败，但可辨认。 | 本轮采用 |
| 显式 `encoding:'hex'`，严格解码最多32字节 | 理论可避开二进制桥，需增加明确字符串协议、长度/字符/奇偶校验和目标基础库验证；当前没有原生证据表明必须改协议。 | 保留备选，本轮不实施 |
| 仅加诊断，不修已证实缺陷 | 有助识别现场，仍保留确定的合法二进制误拒。 | 不优先 |
| 宽松强转、信任 tag/后缀、跳过魔数、回退原图或按序号重建队列 | 无法从现有证据证明正确，可能破坏既定格式/数据边界。 | 拒绝 |

内建 getter 以内部槽而非原型链验证 ArrayBuffer，并拒绝普通对象与 SharedArrayBuffer；该行为有标准依据。[ECMAScript 2026：ArrayBuffer.prototype.byteLength](https://tc39.es/ecma262/2026/multipage/structured-data.html#sec-get-arraybuffer.prototype.bytelength)；本轮同时已本地实跑。

微信官方 readFile 页面本次工具访问失败，未将不可访问页面记为已读。可访问的[文档镜像](https://m.w3cschool.cn/weixinapp/weixinapp-93z638i6.html)辅助说明不传 encoding 返回 ArrayBuffer、position/length 以字节计，并列出 hex；它不是当前目标微信原生行为的直接证据。现有证据足以决定保留协议并修正真实 ArrayBuffer 的判断，**不足以主张本轮必须改用 hex，也不足以将任何字符串默认视为合法未编码回调**。

如后续原生诊断证明当前二进制桥不能按其契约返回可访问 ArrayBuffer，再单独验证显式 hex：目标基础库支持、请求范围实际仍为32个源字节、结果为对应至多64个合法十六进制字符、短头/异常结果严格拒绝、各格式及复制复读一致。不得自动探测编码或静默并行兜底多种协议。

## 实施边界

1. 修改共享读头函数的二进制适配，必要时提取小函数；内建 getter 获取、data 提取、视图取值和构造均不得制造新的未捕获异常。真实、非 detached 的同域/异域 ArrayBuffer 均可读取；视图只读自身范围。空或短头继续由现有格式校验决定，不因不满32字节一概拒绝。
2. 保持现有未编码32字节读请求、JPEG/PNG/WebP、MP4/MOV 魔数/MIME/后缀政策、图片≤300KiB、视频≤16MiB、尺寸不放大、生成新图片与不回退原图、临时文件清理、取消/超时等现有契约。无需改服务端、数据库、身份、存量资料或上传队列结构。
3. 各读头调用点附固定阶段标识，至少区分压缩/封面输出、复制后复读、视频输入；在不支持的成功回调附低敏诊断。建议字段：kind、阶段、typeof、受保护的 tag、isView、真实品牌结果、有界 byteLength、是否取得 data；已有安全版本信息可附加。tag 仅诊断，不能参与放行。
4. 诊断全部 best effort，字段读取及输出均防异常；不保存原始 result/data/error 对象，不记路径、文件名、图片字节、base64、账号、token或个人信息，不新增远程采集，不向普通用户显示大段技术信息。诊断不能把失败变成功，也不能覆盖原业务错误。
5. 由主控刷新原独立候选并核对源指纹；保留候选路径、现有本地资料和已成功媒体。裁决者未做此实施。

## 实施后的通过标准与原生门槛

- 正式回归先证明旧实现对真实异域 ArrayBuffer 失败，修复后通过；覆盖五种格式、同域/异域 buffer/view、offset、空/短/错误magic、伪造及异常对象。诊断即使遇到抛错对象/输出异常也不能破坏失败关闭或已有业务错误。
- 实际队列至少覆盖连续3图中第2图的异域头、复制规范路径的异域复读，以及未知形态的失败后单项重试；成功首项保留、不重传，失败没有 transport，不上传原图、不删原输入。视频及封面复用该函数，须做相关回归。
- 执行与这次修改适配的现有上传/格式/门限/取消/清理回归及离线编译，独立新审查与测试据实际版本出结论。环境阻断如实列明，不用旧通过数替代本轮证据，不为裁决扩大无关大套。
- 原生复测前核对候选指纹；由用户操作，或取得仅限微信工具的明确书面授权后再操作。连续添加同一组至少3张、保存重进、必要时单项 retry，观察第2/3张与脱敏诊断。当前无桌面/微信控制授权。
- 离线通过时状态为“确定兼容缺陷已修，原生现场待验”。只有原生同流程成功才关闭用户故障；若失败，按阶段/真实数据形态继续调查，不能再声称是已证实的跨 realm 现场根因。即使原生通过，缺少故障时返回类型也应保留根因归属的不确定性。

回滚范围为本次归一化、诊断及对应新增回归/候选同步；出现合法二进制回归、错误数据放行、门限/MIME变化或诊断泄露/抛错时停止交付并恢复本次修改。不回滚历史上传改造或用户资料。当前修复范围已有任务授权，无新增用户确认门槛；电脑控制、生产、部署及 Git 写入不在本裁决授权内。
