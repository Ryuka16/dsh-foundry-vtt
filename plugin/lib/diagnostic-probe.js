// F12-compatible, observational only; own hooks and wrappers are tracked for cleanup.
export const PROBE_SCRIPT = String.raw `(() => {
  const key='__mcpRepairProbe';
  if(window[key]?.running) return window[key].status();
  const state={version:'1.0.0',running:true,records:[],hooks:[],listeners:[],originals:{},wrappers:{},started:new Date().toISOString()};
  const safe=value=>{const seen=new WeakSet();return JSON.parse(JSON.stringify(value,(_k,v)=>{
    if(v instanceof Error)return {name:v.name,message:v.message,stack:v.stack};
    if(v instanceof Set)return [...v];if(v instanceof Map)return [...v];
    if(typeof v==='function')return String(v);
    if(v && typeof v==='object'){if(seen.has(v))return '[circular]';seen.add(v);}
    return v;
  })??'null');};
  const doc=d=>d?.toObject?d.toObject():d;
  const test=d=>/\[MCP修复验收\]/.test(d?.name??d?.actor?.name??d?.parent?.name??'');
  const log=(event,data)=>{try{state.records.push({seq:state.records.length,at:new Date().toISOString(),event,data:safe(data)});}catch(e){state.records.push({seq:state.records.length,event:'serializationFailure',source:event,error:String(e)});}};
  const on=(name,fn)=>state.hooks.push({name,id:Hooks.on(name,fn)});
  const environment=()=>({user:{id:game.user.id,name:game.user.name,isGM:game.user.isGM},users:game.users.map(u=>({id:u.id,name:u.name,active:u.active,isGM:u.isGM})),world:game.world.id,foundry:game.version,system:{id:game.system.id,version:game.system.version},activeScene:game.scenes.active?.uuid,viewedScene:canvas.scene?.uuid,worldTime:game.time.worldTime,modules:game.modules.filter(m=>m.active).map(m=>({id:m.id,version:m.version})),socketModules:[...socketlib.modules.keys()],hookNames:Object.getOwnPropertyNames(Hooks.events)});
  for(const name of ['preCreateItem','createItem','preUpdateItem','updateItem','preUpdateActor','updateActor','createActiveEffect','updateActiveEffect','deleteActiveEffect'])on(name,(d,changes,options,user)=>{if(test(d))log(name,{uuid:d.uuid,source:doc(d),changes,options,user});});
  for(const suffix of ['preItemRoll','preAttackRoll','AttackRollComplete','preCheckHits','hitsChecked','preDamageRoll','DamageRollComplete','preCheckSaves','postCheckSaves','preActiveEffects','RollComplete','RollFinished'])on('midi-qol.'+suffix,(w,extra)=>{if(test(w?.actor))log('midi-qol.'+suffix,{id:w.id,actor:doc(w.actor),item:doc(w.item),activity:doc(w.activity),aborted:w.aborted,damageList:w.damageList,targets:[...(w.targets??[])].map(t=>t.document.uuid),extra});});
  for(const name of ['dnd5e.rollD20','dnd5e.rollSkill','dnd5e.rollAbilityCheck','dnd5e.rollSavingThrow','dnd5e.rollToolCheck','dnd5e.restCompleted'])on(name,(...args)=>{if(args.some(test))log(name,args.map(doc));});
  on('error',(...args)=>log('Hooks.error',args));
  for(const name of ['error','unhandledrejection']){const fn=e=>log('window.'+name,{message:e.message,error:e.error,reason:e.reason,file:e.filename,line:e.lineno});window.addEventListener(name,fn);state.listeners.push({name,fn});}
  for(const level of ['warn','error']){const original=console[level];state.originals[level]=original;const wrapped=function(...args){log('console.'+level,{args,caller:new Error().stack});return original.apply(this,args);};state.wrappers[level]=wrapped;console[level]=wrapped;}
  const dialogs=()=>[...document.querySelectorAll('dialog,[role="dialog"],.dialog')].map(e=>({id:e.id,title:e.querySelector('.window-title')?.textContent??e.getAttribute('aria-label'),open:e.open??e.isConnected}));
  let last='';state.observer=new MutationObserver(()=>{const current=JSON.stringify(dialogs());if(current!==last){last=current;log('dialogs',JSON.parse(current));}});state.observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open']});
  state.status=()=>({version:state.version,running:state.running,user:game.user.name,records:state.records.length,registeredHooks:state.hooks.filter(h=>(Hooks.events[h.name]??[]).some(x=>x.id===h.id)),activeConsoleWrappers:['warn','error'].filter(k=>console[k]===state.wrappers[k])});
  state.read=(offset=0,limit=30)=>({offset,total:state.records.length,records:state.records.slice(offset,offset+limit),nextOffset:Math.min(state.records.length,offset+limit),hasMore:offset+limit<state.records.length});
  state.stop=()=>{for(const h of state.hooks)Hooks.off(h.name,h.id);for(const l of state.listeners)window.removeEventListener(l.name,l.fn);state.observer.disconnect();for(const level of ['warn','error'])if(console[level]===state.wrappers[level])console[level]=state.originals[level];state.running=false;return state.status();};
  state.snapshot=()=>({environment:environment(),status:state.status(),records:state.records});window[key]=state;log('initial',environment());log('dialogs',dialogs());return state.status();
})();
`;
//# sourceMappingURL=diagnostic-probe.js.map