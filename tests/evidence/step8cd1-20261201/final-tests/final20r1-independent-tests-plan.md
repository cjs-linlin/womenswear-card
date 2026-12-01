# 第20版r1独立最终复验准备

当前只准备，等待主控新runtime-freeze SHA与明确START；不使用首轮SHA启动r1。首轮`final20-independent-tests-*`的before/full TAP/退出码/perimeter全保留；首轮24 PNG和4 JSON另复制到`candidate20-first-ui/`，视觉检查不覆盖其原UI流程失败。

## 完整full检查

主控已指示r1完整full采用文件级`--test-concurrency=2`；其余production七项与GC保持1。原全部模块与新增生命周期3case模块都通过rg完整枚举，不排除、不增skip、不改断言。预计模块数只用于检查配置，最终数目以冻结文件及实际TAP为准。浏览器仍恰原4个新profile/PID，原额外独立生产第8项不执行。内存不足时报实际失败，不调低数据上限、不跳过测试。

原UI helper/原53测试与7历史SQL不改；新候选由主控实施单文件UI生命周期修复与新3个纯Node case，tester不参与源码修改。

## 生产HTTP与GC检查

`final20r1-independent-production-http.test.mjs`从原final19八项文件精确截断前7项，仅替换临时产物前缀。已复核归一化后字节完全相同，新七项SHA为`fd00b9ab2c3d96789eb3bcfffba86e1edb7abaa45577578c1389ce8f3968e342`。没有新增skip或browser调用，只有惰性import。

复用固定1～19 SQL pin，final20 SQL取主控新manifest SHA承诺的原字节。GC保留原随机fixture与断言，5次各存TAP，不覆盖首轮UI失败或历史447/445/1fail/1skip。

## 待执行顺序

以下命令只在主控发新SHA和开始后执行，所有输出新建不覆盖：

```powershell
node .tmp/step8cd1-20261201/final20r1-independent-tests-run.mjs before NEW_FINAL_FREEZE_SHA --controller-start-final20r1
node .tmp/step8cd1-20261201/final20r1-independent-tests-run.mjs full NEW_FINAL_FREEZE_SHA --controller-start-final20r1 --original-four-ui-authorized
node .tmp/step8cd1-20261201/final20r1-independent-tests-run.mjs production NEW_FINAL_FREEZE_SHA --controller-start-final20r1
node .tmp/step8cd1-20261201/final20r1-independent-tests-run.mjs gc NEW_FINAL_FREEZE_SHA --controller-start-final20r1
node .tmp/step8cd1-20261201/final20r1-independent-tests-run.mjs after NEW_FINAL_FREEZE_SHA --controller-start-final20r1
node .tmp/step8cd1-20261201/final20r1-independent-tests-summarize.mjs
```

before/after同时核对完整冻结源码、20 SQL、全部final20r1临时harness `.mjs` SHA。实际重写的历史PNG/JSON只报告主控恢复；先保留本轮复制证据，tester不恢复旧件。不访问.private/真实库/云/现有服务/微信，不安装或运行容器，不新增架构工作。核心云验收/清场复用主控结果，极限大内容读取仍是部署前门禁。

r1版before额外记录原4UI声明全部24 PNG与4 JSON的实际运行前SHA，after逐项列变化，补齐首轮只记录已知2项的观测范围。它们只属生成证据，不冒称frozen源码或较早Git基线就是本次before。
