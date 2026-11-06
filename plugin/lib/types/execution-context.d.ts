export interface FoundryExecutionContext {
    readonly agent?: {
        readonly id?: string;
    };
}
export interface RelayTarget {
    clientId: string;
    key: string;
    worldId?: string;
    systemVersion?: string;
    foundryVersion?: string;
}
export interface FoundryInvocation {
    id?: string;
    tool: string;
    guarded: boolean;
    submitted: boolean;
    blocked?: string;
    target?: RelayTarget;
    request?: {
        method: string;
        path: string;
        startedAt: string;
        elapsedMs?: number;
        httpStatus?: number;
    };
    requests?: Array<{
        method: string;
        path: string;
        startedAt: string;
        elapsedMs?: number;
        httpStatus?: number;
    }>;
    intent?: {
        uuid?: string;
        fields: string[];
    };
    failure?: {
        code: string;
        phase: string;
        uncertain: boolean;
    };
}
/** Unwrapped diagnostic helpers have their own standalone scope. Registered tools always set one. */
export declare function taskOwner(): object;
export declare function taskSessionId(): string | undefined;
export declare function currentInvocation(): FoundryInvocation | undefined;
export declare function inToolContext<T>(fallbackOwner: object, exec: FoundryExecutionContext | undefined, invocation: FoundryInvocation, run: () => T): T;
