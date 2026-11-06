/** Uses the existing authorized execute-js route; no new relay endpoint or policy bypass. */
export function startJobScript(script: string, id: string, hash: string): string {
  return `const registry = window.__dshMcpJobs ??= Object.create(null);
const id = ${JSON.stringify(id)}, hash = ${JSON.stringify(hash)};
const previous = registry[id];
if (previous) {if(previous.hash !== hash) throw Error('JOB_ID_CONFLICT');return {jobId:id,status:previous.status,phase:previous.phase,reused:true,worldId:previous.worldId,userId:previous.userId};}
const record = registry[id] = {jobId:id,hash,status:'running',phase:'script-running',worldId:game.world.id,userId:game.user.id,startedAt:new Date().toISOString(),events:[],cancelRequested:false,workflowCompleted:null,sideEffects:'unknown'};
const mcpTask = {
 report(phase,detail){record.phase=String(phase);record.events.push({at:new Date().toISOString(),phase:record.phase,detail});if(phase==='waitingForUser')record.status='waitingForUser';else if(phase==='running')record.status='running';},
 get cancelRequested(){return record.cancelRequested;},
 checkpoint(){if(record.cancelRequested){const e=new Error('Cooperative cancellation requested; prior side effects are not rolled back');e.name='McpCancelled';throw e;}}
};
Promise.resolve().then(async()=>{
${script}
}).then(value=>{record.resultJson=JSON.stringify(value===undefined?null:value);record.status='completed';record.phase='script-returned';record.finishedAt=new Date().toISOString();},error=>{record.error={name:error?.name,message:error?.message??String(error),stack:error?.stack};record.status=error?.name==='McpCancelled'?'cancelled':'failed';record.phase='script-ended';record.finishedAt=new Date().toISOString();}).catch(error=>{record.status='failed';record.phase='result-serialization';record.error={message:String(error)};});
return {jobId:id,status:record.status,phase:record.phase,worldId:record.worldId,userId:record.userId,persistence:'browser-memory',workflowCompleted:null,note:'任务句柄已建立。completed 只表示脚本返回，原生工作流终态需在脚本中记录权威证据；刷新页面会失去句柄，不自动重放。'};`
}
export function readJobScript(id: string, worldId: string, offset: number, limit: number, result: boolean, cancel = false): string {
  return `if(game.world.id!==${JSON.stringify(worldId)})throw Error('JOB_WORLD_CHANGED');
const job=window.__dshMcpJobs?.[${JSON.stringify(id)}];
if(!job)return {jobId:${JSON.stringify(id)},status:'unknown',phase:'handle-unavailable',retrySafe:false,note:'句柄不存在或页面已刷新；不能推断未执行，不得自动重放。'};
${cancel ? "job.cancelRequested=true;job.events.push({at:new Date().toISOString(),phase:'cancel-requested',detail:'cooperative only'});" : ''}
const offset=${offset}, limit=${limit}, text=job.resultJson??'';
return {jobId:job.jobId,status:job.status,phase:job.phase,worldId:job.worldId,userId:job.userId,startedAt:job.startedAt,finishedAt:job.finishedAt,cancelRequested:job.cancelRequested,error:job.error,workflowCompleted:job.workflowCompleted,sideEffects:job.sideEffects,
${result ? "resultPage:{offset,totalChars:text.length,text:text.slice(offset,offset+limit),nextOffset:Math.min(text.length,offset+limit),hasMore:offset+limit<text.length}," : "events:job.events.slice(offset,offset+limit),eventCount:job.events.length,nextOffset:Math.min(job.events.length,offset+limit),hasMore:offset+limit<job.events.length,"}
note:'cancelRequested 只发出协作取消请求；任意脚本无法强制抢占，已有副作用不回滚。'};`
}
