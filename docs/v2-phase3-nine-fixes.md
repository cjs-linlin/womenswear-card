# 阶段3九项问题闭环

## 2026-12-12 上传文件头 hex 最小补丁

- 用户明确只修阶段3最后的上传Bug，单Agent执行，不提交、不进入阶段4。接续`chore/cloudbase-pg-foundation`和既有未提交成果，L1局部修复；未操作微信工具或用户桌面。
- `src/miniprogram/lib/image-compress.js`的`actualFileFormat`现在固定以`encoding: 'hex'`读取前32字节，严格校验最多64个十六进制字符后复用JPG/PNG/WebP/MP4/MOV魔数判断。二进制兼容分支保留`ArrayBuffer.isView`和原生byteLength getter，尊重视图偏移与长度，不依赖本地`instanceof ArrayBuffer`。
- 已确认视频主体独立校验、直传，封面单独处理；图片处理结果≤300KiB保留实际格式，超限才有界转JPG，本轮没有修改压缩策略或视频分流。
- 两份测试`header-read.test.mjs`、`upload-format.test.mjs`覆盖hex大小写、五种格式、跨realm回调/ArrayBuffer/视图、连续三图与视频、失败后单项重试及300KiB/300KiB+1边界。新增hex回归在修复前11项失败，修复后连同`image-compress.test.mjs`共**109/109通过，0失败/取消/跳过**；JS语法检查通过。旧测试错误预期重试会再开裁切页，已依据`createMediaQueue.retry`复用已裁切文件的现有行为修正，并增加编码次数断言，未改变产品重试逻辑。
- 命令：`node --import ./tests/support/offline-network.mjs --test --test-reporter=spec tests/miniprogram/header-read.test.mjs tests/miniprogram/image-compress.test.mjs tests/miniprogram/upload-format.test.mjs`。最终日志：[hex-regression.log](../tests/evidence/v2-phase3-header-read/hex-regression.log)。沙箱最初阻断回环连接，获工具授权后以仅本机临时HTTP/SQLite重跑通过，没有生产请求。
- 原独立验收工程`.tmp/v2-phase3/acceptance/miniprogram/lib/image-compress.js`同步同一源码，配置/API/SQLite不变，直接编译原工程后复测第二张图片及视频。微信原生实测仍由用户完成，未宣称原生Bug已验收关闭；阶段4未启动。需要回退时仅撤销本节描述的hex补丁及配套测试，不回滚历史未提交成果。

日期：2026-12-11。范围以用户本轮九项为准，继续阶段3，不commit/push/merge、不进入阶段4，不访问生产/真实企微，不部署、不控制桌面或微信工具。沿用当前分支与原验收工程，保护已有改动与SQLite。

本轮本地开发、隔离测试与独立复审已通过，等待微信原生复测。最终小程序源码摘要为`ba58784369a89145d899615fe4e4d78230beaafb2431ef6b336e48e95cd16535`；编译、截图及原候选已核对为同一版本。最后补齐320px DAYOU完整抬头，22个窄屏场景均无裁切。

## 任务与最新契约

本轮按跨模块Bug修复/UI迭代L2执行：主控负责页面、独立媒体开发负责格式链路、独立审查与独立测试分别复核。已实际读取软件开发/UI技能和当前个人规范；旧`Skills/ui-design/preferences/preferences.md`缺失，使用UI技能指定的`01-规范与流程/01-个人规范.md`，未更改共享规范。

| 项 | 确认范围与实现 |
| --- | --- |
| 1 上传 | 取消前轮JPEG唯一限制。压缩/裁切后按JPEG/PNG/WebP真实魔数、MIME、后缀校准，≤300KiB允许；超限才Canvas有界转JPEG。视频主文件独立MP4/MOV魔数与16MiB检查、直传；封面单独生成/绑定。服务端与双库补必要MOV类型兼容，保留伪声明拒绝、配额、原图保护和清理规则 |
| 2 业务图标 | 图标框直接绑定受保护的chooseIcon、避免子图命中与手势混淆；按稳定ID回填；按需挂载四列picker并传入显式open，取消/卸载保护保留；按真实WCC节点触发到保存验证 |
| 3 问卷 | 标签胶囊带×、单行输入+添加；重复/空/长度/上限验证，完成才落稿、取消不改原选项。共享显示顺序为来访目的→称呼→contact→公司→留言→补充，自定义字段稳定尾排；contact继续必填且可见，不改旧发布字节/记录 |
| 4 筛选 | 抽屉顶部直接展开标签筛选与新增/改名/删除管理，状态平铺在下；复用已有接口，保留查询与其它过滤条件，管理保存时防误关/双层浮层 |
| 5 通知 | 未绑定只显示一次明确状态与绑定引导，隐藏已绑定才适用的暂停说明；已绑定只读提示有独立内边距；保留权限与发送防重 |
| 6 名片编辑 | 名称提示“请输入名片名称”并有字段底色/边框/焦点态；不限改为“点击设置”提示并带编辑图标；0/1组改为轻量左对齐静态组头，多组才显示Tab，不改选款ID与上限规则 |
| 7 首页 | 移除首屏搜索和品类“查看全部款式”；≤4项业务均分，5/6项三列且末行居中；工厂标题18px/简介11px，遮罩缩为底部55%渐变；收紧模块、轮播文案与按钮留白，保留对称双列和居中主卡 |
| 8 品牌行 | 删“必显”，只留锁；锁容器88×48rpx与其它行开关中心对齐，品牌仍不可关闭 |
| 9 单款菜单 | 专用menu变体：去灰框、细分隔线、居中文字、删除#DC2626；取消独立浅灰分隔条；不改其它通用sheet样式与危险确认流程 |

这是用户明确授权的本轮修正：新首页密度/工厂字号优先于上轮Pen尺寸，新图片实际格式支持优先于前轮JPEG唯一实现。其余主题、系统Sans、品牌限定Serif、view交互/仅share保留button、唯一黑主按钮等继续保留。

## 根因与验证边界

- 上传的确定问题：旧`jpegHeader`对所有压缩结果硬性要求JPEG，PNG/WebP也被拒；视频封面复用该路径。MOV的`ftyp qt`被服务端一概当作MP4，明确`video/quicktime`会触发415，PG及Blob类型白名单也缺对应允许值。本轮沿真实字节及存取链路修复。
- 图标在本地原版本静态注册及完整WCC调用链能够连通，未抓取用户微信运行时事件，不能伪称已复现其原生断点。本轮收敛为直接图标事件、按需挂载与显式open，并增加“真实节点点击→组件属性→确认→父页回填→实际保存控制器”回归；原生表现仍需用户复测。
- 原问卷顺序沿数据库旧数组，客户称呼插入而公司追加，contact仍在尾部。现在只对读取/编辑投影排序，服务器历史快照和旧提交记录保持。

## 验证与交付

| 验证 | 最终结果 | 证据 |
| --- | --- | --- |
| 全量小程序回归 | **231/231**，0失败/取消/跳过；主控与独立审查均实际执行 | [主控日志](../tests/evidence/v2-phase3-nine-fixes/mini-regression.log)、[独立复跑](../tests/evidence/v2-phase3-nine-fixes/review/mini-regression-final.log) |
| 上传专项 | **38/38**；真实JPEG/PNG/WebP字节、MIME与后缀、MP4/MOV、封面、伪声明拒绝、取消/清理 | [日志](../tests/evidence/v2-phase3-nine-fixes/upload-unit.log) |
| 真实页面连续上传/保存 | native与JSON **2/2**；连续JPEG/PNG/JPEG及1个MP4，经实际Page队列/版本刷新，hero/factory各一次CAS保存，SQLite GET读回 | [最终复验](../tests/evidence/v2-phase3-nine-fixes/upload-page-cas.log) |
| 相关SQLite/PGlite回归 | **33/33**；含MP4/MOV native/JSON与新增迁移重复执行、函数签名/OID/ACL/业务数据不变 | [日志](../tests/evidence/v2-phase3-nine-fixes/upload-dual-regression.log) |
| 官方编译与引用 | **WCC 33、WCSC 35、JS 57、JSON 31**；13页、304引用、112本地字面资源、388分发绑定通过 | [编译记录](../tests/evidence/v2-phase3-nine-fixes/compile/checks.json) |
| 新行为回归 | **10/10**；真实WCC图标到保存、实际初始化/数字形式ID、标签草稿与跨账号、问卷顺序、筛选CRUD与菜单 | [独立测试](v2-phase3-nine-fixes-test.md) |
| 隔离视觉 | **55场景×4宽+12首页滚动+4图标底部=236图**，0脚本异常/几何问题/源码漂移 | [映射结果](../tests/evidence/v2-phase3-nine-fixes/visual/results.json)、[截图索引](../tests/evidence/v2-phase3-nine-fixes/visual/index.html) |
| 原验收数据保护 | 自有18983服务重启后，32张业务表的行数和SHA均一致（排除登录会话/身份元数据） | [核验](../tests/evidence/v2-phase3-nine-fixes/acceptance-data.json) |

上述测试有重叠，不把数量相加。[独立复审](v2-phase3-nine-fixes-review.md)与[本轮文件清单](v2-phase3-nine-fixes-files.md)分别记录核对与改动范围，前轮证据不覆盖。

原候选`.tmp/v2-phase3/acceptance`已经原路径更新；18983自有本地隔离服务已加载新代码，SQLite未重建。正式源码AppID/API和生产设置未改。当前已导入的微信工程直接点击「编译」即可，无需重新导入、导数据或填写开通码。

## 本地与原生边界

- PGlite的MOV测试显式为本地虚拟桶追加`video/quicktime`允许值。本轮未读取或修改真实云桶；将来部署MOV能力仍需另行授权配置该桶MIME，不能将本地双库通过解释为现有生产桶开箱支持MOV。
- 视频优先绑定选择器给出的缩略图，平台支持时可独立解码首帧；没有缩略图/解码API的低版本仍允许合规视频直传，不保证每个旧运行时都生成封面。主体不经过图片压缩/裁切。
- 为保留既定“不回退传原图”约束，平台未生成新压缩文件时继续提示重选，不上传未经处理的原图；没有用取消压缩或放松300KiB/16MiB门禁通过测试。

请在原工程复测：连续选3张JPG/PNG并保存后重进，工厂切为视频并查看封面；08-B点击任一图标框、选择后保存/重进；问卷标签新增/删除/取消与contact第三位；筛选顶部标签直接改名/新增/删除及状态组合；通知未绑定与只读、名片不限设置/单组、首页3与5项分布、品牌锁及更多菜单。

本轮截图只属于官方WCC/WXSS网页映射和合成资料隔离检查，不代表微信原生相册/Canvas/视频解码已实测。
