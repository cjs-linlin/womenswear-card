# 阶段3直接联系卡片与收藏确认修复

2026-12-12。仅处理用户本轮两项：直接展示时的访客/预览联系卡，以及收藏清单的红心和取消确认。单Agent接续`chore/cloudbase-pg-foundation`，HEAD仍为`515cc3e`；保留此前未提交成果，不提交/合并/推送、不进入阶段4、不访问生产或发送真实消息。

## 根因与修改

- 预览接口此前直接返回内部发布快照，联系方式只有`locked:true`和脱敏摘要；前端在off模式仅改为`locked:false`，因此黑卡进入已解锁布局却没有真实字段。现在共同HTTP预览入口在off/direct/optional模式下读取已鉴权商家的v2联系方式，仅取name/phone/address/qrMediaId/wechatId五字段，经现有`publicProjection`形成完整公开联系投影。required仍返回锁定摘要；原始发布快照、SQL/RPC契约及既有已发名片不改。
- 前端预览读取增加旧API兼容：非required但仍收到锁定摘要时，通过本人会话GET v2联系方式，成功后才按完整态渲染，不再伪造解锁标志。`direct`只在前端配置边界归一为当前正式契约`off`。访客继续只访问冻结公开名片/联系/二维码接口，不查询商家私有接口。
- `contact-card`原有锁态清理和字段渲染保持；直接展示的联系人、电话、地址、二维码及电话/微信号操作由完整投影正常呈现。未填写微信号不以电话代替。切回required并重新预览/新发布后清除私有信息与二维码，恢复问卷解锁入口。
- 联系页收藏清单改用现有红色实心`heart-filled.svg`，与详情已收藏态一致。点击清单红心先显示自定义ui-modal：标题“取消收藏”、正文“确认将该款式移出收藏清单？”、按钮“取消 / 确认取消”；确认后才移除。取消/关闭保留收藏，重复点击不叠弹窗，名片/会话/版本替换或页面卸载后迟到确认不操作新上下文。详情页原有收藏切换保持。

## 实际验证

| 验证 | 当前结果与证据 |
| --- | --- |
| 最小失败复现 | 新增6项在修复前全部失败，分别覆盖两库预览、旧API兼容和收藏确认；另新增direct别名用例。[失败记录](../tests/evidence/v2-phase3-contact-fixes/before.log) |
| 联系专项 | **20/20通过**，含新增7项及既有v2联系卡单测；真实临时SQLite/PGlite HTTP与实际WCC树验证完整字段/二维码/操作、guest/preview、required隐藏及解锁入口、红心/取消/确认/过期上下文。[专项](../tests/evidence/v2-phase3-contact-fixes/contact-tests.log) |
| 联合回归 | **370/370通过**，0失败/取消/跳过；完整小程序加相关owner桥接、发布/联系契约回归，包含上述专项，不重复相加。[最终日志](../tests/evidence/v2-phase3-contact-fixes/regression.log) |
| 官方编译 | **WCC33/WCSC35/JS57/JSON31**，13页面、304引用与386动作分发绑定无缺失；服务端修改另经Node语法与HTTP测试。[编译/源码指纹](../tests/evidence/v2-phase3-contact-fixes/compile/checks.json) |
| 三宽界面 | **5场景×320/390/430，共15图**；直接展示/预览完整卡、required锁态、红心/取消确认与详情均通过，0异常/问题/源码漂移。人工查看预览完整黑卡与确认弹窗截图。[结果](../tests/evidence/v2-phase3-contact-fixes/visual/results.json)、[截图索引](../tests/evidence/v2-phase3-contact-fixes/visual/index.html) |
| 原验收服务 | 已隐藏窗口刷新原18983服务；合成登录只读POST预览返回off、locked:false，五字段在内存中逐项匹配本人资料，未输出个人字段值。[就绪核验](../tests/evidence/v2-phase3-contact-fixes/acceptance-readiness.json) |
| 数据/候选保护 | 31张业务表重启前后行数和SHA全部相同（认证/会话元数据另排除）；当前编译指纹和原候选源码逐字节一致，保留隔离API/AppID/原SQLite。[业务核验](../tests/evidence/v2-phase3-contact-fixes/acceptance-data.json) |

专项命令：`node --import ./tests/support/offline-network.mjs --test --test-reporter=spec tests/miniprogram/contact-direct.test.mjs tests/miniprogram/v2-contact.test.mjs`。

最终联合命令：`node --import ./tests/support/offline-network.mjs --test --test-reporter=spec --test-concurrency=2 tests/miniprogram/*.test.mjs tests/server/ui3-owner-bridge.test.mjs tests/server/card-config-snapshots.test.mjs tests/server/ui2-http.test.mjs`。

## 接续

原`.tmp/v2-phase3/acceptance`和18983隔离服务均已更新，直接编译原工程即可，不用重导或导数据。既有已发名片继续冻结，改变解锁模式不会偷偷改旧链接；测试在新发布required版本验证锁定，另断言旧off版本保持，正式同步仍走既有显式操作。

修改仅涉及`src/server/local-card-routes.mjs`、`pages/card/contact.js`、`pages/card/v2.js`、`pages/card/v2-contact.wxml`、`lib/ui-config.js`及新增`tests/miniprogram/contact-direct.test.mjs`和本轮文档/证据。组件没有放宽锁定隐私保护，不新增SQL迁移，不创建真实留言或通知。

六项自检：①两项授权范围；②直接/锁定信息边界；③取消确认、去重与上下文保护；④三宽黑卡/红心/自定义弹窗；⑤编译及370项；⑥原候选、服务和业务数据。WPF/STA不适用。网页截图是隔离WCC映射，原生微信最终表现仍待用户复测；未控制用户桌面、现有浏览器或微信工具，阶段4未启动。
