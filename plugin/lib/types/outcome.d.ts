import type { FoundryInvocation } from './execution-context.js';
export declare function errorRecord(error: unknown): {
    name: string;
    message: string;
    stack: string | undefined;
} | {
    message: string;
    name?: undefined;
    stack?: undefined;
};
export declare function outcome(inv: FoundryInvocation, value?: unknown, thrown?: unknown): {
    contractVersion: number;
    operationId: string | undefined;
    tool: string;
    status: string;
    toolError: boolean;
    phase: string;
    submitted: boolean;
    submission: string;
    target: import("./execution-context.js").RelayTarget | null;
    request: {
        method: string;
        path: string;
        startedAt: string;
        elapsedMs?: number;
        httpStatus?: number;
    } | null;
    requests: {
        method: string;
        path: string;
        startedAt: string;
        elapsedMs?: number;
        httpStatus?: number;
    }[];
    completed: boolean | null;
    committed: string;
    receipt: {
        targetScope: string;
        uuid: string | null;
        parentUuid: string | null;
        pack: string | null;
        requestedFields: string[];
        verification: {};
        downstream: {
            otherCopies: string;
            installationArchive: string;
        };
        workflow: string;
        playerPermissions: string;
    } | null;
    retrySafe: boolean;
    error: {
        name: string;
        message: string;
        stack: string | undefined;
        code: string;
    } | {
        message: string;
        name?: undefined;
        stack?: undefined;
        code: string;
    } | null;
};
export declare function validateArguments(args: unknown, schema: Record<string, unknown>): void;
