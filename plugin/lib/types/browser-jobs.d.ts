/** Uses the existing authorized execute-js route; no new relay endpoint or policy bypass. */
export declare function startJobScript(script: string, id: string, hash: string): string;
export declare function readJobScript(id: string, worldId: string, offset: number, limit: number, result: boolean, cancel?: boolean): string;
