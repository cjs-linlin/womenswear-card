# 平台联系抽屉最小修复独立复审

2026-12-01；独立 reviewer `/root/review_large_read20`，未实施正式修改。

**通过，无未关闭 P0/P1/P2。可由主控形成新freeze并进入最终r1验证。** 本结论只覆盖本次两个正式文件；首轮真实full负结果继续保留，不宣称原timeout的具体交错已经被现场捕获，也不等于r1浏览器/full已通过。

## 精确改动与原字节

- `src/admin-web/platform-contact.js` 只在close处理器开头增加一行注释及 `if (dialog.open) return;`。5997字节，SHA256 `274a2b58b0d056d9ae52ec3ddc562de8ccb74072fe9654b4e12b33e8cd6138b7`。
- 独立删除这两条新增行后，源码SHA256精确恢复为首轮冻结的 `c54397485ec7de6bf232cde54ceab525c68f9973c626206cca87762fb767dd07`，其余字节无改动。
- 新增 `tests/admin-web/platform-contact-lifecycle.test.mjs`，3407字节，SHA256 `b3a3121d7eef97f599f98766d6440974a76e3cbb3aa7594c52d12474460ec398`；与此前已审的 `.tmp/step8cd1-20261201/platform-contact-lifecycle-reproduction.mjs` 全字节一致，三项断言未调整。
- 按首轮 `final20-independent-tests-source-before.json` 重新读取364个既存文件，只有该UI脚本一处变更；另逐项确认原4个浏览器UI测试及原headless helper共5份哈希未变。
- 对照基准为首轮363文件freeze SHA `33cab38e2a4fb5d8842a805e806aa61174c64cb4ebca4c57d50c121a4e603f3a`；此SHA不代表修改后候选。

## 行为与测试质量

guard仅在旧close事件到达、dialog已被重新打开时跳过清理，避免修改新generation/AbortController及新表单。真正当前closed时open=false，原abort、generation失效、私有表单清空和fields/save禁用完整保留；load主动取消旧请求、current(turn)校验及401处理均保持原字节。未发现放宽权限或采纳旧响应的路径。

三项测试直接执行served脚本，延迟派发close并控制读取Promise，分别覆盖：新读完成后到达旧close、新读仍在途时到达旧close、当前真正关闭仍取消signal并清空私有值。它们验证可观察状态及信号，没有只复述guard条件；同一测试此前在未修源码上确定2失败/1通过。

本角色已独立实际运行正式测试：

```text
node --import ./tests/support/offline-network.mjs --test --test-reporter=tap tests/admin-web/platform-contact-lifecycle.test.mjs
```

结果 **3/3通过、0失败/取消/skip，80.712ms**；原始日志 `final20-ui-fix-review.tap`，逐文件及日志哈希见 `final20-ui-fix-review.hashes.json`。主控的after.tap仅作交叉参考，没有代替此独立运行。

本次未打开浏览器、重跑full、访问云/私密文件/真实库或修改正式源、旧断言。纯Node VM不能替代实际dialog/点击/布局验收；r1应保留原4UI断言并针对新freeze验证，原首轮full失败记录不得覆盖。
