import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {compareExpected,readPath,patchExpectations} from '../lib/comparison.js';
import {startJobScript,readJobScript} from '../lib/browser-jobs.js';
import {toMcpResult,toMcpError} from '../../codex-foundry-mcp/result.mjs';
import {executeBatch,inspectBatch} from '../../codex-foundry-mcp/batch.mjs';
const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'foundry-v180-test-'));
process.env.USERPROFILE=fixture;
process.env.FOUNDRY_API_KEY='mock-only';process.env.FOUNDRY_CLIENT_ID='B';process.env.FOUNDRY_RELAY_EXE='';
const requests=[];let scenario='normal',doc={_id:'abcdefghijklmnop',name:'original',system:{uses:{spent:0,max:'',recovery:[]}}};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
globalThis.fetch=async (url,options={})=>{
 const u=new URL(url),method=options.method??'GET',body=options.body?JSON.parse(options.body):undefined;
 requests.push({path:u.pathname,clientId:u.searchParams.get('clientId'),method,body});
 if(u.pathname==='/clients')return json({clients:scenario==='no-client'?[]:[{clientId:'A',worldId:'wrong-world',connectedSince:'1',lastSeen:Date.now()},{clientId:'B',worldId:'right-world',systemVersion:'5.3.3',foundryVersion:'13.351',connectedSince:'1',lastSeen:Date.now()}]});
 if(u.pathname==='/get'){if(scenario==='read-failed')return json({error:'unavailable'},503);return json(doc);}
 if(u.pathname==='/update'){
  if(['normal','hook-after-commit'].includes(scenario))Object.assign(doc,body.data);
  if(scenario==='hook-after-commit')return json({success:false,error:'third-party Hook exploded'},500);
  if(scenario==='update-failed')return json({error:'Failed to update entity'},500);
  return json({success:true,entity:doc});
 }
 if(u.pathname==='/execute-js'){
  if(scenario==='timeout')return json({error:'Request timed out'},408);
  if(scenario==='fetch-timeout')throw new DOMException('mock timeout','TimeoutError');
  if(scenario==='browser-failed')return json({success:false,error:'Error executing script: fixture'});
  if(scenario==='business-error')return json({type:'execute-js-result',requestId:'fixture',success:true,result:{error:'合法业务值'}});
  if(scenario==='false')return json({type:'execute-js-result',requestId:'fixture',success:true,result:false});
  if(scenario==='null')return json({type:'execute-js-result',requestId:'fixture',success:true,result:null});
  return json({success:true,result:42});
 }
 if(u.pathname==='/effects'){
  if(method!=='GET')return json({success:false,error:'fixture effect write error'},500);
  return json({effects:[{_id:'effect-existing',name:'same name',changes:[{key:'actual',value:1}]}]});
 }
 return json({success:true});
};
const {apply}=await import('../lib/index.js');const tools=new Map();apply({tools:{register:t=>tools.set(t.name,t)}});
const call=(name,args={})=>tools.get(name).execute(args);
const start=()=>call('foundry_start_task',{task:'MCP修复离线协议回归',budget:200});
const tests=[];
async function test(name,fn){const before=requests.length;try{const evidence=await fn();tests.push({name,passed:true,evidence,requests:requests.slice(before)});}catch(error){tests.push({name,passed:false,error:error.stack,requests:requests.slice(before)});throw error;}}
try{
 await test('T14 object key order and nested arrays compare structurally',()=>{assert.ok(compareExpected({x:[{b:2,a:1}]},{x:[{a:1,b:2}]}).allMatched);});
 await test('T15 array order and actual leaf changes remain differences',()=>{const r=compareExpected({x:[2,1],y:{n:8}},{x:[1,2],y:{n:7}});assert.equal(r.allMatched,false);assert.ok(r.mismatched.some(d=>d.path==='y.n'));return r;});
 await test('T16 missing/null/empty/boolean/numeric values never conflate',()=>{for(const want of [null,'',false,0])assert.equal(compareExpected({}, {x:want}).allMatched,false);for(const [want,got]of [[false,'false'],[0,'0'],[null,''],[{},[]],[null,undefined],[new Map(),{}]])assert.equal(compareExpected({x:got},{x:want}).allMatched,false);assert.equal(readPath({a:{}},'a.x').parentExists,true);assert.equal(readPath({},'a.x').parentExists,false);});
 await test('T17 requested fields and explicit legacy coercion are separately reported',()=>{const r=compareExpected({x:{a:1,extra:false}},{x:{a:1}},'requested-fields');assert.equal(r.allMatched,true);assert.equal(r.exactMatch,false);assert.equal(r.additionalFields[0].schemaDefault,'unverified');const legacy=compareExpected({x:'0'},{x:0},'legacy');assert.equal(legacy.normalizations.length,1);return {r,legacy};});
 await test('T18 missing resource and invalid fields remain failures',()=>{assert.equal(compareExpected({system:{uses:{spent:0}}},{'system.uses.wrong':1,'system.uses.spent':1}).mismatched.length,2);assert.deepEqual(patchExpectations({'flags.x.-=old':null,system:{uses:{spent:1}}}),{expected:{'system.uses.spent':1},absent:['flags.x.old']});});
 await test('T01 cold blocked body maps to MCP failure',async()=>{const r=await call('foundry_chat_send',{content:'fixture'});assert.equal(r._mcp.status,'blocked');assert.equal(r._mcp.submitted,false);assert.equal(toMcpResult(r).isError,true);return r._mcp;});
 await test('T04 missing/null/number/whitespace scripts all fail locally',async()=>{const before=requests.length;for(const args of [{},{script:null},{script:3},{script:'  '}]){const r=await call('foundry_execute_js',args);assert.equal(toMcpResult(r).isError,true);assert.equal(r._mcp.submitted,false);}assert.equal(requests.length,before);});
 await start();
 await test('T03 forbidden pattern records precise line and no submission',async()=>{const before=requests.length,r=await call('foundry_execute_js',{script:'const a=1;\nreturn globalThis;'});assert.equal(r.blocked,true);assert.equal(r._mcp.status,'blocked');assert.equal(requests.length,before);return r;});
 await test('T09 timeout diagnostics use second client and do not advise replay',async()=>{scenario='timeout';const r=await call('foundry_execute_js',{script:'return 1;'});assert.equal(r._mcp.status,'unknown');assert.equal(r._mcp.target.clientId,'B');assert.match(r.message,/right-world/);assert.doesNotMatch(r.message,/wrong-world|全部超时|WebSocket 通道僵死|再重试原操作/);assert.equal(r._mcp.retrySafe,false);assert.equal(toMcpResult(r).isError,true);return r._mcp;});
 await test('T05 local fetch timeout has same unknown contract',async()=>{scenario='fetch-timeout';const r=await call('foundry_execute_js',{script:'return 1;'});assert.equal(r._mcp.status,'unknown');assert.equal(r._mcp.error.code,'REQUEST_TIMEOUT');});
 await test('T11 browser rejection is an outer tool failure',async()=>{scenario='browser-failed';const r=await call('foundry_execute_js',{script:'return 1;'});assert.equal(r._mcp.status,'failed');assert.equal(toMcpResult(r).isError,true);});
 await test('T12 legitimate business error key and false/null stay successful',async()=>{for(const mode of ['business-error','false','null']){scenario=mode;const r=await call('foundry_execute_js',{script:'return 1;'});assert.equal(toMcpResult(r).isError,false);assert.equal(r._mcp.status,'success');assert.ok(Object.hasOwn(r,'result'));}});
 await test('T08 no target is unsubmitted and keeps charge',async()=>{scenario='no-client';const before=await call('foundry_gate_status');const r=await call('foundry_execute_js',{script:'return 1;'});assert.equal(r._mcp.submitted,false);assert.equal(r._mcp.status,'failed');const after=await call('foundry_gate_status');assert.equal(before.used,after.used);});
 await test('T13 diff mismatches are successful query results',async()=>{scenario='normal';const r=await call('foundry_diff',{uuid:'Item.abcdefghijklmnop',expected:{name:'different'}});assert.equal(r.allMatched,false);assert.equal(toMcpResult(r).isError,false);});
 await test('T31 entity existence cannot hide failed updates',async()=>{scenario='update-failed';const r=await call('foundry_update_entity',{uuid:'Item.abcdefghijklmnop',data:{name:'wanted'}});assert.equal(r.verified,false);assert.equal(toMcpResult(r).isError,true);assert.equal(r.verification.allMatched,false);return r;});
 await test('T31 committed fields and later Hook failure coexist',async()=>{scenario='hook-after-commit';const r=await call('foundry_update_entity',{uuid:'Item.abcdefghijklmnop',data:{name:'committed'}});assert.equal(r.verified,true);assert.equal(r.partial,true);assert.equal(r._mcp.status,'partial');assert.equal(toMcpResult(r).isError,true);assert.match(r.writeError.message,/Hook exploded/);return r;});
 await test('T11 successful update records scope and actual comparison',async()=>{scenario='normal';const r=await call('foundry_update_entity',{uuid:'Actor.a.Item.b',data:{name:'embedded'}});assert.equal(r.verified,true);assert.equal(r.targetScope,'actor-embedded-item');assert.equal(r.downstream.actorCopies,'not-migrated');});
 await test('T31 same-name effects and _id cannot fake successful writes',async()=>{scenario='normal';await assert.rejects(call('foundry_add_effect',{uuid:'Actor.fixture',effectData:{name:'same name',changes:[{key:'wanted',value:2}]}}),/fixture effect write error/);await assert.rejects(call('foundry_remove_effect',{uuid:'Actor.fixture',effectId:'effect-existing'}),/fixture effect write error/);const partial=await call('foundry_add_effect',{uuid:'Actor.fixture',effectData:{name:'same name',changes:[{key:'actual',value:1}]}});assert.equal(partial.partial,true);assert.equal(partial.creationConfirmed,false);assert.equal(partial._mcp.toolError,true);});
 await test('T22 manuals query is searched and read pointers work',async()=>{const r=await call('foundry_knowledge',{topic:'manuals',query:'disableCondition'});assert.equal(r.effectiveMode,'search');assert.ok(r.hits.length>0);const f=await call('foundry_knowledge',r.hits[0].read);assert.equal(f._mcp.toolError,false);return {matched:r.matched,read:r.hits[0].read};});
 await test('T23 search pagination returns stable distinct pages',async()=>{const first=await call('foundry_knowledge',{topic:'all',query:'const'});assert.ok(first.hasMore);const second=await call('foundry_knowledge',first.nextCall);assert.notDeepEqual(first.hits,second.hits);assert.equal(second.offset,first.nextOffset);for(const topic of ['local','manuals','samples']){const bad=await call('foundry_knowledge',{topic,file:'../../package.json'});assert.equal(toMcpResult(bad).isError,true);}});
 await test('T24 quota unit and estimated JS count are explicit',async()=>{await call('foundry_start_task',{task:'small',budget:2});const before=await call('foundry_gate_status');assert.equal(before.unit,'points');assert.equal(before.estimatedCalls.foundry_execute_js,0);const r=await call('foundry_execute_js',{script:'return 1;'});assert.equal(r._mcp.status,'blocked');assert.equal((await call('foundry_gate_status')).used,0);});
 await test('T19 completed batch cannot replay after restart',async()=>{const dir=path.join(fixture,'batch-complete'),plan=[{id:'one',name:'fake',args:{x:1}}];let count=0;await executeBatch({dir,plan},async()=>{count++;return {isError:false};});assert.equal((await executeBatch({dir,plan,resume:true},()=>{throw Error('replayed')})).rows[0].state,'completed');await executeBatch({dir,plan,resume:true,continuePending:true},()=>{throw Error('replayed')});assert.equal(count,1);});
 await test('T20 unknown request is never replayed and dependencies stop',async()=>{const dir=path.join(fixture,'batch-crash'),plan=[{id:'one',name:'write'},{id:'two',name:'write'}];let count=0;await executeBatch({dir,plan},async()=>{count++;throw Error('lost response')});const r=await executeBatch({dir,plan,resume:true,continuePending:true},()=>{throw Error('replayed')});assert.equal(r.mode,'halted');assert.equal(count,1);assert.equal(r.rows[1].state,'pending');});
 await test('T21 error responses halt dependent batch',async()=>{const dir=path.join(fixture,'batch-failure'),plan=[{id:'one',name:'write'},{id:'two',name:'write'}];let count=0;const r=await executeBatch({dir,plan},async()=>{count++;return {isError:true}});assert.equal(count,1);assert.equal(r.mode,'halted');await assert.rejects(executeBatch({dir,plan:[{id:'changed',name:'write'}],resume:true},async()=>{}),/PLAN_CHANGED/);});
 await test('T20 worker lock and corrupt journal fail closed',async()=>{const dir=path.join(fixture,'batch-lock'),plan=[{id:'one',name:'fake'}];await executeBatch({dir,plan},async()=>({isError:false}));fs.writeFileSync(path.join(dir,'worker.lock'),'crashed');assert.equal((await executeBatch({dir,plan,resume:true},async()=>{})).workerLockPresent,true);await assert.rejects(executeBatch({dir,plan,resume:true,continuePending:true},async()=>{}),/LOCKED/);fs.writeFileSync(path.join(dir,'journal.jsonl'),'partial JSON');assert.throws(()=>inspectBatch(dir,plan));fs.writeFileSync(path.join(dir,'journal.jsonl'),JSON.stringify({id:'one',phase:'completed'})+'\n');assert.throws(()=>inspectBatch(dir,plan),/JOURNAL_INVALID/);});
 await test('T07 background jobs report waiting, finish, and deduplicate',async()=>{
  const context=vm.createContext({window:{},game:{world:{id:'fixture-world'},user:{id:'GM'}},Date,Promise});
  const script='mcpTask.report("waitingForUser",{who:"Player6"});return 42;';
  const run=s=>vm.runInContext('(async()=>{'+s+'})()',context);
  const first=await run(startJobScript(script,'one','hash'));assert.equal(first.jobId,'one');
  await new Promise(r=>setImmediate(r));
  const status=await run(readJobScript('one','fixture-world',0,30,false));assert.equal(status.status,'completed');assert.equal(status.workflowCompleted,null);assert.equal(status.events[0].phase,'waitingForUser');
  assert.equal((await run(startJobScript(script,'one','hash'))).reused,true);
  assert.equal((await run(readJobScript('one','fixture-world',0,20,true))).resultPage.text,'42');
  await assert.rejects(run(startJobScript(script,'one','different')),/JOB_ID_CONFLICT/);
  await assert.rejects(run(readJobScript('one','wrong',0,20,false)),/JOB_WORLD_CHANGED/);
 });
 await test('T35 cooperative cancellation never claims rollback',async()=>{
  let release;const context=vm.createContext({window:{},game:{world:{id:'w'},user:{id:'u'}},pending:new Promise(r=>release=r),Date,Promise});const run=s=>vm.runInContext('(async()=>{'+s+'})()',context);
  await run(startJobScript('await pending;mcpTask.checkpoint();return 1;','cancel','h'));
  const request=await run(readJobScript('cancel','w',0,30,false,true));assert.equal(request.cancelRequested,true);assert.equal(request.status,'running');release();await new Promise(r=>setImmediate(r));
  const ended=await run(readJobScript('cancel','w',0,30,false));assert.equal(ended.status,'cancelled');assert.equal(ended.sideEffects,'unknown');
 });
 await test('adapter exceptions preserve invocation metadata',()=>{const e=Object.assign(new Error('failure'),{_mcp:{status:'unknown',submitted:true,toolError:true}});assert.equal(toMcpError(e).structuredContent._mcp.submitted,true);});
}catch(error){process.exitCode=1;console.error(error.stack);}
finally{fs.writeFileSync(path.join(fixture,'results.json'),JSON.stringify(tests,null,2));console.log(JSON.stringify({passed:tests.filter(t=>t.passed).length,total:tests.length,report:path.join(fixture,'results.json')},null,2));}
