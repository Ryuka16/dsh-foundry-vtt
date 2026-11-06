// Paste once in the FVTT page F12 before opening Alt+G. Diagnostic only.
(function installLHEmuMorningEvidence() {
  'use strict';
  if (window.LHEmuMorningProbe) return window.LHEmuMorningProbe;
  const started = new Date().toISOString();
  const entries = [], errors = [], bindings = [], cleanup = [], documents = new WeakSet();
  let stopped = false, socketAttached = null;
  const source = '(' + installLHEmuMorningEvidence.toString() + ')();';
  function bytesBase64(bytes) {
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(text);
  }
  function portable(value, seen = new WeakMap(), path = '$') {
    if (value === undefined) return {$undefined:true};
    if (typeof value === 'bigint') return {$bigint:String(value)};
    if (typeof value === 'function') return {$function:value.toString()};
    if (value === null || typeof value !== 'object') return value;
    const tag = Object.prototype.toString.call(value);
    if (tag === '[object File]' || tag === '[object Blob]')
      return {$fileMetadata:true,name:value.name,size:value.size,type:value.type,lastModified:value.lastModified};
    if (tag === '[object ArrayBuffer]') return {$bytesBase64:bytesBase64(new Uint8Array(value)),bytes:value.byteLength,type:'ArrayBuffer'};
    if (ArrayBuffer.isView(value)) return {$bytesBase64:bytesBase64(new Uint8Array(value.buffer,value.byteOffset,value.byteLength)),bytes:value.byteLength,type:tag};
    if (seen.has(value)) return {$reference:seen.get(value)};
    seen.set(value,path);
    if (tag === '[object Map]') return {$map:[...value].map((v,i)=>portable(v,seen,path+'.map['+i+']'))};
    if (tag === '[object Set]') return {$set:[...value].map((v,i)=>portable(v,seen,path+'.set['+i+']'))};
    if (tag === '[object Date]') return {$date:value.toISOString()};
    if (/Error\]$/.test(tag)) return {name:value.name,message:value.message,stack:value.stack};
    if (Array.isArray(value)) return value.map((v,i)=>portable(v,seen,path+'['+i+']'));
    const output = {};
    for (const key of Object.keys(value)) {
      try {output[key] = portable(value[key],seen,path+'.'+key);}
      catch (error) {output[key] = {$readError:String(error),stack:error?.stack};}
    }
    return output;
  }
  function record(kind, path, data) {entries.push({at:Date.now(),kind,path,data:portable(data)});}
  function listen(target,type,handler,capture=false) {
    target.addEventListener(type,handler,capture);
    cleanup.push(()=>target.removeEventListener(type,handler,capture));
  }
  function safeContext() {
    const g = window.game, module = g?.modules?.get?.('lh-emu');
    return portable({foundryAvailable:!!g,foundryVersion:g?.version,world:g?.world?.id,
      system:{id:g?.system?.id,version:g?.system?.version},
      user:g?.user?{id:g.user.id,name:g.user.name,isGM:g.user.isGM}:null,
      users:g?.users?.map?.(u=>({id:u.id,name:u.name,active:u.active})),
      installedModule:module?.toObject?.(),moduleActive:module?.active,
      loadedVersion:g?.lhEmu?.version,socketConnected:g?.socket?.connected,
      location:location.href,secureContext:isSecureContext,
      expectedPackageVersion:'0.1.0-dev.98'});
  }
  function bind(w,path) {
    let doc;
    try {doc=w.document;if(documents.has(doc))return;documents.add(doc);} catch(error) {record('unavailable-frame',path,{message:error.message});return;}
    const binding={w,doc,path,attached:Date.now()};bindings.push(binding);
    record('attach',path,{url:w.location.href});
    listen(w,'message',event=>{
      const data=event.data;
      if(typeof data?.type==='string'&&data.type.startsWith('lh-')||data?.protocol==='lh-emu/1') {
        record('message',path,{origin:event.origin,data});discover();
      }
    },true);
    listen(w,'error',event=>{const row={at:Date.now(),path,message:event.message,file:event.filename,line:event.lineno,column:event.colno,stack:event.error?.stack};errors.push(row);record('error',path,row);});
    listen(w,'unhandledrejection',event=>{const row={at:Date.now(),path,reason:portable(event.reason),message:String(event.reason),stack:event.reason?.stack};errors.push(row);record('rejection',path,row);});
    let previous;
    const readUI=()=>{
      const fields=Object.fromEntries(['status','error','frame','role','capacity'].map(id=>[id,doc.getElementById(id)?.textContent]));
      const signature=JSON.stringify(fields);
      if(signature!==previous){previous=signature;record('ui',path,fields);}
    };
    if(doc.body){const observer=new w.MutationObserver(()=>{readUI();discover();});observer.observe(doc.body,{childList:true,subtree:true,characterData:true,attributes:true});cleanup.push(()=>observer.disconnect());readUI();}
  }
  function discover() {
    if(stopped)return;
    function visit(w,path,owned=false) {
      let doc;
      try {doc=w.document;}catch{return;}
      if(w===window||owned||w.LHEmuUI)bind(w,path);
      for(const [i,frame] of [...doc.querySelectorAll('iframe')].entries()) {
        let relevant=owned||frame.id==='player'||frame.classList.contains('lh-emu-frame')||frame.src.includes('/modules/lh-emu/');
        try {relevant ||= !!frame.contentWindow?.LHEmuUI;}catch{}
        if(!relevant)continue;
        if(!frame.__lhMorningLoadListener){const handler=()=>discover();frame.addEventListener('load',handler);frame.__lhMorningLoadListener=handler;cleanup.push(()=>{frame.removeEventListener('load',handler);delete frame.__lhMorningLoadListener;});}
        visit(frame.contentWindow,path+'/'+i,true);
      }
    }
    visit(window,'root',!!window.LHEmuUI);
    const socket=window.game?.socket;
    if(socket?.on&&socket!==socketAttached){socketAttached=socket;const handler=msg=>record('socket-receive','root',msg);socket.on('module.lh-emu',handler);cleanup.push(()=>socket.off('module.lh-emu',handler));}
  }
  async function guarded(action,ms=15000) {
    let timer;
    try {return await Promise.race([Promise.resolve().then(action),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Diagnostic read timed out')),ms);})]);}
    finally {clearTimeout(timer);}
  }
  async function fullState(uiWindow) {
    const player=uiWindow.document.getElementById('player');
    if(!player?.contentWindow)return {$unavailable:'No player iframe'};
    return guarded(()=>new Promise((resolve,reject)=>{
      const id='morning-evidence-'+Date.now()+'-'+Math.random().toString(36).slice(2);
      const timer=setTimeout(()=>{uiWindow.removeEventListener('message',reply);reject(new Error('Full state reply timed out'));},14000);
      function reply(event){if(event.source!==player.contentWindow||event.data?.type!=='lh-player:reply'||event.data.data?.id!==id)return;clearTimeout(timer);uiWindow.removeEventListener('message',reply);const data=event.data.data;if(data.error)reject(Object.assign(new Error(data.error.message),{stack:data.error.stack}));else resolve(data.result);}
      uiWindow.addEventListener('message',reply);
      player.contentWindow.postMessage({type:'lh-player:rpc',id,method:'snapshot',data:{}},uiWindow.location.origin);
    }));
  }
  async function capture(binding,includeState) {
    const {w,doc,path}=binding;
    if(w.document!==doc)return {path,activeDocument:false,attached:binding.attached};
    const result={path,activeDocument:true,attached:binding.attached,url:w.location.href,
      scripts:[...doc.scripts].map(s=>s.src),resources:w.performance.getEntriesByType('resource').map(e=>({name:e.name,transferSize:e.transferSize,decodedBodySize:e.decodedBodySize,duration:e.duration})),globals:{}};
    for(const key of Object.keys(w).filter(key=>key.startsWith('__lh')&&key!=='__lhMorningLoadListener')) {
      try {result.globals[key]=portable(w[key]);}catch(error){result.globals[key]={$readError:error.message,stack:error.stack};}
    }
    if(w.LHEmuUI){
      try {result.ui=portable(await guarded(()=>w.LHEmuUI.probe()));}catch(error){result.uiReadError={message:error.message,stack:error.stack};}
      if(includeState&&result.ui?.coreReady)try {result.fullState=portable(await fullState(w));}catch(error){result.stateReadError={message:error.message,stack:error.stack};}
    }
    if(w.EJS_emulator){const e=w.EJS_emulator;result.core=portable({name:e.getCore(),nativeFrame:e.gameManager?.getFrameNum(),options:e.gameManager?.getCoreOptions(),moduleKeys:Object.keys(e.Module||{}),heapBytes:e.Module?.HEAPU8?.byteLength,netplay:{enabled:e.netplayEnabled,active:!!e.isNetplay,experimental:w.EJS_EXPERIMENTAL_NETPLAY}});}
    return result;
  }
  async function sourcesFor(records) {
    const ui=records.find(r=>r.activeDocument&&r.ui);
    const base=ui?new URL('../',ui.url):new URL('modules/lh-emu/',location.href);
    const queue=['module.json','scripts/lh-emu.js','ui/index.html','ui/player.html','ui/ui.js','ui/player.js','runtime/room-journal-dev9.js','runtime/core-adapter-dev77.js','assets-manifest.json','runtime/environment-profile-dev25.json','runtime/rom-variants-dev78.json'].map(path=>new URL(path,base).href);
    for(const r of records)for(const url of [...(r.scripts||[]),...(r.resources||[]).map(e=>e.name)])if(url.startsWith(base.href)&&/\.(js|html|json|css)(?:[?#]|$)/.test(url))queue.push(url);
    const seen=new Set(),rows=[];
    while(queue.length){
      const url=queue.shift();if(seen.has(url)||!url.startsWith(base.href))continue;seen.add(url);
      try {
        const response=await guarded(()=>fetch(url,{cache:'no-store'}));
        const text=await guarded(()=>response.text());rows.push({url,status:response.status,text});
        if(response.ok&&/\.js(?:[?#]|$)/.test(url))for(const match of text.matchAll(/(?:\bfrom\s*|\bimport\s*)['"]([^'"]+)['"]/g))if(match[1].startsWith('.'))queue.push(new URL(match[1],url).href);
        if(response.ok&&/\.html(?:[?#]|$)/.test(url))for(const match of text.matchAll(/(?:src|href)=["']([^"']+)["']/g))if(/\.(js|html|css)(?:[?#]|$)/.test(match[1]))queue.push(new URL(match[1],url).href);
      }catch(error){rows.push({url,error:{message:error.message,stack:error.stack}});}
    }
    return {base:base.href,rows};
  }
  async function report({includeState=true,includeSources=true}={}) {
    discover();const records=[];
    for(const binding of bindings)try{records.push(await capture(binding,includeState));}catch(error){records.push({path:binding.path,error:{message:error.message,stack:error.stack}});}
    const sources=includeSources?await sourcesFor(records):{$omittedByCaller:true};
    return {version:'dev.103-diagnostic',diagnosticOnly:true,started,captured:new Date().toISOString(),probeSource:source,context:safeContext(),records,sources,entries:entries.slice(),errors:errors.slice()};
  }
  async function download() {
    const result=await report(),text=JSON.stringify(result),url=URL.createObjectURL(new Blob([text],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='LH-EMU-dev98-evidence-'+Date.now()+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
    console.log('LH-EMU 诊断数据已导出', {bytes:new TextEncoder().encode(text).length,records:result.records.length,events:result.entries.length,errors:result.errors.length});
    return {file:link.download,records:result.records.length,events:result.entries.length,errors:result.errors.length};
  }
  function stop(){stopped=true;clearInterval(timer);for(const action of cleanup)try{action();}catch{}return {events:entries.length,errors:errors.length};}
  const timer=setInterval(discover,500);
  window.LHEmuMorningProbe={version:'dev.103-diagnostic',diagnosticOnly:true,report,download,stop};
  discover();record('installed','root',safeContext());
  console.log('LH-EMU 只读取证探针已安装；照常操作。结束后执行 await LHEmuMorningProbe.download()，导出完整记录；LHEmuMorningProbe.stop() 停止记录。');
  return window.LHEmuMorningProbe;
})();

// Diagnostic only. Paste after F12-morning-evidence-dev103.js, or use the combined probe.
(() => {
 if(window.LHEmuInputProbe)return;
 const events=[],bindings=[],seen=new WeakSet(),clean=[];
 const log=(kind,path,data)=>events.push({at:Date.now(),kind,path,data});
 function visit(w,path='root'){
  let d;try{d=w.document;}catch{return;}
  if(!seen.has(d)){
   seen.add(d);bindings.push({w,d,path});
   for(const type of ['keydown','keyup','focus','blur','pointerdown','visibilitychange']){
    const handler=e=>log(type,path,{code:e.code,key:e.key,repeat:e.repeat,target:e.target?.tagName,id:e.target?.id,active:d.activeElement?.tagName,activeId:d.activeElement?.id,focus:d.hasFocus(),hidden:d.hidden,defaultPrevented:e.defaultPrevented});
    w.addEventListener(type,handler,true);clean.push(()=>w.removeEventListener(type,handler,true));
   }
   const handler=e=>{if(e.data?.type==='lh-player:input')log('input-message',path,e.data.data);};
   w.addEventListener('message',handler,true);clean.push(()=>w.removeEventListener('message',handler,true));
  }
  const em=w.EJS_emulator,gm=em?.gameManager;
  if(gm?.functions?.simulateInput&&!gm.__lhInputProbe){
   const original=gm.functions.simulateInput,last=new Map();gm.__lhInputProbe=true;
   const wrapped=(p,b,v)=>{const key=p+':'+b;if(last.get(key)!==v){log('simulateInput',path,{port:p,bit:b,value:v});last.set(key,v);}return original(p,b,v);};
   gm.functions.simulateInput=wrapped;clean.push(()=>{gm.functions.simulateInput=original;delete gm.__lhInputProbe;});
  }
  for(const [i,f]of [...d.querySelectorAll('iframe')].entries())visit(f.contentWindow,path+'/'+i);
 }
 const timer=setInterval(()=>visit(window),100);visit(window);
 window.LHEmuInputProbe={events,async report(){visit(window);const documents=[];
  for(const {w,d,path}of bindings){if(w.document!==d)continue;let pads;try{pads=w.navigator.getGamepads?[...w.navigator.getGamepads()].filter(Boolean).map(p=>({id:p.id,index:p.index,mapping:p.mapping,connected:p.connected,axes:[...p.axes],buttons:p.buttons.map(b=>({pressed:b.pressed,value:b.value}))})):null;}catch(e){pads={error:e.message};}
   documents.push({path,url:w.location.href,focus:d.hasFocus(),active:d.activeElement?.outerHTML,hidden:d.hidden,secure:w.isSecureContext,policy:w.document.permissionsPolicy?.allowsFeature('gamepad'),gamepads:pads,input:w.LHEmuInput?.report?.(),sixPort:w.__lhSixPort});
  }
  return {format:'lh-emu-input-probe/120',at:new Date().toISOString(),events,documents,complete:await window.LHEmuMorningProbe?.report()};
 },async download(){const r=await this.report(),a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(r)],{type:'application/json'}));a.download='LH-EMU-input-'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);return r;},stop(){clearInterval(timer);for(const fn of clean)fn();}};
 console.info('LHEmuInputProbe installed: await LHEmuInputProbe.download()');
})();

// Diagnostic only: captures imported save bytes, all manifest fields and differences.
(()=>{
 if(window.LHEmuSaveJoinProbe)return;
 const seen=new WeakSet(),events=[],cleanup=[],bindings=[];
 const diff=(a,b)=>[...new Set([...Object.keys(a||{}),...Object.keys(b||{})])].filter(key=>JSON.stringify(a?.[key])!==JSON.stringify(b?.[key])).map(key=>({key,saved:a?.[key],current:b?.[key]}));
 const log=(type,path,data)=>events.push({at:Date.now(),type,path,data});
 function walk(w,path='root'){
  let doc;try{doc=w.document;}catch{return;}
  if(!seen.has(doc)){seen.add(doc);bindings.push({w,doc,path});
   const handler=async e=>{const file=e.target?.id==='state'?e.target.files?.[0]:null;if(!file)return;
    const row={name:file.name,bytes:file.size,text:await file.text()};try{const data=JSON.parse(row.text),runtime=await w.LHEmuUI?.probe();row.format=data.format;row.savedManifest=data.manifest;row.currentManifest=runtime?.manifest;row.differences=diff(data.manifest,runtime?.manifest);row.snapshot={...data.snapshot,state:undefined};}catch(e){row.error={message:e.message,stack:e.stack};}log('save-import',path,row);
   };
   w.addEventListener('change',handler,true);cleanup.push(()=>w.removeEventListener('change',handler,true));
  }
  for(const[i,f]of[...doc.querySelectorAll('iframe')].entries())walk(f.contentWindow,path+'/'+i);
 }
 const timer=setInterval(()=>walk(window),150);walk(window);
 window.LHEmuSaveJoinProbe={events,async report(){walk(window);const documents=[];for(const b of bindings){if(b.w.document!==b.doc)continue;documents.push({path:b.path,url:b.w.location.href,ui:b.w.LHEmuUI?await b.w.LHEmuUI.probe():null});}return {format:'lh-emu-save-join-probe/125',at:new Date().toISOString(),events,documents,complete:await window.LHEmuInputProbe?.report()};},async download(){const data=await this.report(),a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));a.download='LH-EMU-save-join-'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);return data;},stop(){clearInterval(timer);for(const f of cleanup)f();}};
 console.info('Save/join diagnostic installed. await LHEmuSaveJoinProbe.download()');
})();
