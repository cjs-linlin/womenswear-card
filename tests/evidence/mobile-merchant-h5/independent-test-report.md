# 手机商家 H5 独立操作测试

2026-12-12，独立测试 B。此前只参与只读分析，没有实施正式代码；本阶段未修改任何正式源码。按测试角色、测试规则和最终 decision 契约独立执行，不以开发报告代替运行结果。

**结论：本轮 13 组独立验收路径全部通过，另独立复跑后端专项 13/13 通过、0 跳过；8 张截图已逐张打开检查。没有发现阻断交付的实际产品失败。** 两个“13”分别是多断言验收组与现有 Node 专项测试，不能误记为 26 条等粒度的用例。

## 版本、环境及边界

- 工作目录 `D:\AI-Workspace\Projects\服装平台`，分支 `feat/mobile-merchant-h5`，Git 基线 `b69ae3d87cb34ec2905b443b68e35ffc47c6dca0` 及其当前未提交的手机 H5 实现。
- Windows，Node `24.19.0`，Chrome `158.0.8127.108`。真实浏览器为现有项目 helper 创建的全新隐藏 headless profile，390×844 CSS px，使用真实 DOM、文件 input、Canvas 压缩、XHR、HTTP 和 Service Worker。没有连接用户现有浏览器、桌面、Ego Space 或 CUA。
- 每次运行由测试脚本启动自己的 `port:0` loopback 服务、独立业务 SQLite 与独立管理员会话库，通过实际总控 API 新建“独立验收商家甲/乙”及凭据；不读取或修改 18985 的种子/账号、不占用或重启该服务。
- 预加载 `tests/support/offline-network.mjs` 阻止一切非 loopback Node TCP；浏览器 Fetch 拦截器也只允许该次服务 origin。实际外部请求尝试 0、浏览器异常 0、console error 0。
- 测试完成关闭本次服务及浏览器并删除本次明确路径的 SQLite 文件；最终证据目录仅保留8张截图。初次脚本失败输出/旧runtime与临时输入图片已移至 `.tmp/mobile-merchant-h5/`，不纳提交。没有生产、云、真实库或真实通知请求。未修改小程序和 mini-formal。本角色没有重复受保护目录哈希检查，最终哈希由主调度集成检查负责。

受测关键文件 SHA-256：

| 文件 | SHA-256 |
| --- | --- |
| `src/mobile-web/app.js` | `9DA4C3272305C194CD2350D8DF1DAD2CEA13D8C774EB95E81A7EDB0210C7A453` |
| `src/mobile-web/sw.js` | `491607E503360F29D7D0C1D535551501CCA4954221BC03F4BC592B295C7B129C` |
| `src/server/local-mobile-merchant.mjs` | `AB17C69A66C9F88D22628A6ED6903865A4FC83E5682B54BFBC93A0AAD5C58D57` |
| `src/server/mobile-merchant-routes.mjs` | `FD825659ED40CD073B44E8F50E10FAF6C022CCCF3F63387B66331CE6858409EB` |

## 实际路径和结果

| 验收条件 | 实际步骤与输入 | 实际核对 | 结果 |
| --- | --- | --- | --- |
| 独立账号与会话 | 总控实际 API 登录、新建两商家、设置手机凭据，再登录商家 | 独立 Cookie 为 HttpOnly/Strict/限定 Path，JSON 无 Token，服务端绝对时长恰好 30 天 | 通过 |
| 角色/租户反例 | 手机 Cookie 换总控 Cookie 名、总控 Cookie 访问手机；重复同名 Cookie、缺 Origin、same-site、body/query 租户注入；跨商家产品读/改/删及图片 GET/HEAD、引用外国分类/图片 | 逐请求断言 400/401/403/404；未授权 cards/notifications/questionnaire 404；图片 no-store | 通过 |
| 主营业务 UI | 手机登录→首页→主营业务→新增条目→输入名称→图标弹窗选择 truck→保存 | 真实 HTTP 重新读取 icon 与名称 | 通过 |
| 生产品类 UI | 新增条目、输入说明、真实 input 选 PNG、等待压缩上传完成→保存 | 回读标题/说明/mediaId/所属 assets；SQLite 内一个图片引用 | 通过 |
| 工厂实力 UI | 填标题/简介、打开开关、真实 input 选图→保存 | 回读 enabled=true、标题和一个图片；SQLite 相同 | 通过 |
| 合作须知 UI | 打开开关、新增条目、填写多行说明→保存 | 回读完整内容；此前关闭的 hero 保持 false | 通过 |
| 409 保留及核对 | 在手机业务编辑器填写草稿；另一个 HTTP 写入更新同模块；手机保存得到409 | 原草稿输入仍在，服务端保留并发最新内容；核对弹窗实际显示最新内容；点继续编辑不产生新 PUT；再次核对并明确确认后才保存草稿 | 通过 |
| 款式编辑 UI | 列表→编辑→改名称/简介→将第二张设为首图→保存 | 回读产品变化及 featured 首图同步，真实图片 ID 顺序正确 | 通过 |
| 款式删除 UI | 删除→取消→再删除→确认 | 取消不变；确认后产品接口404、DB为 soft delete、主打关系与首页项消失、原媒体仍可读 | 通过 |
| PWA 实际离线 | 等 SW 控制并核对 manifest；关闭网络后重新导航 `/m/` | 公共壳可用、离线横条和登录失败提示；私有 API fetch 网络失败、无旧私有正文；46项公共缓存中无 `/api/`；localStorage/sessionStorage 为空；联网后会话恢复 | 通过 |
| 实际 SQLite | 同次运行直接 DatabaseSync 只读查询业务行/JSON/关联/凭据/会话 | 四类模块持久化正确、hero=false、软删真实、关联为0、只存密码 verifier/Token digest、乙产品未变 | 通过 |
| 停用/到期不可复活 | 总控停用→启用；设置未来到期点、时钟越界但不访问过期接口→续期 | 两种情况下旧 Token 均401、另一商家会话仍可用 | 通过 |
| 30天边界 | 使用独立服务可控时钟，登录后移到 expiry−1ms 和 expiry | 前一毫秒200、绝对到期瞬间401，未滑动延长 | 通过 |

本轮专项回归还实际覆盖：HTTP body 悬挂期间撤销阻止最终提交、未知号码限流恢复、PG/部分 provider 请求体读取前失败关闭、KDF epoch重验与并发释放、主打容量/注入故障全事务回滚、共享路径编辑同步、已发布完整快照/联系方式版本/分享行/媒体字节与重启保持。

## 截图与视觉检查

已逐张打开以下8张实际运行截图，确认390宽下单列排版、输入与操作可读，图文块未横向挤压；确认弹窗位于视口中央且遮罩与层级清楚，草稿仍可读；删除危险按钮为浅红态，离线仅显示公共登录壳及必要错误。没有将本轮390宽结果扩大为320/430独立复测。

- [主营业务](independent-test-runtime-qZzlrA/independent-test-business-390.png)
- [生产品类和真实图片](independent-test-runtime-qZzlrA/independent-test-categories-390.png)
- [工厂图片](independent-test-runtime-qZzlrA/independent-test-factory-390.png)
- [合作须知](independent-test-runtime-qZzlrA/independent-test-cooperation-390.png)
- [409保留草稿](independent-test-runtime-qZzlrA/independent-test-conflict-draft-390.png)
- [最新资料核对弹窗](independent-test-runtime-qZzlrA/independent-test-conflict-review-390.png)
- [删除确认](independent-test-runtime-qZzlrA/independent-test-delete-confirm-390.png)
- [实际断网重载](independent-test-runtime-qZzlrA/independent-test-offline-public-shell-390.png)

六项简短自检：①独立授权与隔离边界遵守；②单列布局、控件对齐已看图；③居中浮层/遮罩/底部操作层级已看图；④当前视图单实心焦点、危险态已看图；⑤输入/上传/409/离线反馈实际执行；⑥真机触控、相机授权与安装不适用本地无头验证，列为未执行。

## 可重跑证据及初次脚本失败

- [独立脚本](independent-test-e2e.mjs)，运行：`node --import ./tests/support/offline-network.mjs tests/evidence/mobile-merchant-h5/independent-test-e2e.mjs`。
- [实际结构化结果](independent-test-results.json)：13组全部通过、8张最终截图、actualDB核对、46项公共壳缓存。
- [专项回归日志](independent-test-regression.txt)，运行：`node --import ./tests/support/offline-network.mjs --test tests/server/mobile-merchant-storage.test.mjs tests/server/mobile-merchant-http.test.mjs`。13/13通过，0失败/0跳过。
- 初次验收在已通过6组后，测试脚本中传给 `page.evaluate` 的字符串引号产生 SyntaxError，属于测试夹具错误。实际页面已成功出现409草稿状态，不是应用错误。已改为函数形式取 DOM 值并从新服务、新库、新profile完整重跑，上表与最终截图均来自修正后运行；初次原始输出保留于 `.tmp/mobile-merchant-h5/independent-test-attempt1-harness.json`，旧截图与输入在同目录的 `independent-test-runtime-dAucTC`，未改产品源码。
- Ego guide 已读，文档缓存按主调度要求移动到 `.tmp/mobile-merchant-h5/independent-test-ego-guide.txt`，不作为交付证据提交。本任务明确允许 fresh hidden headless 例外，未连接用户现有浏览器。

## 明确缺口

真机相机权限/HEIC及设备照片格式、iOS/微信内浏览器、真实 PWA 安装、生产 PG 手机适配/部署未执行。没有把静态 camera 属性或 Chrome 文件选择冒充真机拍照/安装。本轮重跑没有模拟新增上传503/节流进度/多尺寸布局，因为主调度已另有实际7组/15图/12布局证据；其数字未计入本报告独立通过数。最终受保护目录哈希与本地提交白名单仍需主调度集成核对。
