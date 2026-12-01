# GC 单次回绕修复独立复审

结论：本次三文件局部复审通过，原“重启后低排序孤儿必须再调用一次才能回收”的 P2 已关闭；未发现本增量需要阻断的 P1/P2。结论只覆盖下列冻结版本，不代表最大合法容量或真云最终验收已通过。原九迁移审查、十迁移容量增量审查和 GC 初轮诊断均保留。

## 范围与冻结证据

依据 `gc-wrap-freeze.json`，开始阅读与独立运行 probe 后均核对三文件 SHA256：

| 文件 | SHA256 |
| --- | --- |
| `src/server/storage/cloudbase-pg/production-media-adapter.mjs` | `f68c0a5d0194c299b42c8e6680f32a7da7ad2d4effb30d2f17cc9dff43dd051a` |
| `tests/server/cloudbase-pg-media-runtime.test.mjs` | `2ef99b0710b082a00cc01c4a6f550e9fa0fc33d83ba3e90483974286beff87e5` |
| `tests/cloud/cloudbase-pg-private-runtime.mjs` | `252b3285cdae90869bef4ccd7611db14cb07f8f6ba8fb9dee5d8f6d967c2433b` |

独立证据为 `review-gc-wrap-fixed-probe.mjs`、`review-gc-wrap-fixed-probe.json`、`review-gc-wrap-fixed-media.tap` 和 `review-gc-wrap-fixed-manifest.json`。仅写本临时审查目录，未改正式源码、测试、SQL或旧断言；未调用 Git、云、真实 SQLite、既有服务、桌面或微信，未读取 `.private` 及本轮容量 A/B 分析报告。

## 源码与预算检查

`production-media-adapter.mjs:232–280` 从首次持久检查点判定 `mayWrap`，只有初始 cursor 或 afterKey 非空才允许一次回绕；到 EOF 完成 `checkpoint` 后才进入 origin round，且立即清除 `mayWrap`。`blob-store.mjs:161` 保证终页 cursor 为 null，因此第二轮从源头开始。原随机测试 `cloudbase-pg-media-runtime.test.mjs:331–349` 的“重启后第二次立即 claimed=1/deleted=1”断言保留，没有改为多次重试。

60 秒 deadline、AbortController、`maintenance`、`remaining`、claimed/deleted 计数及 `processedStages` 均位于外层循环之外，回绕不会刷新预算或清空同次去重状态（源码 196–208、231、237）。逐对象路径仍先 `media_inspect`，只有 untracked 才完整 GET/hash，再经过既有 claim/fence/remove 流程；retained 不 GET，不扩大删除权限（244–266）。

所有扫描进度继续使用原服务端 CAS。源码 224–228 只有收到 `updated:true` 才更新本地 scan；CAS 输方、重置已提交但响应丢失均抛出错误，无法执行后续回绕。源码 271 的 await 位于启动 origin round 之前，没有吞错继续或隐式重试。这次修复没有增加 DDL 或改变旧迁移。

## 独立实际验证

独立运行 `node --test --test-timeout=90000 --test-reporter=tap tests/server/cloudbase-pg-media-runtime.test.mjs`：18/18 通过，0 fail/skip/cancel，耗时 18,798.9604 ms。包含原随机回收测试、新增两种游标、新增响应丢失和并发 CAS、原 provider 分页/断点恢复及权限围栏等测试。

另外自行编写四场景 probe，通过正式 production factory、PGlite 中实际迁移/RPC/service_role，以及模拟 Storage HTTP 驱动正式 BlobStore，未使用 MemoryBlobStore，也未连接真实云：

| 场景 | 实际结果 |
| --- | --- |
| 0 retained，cursor=null、afterKey=高 key；插入低 key，关闭并重建服务 | 第二次维护即 `{claimed:1,deleted:1}`；低 key GET=1、DELETE=1 |
| 105 retained，cursor=`fixture:100`、afterKey=高 key；插入低 key并重建服务 | 第二次维护即 1/1；无第三次 retry；105 retained 全部保留，正常对象 GET=0 |
| 105 retained，EOF 重置在 PG 已提交，随后模拟响应丢失 | 当次报 `storage_backend_unavailable`/503；低 key GET=0、DELETE=0且对象仍在；重建服务后新调用回收 1/1 |
| 105 retained，另一个相同 CAS 请求先赢，原请求返回 updated=false | 赢家真实收到 updated=true；原维护报 503；低 key GET=0、DELETE=0且仍在；新调用读取持久状态后回收 1/1 |

后两场景实际持久检查点均为 `{cursor:null, afterKey:null, version:108}`，而本次维护停止，证明没有把“可能已成功”当成当前进程获得回绕授权。所有四场景正常对象 GET=0。完整逐值结果和运行后哈希见 probe JSON。

## 云夹具增量与清理

`cloudbase-pg-private-runtime.mjs:157–167` 在首孤儿清除、关闭维护实例后，新增确定更低的 `000-lower-orphan/main`，新建维护实例，单次 limit=1 必须 deleted=1，并 GET info 确认 404；原正常对象 GET 不增加断言仍在 154、164。未把重试循环替换原验收条件。

新对象通过原 `wrappedFetch` 上传，93 行在请求送出前把精确 objectKey 和其 bucket/key digest 写入 manifest，后续 gc_claim 的 operationId 仍由 83–84 行捕获。新孤儿没有绕开原精确对象 DELETE 清理（197–198）、request/fence rows 清理（28 行）或本次时间窗口内固定 GC 扫描检查点清理（29–30 行）。本增量无额外密钥输出；报告继续只保存原控制后的错误类型/代码和度量。清理仍依赖主控既有“隔离目标、最终执行 cleanup.sql 并回读”的流程。

本次只独立审查云夹具代码，未运行真云。真实桶的新低 key 回绕/404及最终 manifest 精确清场须在主控后续 native 验收中实测，不能由这里的离线 18/18 或模拟 HTTP 结果代替。

## 追溯与剩余边界

初轮确定性失败及根因保留于 `gc-wrap-independent-diagnosis.md`、`review-gc-wrap-probe.mjs/.json`，本报告是其修复后关闭依据。`independent-review.md` 和 `capacity-independent-review.md` 保留各自冻结范围结论，本 GC 复审不改变最大容量 Native 失败的状态，也不参与其新分析或裁决。
