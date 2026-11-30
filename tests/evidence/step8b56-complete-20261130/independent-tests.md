# 8B-5/B-6 独立离线全量测试

- 角色：独立测试；未参与业务实现、SQL实现或代码审查。基线`6a15b75e4b1addef2068937f64b812496d99fc04`，分支`chore/cloudbase-pg-foundation`。
- 最终第三轮：**364项，363通过、0失败、1原有Windows文件符号链接权限跳过**；205017.7976ms，53文件。原301项为300通过/0失败/1原skip；本轮新增63项全部通过。
- Node v24.19.0 / PowerShell 7.6.9 / Microsoft Windows NT 10.0.26300.0 / PGlite0.5.17。命令为`node --import ./tests/support/offline-network.mjs --test --test-concurrency=1`加全部`rg --files tests -g '*.test.mjs'`结果及spec/JUnit双报告选项；精确命令和逐文件结果在JSON。

## 独立执行记录

| 轮次 | 结果 | 说明 |
| --- | --- | --- |
| run1 | 362项，360通过/1失败/1原skip | 新sender关闭测试业务断言通过，但after-hook重复关闭PGlite失败；原301项均保持。 |
| run2 | 362项，361通过/0失败/1原skip | 仅新harness.close缓存同Promise后完整重跑；无断言修改。 |
| run3 | 364项，363通过/0失败/1原skip | 发布未知结果重放修正及2项新增测试冻结后，再次完整重跑。 |

## 保留与边界

171个候选源码/测试文件在每轮运行前后SHA均无漂移；58个原测试/旧迁移/身份与错误/拒启契约文件均与开工基线原字节一致。原46个测试文件未修改，断言未放宽；另独立提取5个本地业务模块中111个database.prepare/exec的SQL字面量，与HEAD按原顺序逐字相等。已生成的旧统一联系JSON和`admin-contact-filled-1440.png`均先保存本轮副本，再按明确授权恢复原SHA；未恢复其他旧证据。

全量覆盖SQLite、小程序、管理后台新建无头浏览器、实际PGlite迁移与RPC/适配器/HTTP链。新增测试核验63方法+3生产策略拒绝、三档问卷、旧分享冻结、`v2:`指纹、原最大合法资料容量/20000选择、原子留言通知、通知限流/重放/fence及关闭排空。7条媒体字节链使用显式内存Blob夹具，返回真实Buffer，未访问真实私有桶。

Node预加载器的非回环连接拒绝probe为`OFFLINE_NETWORK_BLOCKED`。测试只使用新临时SQLite、内存PGlite和新建无头浏览器配置；未读项目私有凭据、未云写、未触及真实SQLite、既有服务、桌面/浏览器/微信会话或真实通知发送。SHARED网关、多连接云并发、实际云表清场等由主控另附证据，不能用本结果代替。PG正式入口按用户确认继续关闭至8C。

证据：`independent-tests.json`、`independent-tests.log`、`independent-source-manifest.json`；三轮原始spec/JUnit、SHA快照与生成UI副本位于`.tmp/step8b56-complete-20261130/independent/run1..run3/`。
