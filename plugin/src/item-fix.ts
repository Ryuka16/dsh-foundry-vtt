/**
 * 1.9.0 精修专用工具：
 *   foundry_item_fix_context —— 一次调用拿齐「物品自动化骨架 + 5E 规则原文 + CPR/GPS/MISC 同名现成实现 + 相关坑表」。
 *   foundry_item_test        —— 在临时隔离场景里用临时施法者和两个靶子真实施放一次，返回精简结论后自动清理。
 *
 * 为什么要有：修一个法术以前要 search → get_entity 全文（冰刃 2.4 万字符）→ 查规则 → 查 CPR → 写测试脚本 →
 * 读结果，五六轮调用、每轮都把大段 JSON 留在上下文里。这里把确定性的部分全部在本地 / 浏览器内做完，
 * 只把「改哪里、对不对」需要的字段交给模型。
 *
 * 测试工具沿用本机已验收脚本（不全包「十条法术-现场流程-v4」）的调用方式：
 * MidiQOL.completeActivityUse + targetConfirmation:never + 弹框看门狗 + 模板自动放置，
 * 并按「跑批零污染六源」做法放在临时场景里：场景、角色、聊天消息、召唤物在 finally 中删除，GM 视图恢复原场景。
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { scanForbidden } from './tools-extra.js'
import { noteResearch } from './research-log.js'
import { learnedDigest } from './knowledge.js'
import { keywordsOf } from './gate.js'

type Args = Record<string, unknown>
export interface ItemFixHelpers {
  makeTool: (name: string, description: string, properties: Record<string, unknown>, required: string[], execute: (args: Args) => Promise<unknown>) => { name: string }
  callRelay: (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, opts?: { query?: Record<string, unknown>; body?: unknown }) => Promise<unknown>
  asObject: (v: unknown) => Record<string, unknown>
  targetingQuery: (args: Args) => Record<string, string | undefined>
  readRulesDir: () => string
}

const LIB_DIR = dirname(fileURLToPath(import.meta.url))

// ── 5E 规则纯文本检索（进程内缓存）──────────────────────────
interface RuleDoc { rel: string; lines: string[] }
let rulesCache: { dir: string; docs: RuleDoc[] } | null = null

function loadRules(dir: string): RuleDoc[] {
  if (rulesCache && rulesCache.dir === dir) return rulesCache.docs
  const docs: RuleDoc[] = []
  const walk = (d: string, prefix: string) => {
    let entries: Array<import('node:fs').Dirent>
    try { entries = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = join(d, e.name), rel = prefix ? prefix + '/' + e.name : e.name
      if (e.isDirectory()) walk(p, rel)
      else if (/\.txt$/i.test(e.name)) {
        try {
          if (statSync(p).size > 2_000_000) continue
          docs.push({ rel, lines: readFileSync(p, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/) })
        } catch { /* 单个文件读不到不影响整体 */ }
      }
    }
  }
  if (dir && existsSync(dir)) walk(dir, '')
  rulesCache = { dir, docs }
  return docs
}

/** 拆物品名：「冰刃 Ice Knife」→ cn=冰刃, en=Ice Knife */
export function splitName(name: string): { cn: string; en: string } {
  const s = String(name || '')
  const en = (s.match(/[A-Za-z][A-Za-z'’\- :]*[A-Za-z]/g) || []).join(' ').replace(/\s+/g, ' ').trim()
  const cn = s.replace(/[A-Za-z'’\-:()（）]+/g, ' ').replace(/\s+/g, ' ').trim()
  return { cn, en }
}

const HEADER_RE = /^\S{1,30}[｜|]\s*[A-Za-z]/

/** 找规则原文：优先「中文名｜English」条目头所在的详述块；速查表只当补充出处。 */
export function findRuleText(dir: string, name: string, maxChars = 1400): { found: boolean; file?: string; line?: number; text?: string; alsoIn?: string[]; dir: string; note?: string } {
  const { cn, en } = splitName(name)
  if (!dir || !existsSync(dir)) return { found: false, dir, note: '规则纯文本目录不存在；在 config.json 设 rulesTextDir 或环境变量 FOUNDRY_RULES_TEXT_DIR' }
  const docs = loadRules(dir)
  const enLow = en.toLowerCase()
  type Cand = { doc: RuleDoc; i: number; score: number }
  const cands: Cand[] = []
  const also = new Set<string>()
  for (const doc of docs) {
    for (let i = 0; i < doc.lines.length; i++) {
      const line = doc.lines[i].trim()
      if (!line) continue
      const hasCn = cn && line.startsWith(cn)
      const hasEn = enLow && line.toLowerCase().includes(enLow)
      if (!hasCn && !hasEn) continue
      if (HEADER_RE.test(line) && (hasCn || hasEn)) {
        let score = (hasCn ? 4 : 0) + (hasEn ? 4 : 0)
        if (/详述|法术\/|专长|职业|种族|物品/.test(doc.rel)) score += 3
        if (/速查|列表/.test(doc.rel)) score -= 4
        cands.push({ doc, i, score })
      } else if (also.size < 6) also.add(doc.rel)
    }
  }
  if (!cands.length) return { found: false, dir, alsoIn: [...also].slice(0, 5), note: '没找到「' + (cn || en) + '」的条目头；可用 longhua-rag library_search(category="5E 规则") 换词再查' }
  cands.sort((a, b) => b.score - a.score)
  const best = cands[0]
  const out: string[] = []
  let chars = 0
  for (let j = best.i; j < best.doc.lines.length && j < best.i + 40; j++) {
    const line = best.doc.lines[j]
    if (j > best.i && HEADER_RE.test(line.trim())) break
    out.push(line)
    chars += line.length
    if (chars > maxChars) { out.push('…（截断，读原文：' + best.doc.rel + ' L' + (best.i + 1) + '）'); break }
  }
  for (const c of cands.slice(1, 5)) also.add(c.doc.rel + ':' + (c.i + 1))
  return { found: true, dir, file: best.doc.rel, line: best.i + 1, text: out.join('\n').replace(/\n{3,}/g, '\n\n').trim(), alsoIn: [...also].filter((x) => !x.startsWith(best.doc.rel + ':')).slice(0, 4) }
}

// ── CPR 映射表（随包发布）──────────────────────────────────
let cprMap: Array<{ collection: string; id: string; name: string; identifier: string; version?: string }> | null = null
function cprMapping() {
  if (cprMap) return cprMap
  try {
    cprMap = JSON.parse(readFileSync(join(LIB_DIR, 'knowledge-local', 'dnd5e_classpack-cpr-mapping.json'), 'utf8').replace(/^\uFEFF/, ''))
  } catch { cprMap = [] }
  return cprMap!
}

// ── 浏览器内脚本：物品骨架 + 现成实现候选（只读）───────────────
const CONTEXT_SCRIPT = `
const UUID = __UUID__;
const doc = await fromUuid(UUID);
if (!doc) return { error: 'NOT_FOUND', uuid: UUID };
if (doc.documentName !== 'Item') return { error: 'NOT_ITEM', documentName: doc.documentName };
const o = doc.toObject();
const prune = (v, depth = 0) => {
  if (depth > 12) return v;
  if (Array.isArray(v)) { const a = v.map(x => prune(x, depth + 1)).filter(x => x !== undefined); return a.length ? a : undefined; }
  if (v && typeof v === 'object') { const r = {}; for (const [k, x] of Object.entries(v)) { const p = prune(x, depth + 1); if (p !== undefined) r[k] = p; } return Object.keys(r).length ? r : undefined; }
  if (v === null || v === '' || v === false) return undefined;
  return v;
};
const cut = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n) + '…[共' + s.length + '字]' : s; };
const strip = h => String(h ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\\s+/g, ' ').trim();
const macroScopes = new Set(['itemacro', 'effectmacro']);
const slimFlags = (flags) => {
  const out = {}, other = [];
  for (const [scope, val] of Object.entries(flags ?? {})) {
    if (scope === 'autoanimations') { out[scope] = { isEnabled: val?.isEnabled, menu: val?.menu }; continue; }
    if (['midi-qol', 'dae', 'chris-premades', 'gambits-premades', 'midi-item-showcase-community', 'itemacro', 'effectmacro', 'dnd5e', 'automated-conditions-5e', 'ac5e', 'midiProperties', 'times-up', 'world'].includes(scope)) {
      const copy = JSON.parse(JSON.stringify(val ?? {}));
      const walk = (x) => { if (!x || typeof x !== 'object') return; for (const k of Object.keys(x)) { if (typeof x[k] === 'string' && (k === 'command' || k === 'script' || x[k].length > 300)) x[k] = cut(x[k], macroScopes.has(scope) || k === 'command' ? 240 : 300); else walk(x[k]); } };
      walk(copy);
      const p = prune(copy); if (p !== undefined) out[scope] = p;
    } else other.push(scope);
  }
  if (other.length) out._otherScopes = other;
  return out;
};
const sys = o.system ?? {};
const activities = Object.entries(sys.activities ?? {}).map(([id, a]) => {
  const c = JSON.parse(JSON.stringify(a));
  delete c.sort; delete c.img; delete c.description;
  c._key = id;
  if (c.flags) c.flags = slimFlags(c.flags);
  return prune(c);
});
const effects = (o.effects ?? []).map(e => prune({ _id: e._id, name: e.name, transfer: e.transfer, disabled: e.disabled, statuses: e.statuses, changes: e.changes, duration: e.duration, flags: slimFlags(e.flags), description: cut(strip(e.description), 120) }));
const system = prune({
  identifier: sys.identifier, source: sys.source ? { book: sys.source.book, rules: sys.source.rules } : undefined,
  level: sys.level, school: sys.school, properties: sys.properties, method: sys.method, preparation: sys.preparation,
  activation: sys.activation, range: sys.range, target: sys.target, duration: sys.duration, uses: sys.uses,
  damage: sys.damage, type: sys.type, requirements: sys.requirements, materials: sys.materials ? { value: sys.materials.value, consumed: sys.materials.consumed, cost: sys.materials.cost } : undefined,
});
const name = String(o.name ?? '');
const en = (name.match(/[A-Za-z][A-Za-z'’\\- :]*[A-Za-z]/g) || []).join(' ').replace(/\\s+/g, ' ').trim();
const cn = name.replace(/[A-Za-z'’\\-:()（）]+/g, ' ').replace(/\\s+/g, ' ').trim();
const premadeMods = ['chris-premades', 'gambits-premades', 'midi-item-showcase-community'];
const premade = [], sameName = [];
for (const p of game.packs) {
  if (p.documentName !== 'Item') continue;
  const isPremade = premadeMods.some(m => p.collection.startsWith(m + '.')) || premadeMods.includes(p.metadata?.packageName);
  for (const e of p.index) {
    const n = String(e.name ?? '');
    const hit = (en && n.toLowerCase().includes(en.toLowerCase())) || (cn && n.includes(cn));
    if (!hit) continue;
    const u = e.uuid ?? ('Compendium.' + p.collection + '.Item.' + e._id);
    if (u === UUID) continue;
    if (isPremade) { if (premade.length < 8) premade.push({ uuid: u, name: n, pack: p.collection }); }
    else if (sameName.length < 6) sameName.push({ uuid: u, name: n, pack: p.collection });
  }
}
const ident = o.flags?.['chris-premades']?.info?.identifier ?? null;
const guess = en ? en.toLowerCase().replace(/[^a-z0-9]+(.)/g, (m, c) => c.toUpperCase()).replace(/[^a-zA-Z0-9]/g, '') : null;
const macros = (typeof chrisPremades !== 'undefined' && chrisPremades?.macros) ? chrisPremades.macros : null;
const cprMacro = (id) => { const m = id && macros ? macros[id] : null; return m ? { identifier: id, name: m.name ?? null, version: m.version ?? null, passes: Object.keys(m).filter(k => ['midi', 'effect', 'aura', 'combat', 'movement', 'rest', 'equipment', 'region'].includes(k)) } : null; };
const modules = Object.fromEntries(['midi-qol', 'dae', 'chris-premades', 'gambits-premades', 'midi-item-showcase-community', 'automated-conditions-5e', 'effectmacro', 'times-up'].map(id => [id, game.modules.get(id)?.active ? (game.modules.get(id).version ?? true) : false]));
return {
  uuid: UUID, name, type: o.type, system, activities, effects, flags: slimFlags(o.flags),
  description: cut(strip(sys.description?.value), 500),
  premade: { identifierOnItem: ident, cprMacroOnItem: cprMacro(ident), cprMacroByName: ident === guess ? null : cprMacro(guess), compendium: premade },
  sameNameElsewhere: sameName,
  env: { foundry: game.version, system: game.system.id + ' ' + game.system.version, modules },
  omitted: 'null/空串/空数组/false 已省略；宏正文截断，读全文用 foundry_get_entity',
};
`

// ── 浏览器内脚本：隔离实测 ─────────────────────────────────
const TEST_SCRIPT = `
const OPT = __OPT__;
if (!game.user.isGM) return { error: 'NEED_GM', message: '需要 GM 客户端执行' };
const src = await fromUuid(OPT.uuid);
if (!src || src.documentName !== 'Item') return { error: 'NOT_ITEM', uuid: OPT.uuid };
const RUN = 'mcpItemTest' + foundry.utils.randomID(8);
const TAG = { flags: { world: { mcpItemTest: RUN } } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const prior = canvas.scene;
const before = { targets: [...game.user.targets].map(t => t.id), controls: (canvas.tokens?.controlled ?? []).map(t => t.id) };
const made = { scene: null, actors: [], messages: [], extraActors: [] };
const errors = [], warns = [], dialogs = [], trace = [];
const hooks = [];
const listen = (n, fn) => hooks.push([n, Hooks.on(n, fn)]);
let live = false, current = null, observer = null, ticker = null;
const oldErr = console.error;
const notifier = ui.notifications;
const oldNotify = notifier?.notify;
const onWinErr = ev => { if (live) errors.push(String(ev?.message ?? ev?.reason?.message ?? ev?.reason ?? ev).slice(0, 300)); };
const preExisting = new Set([...foundry.applications.instances.keys()]);
const seen = new WeakSet();
const report = { run: RUN, item: { uuid: OPT.uuid, name: src.name, type: src.type } };
try {
  console.error = (...a) => { if (live) errors.push(a.map(x => x?.stack ?? x?.message ?? String(x)).join(' ').slice(0, 300)); return oldErr.apply(console, a); };
  if (oldNotify) notifier.notify = (msg, type, o2) => { if (live && (type === 'warning' || type === 'error')) warns.push(String(msg).slice(0, 200)); return oldNotify.call(notifier, msg, type, o2); };
  window.addEventListener('error', onWinErr); window.addEventListener('unhandledrejection', onWinErr);
  listen('createChatMessage', (m, o2, uid) => { if (live && uid === game.user.id) made.messages.push(m.id); });
  listen('createActor', (a, o2, uid) => { if (live && uid === game.user.id && !made.actors.includes(a.id)) made.extraActors.push(a.id); });
  listen('dnd5e.preUseActivity', (a) => { if (current && a.actor?.id === current.casterId) trace.push(['preUse', a.type, a.name]); });
  listen('midi-qol.RollComplete', w => {
    if (!current || w?.actor?.id !== current.casterId) return;
    const nm = x => x?.tokenName ?? x?.actorName ?? canvas.tokens?.get(x?.tokenId)?.name ?? (x?.tokenUuid ? fromUuidSync(x.tokenUuid)?.name : null) ?? null;
    current.lastEventAt = Date.now();
    current.workflows.push({
      activity: w.activity?.name ?? null, type: w.activity?.type ?? null,
      aborted: !!w.aborted, action: w.currentAction?.name ?? null,
      attack: w.attackRoll ? [w.attackRoll.formula, w.attackRoll.total] : null,
      hit: [...(w.hitTargets ?? [])].map(t => t.name), targets: [...(w.targets ?? [])].map(t => t.name),
      saves: [...(w.saves ?? [])].map(t => t.name), failedSaves: [...(w.failedSaves ?? [])].map(t => t.name),
      damage: (w.damageRolls ?? []).map(r => [r.formula, r.total, r.options?.type ?? null]),
      applied: (w.damageList ?? []).map(x => [nm(x), x.oldHP, x.newHP, x.appliedDamage ?? x.totalDamage ?? null]),
    });
  });
  const abil = v => Object.fromEntries(['str', 'dex', 'con', 'int', 'wis', 'cha'].map(k => [k, { value: v }]));
  const roles = (Array.isArray(OPT.targets) && OPT.targets.length ? OPT.targets : ['fail', 'success']).filter(r => r === 'fail' || r === 'success');
  const scene = await Scene.create(foundry.utils.mergeObject({ name: '[MCP修复验收] ' + RUN, navigation: false, active: false, width: 2000, height: 1400, padding: 0, grid: { size: 100, distance: 5 }, tokenVision: false, fog: { exploration: false } }, TAG));
  made.scene = scene;
  const mk = async (label, data) => { const a = await Actor.create(foundry.utils.mergeObject(foundry.utils.mergeObject({ name: '[MCP修复验收] ' + label + '-' + RUN.slice(-4), type: 'npc', prototypeToken: { actorLink: true } }, data), TAG)); made.actors.push(a.id); return a; };
  const slots = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => ['spell' + i, { value: 4, override: 4 }]));
  const caster = await mk('施法者', { system: { abilities: abil(16), attributes: { hp: { value: 150, max: 150 }, spellcasting: 'int', spell: { level: 20 } }, details: { cr: 5 }, spells: slots } });
  const targetData = { fail: { ac: 1, save: '-30', label: '靶子-必失败' }, success: { ac: 50, save: '+30', label: '靶子-必成功' } };
  const actors = { caster };
  for (const r of roles) actors[r] = await mk(targetData[r].label, { system: { abilities: abil(10), attributes: { hp: { value: 150, max: 150 }, ac: { calc: 'flat', flat: targetData[r].ac } }, details: { cr: 1 }, bonuses: { abilities: { save: targetData[r].save } } } });
  const pos = { caster: [300, 700], fail: [700, 700], success: [800, 700] };
  const tds = [];
  for (const [r, a] of Object.entries(actors)) { const td = await a.getTokenDocument({ x: pos[r][0], y: pos[r][1] }); tds.push(foundry.utils.mergeObject(td.toObject(), TAG)); }
  await scene.createEmbeddedDocuments('Token', tds);
  await scene.view();
  for (let n = 0; n < 100 && (canvas.scene !== scene || !canvas.ready || scene.tokens.some(t => !t.object)); n++) await sleep(100);
  if (canvas.scene !== scene || !canvas.ready) throw Error('隔离场景未能加载到画布');
  const tok = r => scene.tokens.find(t => t.actorId === actors[r]?.id)?.object;
  const srcData = src.toObject(); delete srcData._id;
  const [item] = await caster.createEmbeddedDocuments('Item', [foundry.utils.mergeObject(srcData, TAG)]);
  const acts = item.system.activities?.contents ?? [];
  const activity = (OPT.activity && (item.system.activities.get(OPT.activity) ?? acts.find(a => a.name === OPT.activity))) || acts[0];
  if (!activity) throw Error('物品没有活动，无法实测');
  report.activity = { id: activity.id, name: activity.name, type: activity.type, all: acts.map(a => a.id + ':' + a.type) };
  tok('caster')?.control({ releaseOthers: true });
  let ts = roles.map(tok).filter(Boolean);
  const count = Number(activity.target?.affects?.count);
  if (!OPT.allTargets && Number.isInteger(count) && count > 0 && count < ts.length && !activity.target?.template?.type) { ts = ts.slice(0, count); report.targetNote = '活动只选 ' + count + ' 个目标，只选中 ' + ts.map(t => t.name).join('、') + '；其余靶子留在 5 尺内观察溅射/连带效果'; }
  canvas.tokens.setTargets(ts.map(t => t.id));
  const state = () => Object.fromEntries(Object.entries(actors).map(([r, a]) => [r, { hp: a.system.attributes.hp.value, ac: a.system.attributes.ac?.value ?? null, fx: a.effects.map(e => ({ id: e.id, name: e.name, statuses: [...e.statuses], rounds: e.duration?.rounds ?? null, seconds: e.duration?.seconds ?? null, disabled: e.disabled })) }]));
  const pre = state();
  current = { casterId: caster.id, workflows: [], lastEventAt: Date.now() };
  const targetCenter = (tok(roles[0]) ?? tok('caster')).center;
  const driver = () => {
    if (!live) return;
    for (const p of canvas.templates?.preview?.children ?? []) {
      if (seen.has(p) || typeof p._onConfirmPlacement !== 'function') continue;
      seen.add(p);
      try { p.document.updateSource({ x: targetCenter.x, y: targetCenter.y, direction: 0 }); trace.push(['template', p.document.t, p.document.distance]); Promise.resolve(p._onConfirmPlacement({ stopPropagation() {}, preventDefault() {}, interactionData: {}, data: {} })).catch(e => trace.push(['templateError', String(e)])); } catch (e) { trace.push(['templateError', String(e)]); }
    }
    for (const [id, app] of foundry.applications.instances) {
      if (preExisting.has(id) || !app.rendered || !app.element?.querySelectorAll || seen.has(app.element)) continue;
      if (!/Dialog/i.test(app.constructor.name)) continue;
      const btn = [...app.element.querySelectorAll('button,input[type=submit]')].find(b => ['normal', 'roll', 'use', 'confirm', 'ok', 'choose'].includes(b.dataset.action) || /^(确定|确认|确认选择|使用|掷骰|掷出|OK|Use|Roll)$/i.test(b.textContent?.trim() ?? ''));
      seen.add(app.element);
      dialogs.push({ cls: app.constructor.name, title: String(app.title ?? '').slice(0, 60), clicked: btn ? (btn.dataset.action ?? btn.textContent?.trim()) : null });
      if (btn) btn.click();
    }
  };
  live = true;
  observer = new MutationObserver(driver); observer.observe(document.body, { childList: true, subtree: true }); ticker = setInterval(driver, 80);
  const level = Number(OPT.level) || item.system.level || 0;
  let done = false, failure = null;
  const hasTemplate = !!activity.target?.template?.type;
  const midi = typeof MidiQOL !== 'undefined' && MidiQOL?.completeActivityUse;
  const usage = { spell: level > 0 && item.type === 'spell' ? { slot: 'spell' + level } : undefined, consume: { resources: false, spellSlot: false, action: false }, create: { measuredTemplate: hasTemplate } };
  report.mode = midi ? 'midi-qol' : 'dnd5e';
  const invoke = midi
    ? MidiQOL.completeActivityUse(activity.uuid, { ...usage, midiOptions: { targetsToUse: new Set(ts), targetUuids: ts.map(t => t.document.uuid), workflowOptions: { targetConfirmation: 'never', fastForwardDamage: true, fastForwardSaves: true, autoRollDamage: 'always', forceApplyEffects: true } } }, { configure: false }, { create: true, rollMode: 'gmroll', data: TAG })
    : activity.use(usage, { configure: false }, { create: true, rollMode: 'gmroll', data: TAG });
  Promise.resolve(invoke).then(() => { done = true; }).catch(e => { done = true; failure = String(e?.stack ?? e).slice(0, 400); });
  const wait = Math.min(20000, Math.max(1500, Number(OPT.waitMs) || 8000));
  const t0 = Date.now();
  while (Date.now() - t0 < wait) { if (done && Date.now() - current.lastEventAt > 900) break; await sleep(80); }
  await sleep(500);
  const post = state();
  report.timing = { ms: Date.now() - t0, completed: done, timeout: !done };
  if (failure) report.failure = failure;
  if (!done && midi) { const w = MidiQOL.Workflow?.getWorkflow?.(activity.uuid); if (w && !w.aborted) { try { w.aborted = true; } catch (e) {} } }
  report.workflows = current.workflows;
  const diff = (b, a) => { const ids = new Set(b.fx.map(x => x.id)); const idsA = new Set(a.fx.map(x => x.id)); return { added: a.fx.filter(x => !ids.has(x.id)).map(x => ({ name: x.name, statuses: x.statuses, rounds: x.rounds, seconds: x.seconds, ...(x.disabled ? { disabled: true } : {}) })), removed: b.fx.filter(x => !idsA.has(x.id)).map(x => x.name) }; };
  report.results = Object.fromEntries(Object.keys(actors).map(r => { const d = diff(pre[r], post[r]); return [r, { ac: post[r].ac, hp: [pre[r].hp, post[r].hp], effectsAdded: d.added, ...(d.removed.length ? { effectsRemoved: d.removed } : {}) }]; }));
  report.chatMessages = made.messages.length;
} catch (e) {
  report.error = String(e?.stack ?? e).slice(0, 500);
} finally {
  live = false;
  try { observer?.disconnect(); } catch (e) {}
  if (ticker) clearInterval(ticker);
  for (const [n, id] of hooks) Hooks.off(n, id);
  console.error = oldErr;
  if (oldNotify) notifier.notify = oldNotify;
  window.removeEventListener('error', onWinErr); window.removeEventListener('unhandledrejection', onWinErr);
  for (const [id, app] of foundry.applications.instances) if (!preExisting.has(id) && app.rendered && /Dialog/i.test(app.constructor.name)) { try { await app.close({ animate: false }); } catch (e) {} }
  try { canvas.templates?.preview?.removeChildren?.(); } catch (e) {}
  const cleanup = { kept: !!OPT.keep };
  try { canvas.tokens?.setTargets?.([]); } catch (e) {}
  if (prior && canvas.scene !== prior) {
    try { await prior.view(); for (let n = 0; n < 100 && (canvas.scene !== prior || !canvas.ready); n++) await sleep(100); canvas.tokens.setTargets(before.targets); for (const id of before.controls) canvas.tokens.get(id)?.control({ releaseOthers: false }); cleanup.viewRestored = canvas.scene === prior; } catch (e) { cleanup.viewError = String(e); }
  }
  if (!OPT.keep) {
    try { const ids = made.messages.filter(id => game.messages.get(id)); if (ids.length) await ChatMessage.deleteDocuments(ids); cleanup.messages = ids.length; } catch (e) { cleanup.messageError = String(e); }
    try { const ids = [...made.actors, ...made.extraActors].filter(id => game.actors.get(id)); if (ids.length) await Actor.deleteDocuments(ids); cleanup.actors = ids.length; } catch (e) { cleanup.actorError = String(e); }
    try { if (made.scene && game.scenes.get(made.scene.id)) { await made.scene.delete(); cleanup.scene = true; } } catch (e) { cleanup.sceneError = String(e); }
  } else cleanup.left = { scene: made.scene?.id ?? null, actors: made.actors, messages: made.messages.length };
  report.cleanup = cleanup;
}
report.dialogs = dialogs;
report.errors = errors.slice(0, 6);
if (errors.length > 6) report.errorsTotal = errors.length;
report.warnings = warns.slice(0, 6);
report.trace = trace.slice(0, 12);
return report;
`

function unwrapScript(raw: unknown): unknown {
  if (raw && typeof raw === 'object' && 'result' in (raw as Record<string, unknown>)) {
    const r = (raw as Record<string, unknown>).result
    if (typeof r === 'string') { try { return JSON.parse(r) } catch { return r } }
    return r
  }
  return raw
}

/** 把实测回执压成一句结论，模型先看结论再决定要不要看细节 */
export function verdictOf(rep: Record<string, unknown>): string {
  if (rep.error && !rep.results) return '❌ 未能执行：' + String(rep.error).split('\n')[0]
  const parts: string[] = []
  const wfs = (rep.workflows ?? []) as Array<Record<string, unknown>>
  const t = rep.timing as Record<string, unknown> | undefined
  if (t?.timeout) parts.push('⏱ 超时未完成')
  if (!wfs.length && rep.mode === 'midi-qol') parts.push('⚠ 未捕获到 midi 流程')
  for (const w of wfs) {
    const bits: string[] = []
    if (w.aborted) bits.push('中止')
    if (Array.isArray(w.attack)) bits.push('攻击 ' + (w.attack as unknown[])[1] + '，命中 ' + ((w.hit as string[]) ?? []).length + '/' + ((w.targets as string[]) ?? []).length)
    if (((w.saves as string[]) ?? []).length || ((w.failedSaves as string[]) ?? []).length) bits.push('豁免成功 ' + (w.saves as string[]).length + '、失败 ' + (w.failedSaves as string[]).length)
    const dmg = ((w.damage as unknown[][]) ?? []).map((d) => d[0] + '=' + d[1] + (d[2] ? d[2] : '')).join('+')
    if (dmg) bits.push('伤害 ' + dmg)
    parts.push('【' + String(w.activity ?? w.type ?? '流程') + '】' + (bits.join('，') || '无结算'))
  }
  const res = (rep.results ?? {}) as Record<string, { hp: [number, number]; effectsAdded: Array<{ name: string }> }>
  for (const [role, r] of Object.entries(res)) {
    const dmg = r.hp[0] - r.hp[1]
    const fx = r.effectsAdded.map((e) => e.name).join('、')
    parts.push(role + '：' + (dmg > 0 ? '-' + dmg + 'HP' : dmg < 0 ? '+' + -dmg + 'HP' : 'HP 不变') + (fx ? '，挂上 ' + fx : ''))
  }
  const errs = (rep.errors as unknown[] | undefined)?.length ?? 0
  const warns = (rep.warnings as unknown[] | undefined)?.length ?? 0
  if (errs) parts.push('控制台报错 ' + errs + ' 条')
  if (warns) parts.push('警告 ' + warns + ' 条')
  return parts.join('；')
}

export function registerItemFixTools(h: ItemFixHelpers, reg: (t: { name: string }) => void): void {
  const ctxScript = (uuid: string) => CONTEXT_SCRIPT.replace('__UUID__', JSON.stringify(uuid))

  reg(h.makeTool('foundry_item_fix_context',
    '精修入口（只读）：一次返回修一个物品/法术/特性所需的全部上下文 —— ① 自动化骨架（activities / effects / 自动化相关 flags，省略空值，宏正文截断）② 本机 5E 规则纯文本里的条目原文与出处行号 ③ CPR / GPS / MISC 合集里的同名现成实现与 CPR 宏登记 ④ 其他合集里的同名条目（可对照）⑤ 与该物品相关的坑表条目 ⑥ 当前世界版本与自动化模块状态。' +
    '代替 search + get_entity 全文 + 规则检索 + 查 CPR 的多轮调用；需要宏全文或描述 HTML 时再用 foundry_get_entity。',
    {
      uuid: { type: 'string', description: '物品 uuid（合集 Compendium.xxx.Item.id、世界 Item.id 或 Actor.x.Item.y）' },
      rules: { type: 'boolean', description: '是否检索 5E 规则原文，默认 true' },
      clientId: { type: 'string' },
    },
    ['uuid'],
    async (args: Args) => {
      const uuid = String(args.uuid ?? '').trim()
      if (!uuid) return { error: true, code: 'INVALID_ARGUMENT', message: 'uuid 必填' }
      const script = ctxScript(uuid)
      const bad = scanForbidden(script)
      if (bad.length) return { error: true, message: '内置脚本命中 relay 黑名单（插件缺陷）', hits: bad }
      const raw = h.asObject(await h.callRelay('POST', '/execute-js', { query: h.targetingQuery(args), body: { script } }))
      const ctx = unwrapScript(raw) as Record<string, unknown>
      if (!ctx || typeof ctx !== 'object') return { error: true, message: '浏览器未返回结果', raw }
      if (ctx.error) return { error: true, ...ctx }
      noteResearch('fix:' + String(ctx.name ?? uuid))
      const name = String(ctx.name ?? '')
      const out: Record<string, unknown> = { ...ctx }
      if (args.rules !== false) out.rules = findRuleText(h.readRulesDir(), name)
      // CPR 映射表：本包整理过的不全包 → CPR 宏对应关系
      const idMatch = /\.Item\.([A-Za-z0-9]{16})$/.exec(uuid)
      const mapped = cprMapping().filter((m) => (idMatch && m.id === idMatch[1]) || m.name === name).slice(0, 3)
      if (mapped.length) (out.premade as Record<string, unknown>).cprMapping = mapped
      const learned = await learnedDigest(keywordsOf(name + ' ' + splitName(name).cn + ' ' + String(ctx.type ?? '')), 4)
      if (learned.length) out.learned = learned.map((l) => l.line)
      out.next = '改动：foundry_patch_item / foundry_update_entity；改完用 foundry_item_test{uuid} 在隔离场景实测（需先 foundry_start_task）。'
      return out
    }))

  reg(h.makeTool('foundry_item_test',
    '隔离实测（写操作，需先 foundry_start_task，扣 1 点）：新建一个不激活、不进导航的临时场景，放一个临时施法者（20 级施法、各环 4 个法术位、不消耗资源）和靶子' +
    '（fail = AC 1 且豁免 -30，必中必失败；success = AC 50 且豁免 +30，必失手必成功；两靶相邻 5 尺），把物品复制到施法者身上真实施放一次（midi-qol 走 completeActivityUse，自动点弹框、自动放模板到第一个靶子），' +
    '记录命中/豁免/伤害/HP 变化/新挂效果/控制台报错/警告，然后删除临时场景、角色、本次聊天消息与召唤物并恢复 GM 视图。只返回精简回执（verdict 一句话结论 + 细节）。' +
    '不修改源物品；keep:true 可保留现场排查。自然 1/20 仍可能让必中/必失手出现 5% 偏差，结论以回执为准。',
    {
      uuid: { type: 'string', description: '要测的物品 uuid（合集/世界/角色身上均可；只复制，不改源）' },
      activity: { type: 'string', description: '活动 id 或名称，默认第一个活动' },
      level: { type: 'number', description: '施法环级（升环测试），默认物品本身环级' },
      targets: { type: 'array', items: { type: 'string', enum: ['fail', 'success'] }, description: '靶子，默认 ["fail","success"]。活动只选 N 个目标且无模板时只选中前 N 个，其余留在 5 尺内观察溅射' },
      allTargets: { type: 'boolean', description: 'true = 不管活动目标数，全部靶子都选中' },
      waitMs: { type: 'number', description: '最长等待毫秒，默认 8000，上限 20000' },
      keep: { type: 'boolean', description: 'true = 不清理现场（排查用，记得手动删）' },
      clientId: { type: 'string' },
    },
    ['uuid'],
    async (args: Args) => {
      const uuid = String(args.uuid ?? '').trim()
      if (!uuid) return { error: true, code: 'INVALID_ARGUMENT', message: 'uuid 必填' }
      const opt = { uuid, activity: args.activity ? String(args.activity) : null, level: args.level ?? null, targets: Array.isArray(args.targets) ? args.targets : null, allTargets: args.allTargets === true, waitMs: args.waitMs ?? null, keep: args.keep === true }
      const script = TEST_SCRIPT.replace('__OPT__', JSON.stringify(opt))
      const bad = scanForbidden(script)
      if (bad.length) return { error: true, message: '内置脚本命中 relay 黑名单（插件缺陷）', hits: bad }
      const raw = h.asObject(await h.callRelay('POST', '/execute-js', { query: h.targetingQuery(args), body: { script } }))
      const rep = unwrapScript(raw) as Record<string, unknown>
      if (!rep || typeof rep !== 'object') return { error: true, message: '浏览器未返回结果', raw }
      if (rep.error && !rep.results && !rep.run) return { error: true, ...rep }
      return { verdict: verdictOf(rep), ...rep }
    }))
}

export const ITEM_FIX_SCRIPTS = { CONTEXT_SCRIPT, TEST_SCRIPT }
