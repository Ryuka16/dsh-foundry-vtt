// Diagnostic only: keeps the room paused; never restores, steps, or sends game input.
(async function installLHEmuDesyncProbe128B(downloadNow) {
  'use strict';
  downloadNow = downloadNow !== false;
  if (window.LHEmuDesyncProbe128B) {
    if (downloadNow) await window.LHEmuDesyncProbe128B.download();
    return {installed:true,existing:true};
  }
  const events=[],cleanup=[],started=new Date().toISOString();
  const log=(kind,data)=>{events.push({at:Date.now(),kind,data});if(events.length>6000)events.shift();};
  function locate() {
    if(window.LHEmuUI)return window;
    for(const f of document.querySelectorAll('iframe'))try{if(f.contentWindow.LHEmuUI)return f.contentWindow;}catch{}
    throw Error('没有找到打开的LH-EMU面板，请保持出错房间打开。');
  }
  const ui=locate(),core=ui.document.getElementById('player')?.contentWindow;
  function listen(w,type,fn){w.addEventListener(type,fn,true);cleanup.push(()=>w.removeEventListener(type,fn,true));}
  for(const [label,w] of [['world',window],['ui',ui],['core',core]])if(w){
    listen(w,'error',e=>log('error',{label,message:e.message,stack:e.error?.stack,file:e.filename,line:e.lineno}));
    listen(w,'unhandledrejection',e=>log('rejection',{label,message:String(e.reason),stack:e.reason?.stack}));
    listen(w,'message',e=>{
      const m=e.data;if(typeof m?.type!=='string'||!m.type.startsWith('lh-'))return;
      // The initial complete probe already includes its own full RPC result.
      if(m.type==='lh-player:reply')log('core-reply',{label,id:m.data?.id,error:m.data?.error,frame:m.data?.result?.frame});
      else log('message',{label,origin:e.origin,data:m});
    });
  }
  if(window.game?.socket){const onPacket=p=>log('socket-receive',p);game.socket.on('module.lh-emu',onPacket);cleanup.push(()=>game.socket.off('module.lh-emu',onPacket));}
  const observer=new MutationObserver(()=>log('ui-status',Object.fromEntries(['status','error','frame','role'].map(id=>[id,ui.document.getElementById(id)?.textContent]))));
  for(const id of ['status','error','frame','role']){const el=ui.document.getElementById(id);if(el)observer.observe(el,{childList:true,subtree:true,characterData:true});}
  cleanup.push(()=>observer.disconnect());
  const result={probeVersion:'dev128b-diagnostic',diagnosticOnly:true,started,url:location.href,userAgent:navigator.userAgent,secure:isSecureContext,events};
  window.LHEmuDesyncProbe128B={result,async download(){
    result.exportedAt=new Date().toISOString();
    const data=JSON.stringify(result),url=URL.createObjectURL(new Blob([data],{type:'application/json'})),a=document.createElement('a');
    a.href=url;a.download='LH-EMU-失步完整记录-'+(result.runtime?.user?.id||'client')+'-'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
    return {file:a.download,bytes:data.length,frame:result.runtime?.replica?.frame};
  },stop(){for(const fn of cleanup)fn();return {recorded:events.length};}};
  result.context=window.game?{world:game.world.id,version:game.version,user:{id:game.user.id,name:game.user.name,isGM:game.user.isGM},users:game.users.map(u=>({id:u.id,name:u.name,active:u.active})),module:game.modules.get('lh-emu')?.toObject(),loadedVersion:game.lhEmu?.version}:null;
  result.runtime=await ui.LHEmuUI.probe();
  const e=core?.EJS_emulator,p=result.runtime.player;
  if(e&&result.runtime.halted&&!p.busy&&!p.failed){
    const before=e.gameManager.getFrameNum(),native=e.gameManager.getState();
    const regions=(core.__lhYMState?.regions||[]).map(r=>({...r,bytes:Array.from(e.Module.HEAPU8.slice(r.address,r.address+r.length))}));
    result.pausedState={logicalFrame:p.frame,nativeBefore:before,nativeAfter:e.gameManager.getFrameNum(),ports:result.runtime.manifest.ports,inputs:p.inputs,native:Array.from(native),regions,extensionVersion:core.__lhYMState?.version,note:'Raw read-only capture. Reconstruct/restore only after local validation.'};
    if(result.pausedState.nativeBefore!==result.pausedState.nativeAfter)throw Error('取证期间核心帧发生变化，不能把它当作冻结快照');
  }else result.pausedState={unavailable:'Only captures raw state after a desync halt with an idle healthy core'};
  const base=new URL('../',ui.location.href),queue=['module.json','scripts/lh-emu.js','ui/index.html','ui/ui.js','ui/player.js','runtime/room-journal-dev9.js','runtime/core-adapter-dev77.js','runtime/core-adapter-dev8.js','runtime/ym2610-state-dev32.js'],seen=new Set();
  result.sources={base:base.href,note:'Fetched server text; loaded executable bodies are also in runtime.player.runtime.',rows:[]};
  while(queue.length){
    const rel=queue.shift(),url=new URL(rel,base);if(!url.href.startsWith(base.href)||seen.has(url.href)||url.href.includes('/vendor/'))continue;seen.add(url.href);
    try{
      const response=await fetch(url,{cache:'no-store'}),text=await response.text();result.sources.rows.push({url:url.href,status:response.status,text});
      if(response.ok&&/\.js$/.test(url.pathname))for(const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*)['"]([^'"]+)['"]/g))if(m[1].startsWith('.')){const next=new URL(m[1],url);if(next.href.startsWith(base.href))queue.push(next.href);}
    }catch(error){result.sources.rows.push({url:url.href,error:{message:error.message,stack:error.stack}});}
  }
  result.finishedAt=new Date().toISOString();
  console.info('LH-EMU dev128b只读取证完成：不修复、不恢复、不修改当前房间。', {frame:p?.frame,halted:result.runtime.halted,sourceFiles:result.sources.rows.length});
  if(downloadNow)return window.LHEmuDesyncProbe128B.download();
  return {installed:true,diagnosticOnly:true,frame:p?.frame,halted:result.runtime.halted,sourceFiles:result.sources.rows.length,nativeBytes:result.pausedState.native?.length};
})();
