/**
 * 开工闸（foundry_start_task）—— 把「先查后做」从提示词搬进工具层。
 *
 * 动机（用户原话，2026-11）：
 *   「我想知道为什么啊，你当时是咋想的，为什么这种错误会反复犯，而且规避不掉，
 *     因为我开别的新对话也是完全不看的，也不查，蒙头就是做，做完不能用」
 *   「改，都改，怎么避免这种情况怎么改，我已经反复评鉴到厌烦了」
 *
 * 为什么提示词不管用：
 *   ① 系统提示是会话创建时组装一次的，对话一长就被稀释；
 *   ② 「查」没有即时反馈，「做」有 —— 行为上必然滑向做；
 *   ③ 新对话上下文全空，唯一入口是那句话，而它恰恰是权重最低的一段；
 *   ④ 刹车装在最末端（做完不能用才知道）。
 *
 * 所以唯一的办法是**把查变成动手的必要条件**：
 *   调 foundry_start_task → 插件当场 grep 磁盘知识库（不依赖 AI 想关键词、不依赖语义检索召回）
 *     → 把「命中原文行 + 可抄的结论」直接顶到眼前 → 同时开闸。
 *   未查证 → 受管理的写请求在提交前拒绝；预览、只读与本地预检仍可进行。
 *
 * 手册与检索用于管理任务，不作为效果白名单；批量任务可续办、调整额度。
 * 它不是操作系统安全边界；不得通过别的通道绕过查证。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { taskOwner, taskSessionId } from './execution-context.js'

const LIB_DIR = dirname(fileURLToPath(import.meta.url))

/** 单文件超过这个大小就不进内存（9MB 总量实测，留足余量） */
const MAX_FILE_BYTES = 3_000_000
const SEARCHABLE_EXT = /\.(md|txt|json|ya?ml)$/i
/** 每行最多回显多少字符 */
const MAX_LINE_CHARS = 260

// ── 知识库索引（进程级缓存，首次 start_task 建，之后复用）──────

interface Doc {
  scope: string
  topic: string
  /** 展示用标签：scope 前缀 + 相对路径 */
  label: string
  /** 相对路径（用于生成可复制的 file 参数） */
  rel: string
  lines: string[]
}

let corpus: Doc[] | null = null
let corpusBuiltAt = 0
let corpusStats = { files: 0, bytes: 0 }
let corpusSignature = ''

/** Learning writes invalidate immediately; disk signatures also catch edits from other processes. */
export function invalidateCorpus(): void {
  corpus = null
  corpusSignature = ''
}

function walkSync(dir: string, prefix = '', out: Array<{ rel: string; path: string; size: number; stamp: string }> = []) {
  let entries: Array<import('node:fs').Dirent>
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue
    const rel = prefix ? prefix + '/' + e.name : e.name
    const p = join(dir, e.name)
    try {
      if (e.isDirectory()) walkSync(p, rel, out)
      else if (SEARCHABLE_EXT.test(e.name)) {
        const s = statSync(p)
        out.push({ rel, path: p, size: s.size, stamp: s.size + ':' + s.mtimeMs + ':' + s.ctimeMs })
      }
    } catch {
      /* 单个文件/目录读不到不影响整体 */
    }
  }
  return out
}

/** 需要索引的根目录（顺序 = 优先级，命中里靠前的先展示） */
function rootsOf(localKnowledgeDir: string): Array<{ scope: string; topic: string; dir: string }> {
  const roots = [
    { scope: '资料库', topic: 'local', dir: join(LIB_DIR, 'knowledge-local') },
    { scope: '模块/飞书', topic: 'manuals', dir: join(LIB_DIR, 'knowledge-manuals') },
    { scope: '主题', topic: 'docs', dir: join(LIB_DIR, 'knowledge-docs') },
  ]
  const extra = String(localKnowledgeDir || '').trim()
  if (extra && existsSync(extra)) {
    // 本机资料库通常与内置副本同源，但可能有更新版本 —— 只在不是同一路径时补进索引
    if (roots.every((r) => join(r.dir) !== join(extra))) roots.unshift({ scope: '本机库', topic: 'configured', dir: extra })
  }
  return roots
}

function getCorpus(localKnowledgeDir: string): Doc[] {
  const files = rootsOf(localKnowledgeDir).flatMap((root) =>
    walkSync(root.dir).filter((f) => f.size <= MAX_FILE_BYTES).map((f) => ({ ...f, scope: root.scope, topic: root.topic })),
  )
  const learned = join(homedir(), '.dsh', 'dsh-foundry-vtt', 'learned.md')
  // learned.md is intentionally not size-capped: it is the user's own accumulated record.
  try {
    const s = statSync(learned)
    files.unshift({ rel: 'learned.md', path: learned, size: s.size, stamp: s.size + ':' + s.mtimeMs + ':' + s.ctimeMs, scope: '坑表', topic: 'learned' })
  } catch { /* No local learned file yet. */ }
  const signature = JSON.stringify(files.map((f) => [f.path, f.stamp, f.topic]))
  if (corpus && signature === corpusSignature) return corpus
  const docs: Doc[] = []
  let bytes = 0
  for (const f of files) {
    let text: string
    try {
      text = readFileSync(f.path, 'utf8').replace(/^\uFEFF/, '')
    } catch {
      continue
    }
    bytes += Buffer.byteLength(text, 'utf8')
    docs.push({ scope: f.scope, topic: f.topic, rel: f.rel, label: f.scope + '/' + f.rel, lines: text.split(/\r?\n/) })
  }
  corpus = docs
  corpusSignature = signature
  corpusBuiltAt = Date.now()
  corpusStats = { files: docs.length, bytes }
  return docs
}

// ── 关键词切分 ────────────────────────────────────────────

const STOP_2 = new Set([
  '这个', '那个', '我们', '你们', '他们', '怎么', '什么', '可以', '应该', '需要', '问题',
  '一下', '现在', '然后', '就是', '还是', '因为', '所以', '但是', '如果', '一个', '没有',
  '东西', '时候', '已经', '不是', '这样', '那样', '这种', '那种', '每个', '所有', '地方',
])

/** 从任务描述里切关键词：英文按词，中文按 2~4 gram（长词优先级更高） */
export function keywordsOf(text: string): string[] {
  const raw = String(text || '')
    .replace(/[，。、；：:,.!?！？（）()\[\]【】「」『』"'“”‘’/\\|@#%^&*+=~`<>{}$_-]+/g, ' ')
  const chunks = raw.split(/\s+/).filter(Boolean)
  const out: string[] = []
  const seen = new Set<string>()
  const push = (w: string) => {
    const k = w.trim()
    if (k.length < 2 || seen.has(k)) return
    if (STOP_2.has(k)) return
    seen.add(k)
    out.push(k)
  }
  for (const c of chunks) {
    if (/[\u4e00-\u9fa5]/.test(c)) {
      if (c.length <= 6) push(c)
      // 长块切 3-4 gram（2 gram 噪声太大，只在块很短时才补）
      const sizes = c.length >= 8 ? [4, 3] : c.length >= 5 ? [4, 3, 2] : [2]
      for (const n of sizes) {
        for (let i = 0; i + n <= c.length; i++) push(c.slice(i, i + n))
      }
    } else {
      const low = c.toLowerCase()
      if (low.length >= 3) push(low)
      for (const w of low.split(/[_-]+/)) if (w.length >= 3) push(w)
    }
  }
  // 长词优先（更精确），但总量封顶
  return out.sort((a, b) => b.length - a.length).slice(0, 36)
}

// ── 任务手册：命中就顶到最前面（每条都是踩过坑换来的结论）────────

interface PlaybookEntry {
  id: string
  re: RegExp
  title: string
  /** 能直接抄的结论 */
  verdict: string
  /** 该去读的原文（相对路径提示） */
  read?: string
}

const PLAYBOOK: PlaybookEntry[] = [
  {
    id: 'aoe-self',
    re: /排除自身|排除施法者|不伤自己|不伤及自己|aoe|范围|半径|模板|sphere|cone|radius|emanation|球状|锥状/i,
    title: 'AoE 以自身为心时要排除施法者',
    verdict:
      'target.affects.type 必须是 "self" 且 special 必须是 "-self"（**带减号**，多值用 ";" 分隔）。' +
      '写成 type:"creature"+special:"-self" 或 special:"self" 都**不生效**（midi 源码是精确匹配 ["-self"]）。',
    read: '资料库/FVTT-monster-spec-v2_1.md 的 §779/:785/:1049（枯萎吐息是标准范例）；模块/飞书/施展AOE法术时排除自身.md 整篇专讲',
  },
  {
    id: 'scene-padding',
    re: /墙|wall|padding|留白|场景|scene|画布|越界|地图/i,
    title: '场景 padding 与墙体坐标空间',
    verdict:
      '墙坐标活在图"画布空间"里：x_img = x_canvas - padX，padX = Math.ceil(padding * width / gridSize) * gridSize（padY 同理）。' +
      'v13 里 Scene.getDimensions **不存在**，探针只能 Scene.create 后读 .dimensions。' +
      'scene.toObject().walls **取不到墙**（要用 scene.walls）。**越界墙不要删** —— 那往往是 padding 造成的假越界。',
    read: '坑表 L265 / L266',
  },
  {
    id: 'loot-activities',
    re: /loot|宝物|物品类型|改类型|activities|活动|type.*改/i,
    title: 'dnd5e 5.3.3：loot 不支持 activities，type 不可改',
    verdict:
      'loot 类型写 system.activities 不报错也**不生效**，update({type:"tool"}) 返回 false。' +
      '解法：读 toObject() → 手拼新 data（type:"tool"，system 只留 description/source/quantity/weight/price/rarity/identified + type/properties/uses/activities）→ Item.create → it.delete()。',
    read: '坑表 L263',
  },
  {
    id: 'collection-set',
    re: /activities|collection|set|join is not|语言|languages|damage\.base|types/i,
    title: 'Collection / Set 混用会静默判空',
    verdict:
      'system.activities 是 **Collection**：Object.keys().length 恒 0，要用 .size。' +
      'system.damage.base.types、traits.languages.value 是 **Set**：.join() 抛 "join is not a function"，要 Array.from()。',
    read: '坑表 / 资料库/FVTT-data-dict-v9_1.md',
  },
  {
    id: 'enricher',
    re: /描述|enricher|reference|condition|富文本|uuid|文本|卡面/i,
    title: '富文本 enricher 的两个静默失效',
    verdict:
      '@condition[中文] **不是** dnd5e 注册的 enricher（注册表只有 /attack /save /damage /heal /item /skill /tool /check /concentration /award + [[lookup]] + [[language]] + @UUID[] + &Reference[]）→ 卡面原样显示生串。' +
      '&reference[Prone] 会被 dnd5e 存成 &amp;reference[…] 导致正则匹配不到 → **富文本里一律直接写中文条件名**，不写 &。' +
      '⚠️ 连字符要用 ASCII "-"，中文全角"－"不算。',
    read: '坑表 L270 / L272',
  },
  {
    id: 'icons',
    re: /图标|icon|img|svg|图片|配图/i,
    title: '图标一律 webp 真源，禁 svg',
    verdict:
      '先 foundry_search_icon{keyword:"sword"} 检索、把候选看一遍挑一张，再填 img。' +
      '禁用 icons/svg/（118 条抽象方块）与 systems/dnd5e/icons/svg/（237 条 UI 图）—— 用户已明确要求"不要用 SVG"。' +
      '整词搜不到就换词根：longsword→sword、warhammer→hammer、quarterstaff→staff。',
    read: '资料库/icon-map（13 大类对照表）',
  },
  {
    id: 'aa-anim',
    re: /动画|音效|animation|autoanimations|\baa\b|sound|jb2a|psfx/i,
    title: 'AA 动画与音效（标配，不用用户提）',
    verdict:
      '批量配法：读 game.settings.get("autoanimations","aaAutorec-melee")（120 条）/ "aaAutorec-range"（159 条），' +
      '按物品 system.type.baseItem 映射后 deepClone 写进 flags.autoanimations。' +
      'sound 是 7 字段（enable/file/volume/delay/startTime/repeat/repeatDelay），只写 {enable:false} 等于没配。' +
      '路径不许猜：Sequencer.Database.entryExists("jb2a.xxx") 返回路径串=存在、undefined=不存在。',
    read: '坑表 L274；foundry_reference{topic:"fx-anim"}',
  },
  {
    id: 'execjs',
    re: /execute.?js|世界内|脚本|forbidden|禁用词|relay|宏/i,
    title: 'execute_js 的 24 条禁用词是纯文本扫描',
    verdict:
      'relay 用正则扫**整个脚本文本**（注释、字符串、变量名里出现也算），命中只报 "Script contains forbidden patterns" 不报是哪个词。' +
      '高危词：Proxy（含 ProxyToken 之类子串）、Function(、globalThis、&（连正则里的都算）、apiKey、game.settings.set、localStorage、eval(、atob(、import(。' +
      '& 可用 String.fromCharCode(38) 表达字符；globalThis 可按所需对象改用 game/window。' +
      'game.settings.set 被该通道禁用时，先查模块专用工具或由用户在设置界面修改；game.settings.settings 是设置注册表，不是可调用函数。',
    read: '坑表 L270；foundry_reference{topic:"exec-js"}',
  },
  {
    id: 'upload',
    re: /上传|upload|图片|base64|文件|素材/i,
    title: '上传文件走 relay /upload',
    verdict:
      'POST {relay}/upload**?clientId=**（clientId 必须走 query string，放 body 报 "Invalid client ID"），' +
      'body: {fileData:"data:<mime>;base64,<b64>", filename, path, source:"data", mimeType, overwrite:true}。' +
      'fileData **必须是 data URL**，纯 base64 报 "Invalid file data format: must be a data URL with base64 content"。' +
      '大图不要走工具参数（会撑爆上下文），用脚本直传。',
    read: '坑表 L267',
  },
  {
    id: 'path-encode',
    re: /token|立绘|图片路径|texture|编码|encodeuri|文件名/i,
    title: '中文资源路径不能二次编码',
    verdict:
      'FilePicker.browse 返回的是**已编码**路径；写进 texture.src 前要 decodeURIComponent 存中文原路径，' +
      '否则 %25 二次编码 → 404。src 里已含 %XX 时也不要再 encodeURI。',
    read: '坑表 L271',
  },
  {
    id: 'ac-armor',
    re: /\bac\b|护甲|armor|防御|甲|盾/i,
    title: 'AC 与基础护甲判据',
    verdict:
      'ac.calc 用 "flat" 会**吞掉所有 AC 加值**（AE 的 ac.bonus 被吃且不报错）→ 用 "default" + 真装备甲。' +
      '基础甲判据：String(system.armor.magicalBonus||"").trim()==="" 且 !system.rarity（**基础甲 rarity 是空字符串不是 common**）。' +
      '盾牌也必须 equipped=true 才算 AC。',
    read: '坑表 L268 / L269',
  },
  {
    id: 'midi-dialog',
    re: /midi|completeitemuse|弹窗|dialog|卡住|掷伤害/i,
    title: 'midi 跑带伤害的豁免活动会开原生 dialog 卡死',
    verdict:
      'MidiQOL.completeItemUse / completeActivityUse 跑这类活动会弹 dnd5e **原生 <dialog>** 等 GM 点「掷伤害」，Promise 永不 resolve。' +
      '原生 dialog 不在 ui.windows 里，只能 document.querySelectorAll("dialog[open]").forEach(d=>d.close()) 收尾。',
    read: '坑表 L276',
  },
  {
    id: 'effectmacro',
    re: /effectmacro|效果宏|activeeffect|特殊时长|dae|被动效果/i,
    title: 'effectmacro / DAE 的写法',
    verdict:
      'effectmacro 键 = flags.effectmacro.<type>.script，存**裸语句体**（箭头函数会整段不执行）；14 种 type：onCreate/onDelete/onTurnStart/onTurnEnd/onEachTurn/onRoundStart/…' +
      '它的 _callMacro 有 catch 会**吞错**，脚本静默不跑、外部 try/catch 也拿不到 → 只能最小脚本逐行试。' +
      '带 statuses 的 AE 要用 actor.createEmbeddedDocuments("ActiveEffect",[…])，v13 里 ActiveEffect.create 会报 "does not exist"。',
    read: '坑表 L280',
  },
  {
    id: 'roll-data',
    re: /save|豁免|abilities|公式|rolldata|@mod|dc/i,
    title: '取属性加值的正确姿势',
    verdict:
      'getRollData().abilities.con.save 是**对象** {roll,value} 不是数字 → new Roll("1d20+@abilities.con.save") 会抛 Unresolved StringTerm。' +
      '要总加值用 Number(actor.system.abilities.con.save?.value || 0) 再塞进 Roll 的 data；@abilities.con.mod 才是数字。',
    read: '坑表 L279；foundry_reference{topic:"roll-data"}',
  },
  {
    id: 'bulk',
    re: /批量|batch|408|超时|几百|逐条/i,
    title: '批量操作要世界内循环 + 分批',
    verdict:
      '逐条 await item.update() 会把 relay 拖死（408）；世界内一次循环改，每 30 条 await 一个 ~90ms 的 setTimeout。' +
      '⚠️ 超时 ≠ 没执行 —— 先回读看数据在不在，别直接改参数重跑（会造重复）。',
    read: 'foundry_reference{topic:"bulk"}',
  },
  {
    id: 'spell-pack',
    re: /法术|spell|不全包|srd|克隆|cloned/i,
    title: '法术要从"用户的包"里拿',
    verdict:
      '用户世界的「DND5E不全包」= 模块 id **dnd5e_classpack**，法术包 dnd5e_classpack.spell。' +
      'dnd5e.spells 是 SRD（另一套图标与译名）。旧条目的 flags 带 plutonium-cn 就说明当初导错了。' +
      '克隆：fromUuid(entry.uuid) → toObject() → 删 _id/_stats → system.preparation.mode="innate" → Item.create([o],{parent:actor})。',
    read: '注意不全包译名与本项目不同：次等复原术→次级复原术、支配类人→支配人类',
  },
  {
    id: 'samples',
    re: /样本|sample|照抄|模板|参考实例/i,
    title: '先找同类真实样本再动手',
    verdict:
      'foundry_knowledge{topic:"samples"} 列索引 → 找同类实体 JSON 照抄结构改数值。' +
      '**0 实例的键名禁止写进任何东西**（历史教训：flags.midi-qol.DamageBonus 是我编的）。',
    read: '资料库/实战坑表-47条实战验证.md',
  },
  {
    id: 'token-vision',
    re: /视野|vision|黑暗视觉|displayname|悬停|显名/i,
    title: 'token 视野与显示名',
    verdict:
      'prototypeToken.sight.visionMode 恒写 **"basic"**（写 darkvision 屏幕会变黑白，用户亲验否掉）。' +
      'displayName 是数字枚举：20=拥有者悬停、30=悬停所有人、50=始终。只填 system.attributes.senses 而不配 detectionModes → **token 全瞎**。',
    read: '坑表 / 工作铁律第 9、10 条',
  },
  {
    id: 'folder',
    re: /文件夹|folder|分类|归档|整理/i,
    title: '文件夹字段是文档对象不是 id',
    verdict:
      'scene.folder / actor.folder / item.folder 拿到的是 **Folder 文档对象**，判等要 s.folder?.id / s.folder?.name，' +
      '直接和字符串比会永远不等（这是"以为都归好类了其实没有"的经典来源）。Folder.color 可以上色做视觉分区。',
    read: '工作铁律',
  },
  {
    id: 'levelup',
    re: /建卡|角色卡|升级|advancement|等级|授予|子职|ItemGrant/i,
    title: 'advancement 与建卡 / 子职制作',
    verdict:
      '① 升级应用：advancement.apply() **只改内存**，绕过升级向导 = 僵尸物品（客户端看着完整、服务器从没收到，之后 update/delete 全报 Item "xxx" does not exist）；正确姿势是影子卡算 → 真卡收，且 createEmbeddedDocuments 必须传 {keepId:true}。' +
      '② 手写子职/种族/背景：system.advancement 必须是**数组**（写成对象 {id:{...}} 会静默退回空数组导致升级选项全空）；先建子特性 Item 取真实 uuid 并判空后再写入父级 ItemGrant.configuration.items；子职必填 classIdentifier；特性 Item 勿写 advancement:{}。',
    read: '资料库/血的教训/血的教训-建卡与升级授予篇.md；foundry_reference{topic:"activity-types"} / {topic:"pitfalls"}',
  },
  {
    id: 'automation-debug',
    re: /自动化.*不生效|不触发|不自动|没扣血|没上状态|客户端开关|roll automation|workflow\.aborted/i,
    title: '自动化不生效先查开关与依赖，再跑探针',
    verdict:
      '先查 Midi-QOL 客户端设置「Enable roll automation support」及 GM/玩家自动掷骰与自动应用伤害/效果开关；命中上状态链强依赖 DAE 模块（见 daelink）；行动版 OverTime 单独勾 Is Over Time 不触发（须配 AE Override flags.midi-qol.ActivityOverTime）。' +
      '定位仍不明时先跑 F12 探针（foundry_reference{topic:"probe"}），别猜数据改 30 版；复杂自动化按 7 项实测矩阵验收且静态校验与游戏内实测分开报告。',
    read: 'foundry_reference{topic:"verify"} / {topic:"probe"} / {topic:"daelink"}',
  },
  {
    id: 'lh-engine',
    re: /lh-engine|lhdeath|引擎|不死坚韧|集群战术|自爆|deaththroes/i,
    title: '通用特性先查现成实现；lh-engine 仅供已确认加载的世界',
    verdict:
      '按当前世界查：官方 dnd5e → midi-qol → DAE → AC5E / Effect Macro / Aura Effects / Convenient Effects → CPR / GPS / MISC。' +
      '先读 foundry_reference{topic:"cpr"} 并枚举当前 CPR 的全量宏，不只看通用特性；' +
      '例如当前版本若提供 undeadFortitude / packTactics / genericRegeneration，可检查其配置是否满足需求。' +
      'lh-engine 是特定世界的自研方案，只有查到当前世界已加载的实现及适用参数才使用；0 条引用不能证明引擎存在，也不能证明它不存在。未命中手册的新效果仍可继续查证并实现。',
    read: 'foundry_reference{topic:"cpr"}；foundry_knowledge{topic:"learned", query:"lh-engine"}（历史记录需核对当前世界）',
  },
]

/** 命中的任务手册条目 */
function matchPlaybook(task: string): PlaybookEntry[] {
  const t = String(task || '')
  const hits = PLAYBOOK.filter((p) => p.re.test(t))
  // 最多 6 条，避免把输出撑爆
  return hits.slice(0, 6)
}

// ── 检索 ─────────────────────────────────────────────────

interface Hit {
  label: string
  rel: string
  line: number
  text: string
  read: KnowledgeRead
}

export interface KnowledgeRead {
  topic: string
  file?: string
  query?: string
}

interface KeywordResult {
  kw: string
  files: number
  hits: Hit[]
}

function searchKeyword(docs: Doc[], kw: string, perFile = 3, maxFiles = 4): KeywordResult {
  const q = kw.toLowerCase()
  const byFile = new Map<string, Hit[]>()
  let total = 0
  for (const d of docs) {
    if (byFile.size >= maxFiles && !byFile.has(d.label)) continue
    let n = 0
    for (let i = 0; i < d.lines.length; i++) {
      const line = d.lines[i]
      if (line.length > 4000) continue
      if (!line.toLowerCase().includes(q)) continue
      if (!byFile.has(d.label)) byFile.set(d.label, [])
      const arr = byFile.get(d.label)!
      if (arr.length >= perFile) break
      const read: KnowledgeRead = d.topic === 'learned' ? { topic: 'learned', query: kw } : { topic: d.topic, file: d.rel }
      arr.push({ label: d.label, rel: d.rel, line: i + 1, text: line.trim().slice(0, MAX_LINE_CHARS), read })
      n++
      total++
      if (n >= perFile) break
    }
    if (byFile.size >= maxFiles) break
  }
  const hits: Hit[] = []
  for (const arr of byFile.values()) hits.push(...arr)
  return { kw, files: byFile.size, hits }
}

export interface StartTaskResult {
  content: string
  task: string
  keywords: string[]
  playbook: string[]
  hits: number
  files: number
  gate: string
  references: Array<{ label: string; line: number; read: KnowledgeRead }>
  sessionId?: string
  scope: 'session' | 'registration'
}

/**
 * 开工查证 + 开闸。
 * @param task 任务描述（中文口语即可）
 * @param extra 追加关键词（可选）
 * @param localKnowledgeDir 本机资料库目录（由 index.ts 注入）
 * @param budget 本次开闸允许的写操作额度
 */
export async function startTask(
  task: string,
  extra: string,
  localKnowledgeDir: string,
  budget: number,
): Promise<StartTaskResult> {
  const taskText = String(task || '').trim()
  // 索引读不到也绝不能把用户锁死 —— 降级成空索引，闸门照开（下面的 openGate 一定会执行到）
  let docs: Doc[] = []
  try {
    docs = getCorpus(localKnowledgeDir)
  } catch (e) {
    docs = []
    console.warn('[dsh-foundry-vtt] gate 索引构建失败（降级为空索引继续开闸）:', e)
  }
  const kws = keywordsOf(taskText + ' ' + String(extra || ''))
  const playbook = matchPlaybook(taskText + ' ' + String(extra || ''))

  const out: string[] = []
  out.push('════ 开工查证 ════')
  out.push('任务：' + (taskText || '(空)'))
  out.push('索引：' + corpusStats.files + ' 个文件 / ' + Math.round(corpusStats.bytes / 1024) + ' KB（磁盘直扫，非语义检索）')
  out.push('')

  // ① 任务手册（最高优先级：能直接抄）
  if (playbook.length) {
    out.push('★★ 命中任务手册 ' + playbook.length + ' 条 —— 先核对版本、模块与适用前提；这些是流程参考，不是效果白名单 ★★')
    for (const p of playbook) {
      out.push('')
      out.push('▸ [' + p.id + '] ' + p.title)
      out.push('  结论：' + p.verdict)
      if (p.read) out.push('  去读：' + p.read)
    }
    out.push('')
  } else {
    out.push('（任务手册没命中 —— 说明这事可能是新类型，下面按关键词扫原文）')
    out.push('')
  }

  // ② 关键词扫全库（1.9.0：每词最多 3 个文件 × 2 行、只展示最精确的 4 个词，控制开工固定开销）
  const results: KeywordResult[] = []
  for (const kw of kws) {
    const r = searchKeyword(docs, kw, 2, 3)
    if (r.hits.length) results.push(r)
  }
  // 精确优先：命中文件少、行多的排前面
  results.sort((a, b) => a.files - b.files || b.hits.length - a.hits.length || b.kw.length - a.kw.length)
  const shown = results.slice(0, 4)
  const usedKeys = new Set<string>()
  const references: StartTaskResult['references'] = []

  if (shown.length) {
    out.push('—— 关键词命中原文（按「命中文件少 = 更精确」排序）——')
    for (const r of shown) {
      out.push('')
      out.push('关键词「' + r.kw + '」→ ' + r.files + ' 个文件 / ' + r.hits.length + ' 行')
      for (const h of r.hits) {
        const sig = h.label + ':' + h.line
        if (usedKeys.has(sig)) continue
        usedKeys.add(sig)
        out.push('  ■ ' + h.label + '  L' + h.line)
        out.push('     ' + h.text)
        out.push('     读全文：foundry_knowledge' + JSON.stringify(h.read))
        references.push({ label: h.label, line: h.line, read: h.read })
      }
    }
    out.push('')
  } else {
    out.push('关键词一个都没命中 —— 换个说法重跑（中英文各试一次：如「建卡」/「advancement」）。')
    out.push('')
  }

  const totalFiles = results.reduce((s, r) => s + r.files, 0)
  const totalHits = results.reduce((s, r) => s + r.hits.length, 0)

  // ③ 开闸
  const g = openGate(taskText, playbook.map((p) => p.title), budget)
  out.push('════ 闸门已开 ════')
  out.push(g)
  out.push('')
  out.push('需要全文时按「读全文」参数读取；手册未覆盖的需求可继续查证实现。实测确认的新坑或成功做法 → foundry_learn{action:"add", kind:"recipe", title, cause, fix}。')
  const sessionId = taskSessionId()
  if (!sessionId) out.push('作用域：当前工具注册连接（宿主未提供会话身份）；不要把它表述为跨连接或逐聊天认证。')

  return {
    content: out.join('\n'),
    task: taskText,
    keywords: kws.slice(0, 12),
    playbook: playbook.map((p) => p.id),
    hits: totalHits,
    files: totalFiles,
    gate: g,
    references,
    ...(sessionId ? { sessionId } : {}),
    scope: sessionId ? 'session' : 'registration',
  }
}

// ── 闸门状态 ─────────────────────────────────────────────

interface GateState {
  task: string
  at: number
  lastTouch: number
  budget: number
  used: number
  playbook: string[]
  targetKey?: string
  /** 本次开闸内已经展示过的一次性提示（如完整 researchCheck） */
  shown?: Set<string>
}

/** 最近一次完整查证（用于轻量续期：同一任务、窗口期内、目标未变时不必重新输出资料） */
interface ResearchRecord {
  task: string
  at: number
  playbook: string[]
  targetKey?: string
}
const RENEW_WINDOW_MS = 3 * 60 * 60 * 1000
const lastResearch = new WeakMap<object, ResearchRecord>()

/** 开闸后有效时长 */
const GATE_TTL_MS = 45 * 60 * 1000
/** 空闲多久算「换了个会话」→ 自动关闸 */
const GATE_IDLE_MS = 20 * 60 * 1000
/** 默认写操作额度点 */
const DEFAULT_BUDGET = 25

/** execute_js 一次能干很多事，按 3 倍计 */
const COST: Record<string, number> = { foundry_execute_js: 3 }

const gates = new WeakMap<object, GateState>()

function activeGate(): { gate?: GateState; reason?: string } {
  const owner = taskOwner()
  const gate = gates.get(owner)
  if (!gate) return {}
  const now = Date.now()
  const reason = now - gate.at > GATE_TTL_MS
    ? '上次开工查证已超过 45 分钟'
    : now - gate.lastTouch > GATE_IDLE_MS ? '空闲超过 20 分钟，需要重新确认任务' : undefined
  if (reason) {
    gates.delete(owner)
    return { reason }
  }
  return { gate }
}

function openGate(task: string, playbook: string[], budget: number): string {
  const b = Number.isFinite(budget) && budget > 0 ? Math.max(1, Math.floor(budget)) : DEFAULT_BUDGET
  gates.set(taskOwner(), { task, at: Date.now(), lastTouch: Date.now(), budget: b, used: 0, playbook })
  lastResearch.set(taskOwner(), { task, at: Date.now(), playbook })
  return (
    '✅ 已开闸：任务「' + (task || '未命名') + '」｜额度 ' + b + ' 额度点 ｜ 有效期 45 分钟' +
    '（空闲 20 分钟自动关闸，额度用完自动关闸 → 重跑 foundry_start_task 即可续）'
  )
}

/**
 * 轻量续期：同一会话、同一任务、最近一次完整查证在 3 小时内且目标世界未变时，
 * 直接重开额度，不再重复输出检索资料。条件不满足返回 null，调用方应执行完整查证。
 */
export function renewGate(task: string, budget: number): string | null {
  const owner = taskOwner()
  const rec = lastResearch.get(owner)
  if (!rec || Date.now() - rec.at > RENEW_WINDOW_MS) return null
  const want = String(task || '').trim()
  if (want && want !== rec.task) return null
  const prev = gates.get(owner)
  const b = Number.isFinite(budget) && budget > 0 ? Math.max(1, Math.floor(budget)) : DEFAULT_BUDGET
  gates.set(owner, { task: rec.task, at: Date.now(), lastTouch: Date.now(), budget: b, used: 0, playbook: rec.playbook, targetKey: prev?.targetKey ?? rec.targetKey })
  const left = Math.max(0, Math.floor((RENEW_WINDOW_MS - (Date.now() - rec.at)) / 60000))
  return '✅ 已续期：任务「' + rec.task + '」｜额度 ' + b + ' 点｜沿用 ' + Math.floor((Date.now() - rec.at) / 60000) + ' 分钟前的查证（续期窗口还剩 ' + left + ' 分钟；换任务或换世界需完整查证）'
}

/** 本次开闸内某个提示是否第一次出现（用于长提示只展示一次） */
export function gateFirst(flag: string): boolean {
  const { gate } = activeGate()
  if (!gate) return true
  gate.shown ??= new Set()
  if (gate.shown.has(flag)) return false
  gate.shown.add(flag)
  return true
}

/** 只读工具调用：刷新活跃时间（防止「一直只读」被判定空闲） */
export function touchGate(): void {
  const { gate } = activeGate()
  if (gate) gate.lastTouch = Date.now()
}

function refuseText(toolName: string, why: string): string {
  return (
    '当前任务需要重新查证，' + toolName + ' 的这次写请求未提交：' + why + '。\n' +
    '这不表示该效果不支持。用当前任务重新查证即可继续，批量工程可设置适合的 budget：\n' +
    '  foundry_start_task{ task: "<你要做的事，中文口语说清，例：给焚身爆的 AoE 排除施法者>" }\n' +
    '同一任务 3 小时内、目标世界未变时可轻量续期：foundry_start_task{ task: "<原任务>", renew: true }（只回一行，不重复输出资料）。\n' +
    '手册未收录的新效果也可查证实现；明确未提交的预检失败和纯预览不扣额度。\n' +
    '不许用 pwsh 直调 relay 或其他通道绕过查证。'
  )
}

/**
 * 写操作前的闸门检查。
 * @returns null = 放行；非 null = 拒绝文案（调用方必须原样返回给 AI，不执行实际操作）
 */
export function gateBlock(toolName: string, options: { consume?: boolean; checkBudget?: boolean; targetKey?: string } = {}): string | null {
  const { gate, reason } = activeGate()
  if (!gate) return refuseText(toolName, reason ?? '当前会话或工具连接还没跑过 foundry_start_task')
  if (options.targetKey && gate.targetKey && options.targetKey !== gate.targetKey) {
    return refuseText(toolName, '目标世界或版本已变化，请为当前目标重新查证')
  }
  const cost = COST[toolName] ?? 1
  if (options.checkBudget !== false && gate.used + cost > gate.budget) {
    return refuseText(toolName, '「' + gate.task + '」剩余额度 ' + (gate.budget - gate.used) + '/' + gate.budget + '，本次需要 ' + cost + '；可重跑 foundry_start_task 续办并调整 budget')
  }
  if (options.targetKey) {
    gate.targetKey = options.targetKey
    const rec = lastResearch.get(taskOwner())
    if (rec) rec.targetKey = options.targetKey
  }
  if (options.consume !== false) gate.used += cost
  gate.lastTouch = Date.now()
  return null
}

/** 当前额度，用于在写操作返回值里提醒（快用完时才返回，不占篇幅） */
export function gateWarn(): string {
  const { gate } = activeGate()
  if (!gate) return ''
  const left = gate.budget - gate.used
  if (left > 5) return ''
  return '闸门剩余额度 ' + left + ' 额度点（用完可 foundry_start_task{task, renew:true} 轻量续期）'
}

/** 只读用：当前闸门状态一句话 */
export function gateStatus(): Record<string, unknown> {
  const { gate, reason } = activeGate()
  if (!gate) return { open: false, ...(reason ? { reason } : {}) }
  return {
    open: true,
    task: gate.task,
    used: gate.used,
    budget: gate.budget,
    unit: 'points', remaining: gate.budget - gate.used, costs: {default:1,foundry_execute_js:3},
    estimatedCalls: {default:Math.floor(gate.budget-gate.used),foundry_execute_js:Math.floor((gate.budget-gate.used)/3)},
    idleMinutesLeft:Math.max(0,Math.floor((GATE_IDLE_MS-(Date.now()-gate.lastTouch))/60000)),
    renew:{tool:'foundry_start_task',args:{task:gate.task,budget:gate.budget,renew:true}},
    minutesLeft: Math.max(0, Math.floor((GATE_TTL_MS - (Date.now() - gate.at)) / 60000)),
  }
}

/** 测试/自检用：强制关闸 */
export function closeGate(): void {
  gates.delete(taskOwner())
}

/** 测试/自检用：索引统计 */
export function corpusInfo(): { files: number; kb: number; builtAt: number } {
  return { files: corpusStats.files, kb: Math.round(corpusStats.bytes / 1024), builtAt: corpusBuiltAt }
}

/** 任务手册清单（供 foundry_howto 之类的工具列举） */
export function playbookList(): Array<{ id: string; title: string }> {
  return PLAYBOOK.map((p) => ({ id: p.id, title: p.title }))
}
