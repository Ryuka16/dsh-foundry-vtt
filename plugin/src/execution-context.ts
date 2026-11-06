/**
 * DSH ToolDefinition.execute(args, exec) carries exec.agent (Agent.id = SessionId).
 * Verified against the installed dsh-tools/types/index.d.ts and dsh-agent/runtime-types.d.ts.
 * Keep this structural: the plugin has no runtime dependency on DSH packages.
 */
import { AsyncLocalStorage } from 'node:async_hooks'

export interface FoundryExecutionContext {
  readonly agent?: { readonly id?: string }
}

export interface RelayTarget {
  clientId: string
  key: string
  worldId?: string
  systemVersion?: string
  foundryVersion?: string
}

export interface FoundryInvocation {
  id?: string
  tool: string
  guarded: boolean
  submitted: boolean
  blocked?: string
  target?: RelayTarget
  request?: { method: string; path: string; startedAt: string; elapsedMs?: number; httpStatus?: number }
  requests?: Array<{ method: string; path: string; startedAt: string; elapsedMs?: number; httpStatus?: number }>
  intent?: { uuid?: string; fields: string[] }
  failure?: { code: string; phase: string; uncertain: boolean }
}

interface TaskContext {
  owner: object
  sessionId?: string
  invocation: FoundryInvocation
}

const contexts = new AsyncLocalStorage<TaskContext>()
const standaloneOwner = {}

/** Unwrapped diagnostic helpers have their own standalone scope. Registered tools always set one. */
export function taskOwner(): object {
  return contexts.getStore()?.owner ?? standaloneOwner
}

export function taskSessionId(): string | undefined {
  return contexts.getStore()?.sessionId
}

export function currentInvocation(): FoundryInvocation | undefined {
  return contexts.getStore()?.invocation
}

export function inToolContext<T>(
  fallbackOwner: object,
  exec: FoundryExecutionContext | undefined,
  invocation: FoundryInvocation,
  run: () => T,
): T {
  const agent = exec?.agent
  const owner = agent && typeof agent === 'object' ? agent : fallbackOwner
  const sessionId = typeof agent?.id === 'string' ? agent.id : undefined
  return contexts.run({ owner, sessionId, invocation }, run)
}
