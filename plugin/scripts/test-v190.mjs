// 1.9.0 回归：返回瘦身 / 开工三查内联 / 轻量续期 / 一次性提示 / 精修工具。离线，无真实网络与用户数据。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'foundry-v190-test-'))
const home = path.join(fixture, 'home')
fs.mkdirSync(path.join(home, '.dsh', 'dsh-foundry-vtt'), { recursive: true })
process.env.USERPROFILE = home
process.env.HOME = home
process.env.FOUNDRY_API_KEY = 'isolated-test-key'
process.env.FOUNDRY_CLIENT_ID = 'world-A'
process.env.FOUNDRY_RELAY_EXE = ''
process.env.FOUNDRY_KNOWLEDGE_DIR = path.join(fixture, 'kb')
fs.mkdirSync(process.env.FOUNDRY_KNOWLEDGE_DIR)
// 坑表种子：一条与冰刃相关、一条无关
fs.writeFileSync(path.join(home, '.dsh', 'dsh-foundry-vtt', 'learned.md'), [
  '<!-- dsh-foundry-learned:v2 -->', '# 坑表', '',
  '## [L001] 冰刃爆裂豁免不触发', '- **时间**: 2026-11-29', '- **标签**: 法术,冰刃', '- **现象**: 未命中时不爆', '- **根因**: 只挂在命中后', '- **正确做法**: 豁免活动独立触发', '',
  '## [L002] 地图墙平移', '- **时间**: 2026-11-01', '- **标签**: 墙', '- **现象**: padding', '- **根因**: 偏移', '- **正确做法**: 按 padding 平移', '',
].join('\n'))

const realNow = Date.now
let now = realNow()
Date.now = () => now
const requests = []
let scriptReply = { fixture: true }
globalThis.fetch = async (url, options = {}) => {
  const u = new URL(String(url))
  const method = options.method ?? 'GET'
  requests.push({ path: u.pathname, method, clientId: u.searchParams.get('clientId'), body: options.body ? JSON.parse(options.body) : null })
  if (u.pathname === '/clients') return json({ clients: ['world-A', 'world-B'].map(clientId => ({ clientId, worldId: clientId, connectedSince: '1', systemVersion: '5.3.3', foundryVersion: '13.351' })) })
  if (u.pathname === '/execute-js') return json({ success: true, result: scriptReply })
  return json({ success: true, result: { fixture: true } })
}
function json(value) { return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } }) }

const { apply } = await import(pathToFileURL(path.join(root, 'lib/index.js')).href)
const gates = await import(pathToFileURL(path.join(root, 'lib/gate.js')).href)
const itemFix = await import(pathToFileURL(path.join(root, 'lib/item-fix.js')).href)
const { scanForbidden } = await import(pathToFileURL(path.join(root, 'lib/tools-extra.js')).href)
const { inToolContext } = await import(pathToFileURL(path.join(root, 'lib/execution-context.js')).href)
const adapter = await import(pathToFileURL(path.join(root, '../codex-foundry-mcp/result.mjs')).href)
const artifacts = await import(pathToFileURL(path.join(root, '../codex-foundry-mcp/artifacts.mjs')).href)

const sections = []
const tools = new Map()
apply({ tools: { register(t) { tools.set(t.name, t) } }, systemPrompt: { section(s) { sections.push(s); return () => {} } } })
const ctx = { agent: { id: 'chat-190' } }
const call = (name, args = {}) => tools.get(name).execute(args, ctx)
const status = () => inToolContext({}, ctx, { tool: 'test-inspection', guarded: false, submitted: false }, gates.gateStatus)
const tests = []
async function test(name, fn) {
  try { const evidence = await fn(); tests.push({ name, passed: true, evidence }) }
  catch (error) { tests.push({ name, passed: false, error: error.stack }); throw error }
}

try {
  await test('system prompt is slim, keeps three-check keywords, full text moved to reference topics', async () => {
    const text = sections.map(s => s.text).join('\n\n')
    assert.ok(text.length < 3000, 'prompt chars ' + text.length)
    for (const k of ['foundry_howto', 'iron-rules', 'learned', 'foundry_start_task', 'foundry_item_fix_context', 'desc-style']) assert.match(text, new RegExp(k))
    const wf = await call('foundry_reference', { topic: 'workflow' })
    const ds = await call('foundry_reference', { topic: 'desc-style' })
    assert.match(wf.template, /第 -2 条/); assert.match(ds.template, /王者权杖/)
    return { promptChars: text.length, workflowChars: wf.template.length, descStyleChars: ds.template.length }
  })
  await test('json render is compact', async () => {
    const out = tools.get('foundry_gate_status').output.render({}, { a: 1, b: { c: 2 } })
    assert.equal(out[0].text, '{"a":1,"b":{"c":2}}')
  })
  await test('start_task inlines howto, iron rules and only relevant learned entries', async () => {
    const r = await call('foundry_start_task', { task: '批量改 冰刃 法术' })
    assert.match(r.content, /howto：/); assert.match(r.content, /铁律速查/)
    assert.match(r.content, /L001/); assert.doesNotMatch(r.content, /L002 地图墙/)
    assert.deepEqual(r.learned, ['L001'])
    return { chars: r.content.length }
  })
  await test('renew reopens budget with one line and keeps the world binding', async () => {
    await call('foundry_start_task', { task: '续期任务', budget: 2 })
    await call('foundry_chat_send', { content: 'A' })
    await call('foundry_chat_send', { content: 'A2' })
    assert.equal((await call('foundry_chat_send', { content: 'A3' })).blocked, true)
    const r = await call('foundry_start_task', { task: '续期任务', renew: true, budget: 5 })
    assert.equal(r.renewed, true); assert.ok(r.content.length < 200, r.content)
    assert.notEqual((await call('foundry_chat_send', { content: 'A4' })).blocked, true)
    assert.equal(status().budget, 5)
    const otherWorld = await call('foundry_chat_send', { content: 'B', clientId: 'world-B' })
    assert.equal(otherWorld.blocked, true)
    return { renewChars: r.content.length }
  })
  await test('renew falls back to full research for a different task or after the window', async () => {
    const r1 = await call('foundry_start_task', { task: '另一个任务', renew: true })
    assert.notEqual(r1.renewed, true); assert.match(r1.content, /开工查证/)
    now += 3 * 60 * 60 * 1000 + 60000
    const r2 = await call('foundry_start_task', { task: '另一个任务', renew: true })
    assert.notEqual(r2.renewed, true)
  })
  await test('full researchCheck appears once per gate, later writes get one line', async () => {
    await call('foundry_start_task', { task: '一次性提示' })
    const a = await call('foundry_chat_send', { content: '1' })
    const b = await call('foundry_chat_send', { content: '2' })
    assert.ok(a.researchCheck.length > b.researchCheck.length)
    assert.ok(b.researchCheck.length < 200, b.researchCheck)
    return { first: a.researchCheck.length, later: b.researchCheck.length }
  })
  await test('item_test is gated; item_fix_context is read-only and merges local context', async () => {
    gates.closeGate && inToolContext({}, ctx, { tool: 'x', guarded: false, submitted: false }, gates.closeGate)
    const blocked = await call('foundry_item_test', { uuid: 'Item.abcdefghijklmnop' })
    assert.equal(blocked.blocked, true)
    scriptReply = { uuid: 'Item.abcdefghijklmnop', name: '冰刃 Ice Knife', type: 'spell', system: { level: 1 }, activities: [], effects: [], flags: {}, premade: { compendium: [] } }
    const c = await call('foundry_item_fix_context', { uuid: 'Item.abcdefghijklmnop', rules: false })
    assert.equal(c.name, '冰刃 Ice Knife'); assert.ok(c.learned.some(l => l.startsWith('L001')))
    assert.equal(c.blocked, undefined)
  })
  await test('in-browser scripts compile and avoid relay forbidden patterns', async () => {
    const AsyncFn = Object.getPrototypeOf(async function () {}).constructor
    for (const [k, s] of Object.entries(itemFix.ITEM_FIX_SCRIPTS)) {
      const filled = s.replace('__UUID__', '"Item.x"').replace('__OPT__', '{"uuid":"Item.x"}')
      assert.deepEqual(scanForbidden(filled), [], k)
      new AsyncFn(filled)
    }
  })
  await test('rule lookup finds the spell detail block when the local library exists', async () => {
    const { DEFAULT_KNOWLEDGE_DIR } = await import(pathToFileURL(path.join(root, 'lib/knowledge.js')).href)
    const dir = process.env.FOUNDRY_RULES_TEXT_DIR_TEST || path.join(DEFAULT_KNOWLEDGE_DIR, '..', '..', '00_规则资料', '5E 不全书-纯文本-GB18030校准')
    if (!fs.existsSync(dir)) return { skipped: true }
    const r = itemFix.findRuleText(dir, '冰刃 Ice Knife')
    assert.equal(r.found, true); assert.match(r.file, /法术详述/); assert.match(r.text, /2d6/)
    return { file: r.file, line: r.line, chars: r.text.length }
  })
  await test('verdict summarises the receipt', async () => {
    const v = itemFix.verdictOf({ results: { fail: { hp: [150, 139], effectsAdded: [{ name: '中毒' }] }, success: { hp: [150, 150], effectsAdded: [] } }, errors: ['x'], warnings: [] })
    assert.match(v, /fail：-11HP，挂上 中毒/); assert.match(v, /success：HP 不变/); assert.match(v, /报错 1/)
  })
  await test('adapter text drops read-only success metadata and truncates by shown text', async () => {
    const t = adapter.textOf({ a: 1, _mcp: { status: 'success', submitted: false } })
    assert.equal(t, '{"a":1}')
    const w = JSON.parse(adapter.textOf({ ok: 1, _mcp: { status: 'success', submitted: true, operationId: 'o', committed: 'unknown', receipt: { uuid: 'Item.x', verification: 'not-performed' } } }))
    assert.deepEqual(Object.keys(w._mcp).sort(), ['committed', 'operationId', 'status', 'uuid', 'verification'])
    const f = JSON.parse(adapter.textOf({ x: 1, _mcp: { status: 'failed', toolError: true, error: { code: 'E' } } }))
    assert.equal(f._mcp.error.code, 'E')
    const store = artifacts.createArtifactStore(path.join(fixture, 'art'))
    const small = adapter.toMcpResult({ v: 'y'.repeat(15000) })
    assert.equal(store.present(small), small)
    const big = store.present(adapter.toMcpResult({ v: 'y'.repeat(17000) }))
    assert.equal(big.structuredContent.truncated, true); assert.ok(big.content[0].text.length < 2500)
  })
} catch (error) {
  process.exitCode = 1
  console.error(error.stack)
} finally {
  Date.now = realNow
  const report = { version: '1.9.0', noLiveNetwork: true, registeredTools: tools.size, passed: tests.filter(t => t.passed).length, total: tests.length, tests }
  fs.writeFileSync(path.join(fixture, 'results.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ passed: report.passed, total: report.total, registeredTools: tools.size, evidence: tests.map(t => [t.name.slice(0, 40), t.evidence ?? null]), report: path.join(fixture, 'results.json') }))
}
