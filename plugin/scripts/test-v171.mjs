// Regression/integration coverage for the 1.7.1 review fixes.
// No live network and no real user data: isolate home before loading the plugin.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'foundry-v171-test-'))
const home = path.join(fixture, 'home')
const kb = path.join(fixture, 'knowledge')
fs.mkdirSync(home, { recursive: true })
fs.mkdirSync(kb, { recursive: true })
process.env.USERPROFILE = home
process.env.HOME = home
process.env.FOUNDRY_API_KEY = 'isolated-test-key'
process.env.FOUNDRY_CLIENT_ID = 'world-A'
process.env.FOUNDRY_RELAY_EXE = ''
process.env.FOUNDRY_KNOWLEDGE_DIR = kb
assert.equal(os.homedir(), home)

const realNow = Date.now
let now = realNow()
Date.now = () => now
const requests = []
let failNextWrite = false
let worldVersion = '5.3.3'
let onlineClients = ['world-A', 'world-B']
globalThis.fetch = async (url, options = {}) => {
  const u = new URL(String(url))
  const method = options.method ?? 'GET'
  requests.push({ path: u.pathname, method, clientId: u.searchParams.get('clientId'), body: options.body ? JSON.parse(options.body) : null })
  if (u.pathname === '/clients') return json({ clients: onlineClients.map(clientId => ({ clientId, worldId: clientId, connectedSince: '1', systemVersion: worldVersion, foundryVersion: '13.351' })) })
  if (method !== 'GET' && failNextWrite) { failNextWrite = false; throw new Error('simulated connection loss after submission') }
  if (u.pathname === '/create') return json({ uuid: 'Item.abcdefghijklmnop', _id: 'abcdefghijklmnop' })
  if (u.pathname === '/get') return json({ _id: 'abcdefghijklmnop', name: 'Fixture', type: 'feat', system: {}, effects: [] })
  return json({ success: true, result: { fixture: true } })
}
function json(value) { return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } }) }

const { apply } = await import(pathToFileURL(path.join(root, 'lib/index.js')).href)
const gates = await import(pathToFileURL(path.join(root, 'lib/gate.js')).href)
const { inToolContext } = await import(pathToFileURL(path.join(root, 'lib/execution-context.js')).href)
const contextA = { agent: { id: 'chat-A' } }
const contextB = { agent: { id: 'chat-B' } }
const registry = () => {
  const tools = new Map()
  apply({ tools: { register(t) { tools.set(t.name, t) } } })
  return tools
}
const tools = registry()
const call = (name, args = {}, exec = contextA, registry = tools) => registry.get(name).execute(args, exec === null ? undefined : exec)
const start = (task = 'Fixture task', extra = {}, exec = contextA, registry = tools) => call('foundry_start_task', { task, ...extra }, exec, registry)
const scoped = (exec, fn) => inToolContext({}, exec, { tool: 'test-inspection', guarded: false, submitted: false }, fn)
const status = (exec = contextA) => scoped(exec, gates.gateStatus)
const writes = () => requests.filter(r => r.method !== 'GET')
const tests = []
async function test(name, fn) {
  const before = requests.length
  try { const evidence = await fn(); tests.push({ name, passed: true, requests: requests.slice(before), evidence }) }
  catch (error) { tests.push({ name, passed: false, error: error.stack, requests: requests.slice(before) }); throw error }
}

try {
  await test('cold writes are blocked before any HTTP', async () => {
    const before = requests.length
    const out = await call('foundry_chat_send', { content: 'fixture' })
    assert.equal(out.blocked, true); assert.equal(out.submitted, false)
    assert.equal(requests.length, before)
  })
  await test('pure preview remains available without research or a write charge', async () => {
    const before = requests.length
    const out = await call('foundry_create_item_minimal', { name: 'Fixture', itemType: 'feat' })
    assert.equal(out.preview, true); assert.equal(requests.length, before); assert.equal(status().open, false)
  })
  await test('native DSH agent contexts isolate gates and research in one registration', async () => {
    const a = await start('ResearchOnlyChatA')
    assert.equal(a.sessionId, 'chat-A'); assert.equal(a.scope, 'session')
    const denied = await call('foundry_chat_send', { content: 'fixture' }, contextB)
    assert.equal(denied.blocked, true)
    await start('ResearchOnlyChatB', {}, contextB)
    const [ra, rb] = await Promise.all([
      call('foundry_chat_send', { content: 'A' }),
      call('foundry_chat_send', { content: 'B' }, contextB),
    ])
    assert.match(ra.researchCheck, /ResearchOnlyChatA/); assert.doesNotMatch(ra.researchCheck, /ResearchOnlyChatB/)
    assert.match(rb.researchCheck, /ResearchOnlyChatB/); assert.doesNotMatch(rb.researchCheck, /ResearchOnlyChatA/)
    return { a: status(), b: status(contextB) }
  })
  await test('legacy/MCP registrations cannot inherit each other without agent context', async () => {
    const r1 = registry(), r2 = registry()
    const opened = await start('LegacyConnectionOne', {}, null, r1)
    assert.equal(opened.scope, 'registration')
    const out = await call('foundry_chat_send', { content: 'fixture' }, null, r2)
    assert.equal(out.blocked, true)
  })
  await test('idle read does not revive an expired gate', async () => {
    await start(); now += 21 * 60000
    await call('foundry_reference', { topic: 'iron-rules' })
    const out = await call('foundry_chat_send', { content: 'fixture' })
    assert.equal(out.blocked, true); assert.equal(status().open, false)
  })
  await test('active reading preserves idle time but absolute TTL still expires', async () => {
    await start(); now += 19 * 60000
    await call('foundry_reference', { topic: 'iron-rules' }); now += 19 * 60000
    assert.notEqual((await call('foundry_chat_send', { content: 'fixture' })).blocked, true)
    now += 8 * 60000
    assert.equal((await call('foundry_chat_send', { content: 'fixture' })).blocked, true)
  })
  await test('local preflight failures and validation errors consume zero submissions', async () => {
    await start('Local preflight fixture')
    const before = requests.length
    for (let i = 0; i < 9; i++) {
      const out = await call('foundry_execute_js', { script: 'return globalThis;' })
      assert.equal(out.submitted, false); assert.equal(out.blocked, true)
    }
    await assert.rejects(call('foundry_update_entity', { data: {} }), /uuid|selected/)
    assert.equal(requests.length, before); assert.equal(status().used, 0)
  })
  await test('actual JS submission costs three and does not require a known effect', async () => {
    const task = await start('NewUnlistedEffectFixtureQxz7842')
    assert.deepEqual(task.playbook, []); assert.equal(task.hits, 0)
    const out = await call('foundry_execute_js', { script: 'return 42;' })
    assert.notEqual(out.blocked, true); assert.equal(status().used, 3)
  })
  await test('budgets are adjustable, correctly reported, and renewable', async () => {
    await start('Small budget fixture', { budget: 2 })
    await call('foundry_chat_send', { content: 'fixture' })
    const out = await call('foundry_execute_js', { script: 'return 42;' })
    assert.equal(out.blocked, true); assert.match(out.message, /1\/2/); assert.equal(status().used, 1)
    await start('Small budget fixture', { budget: 60 })
    assert.notEqual((await call('foundry_execute_js', { script: 'return 42;' })).blocked, true)
    assert.equal(status().budget, 60)
  })
  await test('submission failures retain their charge because execution may have happened', async () => {
    await start(); failNextWrite = true
    await assert.rejects(call('foundry_chat_send', { content: 'fixture' }), /simulated connection loss/)
    assert.equal(status().used, 1)
  })
  await test('world and version changes require fresh research without writing the new target', async () => {
    await start(); await call('foundry_chat_send', { content: 'A' })
    const before = writes().length
    const changed = await call('foundry_chat_send', { content: 'B', clientId: 'world-B' })
    assert.equal(changed.blocked, true); assert.equal(writes().length, before)
    await start('World B fixture'); await call('foundry_chat_send', { content: 'B', clientId: 'world-B' })
    worldVersion = '5.3.4'
    const changedVersion = await call('foundry_chat_send', { content: 'B', clientId: 'world-B' })
    assert.equal(changedVersion.blocked, true)
    worldVersion = '5.3.3'
  })
  await test('unavailable routing does not consume a write charge', async () => {
    await start(); onlineClients = []
    await assert.rejects(call('foundry_chat_send', { content: 'fixture' }), /未在线/)
    assert.equal(status().used, 0); onlineClients = ['world-A', 'world-B']
  })
  await test('an invocation containing create and update is charged once', async () => {
    await start()
    const before = writes().length
    await call('foundry_create_item_minimal', { name: 'Fixture', itemType: 'feat', skipPreview: true })
    assert.equal(writes().length - before, 2); assert.equal(status().used, 1)
  })
  await test('arbitrary effect data is forwarded without a playbook whitelist', async () => {
    await start('NewUnlistedEffectFixtureQxz7842')
    const data = { effects: [{ _id: 'abcdefghijklmnop', name: 'New effect', changes: [{ key: 'flags.custom.example', mode: 0, value: 'fixture' }] }] }
    await call('foundry_update_entity', { uuid: 'Actor.abcdefghijklmnop', data })
    assert.deepEqual(writes().at(-1).body.data, data)
  })
  await test('handbooks prefer existing automation and give no invalid settings call', async () => {
    const feature = await start('给怪物加不死坚韧')
    assert.match(feature.content, /undeadFortitude/); assert.match(feature.content, /当前世界已加载/)
    assert.doesNotMatch(feature.content, /0 处引用 = 引擎存在|该世界的「宏后台核心/)
    const settings = await start('game.settings.set 脚本')
    assert.doesNotMatch(settings.content, /用 game\["settings"\]\["settings"\]/)
    assert.match(settings.content, /kind:"recipe"/); assert.doesNotMatch(settings.content, /action:"recipe"/)
  })
  await test('manual hits carry executable read parameters for their own library', async () => {
    const out = await start('ConsumptionConfig')
    const ref = out.references.find(r => r.read.topic === 'manuals')
    assert.ok(ref); assert.ok(!ref.read.file.startsWith('模块/飞书/'))
    const read = await call('foundry_knowledge', ref.read)
    assert.equal(read.error, undefined); assert.ok(read.content.length)
    assert.ok(out.content.includes('foundry_knowledge' + JSON.stringify(ref.read)))
  })
  await test('configured and topic documents are readable with traversal protection', async () => {
    fs.writeFileSync(path.join(kb, 'fixture.md'), 'ConfiguredFixtureMarkerAlpha\n')
    const out = await start('ConfiguredFixtureMarkerAlpha')
    const ref = out.references.find(r => r.read.topic === 'configured')
    assert.ok(ref)
    assert.match((await call('foundry_knowledge', ref.read)).content, /ConfiguredFixtureMarkerAlpha/)
    assert.ok((await call('foundry_knowledge', { topic: 'docs', file: '01-结构模板.md' })).content)
    for (const topic of ['local', 'docs', 'configured']) assert.ok((await call('foundry_knowledge', { topic, file: '../../package.json' })).error)
    fs.writeFileSync(path.join(kb, 'fixture.md'), 'ConfiguredFixtureMarkerBravo\n')
    assert.ok((await start('ConfiguredFixtureMarkerBravo')).hits > 0)
  })
  await test('legacy multiline records and fenced code survive add, update, and removal', async () => {
    const file = path.join(home, '.dsh/dsh-foundry-vtt/learned.md')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const cause = 'step1\nstep2'
    const fix = '```js\n## [L999] inside code\n- **根因**: inside code\nreturn 42;\n```\nlast code line'
    fs.writeFileSync(file, '# Legacy\r\n\r\n## [L001] LegacyRecipe\r\n- **时间**: 2026-11-03\r\n- **现象**: scenario\r\n- **根因**: ' + cause.replaceAll('\n', '\r\n') + '\r\n- **正确做法**: ' + fix.replaceAll('\n', '\r\n') + '\r\n')
    const added = await call('foundry_learn', { kind: 'recipe', title: 'NewRecipe', cause, fix })
    assert.equal(added.added, 'L002'); assert.match(added.entry.title, /【配方】/)
    const updated = await call('foundry_learn', { action: 'update', id: 'L001', title: 'LegacyRecipeUpdated' })
    assert.equal(updated.entry.cause, cause); assert.equal(updated.entry.fix, fix)
    await call('foundry_learn', { action: 'remove', id: 'L002' })
    const updatedAgain = await call('foundry_learn', { action: 'update', id: 'L001', tags: ['fixture'] })
    assert.equal(updatedAgain.entry.cause, cause); assert.equal(updatedAgain.entry.fix, fix)
    assert.match(fs.readFileSync(file, 'utf8'), /last code line/)
    return { file, preservedCause: updatedAgain.entry.cause, preservedCode: updatedAgain.entry.fix }
  })
  await test('new learned records immediately enter the existing index and have working read commands', async () => {
    const marker = 'NewRecipeCacheMarkerQxz7842'
    await start(marker)
    await call('foundry_learn', { kind: 'recipe', title: marker, cause: 'step1\nstep2', fix: 'verified fixture' })
    const out = await start(marker)
    assert.ok(out.hits > 0)
    const ref = out.references.find(r => r.read.topic === 'learned')
    assert.ok(ref); assert.match((await call('foundry_knowledge', ref.read)).content, /step2/)
    const invalid = await call('foundry_learn', { action: 'recipe', title: 'MustNotBeSaved' })
    assert.ok(invalid.error)
  })
  await test('new multiline records with an unfinished code fence do not absorb later entries', async () => {
    const fix = '```js\nreturn 42;'
    const first = await call('foundry_learn', { kind: 'recipe', title: 'UnfinishedFence', fix })
    const next = await call('foundry_learn', { kind: 'recipe', title: 'FollowingEntry', fix: 'still separate' })
    assert.notEqual(next.added, first.added)
    const read = await call('foundry_learn', { action: 'update', id: first.added, tags: ['fixture'] })
    assert.equal(read.entry.fix, fix)
    const following = await call('foundry_learn', { action: 'update', id: next.added, tags: ['fixture'] })
    assert.equal(following.entry.fix, 'still separate')
  })
  await test('read-only and existing daily gameplay operations keep their original policy', async () => {
    scoped(contextA, gates.closeGate)
    assert.ok((await call('foundry_reference', { topic: 'iron-rules' })).template)
    const out = await call('foundry_encounter_next_turn')
    assert.notEqual(out.blocked, true); assert.equal(status().open, false)
  })
} catch (error) {
  process.exitCode = 1
  console.error(error.stack)
} finally {
  Date.now = realNow
  const report = { version: '1.7.1', noLiveNetwork: true, isolatedHome: home, registeredTools: tools.size, playbooks: gates.playbookList().length, passed: tests.filter(t => t.passed).length, total: tests.length, tests }
  fs.writeFileSync(path.join(fixture, 'results.json'), JSON.stringify(report, null, 2))
  if (process.env.FOUNDRY_TEST_REPORT) fs.writeFileSync(process.env.FOUNDRY_TEST_REPORT, JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ passed: report.passed, total: report.total, registeredTools: tools.size, playbooks: report.playbooks, report: path.join(fixture, 'results.json') }, null, 2))
}
