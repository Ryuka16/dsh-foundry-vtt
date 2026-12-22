# 3D Canvas 8.0.14 · Foundry v13 安装

2026-11-19 核对。模块 ID 为 `levels-3d-preview`，作者 TheRipper93。主模块已免费。

- [Foundry 官方版本列表](https://foundryvtt.com/packages/levels-3d-preview) 将 8.0.14 列为验证过 Foundry 13 的版本。9.x 属于 v14 分支。
- [8.0.14 固定版 Manifest](https://github.com/theripper93/levels-3d-preview/releases/download/8.0.14/module.json) 声明 Foundry 最低、最高和验证版本均为 13，没有游戏系统版本限制。其 ZIP 下载地址经 HTTP HEAD 验证可访问（200）。
- 按 8.0.14 的实际清单，唯一必需依赖为 `lib-wrapper`。Levels、Wall Height、两个 3D 素材包和 Advanced Tools 都为推荐项。作者当前 Wiki 的依赖列表不能代替旧分支的固定版 Manifest。
- 在线世界「龙枪：龙后之影」经 Foundry 工具确认是 Foundry 13.351、dnd5e 5.3.3，`lib-wrapper` 1.13.4.0 已启用。3D Canvas 尚未安装，未验证实际场景渲染。

在 Foundry 服务器后台打开「附加模块 → 安装模块」，将固定版 Manifest 粘到 Manifest URL，安装后在世界的「管理模块」里启用。建议先在一个小场景试 GM 和玩家端。渲染依赖各客户端的浏览器硬件加速和显卡，参见[作者硬件要求](https://wiki.theripper93.com/levels-3d-preview#hardware-requirements)与[模块主页](https://theripper93.com/module/levels-3d-preview)。
