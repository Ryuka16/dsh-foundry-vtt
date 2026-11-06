/** JSON document comparison. Missing is a state, never a null-like value. */
export type CompareMode = 'strict' | 'requested-fields' | 'legacy';
export declare const shapeOf: (v: unknown) => string;
export declare function readPath(root: unknown, path: string): {
    exists: boolean;
    parentExists: boolean;
    type: string;
    value: {} | null;
};
export declare function compareExpected(doc: unknown, expected: Record<string, unknown>, mode?: CompareMode, absent?: string[]): {
    mode: CompareMode;
    total: number;
    matchedCount: number;
    allMatched: boolean;
    exactMatch: boolean;
    matched: Record<string, unknown>;
    mismatched: Record<string, unknown>[];
    checks: Record<string, unknown>[];
    normalizations: Record<string, unknown>[];
    additionalFields: Record<string, unknown>[];
    hint: string;
};
/** Foundry partial updates: nested objects are patches; arrays replace as a whole. */
export declare function patchExpectations(data: unknown, prefix?: string, expected?: Record<string, unknown>, absent?: string[]): {
    expected: Record<string, unknown>;
    absent: string[];
};
