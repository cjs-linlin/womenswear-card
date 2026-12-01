# GC持久检查点回绕独立诊断

**确认P2：恢复非空检查点后，sweep只扫描其后的尾部，抵达EOF虽持久重置为起点，却在同一次调用中直接返回，漏掉本次仍有回收预算的前部孤儿。原测试断言应保留；不应改为调用两次或重试后通过。**

审查角色未改开发源码、旧测试或SQL；本次只读271候选与测试，写入本报告及小型离线probe。此前9/10增量审查的单次随机用例未命中该键序；本次确定顺序反例补足了检查点回绕边界。

## 实际定位

- `src/server/storage/cloudbase-pg/production-media-adapter.mjs:232-236` 从持久 `scan.cursor` 开始列举，并跳过 `objectKey <= scan.afterKey`，恢复尾部的行为正确。
- 删除耗尽预算时 `:260-261` 已保存当前page/afterKey后退出，因此下次调用确实可能持有中途检查点。
- `:265-267` 到达最后一页后CAS写入 `{cursor:null,afterKey:null}`，随即 `if(page.done) break`；`:270` 直接返回，未在remaining>0时扫描检查点之前的前部。换新runtime/进程不会解决这个同次调用缺口。
- 原测试 `tests/server/cloudbase-pg-media-runtime.test.mjs:331-348` 的first/second orphan是随机UUID。第二key小于旧afterKey时，`:236` 跳过它；本次仅完成尾部并回绕，返回0。第二key更大时能碰到并删除，故是键序条件引发的真实间歇失败，不是需放宽的测试不确定性。

## 独立确定性复现

`review-gc-wrap-probe.mjs` 使用真实离线PG、实际生产client/BlobStore/media adapter与模拟Storage HTTP（无MemoryBlob、无云），保存结果于同名JSON：

1. 105个正常retained媒体，另放高排序 `zzzz-first-orphan`；第一次limit=1得到 `{claimed:1,deleted:1}`，正常对象未下载。
2. 持久检查点为cursor=`fixture:100`、afterKey=该高key、version=107。
3. 加入较低排序 `aaaa-second-orphan`，关闭并重建真实生产runtime；再次limit=1却得到 `{claimed:0,deleted:0}`，第二孤儿仍在。
4. 第二次调用已把checkpoint写成cursor/afterKey均null、version=108。第三次才删除第二孤儿，得到 `{claimed:1,deleted:1}`。
5. 三次过程正常对象完整GET数量始终0。该反例也覆盖非null页cursor；原测试的null cursor + 非null afterKey同样适用。

探针首轮自建merchant漏填非空profile而触发23502，已仅修正临时probe为合法profile后完整重跑；这是探针初始化错误，未作为产品问题。

## 最小修复建议

- 在本次调用开始Storage扫描前固定记录 `startedFromCheckpoint = scan.cursor !== null || scan.afterKey !== null`，另设本调用的 `wrapped=false`。不能依据已在循环中更新的scan来判断是否最初为恢复状态。
- 原尾部扫描到`page.done`时，**先await原有CAS checkpoint重置并确认updated=true**；如果本次最初为非空检查点、remaining>0且尚未wrapped，则在同一次sweep将pageCursor置null，执行最多一次从起点开始的附加扫描。附加扫描到EOF后无条件结束，禁止无限回绕。
- 起点开始的调用无需额外回绕；remaining归0继续保留已保存的中途检查点退出。opaque Storage cursor不可自行解码/按字符串比较成删除授权。
- 外层wrap沿用同一60s deadline、AbortController、claimed/deleted/remaining和processedStages集合；不得重置期限/预算、重复统计同一stage，或让keep/pending扣实际claim预算。
- 回绕仍只读metadata，先service-only inspect，只有untracked对象才完整GET hash；每次DELETE仍必须先取得原有durable claim/fence，gc_finish仍核实实际不存在。无须修改DDL、RPC签名、RLS、引用保护或ready策略。

## CAS和未知结果要求

- 重置/中途checkpoint返回updated=false时立即终止当前轮，不可强行覆盖其他worker进度，也不可隐式重试至成功。
- checkpoint响应丢失/超时即停止本次调用，不应在不知CAS结果时继续wrapped扫描。下一次sweep从PG权威状态重新读取：若上次重置已提交，则从起点开始；若未提交，则再次恢复尾部并按同一有界规则回绕。
- 不在catch中把checkpoint失败当作EOF，不用本地内存游标掩盖未知PG结果。存储游标循环/顺序错误、授权失败继续按原协议失败。

## 复审条件

- 原331行测试及其单次restart断言原样保留；补确定性的secondKey<oldAfterKey场景，并覆盖cursor非null、cursor为null但afterKey非null。
- 同次调用仍需只在预算内删除；105正常对象（含16MiB代表对象）完整GET=0、孤儿GET受控；达到预算后停在精确检查点。
- 覆盖回绕重置CAS响应丢失与updated=false：本次不继续删除，下次按持久状态恢复；空桶/全保留对象不无限回绕，deadline不重置。
- 修复将使当前271冻结不再适用；主控实现最小改动后提供新hash，再做该局部独立复审。此报告不将本轮新的真实P2写成已关闭。

最大容量另线的57014/约8s上游限制仍未解决，本次不改动/判定未冻结的P第11迁移调查，也不把本地延长timeout当作容量解决。
