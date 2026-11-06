/** Learning writes invalidate immediately; disk signatures also catch edits from other processes. */
export declare function invalidateCorpus(): void;
export interface KnowledgeRead {
    topic: string;
    file?: string;
    query?: string;
}
export interface StartTaskResult {
    content: string;
    task: string;
    keywords: string[];
    playbook: string[];
    hits: number;
    files: number;
    gate: string;
    references: Array<{
        label: string;
        line: number;
        read: KnowledgeRead;
    }>;
    sessionId?: string;
    scope: 'session' | 'registration';
}
/**
 * 开工查证 + 开闸。
 * @param task 任务描述（中文口语即可）
 * @param extra 追加关键词（可选）
 * @param localKnowledgeDir 本机资料库目录（由 index.ts 注入）
 * @param budget 本次开闸允许的写操作额度
 */
export declare function startTask(task: string, extra: string, localKnowledgeDir: string, budget: number): Promise<StartTaskResult>;
/** 只读工具调用：刷新活跃时间（防止「一直只读」被判定空闲） */
export declare function touchGate(): void;
/**
 * 写操作前的闸门检查。
 * @returns null = 放行；非 null = 拒绝文案（调用方必须原样返回给 AI，不执行实际操作）
 */
export declare function gateBlock(toolName: string, options?: {
    consume?: boolean;
    checkBudget?: boolean;
    targetKey?: string;
}): string | null;
/** 当前额度，用于在写操作返回值里提醒（快用完时才返回，不占篇幅） */
export declare function gateWarn(): string;
/** 只读用：当前闸门状态一句话 */
export declare function gateStatus(): Record<string, unknown>;
/** 测试/自检用：强制关闸 */
export declare function closeGate(): void;
/** 测试/自检用：索引统计 */
export declare function corpusInfo(): {
    files: number;
    kb: number;
    builtAt: number;
};
/** 任务手册清单（供 foundry_howto 之类的工具列举） */
export declare function playbookList(): Array<{
    id: string;
    title: string;
}>;
