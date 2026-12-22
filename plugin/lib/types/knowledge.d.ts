/**
 * foundry_knowledge —— 按需读用户本地 FVTT 资料库（血泪教训/数据字典/图标真源）。
 *
 * 解决「AI 碰到 reference 内置模板覆盖不到的深层问题（复杂 flags/宏/陷阱/光环）
 * 只能猜或浪费 token 现查世界」的问题：把用户亲手沉淀的资料库做成可检索的本地知识源。
 * - topic 白名单：只允许读资料库里明确列出的文件，防任意文件读取。
 * - query 行搜索：大文件（data-dict 389KB）先 grep 定位再用 offset 读原文。
 * - offset 分页：每页 ≤ PAGE_SIZE 字符，避免大文件整份灌进上下文。
 */
/** 资料库白名单：topic → 相对 knowledgeDir 的文件路径（真实文件名，已 glob 确认）。 */
declare const TOPICS: Record<string, {
    file: string;
    desc: string;
}>;
declare const DEFAULT_KNOWLEDGE_DIR = "C:\\Users\\\u9F99\u534E\\Desktop\\\u667A\u80FD\u4F53\\01_\u8DD1\u56E2\u5DE5\u5177\\FVTT\u6280\u672F\u8D44\u6599";
/**
 * 1.9.0：按任务关键词挑出最相关的坑表条目，内联进开工查证。
 * 以前开工要单独调 foundry_knowledge{topic:"learned"}，一次拉回最近 100 条索引（约 1 万字符），
 * 其中绝大多数与当前任务无关；这里只给命中的几条，每条一行 + 可执行的全文读取参数。
 */
export declare function learnedDigest(keywords: string[], max?: number): Promise<Array<{
    id: string;
    line: string;
    read: {
        topic: 'learned';
        query: string;
    };
}>>;
/** 1.9.0：foundry_howto 的匹配逻辑抽出来，供开工查证内联（同一张 HOWTO 表、同一套打分）。 */
export declare function howtoDigest(task: string): {
    title: string;
    file: string;
    also?: string;
    steps: string[];
} | null;
/** 默认样本库目录（可用 config.json 的 sampleDir 覆盖）：世界导出的真实配置实体 JSON。 */
declare const DEFAULT_SAMPLE_DIR = "C:\\Users\\\u9F99\u534E\\Desktop\\\u667A\u80FD\u4F53\\01_\u8DD1\u56E2\u5DE5\u5177\\\u602A\u7269\u4E0E\u7269\u54C1\u5361";
/**
 * 注册 foundry_knowledge 工具。
 * @param REG 工具注册函数（与 registerReferenceTools 同签名）
 * @param getKnowledgeDir 解析 knowledgeDir 的函数（由 index.ts 注入，读 config）
 */
export declare function registerKnowledgeTools(REG: (t: {
    name: string;
}) => void, getKnowledgeDir: () => string, getSampleDir: () => string): void;
export { DEFAULT_KNOWLEDGE_DIR, DEFAULT_SAMPLE_DIR, TOPICS };
