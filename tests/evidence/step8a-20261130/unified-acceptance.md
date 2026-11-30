# 管理员认证与开通联系方式联合验收

日期：2026-11-30。角色：L3独立测试；未参与两项功能实施。项目：`D:\AI-Workspace\Projects\服装平台`，当前未提交候选。

## after-peer-completed 证据

- 主控转交的实际 `wait_threads` 结果：聊天“新增管理员开通联系方式配置”已 `turnCompleted`，线程 `idle`；turnId `01a22b2f-dd81-7cc1-8a57-7606070ee6ef`，completedAt `1796022400`，即北京时间2026-11-30 15:06:40（UTC 07:06:40）。
- 收到上述完成通知后，本角色正式执行 `node --test tests/admin-web/admin-contact-auth-browser.test.mjs`。本次独立日志 `unified-contact-auth.log` 的创建/结束时间为UTC 07:07:38 / 07:07:56，晚于另一聊天完成时间。
- 用例此前仅做语法检查。本报告只使用本次正式执行的日志与结果；结果文件原有创建时间不作为本次执行起点。此次独立结果及截图另存为 `unified-independent-results.json` 与 `unified-independent-*.png`，避免后续回归覆盖。

## 实际结果：通过

1个联合浏览器用例通过，8项检查通过，0失败、0跳过；运行约18.1秒。使用新建临时SQLite、随机回环端口、合成管理员、新无头Chrome临时profile、服务端fake clock，外发通道全部替换为禁止发送的测试函数。真实Cookie、真实HTTP响应与真实页面DOM操作；没有替换fetch返回值。

| 联合验收条件 | 实际操作与结果 | 结论 |
| --- | --- | --- |
| 未登录保护 | 联系方式导航随管理导航隐藏；账号与联系方式管理GET均401 | 通过 |
| 同一会话保存 | 实际登录200；抽屉填写合成微信号、电话、说明并保留临时库预置合成图片；PUT200，匿名投影读回完全一致 | 通过 |
| 过期事件桥接 | 抽屉打开并修改草稿，服务端时钟推进至绝对到期后点击保存；真实PUT401，`admin-session-expired`观察到1次 | 通过 |
| 完整清理 | 抽屉关闭、四个表单输入清空、图片预览隐藏且src移除；主列表清空，管理导航隐藏并回登录页 | 通过 |
| 防重放及资料保持 | 重新登录后，联系方式PUT总数仍为2（一次成功、一次401）；抽屉与公开投影保持上次已保存值，过期草稿没有覆盖 | 通过 |
| 退出后撤销 | 实际退出204；重放同一旧Cookie时账号、联系方式、联系方式私有图片接口均401 | 通过 |
| 公开投影仍只读 | 无登录GET投影200且只含wechatId/phone/note/qrUrl；图片200且字节与合成夹具一致；匿名PUT公开路径被拒绝，随后投影未变化 | 通过 |
| 运行与版本稳定 | 浏览器异常0、外部通道调用0；所列8份源码运行前后SHA-256完全一致 | 通过 |

## 截图与视觉检查

本角色已通过图像工具实际查看三张本次运行截图：

- `unified-independent-contact-filled-1440.png`：右侧抽屉完整，输入与底部保存/取消按钮无遮挡。
- `unified-independent-contact-filled-390.png`：抽屉宽390、视口宽390，字段与操作按钮可见，无横向溢出。
- `unified-independent-contact-expired-390.png`：抽屉关闭，登录表单清空，显示“登录已过期，请重新登录。”。

图片夹具是新临时库内的1×1合成图片，仅证明图片绑定、读取及授权边界；本次不重复另一用例的上传/替换/清空链路，也不代表真实二维码扫码验证。

## 本次受测源码SHA-256

完整记录同时保存在 `unified-independent-results.json` 的sourceHashes中。

| 文件 | SHA-256 |
| --- | --- |
| src/admin-web/app.js | `9f675bc609d745ce476a2d31b27b34b5f5170ebe27c4bc52a0ee595422d941dd` |
| src/admin-web/index.html | `03383ee70af3a6b052e6655092679079204b754f11c2dc1ae2bff2c310a76049` |
| src/admin-web/styles.css | `40103b8ed59c0b11a16c14d8c1c49cbef1c2ff218a409675505786a21f56224a` |
| src/admin-web/platform-contact.js | `c54397485ec7de6bf232cde54ceab525c68f9973c626206cca87762fb767dd07` |
| src/server/local-admin-auth.mjs | `a0286fc2a298d46381e516a965be97e04baaf10a060d85214cdf853e86146688` |
| src/server/local-server.mjs | `9b96c44bf6185cb474cafc16fb49da24357f4b8a8d6976e76753f80c98940cfc` |
| src/server/local-platform-contact.mjs | `a3e82cd98978b86c7cd3a27b307be679f0c298d9bd82ed4adaee94e4aa498a82` |
| src/server/local-platform-contact-routes.mjs | `505553b1444b2009aa4933b191f7a8bc6fbfe4a29b9968834b156b6a79b2bb3f` |

## 边界与交接

本次没有修改src或既有测试，仅新增联合用例和本目录证据。没有访问真实数据库、现有服务、原浏览器、微信或云，没有真实发送或部署。测试服务与临时浏览器已正常关闭，临时库和profile已由夹具清理。

本次只补验两项功能的真实会话联动，不重复先前API/存储/认证浏览器检查，也不代替主控正在执行的最终全量回归。当前为隔离HTTP环境；真实HTTPS/TLS、原生小程序、真机与真实扫码未在本次验证。
