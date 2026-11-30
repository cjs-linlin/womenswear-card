# 8B-5/B-6 剩余业务切片与运行入口

根目录 D:/AI-Workspace/Projects/服装平台；当前分支 chore/cloudbase-pg-foundation；干净基线6a15b75e4b1addef2068937f64b812496d99fc04。目标 ethnic-takin-d0ggi8k3n6caca438 / postgres-nunj91fm / SHARED / ap-shanghai。已应用基础20261130093226与身份20261130113000，21业务表已归零；已实现15/66，运行时cloudbase-pg拒启。原301测试300通过0失败1Windows symlink权限跳过。

用户本轮授权：按资料/目录→名片/发布→问卷/留言/通知补齐RPC/PG异步适配器、版本迁移、云端合成并发/回滚/旧分享兼容、强制清场21表0、全量回归与当前分支一次本地commit；所有66命令完成验收后开放环境变量选择的cloudbase-pg入口，SQLite继续默认。禁止push/merge、真实SQLite读写、现有服务重启、云托管开通，保持原断言/账号过期与旧公开历史分享契约。没有真实微信登录或真实WeCom发送授权。

剩余51细分：Content19、Card15、Lead4、Notification5（共43核心命令），Media3+Platform媒体2（共5媒体命令），Merchant开发身份3。旧UI/原SQLite/已应用SQL不重写。新RPC沿CARD_ERROR_V1严格业务协议与service_role+业务权限双校验，规范请求哈希/去重不存秘密。

## 已获用户明确澄清的边界

用户已明确选择：『本轮补齐接口和隔离测试，8C接好私有存储后再开放PG入口』。因此本轮须实现5媒体方法与其余核心43的PG权限/元数据/BlobStore接口和离线内存字节夹具；真实私有桶/对象传输及正式运行入口延后8C，两个正式factory继续拒启。不得创建桶、造公开URL、PG临时BLOB或把模拟BlobStore说成真实云字节验收。核心readPublishedMedia/readCardContactQr同样有字节依赖，必须标明真实存储待8C。媒体存在即ready的测试含义只对显式注入且确实保存字节的隔离BlobStore成立。

用户已明确选择：『继续按V1生产禁用，单列为策略限制』。不加第22业务表、不把dev身份塞入wechat_identities，不把listMerchants/redeemInvite/findMerchantForIdentity的策略拒绝算作与SQLite开发模式等价实现。

## 同一L3独立分析任务

请两个无继承分析者读取同一原始任务/源码/方案，分别写自己的.tmp/step8b56-complete-20261130/analysis-a.md或analysis-b.md，不看对方报告、不读.private、不云写/真实SQLite/改正式文件。报告约150行，重点可执行薄片与接口，不无限调查。

1. 盘点43核心方法逐域SQLite输入/结果/错误、模块title优先级/scene/UI、大小写/排序/引用检查、资料与商品版本控制；建议可以机械提纯复用的纯函数与最少RPC。
2. 模板选择、refresh/publish/sync三种行为、canonicalJson([snapshot,contact,questions,cardName]) UTF8 v2指纹与旧revision/指纹/链接回认、内容未变复用；RPC内必须重验当前数据版本/归属/快照哈希，不能只信Node。
3. visitor/grant、required/optional/off、预期版本、同submissionKey答案复用冲突、历史question_snapshot、lead+outbox原子写；通知绑定/加密凭据/限流claim/fencing/重试/unknown语义，外部send永远事务外且此轮只模拟。
4. 运行时从原路由到PG请求级actor的接线，公共历史分享不受owner停用/过期新限制；metadata/BlobStore与dev禁用两处澄清依赖，如何避免虚报66。提出最少异步接口/共享domain拆分与可并行写入边界。
5. 离线共用契约与真实云并发、同步/提交竞态、晚失败/幂等、精确manifest清场21表0、完整旧/新catalog及迁移双账；版本迁移不可变，源测试断言不放宽。明确媒体/通知不真实外发、私钥仅主控有界脚本读取和日志脱敏。

角色顺序：A/B独立→新裁决→分域开发→独立审查/独立全量→主控云部署/实测/finally清场→文档/本地提交。用户已确认V1三项取舍不重复问；上述本轮依赖澄清与新功能实现可并行。只在资源/范围实际冲突处等待，不因一般实现选择停工。
