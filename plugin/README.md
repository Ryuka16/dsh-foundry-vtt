# @dsh-external/dsh-foundry-vtt

DSH 原生 FVTT 控制工具包：把 Foundry VTT 的操控能力做成 DSH 插件工具，
**任何 DSH 新对话的 AI 都能直接调用**，像普通闲聊一样指挥你的云端 FVTT 服务器。

底层走 ThreeHats `foundry-rest-api` 模块的**本地 relay**（`localhost:3010`）HTTP API，
不依赖独立 MCP 进程——插件自身用 node 内置 `fetch` 直连 relay，协议与
`foundry-rest-api-mcp-server` 完全一致（`x-api-key` header + `clientId` query + 信封解包）。

---

## 1.9.0 省 token 与精修

同一物品（冰刃）实测，修一个法术模型需要读的字符从约 7.2 万降到约 1.8 万。

- **返回瘦身**：工具输出改为紧凑 JSON（同一份数据少约 1/3）；写入回执里的长自检提示每次开闸只出现一次，之后一行。
- **开工三查内联**：`foundry_start_task` 一次返回 howto 手册、铁律速查与「与本任务相关」的坑表条目（不再拉 100 条索引），不必再分别调用三个工具。
- **轻量续期**：`foundry_start_task{task, renew:true}` —— 同一任务、3 小时内、目标世界未变时只重开额度、回一行；换任务或换世界仍需完整查证。
- **常驻提示精简**：系统提示从约 1.4 万字压到约 1 千字；完整铁律与文案规范未删，改为 `foundry_reference{topic:"workflow"}` / `{topic:"desc-style"}` 按需读取。
- **新工具 `foundry_item_fix_context{uuid}`**（只读）：一次给出物品自动化骨架（省略空值、宏正文截断）、5E 规则纯文本原文与行号、CPR / GPS / MISC 同名现成实现、其他合集同名条目、相关坑表、世界与模块版本。规则目录用 config.json 的 `rulesTextDir` 或环境变量 `FOUNDRY_RULES_TEXT_DIR` 指定。
- **新工具 `foundry_item_test{uuid}`**（写操作，过闸）：在不激活的临时场景里用临时施法者和「必失败 / 必成功」两个靶子真实施放一次，返回命中、豁免、伤害、HP 变化、新挂效果、控制台报错的精简回执，结束后删除临时场景、角色、聊天消息与召唤物并恢复 GM 视图。不修改源物品。
- 回归：`npm test` 增加 `scripts/test-v190.mjs`（11 项）。

---

## 1.8.1 修复入口

发布说明见 [RELEASE-1.8.1.md](./RELEASE-1.8.1.md)。

- 所有回执增加版本化 _mcp 元数据；SDK 的 isError 与工具失败一致，脚本 result.error 仍是业务数据。
- foundry_diff 默认严格比较；requested-fields 允许只核请求字段；legacy 必须显式启用。
- foundry_execute_js 的 background:true 返回可查询句柄，使用 foundry_job_status / foundry_job_result / foundry_job_cancel。
- foundry_connection_info 核对加载路径、版本和内容指纹；foundry_gate_status 显示额度点与续办参数。
- foundry_diagnostic_probe 提供 F12 模板、安装、分页、停止；Codex 适配器的大结果使用 foundry_result_page。
- 构建：npm run build:local；回归：npm test；内容对版：npm run check-build。

## 常用工具

| 工具 | 作用 |
|---|---|
| `foundry_list_worlds` | 列出连接 relay 的世界/客户端（在线状态、system、版本） |
| `foundry_search` | 按名称搜实体 → 拿 uuid（后续工具都要 uuid） |
| `foundry_get_entity` | 按 uuid/当前选中读完整文档（含内嵌 items） |
| `foundry_create_entity` | 用原始 Foundry 文档建实体（Actor/Item/Scene/…） |
| `foundry_update_entity` | 改字段（改血/改名/改数值），带回读确认 |
| `foundry_delete_entity` | 永久删除实体 |
| `foundry_modify_actor` | 给/移除物品、增减属性、击杀 |
| `foundry_create_creature` | 用友好 schema 建 dnd5e NPC |
| `foundry_manage_folder` | 建/删文件夹 |
| `foundry_roll` | 掷骰（含 flavor/speaker/whisper/聊天消息） |
| `foundry_get_recent_rolls` | 最近掷骰记录 |
| `foundry_get_last_roll` | 最近一次掷骰 |
| `foundry_list_status_effects` | 世界全部自动化状态素材库（poisoned/blinded/…） |
| `foundry_get_effects` | 看某 actor/token 当前挂的状态 |
| `foundry_add_effect` | 施加自动化状态（如「中毒」），带回读确认 |
| `foundry_remove_effect` | 移除自动化状态，带回读确认 |

> 1.8.0：更新会实际读回并比较请求字段。原始错误与读回结果同时保留；实体存在或某种报错措辞不再被当成修改成功。

---

## 1.8.1 的任务管理

配置或修改世界内容前调用 `foundry_start_task{task:"当前任务"}`。它检索资料并返回每条原文的读取参数；手册仅提供参考，新效果和复杂需求可继续查证实现。

DSH 原生调用使用宿主传入的 `exec.agent` 隔离每个会话的闸门和研究记录。没有会话上下文的 MCP/旧宿主按本次工具注册连接隔离，不声称能识别同一连接里的不同聊天。实际提交时会绑定在线世界及版本，变更目标后重新查证。

默认额度 25 点（普通写调用 1 点，execute_js 3 点）、有效期 45 分钟、空闲 20 分钟；批量任务可设置 `budget`，需要时重新查证续办。只读、纯预览、本地预检失败不扣额度；请求发出后遇到超时仍保留计数，应先回读确认。战斗推进和播放等日常工具沿用原策略。

成功经验用 `foundry_learn{action:"add",kind:"recipe",title:"任务",cause:"关键步骤",fix:"验证方法"}` 记录。多行步骤和代码可完整保存，新增记录后任务索引自动刷新。`foundry_knowledge` 支持按命中给出的 `local/manuals/docs/configured/learned` 参数读取资料。

---

## 使用前置条件

1. **本地 relay 在跑**（端口 3010）——启动脚本：
   `C:\Users\龙华\Desktop\智能体\foundry-mcp\relay\start-relay.ps1`
2. **云端 FVTT 已装 ThreeHats `foundry-rest-api` 模块并配对**（relay 的 `known_clients` 里该世界在线）
3. **插件配置就绪**：`~/.dsh/dsh-foundry-vtt/config.json`（见下）

---

## 配置

插件配置优先读 `~/.dsh/dsh-foundry-vtt/config.json`（可手改、持久、重装 DSH 仍在），
兜底环境变量 `FOUNDRY_RELAY_URL` / `FOUNDRY_API_KEY` / `FOUNDRY_CLIENT_ID`，再兜底默认值。

```json
{
  "relayUrl": "http://localhost:3010",
  "apiKey": "<relay 的 scoped API key>",
  "clientId": "<模块配对的 clientId，例如 fvtt_00e472cee8e1c503>"
}
```

- `apiKey`：在 relay `/auth/api-keys` 用 admin session 创建的全权限 scoped key（`entity/roll/chat/effects/…` scope）。
- `clientId`：模块配对成功后 relay `known_clients` 里的 `clientId`（即配对时登录 FVTT 的浏览器 token）。

---

## 怎么用

开一个新的 DSH 对话，直接说人话，AI 会自动挑工具：

- 「列出我现在有哪些世界 / 世界在线吗」→ `foundry_list_worlds`
- 「帮我掷个1d20+5」→ `foundry_roll`
- 「搜寻地精，把它的血改成15」→ `foundry_search` → `foundry_get_entity` → `foundry_update_entity`
- 「给这只怪加个中毒」→ `foundry_add_effect`（statusId=`poisoned`）
- 「这是个新 BOSS，属性这样…」→ `foundry_create_creature`

---

## 构建 / 重装 / 换机

```bash
# ① 编译（在插件目录；本机无 DSH 源码 checkout 时用 npm 的 tsc）
npm install --no-audit --no-fund
node_modules\\.bin\\tsc.cmd -p tsconfig.json   # 产出 lib/index.js

# ② 装配进 DSH profile（在 DSH 注入器环境用 dev_install_package）
#    会改 profile package.json（dependencies + bundles）+ 建 node_modules junction，
#    重启后由 bundles 列表正常装配（双路径一致，持久）。
```

重装 DSH（不删 `~/.dsh`）：`config.json` 在 `~/.dsh` 下仍在；插件目录（本项目）保留即可，
重跑①+②恢复装配。换机器：复制本插件目录 + config.json，重跑①+②，并保证 relay 可达。

---

## 常见错误

| 现象 | 原因 / 处理 |
|---|---|
| 「无法连接 relay」 | relay 没启动 → 跑 `start-relay.ps1` |
| «No Foundry world is connected» | 模块未配对 / 世界离线 → 重新 Enter Code 配对 |
| 「未配置 apiKey」 | 写 `~/.dsh/dsh-foundry-vtt/config.json` 或设 `FOUNDRY_API_KEY` |
| `success:false` / 401 | apiKey 失效或缺 scope → 重新 mint scoped key |

---

由 dsh-super-injector `dev_scaffold_plugin` 生成 + 人工实现工具；零静态依赖（只用 node 内置）。
