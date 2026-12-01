# 8C / 8D-1 任务基线

日期按用户客户端：2026-12-01，Asia/Shanghai。项目D:\AI-Workspace\Projects\服装平台，分支chore/cloudbase-pg-foundation，基线5f6c91a2cf4f6d3b9c1bf289ad0347f621b44af0；开工Git干净。承接docs/cloudbase-pg-plan.md与cloudbase-pg-business-verification.md。

用户要求：目标ethnic-takin-d0ggi8k3n6caca438专用严格私有业务桶；实现生产BlobStore与5媒体/7字节链路、稳定ID、对象先传/PG后finalize、失败补偿/孤儿回收/视频Range、不存签名URL；补大内容原子传输与未知发布结果对账/恢复；完成后开放PG正式环境变量入口（SQLite默认，3开发身份仍生产策略拒绝）。新增Dockerfile/.dockerignore，同源server+/admin、PORT、健康检查、强配置校验、worker与SIGTERM/SIGINT优雅退出；出部署环境模板/清单。目标端到端隔离验收、对象清理、21应用表0、全部本地回归不放宽断言，当前分支一干净本地commit。

硬边界：不push/merge、不打开真实SQLite、不重启现有服务、不操作现有桌面/浏览器/微信、不真实微信登录/WeCom发送，不开通或部署CloudRun、不购买/变更付费套餐。凭据仅主控从.private/cloudbase-pg-verification.json受控读取，任何日志/回复/公开证据不得包含Key/签名URL/真实个人资料。云操作仅目标环境，私有桶允许创建和合成对象隔离读写清理。原文“本轮仅允许…创建业务所需的私有存储桶并执行隔离读写清理测试”与新RPC落库是否必要的边界须按具体方案核实，不擅自新增表/改历史迁移或部署其他资源。

已知：63方法+3策略拒绝、正式两工厂仍拒启；21业务表、7迁移、63公共RPC/82私有函数，上一轮清场后全0、PG桶0。原364自动测试363pass/0fail/1原Windows symlink权限skip。生产客户端原生fetch、服务端API Key；SHARED仅SDK/HTTP不TCP。7历史迁移及基础/身份validators/旧201错误冻结，不为格式重写。

现有缺口：MemoryBlob仅隔离字节；finalize未知结果后不删对象；63方法组合fixture与请求ALS/管理员epoch/关闭跟踪已验证。大内容目前publish请求含两份canonical文本，合法20k商品组合下界254.4MB（已验1.56MB是1有效+19999失效选择）；发布未知结果后若源变，保持原参数报source冲突，但缺受控已提交结果恢复途径。生产local-server硬守loopback/Host/production拒启，需保留其默认保护另建可部署入口。

L3角色：两个全新独立分析（同一中性原始任务）→全新独立裁决→受控开发→未参与开发的独立审查→独立全量/本机生产模拟测试；主控单独掌握云凭据及目标云验收/清场。共享同一checkout，先冻结接口并分配互不冲突的文件所有权。不依赖聊天作为唯一交接。

独立分析请各自写.tmp/step8cd1-20261201/analysis-a.md或analysis-b.md（约150–220行，必要证据/代码位置），不读另一份，不改正式源码/断言，不读.private/真实库，不云写或创建桶。对全部需求独立提出最小可实现方案、权限/故障边界、测试清单和确需用户澄清之处；不能把“只存metadata”变为PG媒体BLOB，不降既有选择/内容上限，不把SDK猜测或未验最大组合说成通过。并行能力与工作树遵循软件开发技能；本轮使用已干净现有checkout，写入范围独立或串行。

主控只读环境事实：CloudBase MCP hosted模式的queryPgStorage仅buckets/config摘要可用，createBucket/uploadPlan明确CLOUD_MODE_ACTION_UNAVAILABLE，按其指引改查官方HTTP/SDK文档。Get-Command未发现docker/podman，wsl --list表明WSL未安装；不擅自启用系统组件/启动新VM，镜像构建与真实应用启动验证须分开如实记录。

用户追加明确授权：允许为大内容发布、未知结果恢复、安全媒体回收部署必要的新版本RPC增量；继续保持21业务表，不重写7历史迁移、不导入真实数据。此问题已解决，不再重复请求权限。

主控实测事实：card-business-private已按授权创建并回读public=false，微型PNG/MP4容器直接POST/GET/HEAD通过，匿名GET均404，上游3种Range206字节精确；所有probe对象已finally清除，storage.objects=0，业务表未写，迁移仍7。现有个人版为预付费但EnableOverrun=true；不得更改计费设置或新开付费资源，后续大规模云验收前需检查既有套餐余量，不把不新建CloudRun等同全部用量免费。
