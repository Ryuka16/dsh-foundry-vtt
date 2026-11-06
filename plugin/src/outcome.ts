import type { FoundryInvocation } from './execution-context.js'
export function errorRecord(error: unknown) {
  return error instanceof Error ? {name: error.name, message: error.message, stack: error.stack} : {message: String(error)}
}
export function outcome(inv: FoundryInvocation, value?: unknown, thrown?: unknown) {
  const v = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  // Only the tool envelope is inspected. Script/business data under result is opaque.
  const refused = inv.blocked || v.blocked === true
  const failed = thrown !== undefined || v.error === true || typeof v.error === 'string'
  const status = refused ? 'blocked' : v.partial === true ? 'partial' : inv.failure?.uncertain ? 'unknown' : failed ? 'failed' : 'success'
  const uuid = typeof v.uuid === 'string' ? v.uuid : inv.intent?.uuid
  const scope = uuid?.startsWith('Compendium.') ? 'compendium-source' : uuid && /\.Item\.[^.]+$/.test(uuid) ? 'actor-embedded-item' : uuid ? 'world-document' : 'unspecified'
  return {contractVersion: 1, operationId: inv.id, tool: inv.tool, status, toolError: status !== 'success',
    phase: refused ? 'preflight' : inv.failure?.phase ?? (inv.submitted ? 'response-received' : 'local-result'),
    submitted: inv.submitted, submission: inv.submitted ? 'attempted' : 'not-attempted',
    target: inv.target ?? null, request: inv.request ?? null, requests: inv.requests ?? [],
    completed: status === 'unknown' ? null : status === 'success',
    committed: v.verification && typeof v.verification === 'object' ? (v.verification as Record<string, unknown>).allMatched === true ? 'readback-confirmed' : 'unknown' : 'unknown',
    receipt:inv.submitted?{targetScope:scope,uuid:uuid??null,parentUuid:scope==='actor-embedded-item'?uuid!.replace(/\.Item\.[^.]+$/,''):null,pack:scope==='compendium-source'?uuid!.split('.').slice(1,3).join('.'):null,requestedFields:inv.intent?.fields??[],verification:v.verification??'not-performed',downstream:{otherCopies:'not-verified',installationArchive:'not-updated-by-this-call'},workflow:'not-verified',playerPermissions:'not-verified'}:null,
    retrySafe: !inv.submitted || ['foundry_job_status','foundry_job_result'].includes(inv.tool), error: failed || refused ? {code: inv.failure?.code ?? (refused ? 'PREFLIGHT_BLOCKED' : 'TOOL_ERROR'), ...errorRecord(thrown ?? v.message ?? v.error ?? v.note ?? inv.blocked)} : null}
}
export function validateArguments(args: unknown, schema: Record<string, unknown>): void {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('INVALID_ARGUMENT: arguments 必须是对象')
  const data = args as Record<string, unknown>
  for (const key of (schema.required ?? []) as string[]) if (!Object.hasOwn(data, key)) throw new Error('INVALID_ARGUMENT: 缺少必填参数 ' + key)
  for (const [key, spec] of Object.entries((schema.properties ?? {}) as Record<string, Record<string, unknown>>)) {
    if (!Object.hasOwn(data, key)) continue
    const value = data[key], type = spec.type
    const valid = type === undefined || type === 'array' && Array.isArray(value) || type === 'object' && value !== null && typeof value === 'object' && !Array.isArray(value) || type === 'integer' && Number.isInteger(value) || type !== 'object' && type !== 'array' && type !== 'integer' && typeof value === type
    if (!valid) throw new Error('INVALID_ARGUMENT: ' + key + ' 必须是 ' + type)
    if ((type === 'number' || type === 'integer') && !Number.isFinite(value)) throw new Error('INVALID_ARGUMENT: ' + key + ' 必须是有限数值')
    if (Array.isArray(spec.enum) && !spec.enum.includes(value)) throw new Error('INVALID_ARGUMENT: ' + key + ' 不在允许值中')
  }
}
