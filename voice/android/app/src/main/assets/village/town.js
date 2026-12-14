// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
// Integration boundary. Keep the original building registrations for demo resets.
const KINDS=Object.freeze({
 hotfix:'main',release:'dock',alert:'dock',builders:'hall',proposal:'founder',
 merge:'dock',closed:'dock',runner:'works',red:'dock','deploy-failed':'dock',
 fix:'hall',brief:'tower',usage:'granary',ask:'tower',found:'hall',restart:'hall'
});
// The demo's market and scholar: made-up numbers, times from when the page opened (Quill's desk lit for ten minutes).
const demoOpened=Date.now(),demoIso=ago=>new Date(demoOpened-ago*60e3).toISOString();
const demoFeeds=TownAdapters.fromFeeds([
 {name:'goblin-goods',title:'Goblin Goods',updatedAt:demoOpened,data:{asOf:demoIso(20),listings:{etsy:12,itch:4},favorites:9,
  orders:{month:3},revenueCents:{month:1850},fees:{spentCents:420,budgetCents:1500},
  lastSale:{at:demoIso(35),what:'Swamp tiles',where:'itch'},experiment:'A free sampler beside each pack',
  team:[{role:'scout',state:'working',doing:'reading the market'},{role:'maker',state:'working',doing:'a new pack'},
   {role:'critic',state:'idle'},{role:'publisher',state:'idle'},{role:'bookkeeper',state:'working',doing:'the hourly books'},
   {role:'marketer',state:'idle'}]}},
 {name:'quill',updatedAt:demoOpened,data:{connected:true,lastCallAt:demoIso(0),unreadForQuill:2,lastLetter:null}}
]);
const demoState={
 brief:WORLD.brief,goods:demoFeeds.goods,quill:demoFeeds.quill,founder:WORLD.founder,projects:WORLD.projects.slice(),machines:WORLD.machines.map(m=>({...m})),
 builders:WORLD.builders.map(b=>({...b})),sessions:WORLD.sessions.slice(),
 usage:sampleUsage,launches:projectLaunches(WORLD.projects),queue:{open:[]}
};
const basePlots=WORLD.plots.slice(),baseBuildings={...WORLD.buildings};
const taps=new Set();
// ?embed=1: the page inside a host app (the Android app's world). No demo story, no page chrome; the host sends
// snapshots and events and receives taps; the page itself holds no token and makes no network call.
const embedMode=/[?&]embed=1(&|$)/.test(window.location?.search||'')||window.location?.hash==='#embed';
// A live world in embed mode starts from nothing: only the host's projects, machines and people appear.
const EMPTY=Object.freeze({brief:null,founder:{name:'Founder'},chief:null,projects:[],sessions:[],machines:[],builders:[],
 usage:{accounts:[]},launches:[],queue:{open:[]},goods:null,quill:null});
// What a tap tells the host: plain fields only (no live objects, nothing circular).
function hostCard(card){
 const out={type:card.type};
 if(card.builder)Object.assign(out,{name:card.builder.name,machine:card.builder.machine,parcel:card.builder.parcel??null,
  project:card.builder.project??null});
 if(card.project)out.project=card.project;
 if(card.gate)out.gate=card.gate.name;
 if(card.trouble)Object.assign(out,{kind:card.trouble.kind,what:card.trouble.what,key:card.trouble.key});
 return out;
}
function emitTap(card){
 for(const fn of taps)fn(card);
 // The host's one narrow bridge (Android: addJavascriptInterface), when there is one.
 try{window.GoblinBridge?.tap(JSON.stringify(hostCard(card)))}catch{}
}
let timeline,liveSnapshot,nowMs=0;
const fixtureMode=window.location?.hash==='#fixtures'||/[?&]fixtures=1(&|$)/.test(window.location?.search);
let pending=[];
function projectLaunches(projects){
 return projects.filter(p=>p.launch).map(p=>({...p.launch,project:p.name}));
}
function mergeWorld(patch,whole=false){
 // whole: the patch is the whole world (the app's bundle), so nothing of an earlier snapshot stays
 if(whole)liveSnapshot=null;
 const current=liveSnapshot||(embedMode||whole?EMPTY:WORLD);
 function combine(key,...lists){
  const rows=new Map();
  for(const list of lists)for(const row of list||[]){
   const id=row[key];
   if(id)rows.set(id,{...rows.get(id),...row});
  }
  return [...rows.values()];
 }
 const launches=combine('project',liveSnapshot?.launches||projectLaunches(current.projects),
  projectLaunches(patch.projects||[]),patch.launches);
 const projects=combine('name',current.projects,patch.projects,launches.map(launch=>({name:launch.project,launch})));
 return {brief:current.brief,founder:current.founder,chief:current.chief,sessions:current.sessions,builders:current.builders,
  usage:(embedMode||whole)&&!liveSnapshot?EMPTY.usage:WORLD.usage,queue:current.queue||demoState.queue,
  goods:current.goods??null,quill:current.quill??null,...patch,projects,launches,
  machines:combine('name',current.machines,patch.machines),
  houses:WORLD.plots.filter(p=>p.id.startsWith('bunks')).length};
}
function installSnapshot(s){
 const demo=s===demoState;
 WORLD.live=demo?null:{};
 for(const p of basePlots)if(p.baseName){p.name=p.baseName;delete p.free}
 WORLD.plots=basePlots.slice();
 for(const id in WORLD.buildings)delete WORLD.buildings[id];
 Object.assign(WORLD.buildings,baseBuildings);
 for(const district in WORLD.districts)WORLD.districts[district]=basePlots.filter(p=>p.district===district);
 Object.assign(WORLD,{brief:s.brief,founder:s.founder,chief:s.chief,projects:s.projects.slice(),sessions:s.sessions.slice(),
  machines:s.machines.map(m=>({...m})),queue:s.queue,launches:s.launches,
  builders:s.builders.map((b,i)=>({role:'builder',color:demoState.builders[i%16].color,...b})),
  goods:s.goods||null,quill:s.quill||null});
 market();
 liveUsage=false;
 WORLD.writeAt=-Infinity;
 if(demo){resetTown();computeTroubles();return}
 previous=0;WORLD.puffAt=-10;
 applyUsage(s.usage);

 // The demo's three wings keep their places; in embed mode the host's machines fill them, spares left dark.
 const wings=embedMode?WORLD.machines.map(m=>m.name):['Laptop','Server','Desktop'];
 const seats=[];
 for(const m of WORLD.machines)if(!wings.includes(m.name))wings.push(m.name);
 while(embedMode&&wings.length<3)wings.push(' spare '+wings.length);
 wings.forEach((name,index)=>{
  const id=['hall','bench','bush','anvil'][index]||'machine-'+index;
  if(index>=3)allocate('work',id,name,1080,600);
  const m=WORLD.machines.find(m=>m.name===name)||{name,slots:0,online:false,spare:name.startsWith(' spare ')};
  const crew=WORLD.builders.filter(b=>b.machine===name);
  makeWing({...m,slots:Math.max(m.slots||0,crew.length)},index);
  const wing=WORLD.buildings[id];
  crew.slice(0,4).forEach((b,j)=>seats.push({i:WORLD.builders.indexOf(b),id,
   pos:point(wing,wing.spots['bench'+j]),action:'work'}));
 });
 WORLD.live.seats=seats;
 WORLD.extraResident=false;
 makeBunks(WORLD.buildings.bunks.plot,0);
 housing(0);
 for(let i=1;i<s.houses;i++)if(!WORLD.buildings['bunks'+i])
  makeBunks(allocate('living','bunks'+i,'Bunkhouse '+(i+1)),i);
 if(embedMode)freeDemoHalls();
 WORLD.projects.forEach(({name},i)=>makeProject(name,i));
 for(const launch of s.launches){
  const gates=launch.gates.map(g=>Object.assign(gate(g.n,g.name,g.piece,g.jobs.done,g.jobs.total,
   g.steps.done,g.steps.total,g.locked),{short:g.short||g.name,since:g.since,criticalFix:g.criticalFix}));
  makeFestival({name:launch.project,launch:{...launch,date:typeof launch.date==='string'?new Date(launch.date+'T00:00:00'):launch.date,gates}});
 }
 if(embedMode){
  // a festival ground is shown only for a launch the host sent
  const unused=WORLD.plots.filter(p=>p.id.startsWith('festival')&&!WORLD.buildings[p.id]);
  WORLD.plots=WORLD.plots.filter(p=>!unused.includes(p));
 }
 for(const p of WORLD.plots)if(p.born!==undefined)p.born=-10;
 layout();
 computeTroubles();
 updateLive();
}
// The chief's market stall and Scribe's Hall: the stall only once a goblin-goods feed has been sent (named for it,
// its title), the hall only once a quill feed has; the village is general and most users have neither (the plots go,
// as a festival ground without a launch). In the app's world only with a chief (no chief, no feeds). A new letter
// sends the courier between the two; without both, no courier walks.
let letterSeen;
function market(){
 if(embedMode&&!WORLD.chief)WORLD.goods=WORLD.quill=null;
 const stall=WORLD.plots.find(p=>p.id==='goods');
 if(stall)stall.name=WORLD.goods?.title||'Market stall';
 const gone=[...(WORLD.goods?[]:['goods']),...(WORLD.quill?[]:['scribe'])];
 WORLD.plots=WORLD.plots.filter(p=>!gone.includes(p.id));
 for(const id of gone)delete WORLD.buildings[id];
 const r=TownAdapters.courier(letterSeen,WORLD.quill);
 letterSeen=r.seen;
 if(gone.length)WORLD.courier=null;
 else if(r.due)WORLD.courier={start:null,toStall:r.toStall};
}
// Embed mode: the demo's project halls and festivals go; the host's projects take their plots in order, the rest are free.
function freeDemoHalls(){
 const halls=basePlots.filter(p=>p.district==='projects');
 for(const p of halls){p.baseName??=p.name;delete WORLD.buildings[p.id]}
 for(const id of ['festival','festival-works'])delete WORLD.buildings[id];
 const names=new Set(WORLD.projects.map(p=>p.name));
 const free=halls.filter(p=>!names.has(p.name));
 for(const {name} of WORLD.projects)if(!halls.some(p=>p.name===name)&&free.length)free.shift().name=name;
 for(const p of free){p.name='Free plot';p.free=true}
}
function updateLive(){
 if(WORLD.live.settled)return;
 const minute=nowMs*.008;
 const frame=replayFrame(pending,minute,WORLD.live.seats);
 Object.assign(WORLD.live,frame,{settled:!frame.active.length});
 pending=pending.filter(e=>frame.active.includes(e)||[frame.brief,frame.approved,frame.machine].includes(e));
}
window.GoblinTown={
 get troubles(){return WORLD.troubles},
 applyState(snapshot,whole=false){
  timeline?.exit();
  pending=[];
  liveSnapshot=snapshot===demoState?null:mergeWorld(snapshot,whole);
  installSnapshot(liveSnapshot||demoState);
 },
 event(ev){
  if(ev.kind==='demo'){
   if(WORLD.live||WORLD.replay)return;
   if(ev.grow)addGoblin();
   else {
    const before=WORLD.usage.accounts,gateOpen=WORLD.buildings.festival.launch.gates.some(isReopened);
    updateTown(ev.seconds);
    if(before[0]?.weeklyPct!==WORLD.usage.accounts[0]?.weeklyPct||
       before[2]?.weeklyPct!==WORLD.usage.accounts[2]?.weeklyPct||
       gateOpen!==WORLD.buildings.festival.launch.gates.some(isReopened))computeTroubles();
   }
   return;
  }
  if(!Object.hasOwn(KINDS,ev.kind))throw new RangeError('Unknown event '+ev.kind);
  timeline.exit();
  if(!WORLD.live)window.GoblinTown.applyState({});
  WORLD.writeAt=nowMs;
  WORLD.live.settled=false;
  pending.push({...ev,at:nowMs*.008});
  if(ev.kind==='usage'){
   const a=WORLD.usage.accounts.find(a=>a.n===ev.account);
   if(a){
    a.fiveHourPct=0;
    liveSnapshot={...liveSnapshot,usage:WORLD.usage};
   }
  }
  updateLive();
 },
 replay(day){timeline.playDay(day)},
 // The app's two calls (voice/android VillageView.kt): its bundle as a whole snapshot, and new hub events.
 hub(bundle){window.GoblinTown.applyState(TownAdapters.fromHub(bundle),true)},
 hubEvents(events){
  let shown=0;
  for(const e of TownAdapters.fromEvents(events)){window.GoblinTown.event(e);shown++}
  return shown;
 },
 setSeason(value){document.querySelector('#season').value=value||''},
 setTimeOfDay(value){document.querySelector('#clock').value=value||''},
 on(name,fn){
  if(name!=='tap')throw new RangeError('Unknown channel '+name);
  taps.add(fn);return ()=>taps.delete(fn);
 }
};
async function loadFixtures(){
 const a=TownAdapters;
 const parts=await Promise.all(['queue-state','builders','runner','usage'].map(async(name,i)=>{
  const response=await fetch('data/fixtures/'+name+'.json');
  return [a.fromQueueState,a.fromBuilders,a.fromRunner,a.fromUsage][i](await response.json());
 }));
 window.GoblinTown.applyState(a.merge(...parts));
}

// Keep first observation times across partial updates when the feed lacks onset times.
function isReopened(g){return g.state==='reopened'}
function computeTroubles(){
 const old=WORLD.troubles||[],spots=[],seen=new Date().toISOString();
 function add(kind,id,what,since,x,y){
  const key=kind+':'+id;
  spots.push({key,kind,what,x,y,since:since||old.find(s=>s.key===key)?.since||'first seen '+seen});
 }
 for(const b of Object.values(WORLD.buildings)){
  const m=b.machine,p=b.plot;
  if(m){
   if(WORLD.machines.some(row=>row.name===m.name)&&(m.online===false||m.failing))add('machine',m.name,m.name+' builders failing',m.since,p.x+p.w/2,p.y+p.h/3);
   const claims=m.staleClaims||[];
   claims.forEach((a,i)=>add('claim',m.name+'/'+a.n,m.name+' · stale claim #'+a.n,
    a.since||(a.silentH!=null?a.silentH+' hours ago':null),p.x+p.w*(i+1)/(claims.length+1),p.y+p.h*.8));
  }
  if(b.launch)for(const {gate,x,y} of b.cells)if(gate.state==='reopened')
   add('gate',b.id+'/'+gate.n,p.name+' · '+gate.name+' reopened',gate.since,p.x+x,p.y+y);
 }
 const dock=WORLD.buildings.dock.plot,red=WORLD.queue.open?.filter(a=>a.red)||[];
 red.forEach((a,i)=>add('parcel',a.pr,'Red parcel #'+a.pr,a.troubleSince,dock.x+dock.w*(i+1)/(red.length+1),dock.y+dock.h/2));
 const g=WORLD.buildings.granary,accounts=WORLD.usage.accounts;
 accounts.forEach((a,i)=>{
  if(a.weeklyPct>85)add('silo',a.n,'Silo '+a.n+' · '+(100-a.weeklyPct)+'% left',a.since,
   g.plot.x+g.scale*(132+88*(i+.5-accounts.length/2)*Math.min(1,3/accounts.length)),g.plot.y+88*g.scale);
 });
 WORLD.troubles=spots;
}
