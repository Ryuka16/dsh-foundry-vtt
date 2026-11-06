# 拳皇 Wing 1.91：联机可行性实测

## 结论

可以做成“房主运行游戏，另一位玩家接收画面和声音、远程控制 2P”的联机模式。本机原型已实际进入双人对战，并验证远端 2P 移动。当前 LH-EMU dev125 尚未整合这个 Flash 通道，本次没有生成新的 FVTT 安装包。

这条路径只运行一份 Flash，因此客机无需加载 SWF，也无需同步另一份 Flash 虚拟机。中途加入者直接观看房主当前画面。房主离开后，原型不能转移游戏进度或更换主机。

## 真实文件

- 原件：`<用户目录>\The King Of Fighters Wing v1.91.swf`
- 41,317,058 字节，SHA256 `1dcfb5241e81d889887015cfc908c9be08c795b89eb1c729088ce21a8e359ea0`。
- 实际运行元数据：AS2/AVM1、660×485、34 FPS、45 个根时间轴帧、SWF v12。
- 原件未修改；下载目录的 `kofwing1.9.sol` 未修改，也未当作完整虚拟机存档使用。
- 严格 zlib 解压报 `Z_BUF_ERROR: unexpected end of file`，但容错解压后的 END 与声明长度 54,849,947 一致，尾后多 24 字节；原始文件实际能够运行，不能仅凭这个报错判定损坏。

## 已验证的完整链路

1. 原始 SWF 通过本机 Ruffle 0.7.1 启动，显示中文开场页。启动过程中请求旧站的 `FrameworkAS2.swf` 与 `ad_update.xml` 失败。
2. 用新建的诊断副本注册外部读取回调，完整保留原游戏声明长度内的全部解压数据，只插入观察代码。`probe-v5-integrity.json` 验证移除插入的 2,093 字节后，原主体逐字节一致。
3. 内部实测开场停在第 9 帧，全部 45 帧已加载。通过调用游戏已有的 `fwAd_onClickCloseBtn()` 进入后续菜单，未修改战斗规则、玩家类型或角色位置。这个兼容处理仍需在正式运行通道中提供。
4. 使用游戏菜单选择“玩家 VS 玩家”。内部字段明确为 `player_type="1PVS2P"`、`P1_type="player"`、`P2_type="player"`。选人画面出现蓝色 2P 光标本身不能证明 PVP，因为 1PVSCOM 也显示该光标。
5. 房主 canvas 经 `captureStream(34)` 传入真实 RTCPeerConnection；在 WebAudio 原输出之外另接 MediaStreamDestination，采集同一声音。两个隔离浏览器上下文通过 WebRTC 交换媒体与按键。
6. 客机方向键通过 RTCDataChannel 到房主，再派发到 Ruffle canvas。AVM1 探针实测按住左键 `Key.isDown(37)=true`，松开后为空；2P 选人光标实际移动。
7. 小键盘确认键完成修正后，AVM1 实测按住时 `[97]`，完成选人并进入草薙京对八神庵的对战。
8. 开打后客机按住右键 1 秒：`P2_role._x` 从 **510 → 708**，`P1_role._x` 保持 **150**；松开后按键状态为空。双方仍为 player，根时间轴在战斗第 23 帧。
9. 最终客机 RTC 记录：视频解码 **8,364 帧**，采样时约 **31 FPS**，音频收到 **11,961,120 个采样**，累计能量 **18.836966485687675**。这是收到实际音频的自动化证据，未做真人听感验收。
10. 客机只请求 `guest.html`，没有请求 Ruffle、WASM、SWF 或 ROM；游戏与运行时由房主加载。

## 输入的关键实测差异

### 小键盘必须保留 location

`final-pvp-proof.json` 记录：即使发送 `{key:"1", code:"Numpad1", keyCode:97}`，省略 location 时，Ruffle 内部实际收到 **49（主键盘 1）**，因此 2P 确认无效。

`remote-input-v6.js` 仅增加 `location: code.startsWith("Numpad") ? 3 : 0` 后，同样通道实测收到 **97**，完成对战。不能只检查浏览器事件对象上的 keyCode 就说映射正确。

客机 NumLock 关闭时，浏览器原事件可能是 `{key:"End", code:"Numpad1", keyCode:35}`；原型按物理 code 归一化为小键盘 1 后发送。正式版键盘/手柄映射应输出游戏动作对应的规范事件，不能依赖用户 NumLock 状态。

### 全新页面与重复 load 必须分开记录

同一页面反复调用 `player.load()` 的那一轮，浏览器有按键事件，AVM1 按键数组却始终为空。重新导航到全新文档、只加载一次后，真实键 S 实测 `[83]`、程序发送的右键实测 `[39]`，松开均清空。

这是已复现的差异，内部根因尚未确定，不应写成已查明的 Ruffle 缺陷。正式实现切换游戏时应创建独立播放器生命周期，并保留浏览器事件与 AVM1 状态两层探针。

## 流量与范围

- 这是持续传输画面和声音的方案，会占用**房主的上传带宽**，与街机核心的逐帧决策同步不同。
- WebRTC 直连成功时，FVTT 可以只负责房间、席位、SDP/ICE 信令；媒体不经过 FVTT 转发。
- NAT/防火墙可能要求 TURN；经 TURN 中继时会消耗该中继的流量，不能承诺所有网络零服务器流量。
- 本次仅为**同一台电脑、隔离浏览器上下文、本地 ICE、无 STUN/TURN**的实测，信令由本机验证程序交换，尚未接入真实 FVTT 房间。
- 本机软件渲染的源画布为 660×485，客机视频曾自适应为 330×242。正式版需要画质选项与硬件加速/公网延迟验收；本机 RTT 不能当作公网延迟承诺。
- 已安装 Ruffle 的 PlayerV1 实现未提供完整虚拟机存取档接口；不能直接复用 EmulatorJS 原生核心的快照与锁步适配器。多份 Flash 确定性同步需要另行研究核心或游戏代码，本次未验证。
- 单局仍为两名游戏玩家；旁观者可收流，但每增加一个接收方可能增加房主上传。席位交接、断线释放全部按键、后台运行、权限校验与真正跨网连接仍需在模块整合时完成。

## 完整记录与后续入口

工作目录：`<工作目录>\99_临时草稿\kof-wing-netplay-feasibility-20261015`

- `F12-wing-complete.js`：可粘贴的完整浏览器探针，记录键盘/焦点、加载配置、网络、错误、媒体和播放器状态；`WingProbe.download()` 导出。
- `diagnostic-v5.as`、`inject-probe-v5.mjs`、`probe-v5-integrity.json`：原结构诊断与主体完整性。
- `fresh-input-v5-diagnostic.json`：全新页面的真实与程序按键状态。
- `final-pvp-proof.json`：保留的失败记录，小键盘实际收到 49。
- `remote-input-v6.js`、`final-pvp-v6.mjs`、`final-pvp-v6-evidence.json`：修正一处 location 后，确认键 97、真实 PVP 与角色移动的完整数据。
- `final-complete-record.json`：最终浏览器/F12/RTC/客机按键完整记录。
- `final-pvp-v6-battle-host.png`、`final-pvp-v6-battle-guest.png`、`final-pvp-v6-after-movement.png`：已经查看过的主客机战斗截图。
- `raw-browser.log`、`probe-v1-browser.log`、各版源码/命令记录：全部保留。整包反编译曾耗尽工具的 2 GB 堆，完整错误在 `decompile-original.log`；不得据此说游戏不能运行。

早期 v1–v3 是加载子 SWF 的诊断外壳，会改变 `_level0` 所在的结构，未作为最终兼容性依据。最终验证使用 v5 原结构插入观察代码的副本。

## 官方接口资料

- [Ruffle PlayerV1](https://ruffle.rs/js-docs/master/interfaces/Player.PlayerV1.html)：另有本机包的 source map 提取实现，见工作目录 `ruffle-source/042-impl_v1.js`。
- [Canvas captureStream](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/captureStream)：画布媒体流接口。
- [RTCPeerConnection.createDataChannel](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/createDataChannel)：按键数据通道接口。

本报告是可行性与实测交接，不是 FVTT 安装说明。dev125 安装包保持原版本；后续整合 Flash 需要独立版本号。
