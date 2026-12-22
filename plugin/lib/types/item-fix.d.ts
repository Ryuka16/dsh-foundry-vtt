type Args = Record<string, unknown>;
export interface ItemFixHelpers {
    makeTool: (name: string, description: string, properties: Record<string, unknown>, required: string[], execute: (args: Args) => Promise<unknown>) => {
        name: string;
    };
    callRelay: (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, opts?: {
        query?: Record<string, unknown>;
        body?: unknown;
    }) => Promise<unknown>;
    asObject: (v: unknown) => Record<string, unknown>;
    targetingQuery: (args: Args) => Record<string, string | undefined>;
    readRulesDir: () => string;
}
/** 拆物品名：「冰刃 Ice Knife」→ cn=冰刃, en=Ice Knife */
export declare function splitName(name: string): {
    cn: string;
    en: string;
};
/** 找规则原文：优先「中文名｜English」条目头所在的详述块；速查表只当补充出处。 */
export declare function findRuleText(dir: string, name: string, maxChars?: number): {
    found: boolean;
    file?: string;
    line?: number;
    text?: string;
    alsoIn?: string[];
    dir: string;
    note?: string;
};
/** 把实测回执压成一句结论，模型先看结论再决定要不要看细节 */
export declare function verdictOf(rep: Record<string, unknown>): string;
export declare function registerItemFixTools(h: ItemFixHelpers, reg: (t: {
    name: string;
}) => void): void;
export declare const ITEM_FIX_SCRIPTS: {
    CONTEXT_SCRIPT: string;
    TEST_SCRIPT: string;
};
export {};
