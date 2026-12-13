// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks (see LICENSE at the repository root).
//
// Pure converters from what a host reads to the village's snapshot and events (no DOM, no network; also CommonJS for
// the node tests). fromQueueState, fromBuilders, fromRunner and fromUsage read a collector's four feeds; fromHub reads
// what the Goblinworks app gathers from its hub; fromEvents turns the hub's event history (GET /events) into
// GoblinTown.event calls; merge joins partial snapshots.
const TownAdapters=(()=>{
 // A machine's display name: its id with a capital ("laptop" → "Laptop").
 const name=id=>{const s=String(id||'');return s.charAt(0).toUpperCase()+s.slice(1)};
 const fromQueueState=queue=>({queue});
 function fromBuilders({builders}){
  return {
   machines:builders.map(b=>({name:name(b.machine),slots:Math.max(1,b.running||0,b.sessions.length),
    online:b.reachable&&b.service==='active',failing:b.lastHubOk?.state==='failing',
    staleClaims:b.staleClaims?.list||[]})),
   builders:builders.flatMap(b=>b.sessions.map(({n,ageMin},i)=>({
    machine:name(b.machine),bench:i+1,name:'Request '+n,parcel:n,ageMin,role:'builder'
   })))
  };
 }
 function fromRunner({runners}){
  return {machines:runners.map(r=>({name:name(r.machine),runner:{
   reachable:r.reachable,installed:r.installed,active:r.active,running:r.running??0
  }}))};
 }
 function fromUsage({accounts=[],autoSwitch}={}){
  return {usage:{autoSwitchAt:autoSwitch?.threshold??90,accounts:accounts.map((a,i)=>({
   n:a.number??i+1,active:!!a.active,weeklyPct:a.sevenDay?.pct??0,weeklyResets:a.sevenDay?.resetsAt??null,
   fiveHourPct:a.fiveHour?.pct??0,fiveHourResets:a.fiveHour?.resetsAt??null
  }))}};
 }
 /**
  * The app's bundle → a snapshot. The bundle (made by the app, voice/android core/Village.kt) holds only plain,
  * already-reduced fields: founder {name} (the app's setting), chief {name} or null (the hub's), projects [{name}],
  * sessions [{name, project}], requests {project: [{n, state, machine, updatedAt}]}, pulls {project: [{number, red,
  * held, safe}]}, usage (the hub's usage reading, or null). Requests being built become builders at their machine's
  * benches; their machines become the wings; open pull requests wait at the dock, a red or held one as a red parcel.
  */
 function fromHub(bundle={}){
  const projects=(bundle.projects||[]).filter(p=>p&&p.name).map(p=>({name:String(p.name)}));
  const sessions=(bundle.sessions||[]).filter(s=>s&&s.name).map(s=>({name:String(s.name),project:s.project??null}));
  const machines=new Map(),builders=[];
  for(const [project,rows] of Object.entries(bundle.requests||{}))for(const r of rows||[]){
   if(!r||r.state!=='working'||!Number.isSafeInteger(r.n))continue;
   const machine=name(r.machine||'runner');
   const m=machines.get(machine)||{name:machine,slots:0,online:true};
   m.slots++;machines.set(machine,m);
   builders.push({name:'Request '+r.n,machine,bench:m.slots,parcel:r.n,role:'builder',project});
  }
  const open=[];
  for(const [project,rows] of Object.entries(bundle.pulls||{}))for(const p of rows||[]){
   if(!p||!Number.isSafeInteger(p.number)||p.number<1)continue;
   open.push({pr:p.number,project,draft:false,red:p.red||p.held?true:null,safe:!!p.safe,troubleSince:null});
  }
  return {founder:{name:bundle.founder?.name||'Founder'},chief:bundle.chief?.name?{name:String(bundle.chief.name)}:null,
   projects,sessions,machines:[...machines.values()],builders,queue:{open},
   usage:bundle.usage?fromUsage(bundle.usage).usage:{accounts:[]},launches:[]};
 }
 const hhmm=iso=>{
  const d=new Date(iso);
  if(Number.isNaN(d.getTime()))return null;
  return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
 };
 /**
  * The hub's events ({id, at, type, project?, data}) → the village's live events, in the same order; a type with
  * nothing to show is left out (the next snapshot shows its lasting change). Every one carries `t` (local HH:MM),
  * `kind` (one of the village's KINDS) and `what` (a short line), and `id`, the hub's.
  */
 function fromEvents(events){
  const out=[];
  for(const e of Array.isArray(events)?events:[]){
   if(!e||typeof e.type!=='string')continue;
   const d=e.data&&typeof e.data==='object'?e.data:{};
   const t=hhmm(e.at),project=e.project??null,machine=d.machine?name(d.machine):null;
   if(!t)continue;
   const req=Number.isSafeInteger(d.n)?'request '+d.n:'a request';
   const pr=Number.isSafeInteger(d.number)?d.number:null;
   let v=null;
   switch(e.type){
    case 'session.start':v={kind:'builders',machine,state:'on',what:(machine||'A machine')+' starts building '+req};break;
    case 'session.end':v={kind:'runner',project,...(Number.isFinite(d.costUsd)?{cost:d.costUsd}:{}),what:req+' built'+(project?' for '+project:'')};break;
    case 'request.claimed':v={kind:'builders',machine,state:'on',what:(machine||'A runner')+' picks up '+req};break;
    case 'request.ready':v={kind:'proposal',to:project,result:'ready',what:req+' is ready to ship'};break;
    case 'request.stopped':if(d.for==='owner')v={kind:'proposal',to:project,result:'asks',what:req+' needs you'};break;
    case 'request.shipping':v={kind:'runner',project,what:req+' is shipping'};break;
    case 'request.shipped':v={kind:'release',what:(Number.isSafeInteger(d.n)?'R'+d.n:'Request')+' shipped'};break;
    case 'pr.merged':if(pr)v={kind:'merge',pr,what:'#'+pr+' merged'};break;
    case 'pr.closed':if(pr)v={kind:'closed',pr,what:'#'+pr+' closed'};break;
    case 'pr.held':if(pr)v={kind:'red',pr,what:'#'+pr+' held'+(d.reason?': '+d.reason:'')};break;
    case 'runner.up':v={kind:'restart',machine,what:'The runner'+(machine?' on '+machine:'')+' is up'};break;
    case 'runner.down':v={kind:'builders',machine,state:'failing',what:'The runner'+(machine?' on '+machine:'')+' is down'};break;
    case 'runner.updated':v={kind:'fix',machine,what:'The runner'+(machine?' on '+machine:'')+' updated itself'};break;
    case 'runner.rolledBack':v={kind:'alert',what:'The runner'+(machine?' on '+machine:'')+' rolled back'};break;
    case 'runner.watchdog':v={kind:'alert',what:'The runner'+(machine?' on '+machine:'')+' was restarted by its watchdog'};break;
    case 'notice':v={kind:'alert',what:typeof d.speak==='string'&&d.speak?d.speak:'A notice'};break;
    case 'memory.alert':v={kind:'alert',what:'Memory'+(machine?' on '+machine:'')+' is low'};break;
   }
   if(v)out.push({id:e.id,t,...v});
  }
  return out;
 }
 function merge(...parts){
  const machines=new Map();
  for(const part of parts)for(const m of part.machines||[])
   machines.set(m.name,{slots:1,...machines.get(m.name),...m});
  return Object.assign({founder:{name:'Founder'},projects:[],sessions:[],builders:[],
   usage:{accounts:[]},launches:[],queue:{open:[]}},...parts,{machines:[...machines.values()]});
 }
 return {fromQueueState,fromBuilders,fromRunner,fromUsage,fromHub,fromEvents,merge};
})();
if(typeof module!=='undefined')module.exports=TownAdapters;
