/**
 * DSH ToolDefinition.execute(args, exec) carries exec.agent (Agent.id = SessionId).
 * Verified against the installed dsh-tools/types/index.d.ts and dsh-agent/runtime-types.d.ts.
 * Keep this structural: the plugin has no runtime dependency on DSH packages.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
const contexts = new AsyncLocalStorage();
const standaloneOwner = {};
/** Unwrapped diagnostic helpers have their own standalone scope. Registered tools always set one. */
export function taskOwner() {
    return contexts.getStore()?.owner ?? standaloneOwner;
}
export function taskSessionId() {
    return contexts.getStore()?.sessionId;
}
export function currentInvocation() {
    return contexts.getStore()?.invocation;
}
export function inToolContext(fallbackOwner, exec, invocation, run) {
    const agent = exec?.agent;
    const owner = agent && typeof agent === 'object' ? agent : fallbackOwner;
    const sessionId = typeof agent?.id === 'string' ? agent.id : undefined;
    return contexts.run({ owner, sessionId, invocation }, run);
}
//# sourceMappingURL=execution-context.js.map