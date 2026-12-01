# 第20版最终独立测试

独立tester：/root/final20_test_preparation; independent tester, no formal implementation or review participation；2026-12-01T04:28:19.595Z。

## 完整full检查

544项：543通过、0失败、1跳过、0取消。包含原4项UI，主控须持有其明确授权；原始TAP和退出码保留。

## Node子集检查

未执行。该命令排除4个原UI模块，未向旧测试新增skip，不能冒称full。

## 独立生产HTTP检查

7项：7通过、0失败、0跳过、0取消；38个HTTP/SQL检查，11条完整字节比较，端到端结果true。七项副本只改产物前缀、精确去掉完整原第8项UI，原件保留；不是给原full加skip。

## GC专项重复检查

原随机case重复5次，5次退出0。每次TAP保留；历史447/445pass/1fail/1skip仍在capacity-independent-tests-final-full.tap，不被重复结果覆盖。

## 冻结与原字节检查

冻结364文件，SHA 2cbeaae0b21e2bd4f602fa27f86bb5e8fcb7634982f69268e66885680ecfbf87；before/after匹配true/true，全部20迁移固定SHA核对；测试期正式文件变化0。旧53测试模块与7历史SQL逐字节不变true。

原可重复证据变化：tests/evidence/step8a-20261130/unified-contact-auth-results.json、tests/evidence/platform-contact-20261130/admin-browser-results.json、tests/evidence/step8a-20261130/scene-regression/create-personal-1440.png、tests/evidence/step8a-20261130/scene-regression/server-validation-1440.png；只报告主控恢复，tester不改旧件。

## 未执行与真实性边界

独立生产第8项UI未执行，不宣称通过。未读.private/真实SQLite，未访问云、8787或既有服务、桌面、微信/WeCom。SQL为隔离内存PGlite，transport合成；Windows信号是process.emit回调。Docker为静态/原样健康命令，无镜像运行证据。真实云最大容量、清场由主控另行验收。

最终机器验收条件：满足。截图视觉复核与用户验收应另附真实记录，不从TAP推导。

## 原四UI与视觉复核

4项原UI全部通过；checks为16+8+11+69=104，均无JS异常。24 PNG中22份与首轮已查看图字节一致；create-personal-1440和server-validation-1440两图实际变化并已重新打开复核，无明显布局问题，未另启浏览器。四个新PID：29864、42972、7936、45568；headless/new profile/windowsHide、外部固定代理/DNS/UDP/CDP约束均留日志；不是OS防火墙实测。

原skip实际原因：Windows did not permit creation of a new temporary file symlink。

## 首轮负历史与文档声明

首轮final20原始full为541项/539过/1失败/1原skip，platform-contact-browser:69失败TAP及24 PNG/4 JSON原件保留，未用r1通过覆盖。主控在首轮声明README历史句首曾瞬时修改，已立即恢复并复核363文件；这是主控声明，不冒称独立全程监控。r1新冻结起止全部匹配，源码365及harness9零变化。

## 历史生成证据与恢复

本轮相对r1 before实际变化4项，精确SHA见summary.generatedEvidenceDeltas：tests/evidence/step8a-20261130/unified-contact-auth-results.json、tests/evidence/platform-contact-20261130/admin-browser-results.json、tests/evidence/step8a-20261130/scene-regression/create-personal-1440.png、tests/evidence/step8a-20261130/scene-regression/server-validation-1440.png。全部24PNG与4JSON的before/after记录均保留，先由主控保存final-ui再恢复确由测试重写的历史路径，tester未恢复旧件。

UI使用新临时SQLite，生产验收使用内存PGlite与虚拟provider；未访问真实库、云、微信、现有服务或桌面。极限云端大内容读取按用户确认保留部署前门禁，本报告不称云最大容量通过。
