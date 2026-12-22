# Babele 2.7.5 并发加载排查

2026-11-06，德拉肯海姆，Foundry 13.351 / dnd5e 5.3.3。FLC 的 WebView2 渲染进程崩溃，四份转储都显示 V8 主堆的约 4 GB 地址空间耗尽。

## 现场证据

`download.devtools` 是控制台文本导出。画布就绪日志在第 1835 行，合集包翻译日志从第 2610 行开始。记录有 17,564 条缺少翻译文件和 11,276 条翻译加载成功。`dnd5e.monsters`、`dnd5e.items` 等各出现 113 次。缺翻译提示表示对应合集包没有找到翻译文件，日志的异常在于相同合集被反复处理。记录未包含堆采样或完整调用栈。

日志 `babele.js:284` 和 `babele.js:309` 与官方 2.7.5 的两处输出对应。德拉肯海姆在线客户端的实际版本还待核实。日志也显示简体中文补丁已初始化，未定位到最早触发重复初始化的调用方。

## 源码与对照

- [2.7.5 初始化和日志位置](https://gitlab.com/riccisi/foundryvtt-babele/-/blob/2.7.5/module/script/babele.js#L207-321)。初始化先检查 `initialized`，随后等待 `loadTranslations()`，加载完成前其他调用也能进入同一分支。
- [2.7.5 合集读取包装器](https://gitlab.com/riccisi/foundryvtt-babele/-/blob/2.7.5/module/script/wrapper.js#L12-19)。读取合集文档时也会在未初始化时调用 `init()`。
- [2.7.9 共享初始化 Promise](https://gitlab.com/riccisi/foundryvtt-babele/-/blob/2.7.9/module/script/babele.js#L248-271)。对照执行两个标签的实际 `init()`，用受控 Promise 阻塞翻译加载以模拟重叠调用。113 次并发调用中，2.7.5 启动 113 次加载，2.7.9 启动 1 次。该对照验证并发机制，线上 OOM 尚待进图验证。
- [官方版本页](https://foundryvtt.com/packages/babele)。2.7.9 的发布清单标注已验证 Foundry 13.351，依赖 libWrapper。更新前核对当前版号与实际汉化包，更新后核对同一张图的进图结果、合集中文和堆趋势。

## 现场探针

在 `/game` 页 F12 的 Console 直接粘贴 `99_临时草稿/巴别塔并发加载探针-v1.1.0.js`。它记录模块版本、`init` 与 `loadTranslations` 的并发峰值和入口调用栈、相同合集的日志计数、翻译 JSON 资源计数及每秒 JS 堆。检测窗口 150 秒，刷新即解除探针。崩溃后在同一站点用 Console 执行 `copy(localStorage.getItem("__codex_babele_oom_v110"))` 取回已保存的记录。
