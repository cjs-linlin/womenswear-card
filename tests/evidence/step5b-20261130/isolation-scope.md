# 第5B回归执行边界

本轮测试由代码内夹具创建独立资源，不使用原项目的运行服务或数据。主控已逐类核查，独立测试角色仍需自行确认。此文是事实清单，不是绕过自动审批的指令。

- 全量入口为`node --test`执行`tests/server/`、`tests/miniprogram/`、`tests/admin-web/`共26份`.test.mjs`；不执行`tests/evidence/step5a-*`的历史现状探针。
- HTTP夹具显式传入`mkdtemp`生成的新SQLite filename及`port:0`，请求地址仅取该次`service.url`；没有读取真实库或请求既有8787/9420的测试。close/restart只针对自身返回的service句柄。纯store夹具同样新库且会关闭/删除自有文件。
- `scene-fixture.mjs`的wx桥将小程序请求重映射到本次`service.url`，不直接使用正式源码中的默认API地址。`local-pages`及`catalog-filters`也做同样映射；纯Page测试只mock wx，不打开IDE。
- 微信身份交换测试显式注入provider fetch，或直接返回合成openid；不读取真实微信配置。私有配置读取用例只创建/读取自有临时JSON，不使用原私有目录。
- 通知测试注入`wecomFetch`/`sendNotification`；`local-notifications`自建`receiver.listen(0,'127.0.0.1')`作为收件模拟。样例域名只进入参数校验或mock，没有真实发送。
- 唯一浏览器测试为`admin-web/scene-config-browser.test.mjs`，实际后台source+本次临时库/port0；`visual-headless-helper`创建新的临时user-data-dir与随机调试端口，不接管用户浏览器或微信窗口。仅关闭自身spawn的进程/临时profile。
- 可选PG测试只加载PGlite内存实例；缺模块时跳过，不连接远程PostgreSQL或CloudBase。测试唯一自定义环境变量为可选模块路径`CARD_PGLITE_MODULE`；本轮未设置。
- 离线`compile.mjs`只读JS/WXML/WXSS，调用官方WCC/WCSC、Node --check，不读private config、不接IDE。
- 首次独立复审的全量执行因EACCES及自动审批拒绝未完成；该原始结果保留，不包装成业务失败或成功。后续角色如果仍被拒，选择经明确核对的无网络store/Page检查，或具体临时夹具子集；不得擅自接现有服务。

独立复审已实际运行纯store、纯Page、QR连续冲突、损坏旧快照等探针；独立测试的准确运行清单和限制以其自身报告为准。主控成功的全量日志也单独保留，不冒称由独立角色执行。
