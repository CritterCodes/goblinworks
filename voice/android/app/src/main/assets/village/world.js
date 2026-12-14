// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
const WORLD = {
  founder:{name:'Founder'}, // the host sends the real name (snapshot.founder): never hard-coded
 brief:{kind:"Evening",at:"21:00",lines:["Four benches are busy.","One parcel waits at the dock.","Two silos are running low."]},
 width:0,height:0,buildings:{},
 machines:[{name:'Laptop',slots:4},{name:'Server',slots:3},{name:'Desktop',slots:2}],
 projects:['Example','Goblinworks','Workshop'].map(name=>({name})),
 sessions:['example-dev','goblinworks','workshop-lab'].map((name,i)=>({name,project:['Example','Goblinworks','Workshop'][i]})),
 builders:'Nib Grub Pell Tansy Moss Brine Wick Fennel Cobble Tuck Bramble Sorrel Pip Quill Rook Thistle'.split(' ').map((name,i)=>({
  name,role:'builder',bench:i+1,machine:i<4?'Laptop':i<7?'Server':i<9?'Desktop':null,
  parcel:[809,808,812,809][i],color:['#ec6441','#589cca','#d593db','#efad39','#619991','#cf8360'][i%6]
 })),
 plots:[],paths:[],districts:{work:[],projects:[],living:[],gate:[]},
 events:[[0,'carry'],[10,'weigh'],[12,'check'],[14,'return'],[24,'work']]
};
const cycle=108, polar=(r,a)=>[r*Math.cos(a),r*Math.sin(a)];
// The two bridge crossings stay fixed as the banks fill up.
const stream=y=>1060+110*Math.sin(y/370)+65*Math.sin(y/177);
const bank=y=>115+410*Math.sqrt(Math.max(0,1-((y-1600)/630)**2));
const nearPlot=(p,x,y,g)=>x>p.x-g&&x<p.x+p.w+g&&y>p.y-g&&y<p.y+p.h+g;
const gap=360;
function bend(a,b,sway){
 const dx=b[0]-a[0],dy=b[1]-a[1],d=Math.hypot(dx,dy)||1,n=Math.ceil(d/62);
 return Array.from({length:n},(_,i)=>{
  const t=(i+1)/n,k=Math.sin(Math.PI*t)*sway/d;
  return i+1===n?b:[a[0]+dx*t-dy*k,a[1]+dy*t+dx*k];
 });
}
function bounds(plots){
 const x=Math.max(...plots.map(p=>p.x+p.w))-Math.min(...plots.map(p=>p.x));
 const y=Math.max(...plots.map(p=>p.y+p.h))-Math.min(...plots.map(p=>p.y));
 return Math.max(x/y,y/x);
}
function register(p){
 WORLD.plots.push(p);
 if(p.district)WORLD.districts[p.district].push(p);
 return p;
}
const square=[0,260];
function cottage(district,id,name,x,y,w,h,door,via){
 const p=register({district,id,name,x:x-w/2,y:y-h/2,w,h,door});
 p.path=[square];
 for(const end of [...via,door]){
  const a=p.path.at(-1);
  const shared=WORLD.plots.find(q=>q!==p&&q.path.includes(end));
  if(shared){p.path=shared.path.slice(0,shared.path.indexOf(end)+1);continue}
  p.path.push(...bend(a,end,Math.min(95,Math.hypot(end[0]-a[0],end[1]-a[1])*.09)));
 }
 return p;
}
const west=[-1060,60],fork=[-1110,-1400],east=[1650,260],north=[540,-1470],cross=[1700,-1470];
cottage(null,'tower','Watchtower',0,-230,480,500,[0,20],[]);
cottage(null,'granary','Granary',0,690,660,460,[0,920],[[550,390],[530,1010]]);
cottage('work','hall','Build Hall — Laptop',-2020,-710,1440,800,[-2020,-310],[west,[-1830,-30]]);
cottage('work','bench','Server',-2160,-2130,1080,600,[-2160,-1830],[west,fork]);
cottage('work','bush','Desktop',-430,-2280,1080,600,[-430,-1980],[west,fork]);
cottage('living','mess','Mess Hall',-1870,840,1100,672,[-1870,1176],[west,[-935,1310]]);
cottage('living','rec','Rec Room',-550,2220,730,672,[-565,1884],[west,[-935,1310]]);
cottage('living','bunks','Bunk Quarters',-2210,2360,1100,672,[-2210,2024],[west,[-935,1310],[-2030,1590]]);
cottage('projects','main','Example',2020,-630,1100,672,[2020,-294],[east]);
cottage('projects','works','Goblinworks',1890,-2210,1100,672,[1890,-1874],[west,fork,north,cross]);
cottage('projects','project-Workshop','Workshop',3390,-2470,1100,672,[3390,-2134],[west,fork,north,cross,[3180,-1580]]);
const quay=[2470,180];
cottage('gate','plaques','Hall of Plaques',2440,2230,1100,672,[2440,1894],[east,quay,[2470,1450]]);
cottage('gate','dock','Shipping Dock',3200,685,1100,672,[2650,809],[east,quay,[2460,740]]);
cottage(null,"founder","Founder’s Hall",3500,-690,1040,720,[3500,-330],[east,[2900,100]]);
// The chief's market (2026-12-14): Goblin Goods' stall below the dock, Quill's Scribe's Hall beside it, one lane between.
const marketLane=[2470,1150];
cottage(null,'goods','Goblin Goods',3720,1630,720,480,[3720,1390],[east,quay,marketLane]);
cottage(null,'scribe','Scribe’s Hall',3640,2460,560,440,[3640,2240],[east,quay,marketLane,[3150,1700],[3250,2150]]);
cottage(null,'festival','Example festival',1980,960,600,1120,[1980,400],[east,[1980,230]]);
cottage(null,'festival-works','Goblinworks festival',1890,-3240,1000,520,[1890,-2980],[west,fork,north,cross,[2620,-1530],[2620,-2780],[1890,-2810]]);
WORLD.exit=[4220,809];
function layout(){
 if(WORLD.paths.length===WORLD.plots.length&&WORLD.paths.every((path,i)=>path===WORLD.plots[i].path))return;
 WORLD.paths=WORLD.plots.map(p=>p.path);
 WORLD.wall=Math.max(4230,...WORLD.plots.map(p=>Math.max(Math.abs(p.x),Math.abs(p.y),p.x+p.w,p.y+p.h)))+180;
 WORLD.width=WORLD.height=2*(WORLD.wall+650);
}
layout();
function allocate(district,id,name,w=1100,h=672,origin){
 const plots=WORLD.plots,list=WORLD.districts[district];
 const nodes=new Map();
 for(const q of plots)q.path.forEach((a,i)=>nodes.set(a,[q,i]));
 const points=[...nodes.keys()],options=[];
 const byX=points.slice().sort((a,b)=>a[0]-b[0]);
 function coversLane(p){
  let lo=0,hi=byX.length;
  while(lo<hi){
   const mid=(lo+hi)>>1;
   if(byX[mid][0]<p.x-140)lo=mid+1;
   else hi=mid;
  }
  for(let j=lo;j<byX.length&&byX[j][0]<p.x+w+140;j++)
   if(nearPlot(p,...byX[j],140))return true;
  return false;
 }
 const step=145,key=(x,y)=>Math.round(x/step)*10000+Math.round(y/step);
 const blocked=(x,y)=>Math.abs(x-stream(y))<bank(y)+92||plots.some(q=>nearPlot(q,x,y,120));
 const lanes=new Map();
 for(const a of points)if(!blocked(...a))lanes.set(key(...a),a);
 // Flood from the doorstep to the first accessible stretch of lane.
 function connect(p,apron){
  const queue=[{a:apron}],seen=new Set([key(...apron)]);
  for(let k=0;k<queue.length&&k<700;k++){
   const node=queue[k],[x,y]=node.a,index=key(x,y);
   if(blocked(x,y)||nearPlot(p,x,y,125))continue;
   if(lanes.has(index)){
    const a=lanes.get(index),[parent,j]=nodes.get(a);
    let line=[a];
    for(let n=node;n;n=n.parent)line.push(n.a);
    line.push(p.door);
    for(let pass=0;pass<2;pass++){
     const smooth=[a];
     for(let i=1;i<line.length;i++)for(const f of [.25,.75])
      smooth.push(line[i].map((v,d)=>v*f+line[i-1][d]*(1-f)));
     line=[...smooth,p.door];
    }
    return parent.path.slice(0,j).concat(line);
   }
   for(const [u,v] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]]){
    const b=[x+step*u,y+step*v];
    if(!seen.has(key(...b))){seen.add(key(...b));queue.push({a:b,parent:node})}
   }
  }
 }
 // Low-discrepancy samples around the neighbourhood, rejected inside the exclusion gap.
 const anchor=origin||list[0]||plots[0];
 for(let i=1;;i++){
  const [dx,dy]=polar(155*Math.sqrt(i),i*2.399963+plots.length);
  const x=Math.round(anchor.x+anchor.w/2+dx),y=Math.round(anchor.y+anchor.h/2+dy);
  const p={id,name,district,x:x-w/2,y:y-h/2,w,h};
  if(!plots.some(q=>Math.abs(x-q.x-q.w/2)<gap+(q.w+w)/2&&Math.abs(y-q.y-q.h/2)<gap+(q.h+h)/2)
    && Math.abs(x-1060)>w/2+(Math.abs(y-1600)<1100?780:360)
    && !(p.x+w>3850&&p.y<1020&&p.y+h>600)&&bounds([...plots,p])<=1.398
    && !coversLane(p)){
   const distance=Math.min(...(origin?[origin]:list).map(q=>Math.hypot(x-q.x-q.w/2,y-q.y-q.h/2)));
   options.push({p,x,y,score:distance+.65*Math.max(Math.abs(x),Math.abs(y))+.25*Math.hypot(dx,dy)});
  }
  if(i%900)continue;

  for(const {p,x,y} of options.sort((a,b)=>a.score-b.score)){
   const sign=id.startsWith('bunks')||district==='projects'&&p.y>=1490?-1:1;
   const door=[x,y+sign*h/2],apron=[x,door[1]+sign*190];
   p.door=door;
   p.path=connect(p,apron);
   if(!p.path)continue;
   p.born=previous;
   register(p);layout();return p;
  }
  options.length=0;
 }
}
// A plot by id, built or not (a free plot in a live world keeps its lane).
function plotOf(id){return WORLD.buildings[id]?.plot||WORLD.plots.find(p=>p.id===id)}
function road(a,b){
 const p=plotOf(a).path,q=plotOf(b).path;
 let i=0;
 while(i+1<Math.min(p.length,q.length)&&p[i+1]===q[i+1])i++;
 return [...p.slice(i).reverse(),...q.slice(i+1)];
}
function projectPlot(name){
 return WORLD.plots.find(p=>p.name===name)||allocate('projects','project-'+name,name);
}
function walk(points,f){
 const lengths=points.slice(1).map(([x,y],i)=>Math.hypot(x-points[i][0],y-points[i][1]));
 let d=f*lengths.reduce((a,b)=>a+b,0);
 for(let i=0;i<lengths.length;i++){
  if(lengths[i]&&d<=lengths[i])return points[i].map((v,j)=>v+(points[i+1][j]-v)*d/lengths[i]);
  d-=lengths[i];
 }
 return points.at(-1);
}
function point(b,[x,y]){
 return [b.plot.x+x*(b.scale||4),b.plot.y+y*(b.scale||4)];
}
function hallRoute(i){
 const {hall}=WORLD.buildings;
 return [point(hall,hall.spots['bench'+i]),point(hall,[i===3||i===1?218:134,184]),
  point(hall,hall.spots.door)];
}
function delivery(t){
 if(WORLD.live)return WORLD.live.trip;
 if(WORLD.replay)return WORLD.replay.trip;
 const loop=t%cycle,ok=loop<34,i=ok?3:2,s=ok?loop:loop-34;
 const phase=WORLD.events.filter(([at])=>at<=s).at(-1)[1];
 const {dock}=WORLD.buildings;
 const route=[...hallRoute(i),...road('hall','dock'),point(dock,dock.spots.scale)];
 const pos=walk(route,Math.max(0,Math.min(1,s/10,(24-s)/10)));
 const tagged=!ok&&phase==='return';
 return {s,i,ok,phase,pos,tagged,action:tagged?'carry':phase==='carry'?phase:phase==='return'?'return':phase==='work'?'work':'wait'};
}
function builderState(i,t,trip){
 const {mess,dock}=WORLD.buildings,route=hallRoute(i);
 const at=(action,pos)=>({i,action,pos});
 const m=name=>point(mess,mess.spots[name]);
 const lane=[m('aisle')];
 const home=[...route,...road('hall','mess'),...lane];
 // Pell finishes the returned work at the bench before his late supper.
 const s=(t+(i===2?cycle-62:cycle-14))%cycle;
 if(s<13){
  const from=i===3?[point(dock,dock.spots.scale),...road('dock','mess'),...lane]:home;
  return at('walk',walk([...from,m('counter')],s/13));
 }
 if(s<15)return at(s<14?'wait':'serve',m('counter'));
 if(s<17)return at('bowl',walk([m('counter'),m('aisle'),m('seat')],(s-15)/2));
 if(s<23)return at('eat',m('seat'));
 if(s<35)return at('walk',walk([...home,m('seat')],(35-s)/12));
 if(trip.i===i&&trip.s<24)return trip;
 return at('work',route[0]);
}
const dayLength=2*Math.PI/.12;
// The viewer's own local time (the device's zone): no place is assumed.
const localClock=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function breakState(t){
 const rec=WORLD.buildings.rec,s=t%cycle;
 const route=[...hallRoute(1),...road('hall','rec'),point(rec,rec.spots.door),point(rec,rec.spots.darts)];
 if(s<48||s>=72)return {i:1,pos:route[0],action:'work'};
 const f=Math.min(1,(s-48)/6,(72-s)/6);
 return {i:1,pos:walk(route,f),action:f===1?'darts':'walk'};
}
function mossState(t){
 const s=t%dayLength;
 if(t<dayLength*.75||Math.cos(t*.12)<0)return;
 const bunk=WORLD.buildings.bunks;
 const route=[point(bunk,bunk.spots.moss),point(bunk,bunk.spots.door),...road('bunks','bench'),...wingRoute(4)];
 return {i:4,action:'walk',pos:walk(route,s<dayLength/4?1-4*s/dayLength:4*s/dayLength-3)};
}

function roster(name,t){
 const team=WORLD.sessions.filter(s=>s.project===name);
 if(WORLD.live)return team;
 if(name==='Example'&&t>=9)team[0]=t<36?null:{name:'example-dev-2',project:name};
 if(name==='Goblinworks'&&t>=18)team.push({name:'goblinworks-2',project:name});
 return team;
}
function succession(t){
 const {main,plaques}=WORLD.buildings;
 const spot=(b,key)=>point(b,b.spots[key]);
 const desk=spot(main,'desk0'),hook=spot(main,'hook'),door=spot(main,'door');
 const lane=road('main','plaques'),entry=spot(plaques,'door'),tribute=spot(plaques,'tribute');
 const gate=[...road('plaques','dock'),WORLD.exit];
 const legs=[
  [7,9,[desk,point(main,[52,61]),point(main,[157,61]),hook]],[9,10,[hook,hook]],[10,20,[hook,door,...lane,entry,tribute]],
  [20,23,[tribute,tribute]],[23,29,[tribute,entry,...gate]],
  [29,36,[...gate.reverse(),...lane.reverse(),door,point(main,[137,61]),point(main,[52,61]),desk]]
 ];
 for(const [a,b,path] of legs)if(t>=a&&t<b)return {
  pos:path[0]===path[1]?path[0]:walk(path,(t-a)/(b-a)),
  name:t<29?'example-dev':'example-dev-2',color:main.color,retired:t>=9&&t<29
 };
}

function memory(id,t){
 if(WORLD.live)return WORLD.live.off===id||WORLD.buildings[id]?.machine?.failing||WORLD.buildings[id]?.machine?.online===false?'dark':'green';
 if(WORLD.replay)return WORLD.replay.off===id?'dark':'green';
 const s=t%cycle;
 if(id==='bench'&&s>=6&&s<12)return 'amber';
 if(id==='bush'&&(s<22||s>=78))return 'dark';
 return 'green';
}
function wingRoute(i){
 const wing=WORLD.buildings[i<7?'bench':'bush'],seat=wing.spots['bench'+(i<7?i-4:i-7)];
 return [wing.spots.door,[seat[0]+45,186],seat].map(a=>point(wing,a));
}
function wingState(i,t){
 if(i===4)return mossState(t);
 const route=wingRoute(i);
 if(i>=7){
  const bunk=WORLD.buildings.bunks,s=t%cycle,delay=(i-7)*1.3;
  const f=Math.min((s-22-delay)/18,(78-delay-s)/18);
  if(f<=0)return;
  if(f<1)return {i,action:'walk',pos:walk([point(bunk,bunk.spots[WORLD.builders[i].name]),point(bunk,bunk.spots.door),
   ...road('bunks','bush'),...route],f)};
 }
 return {i,action:'work',pos:route.at(-1)};
}

// Keep the original building instances and their cached artwork across resets.
let initial,previous=0,eventIndex=0;
function resetTown(){
 if(!initial)initial=WORLD.plots.length;
 for(const p of WORLD.plots.splice(initial))delete WORLD.buildings[p.id];
 for(const list of Object.values(WORLD.districts))while(list.length&&!WORLD.plots.includes(list.at(-1)))list.pop();
 WORLD.builders.length=16;
 for(const b of WORLD.builders.slice(10,14))b.machine=null;
 WORLD.sessions.length=3;WORLD.projects.length=3;WORLD.machines.length=3;
 WORLD.machines[0].slots=4;makeWing(WORLD.machines[0],0);
 eventIndex=previous=0;WORLD.puffAt=-10;
 resetUsageDemo();updateGates(0);
 layout();housing(0);
}
function addSession(name='Example'){
 const number=WORLD.sessions.filter(s=>s.project===name).length+1;
 WORLD.sessions.push({name:name.toLowerCase()+'-'+number,project:name});
 if(name==='Example'&&number===4)WORLD.puffAt=previous;
}
function addGoblin(){
 addSession();
 const machine=WORLD.machines[0],bench=WORLD.builders.length+1;
 WORLD.builders.push({name:'Sprig '+bench,bench,color:'#dd8653',role:'builder',machine:machine.name});
 machine.slots++;makeWing(machine,0);housing(previous);layout();
}
function addProject(name,launch){
 const project={name,launch};
 WORLD.projects.push(project);addSession(name);makeProject(name,WORLD.projects.length-1);
 if(launch)makeFestival(project);
}
function housing(t){
 WORLD.extraResident=t>=18;
 const population=WORLD.builders.length+WORLD.sessions.length+1+(t>=18?1:0);
 WORLD.tables=WORLD.rooms=Math.ceil(population/8);
 WORLD.corners=Math.ceil(population/6);
 for(let i=1;i<Math.ceil(WORLD.rooms/3);i++){
  const id='bunks'+i;
  if(!WORLD.buildings[id])makeBunks(allocate('living',id,'Bunkhouse '+(i+1)),i);
 }
}
const growth=[
 [76,()=>addSession()],[81,()=>addSession()],[85,()=>addSession()],[89,()=>addSession()],
 [91,()=>addProject('Studio')],[95,()=>addProject('Ledger')],
 [99,()=>{
  const machine={name:'Anvil',slots:4};
  WORLD.machines.push(machine);
  for(const b of WORLD.builders.slice(10,14))b.machine=machine.name;
  allocate('work','anvil',machine.name,1080,600);makeWing(machine,3);
 }]
];
function updateTown(t){
 if(t<previous)resetTown();
 const dt=t-previous;previous=t;
 updateUsage(t,dt);updateGates(t);
 while(eventIndex<growth.length&&growth[eventIndex][0]<=t)growth[eventIndex++][1]();
 housing(t);

}
function arrivals(t){
 const {main}=WORLD.buildings;
 return [81,85,89].flatMap((at,i)=>{
  if(t<at-3||t>=at)return [];
  const path=[WORLD.exit,...road('dock','main'),point(main,main.spots.door)];
  return [{pos:walk(path,(t-at+3)/3),name:'example-'+(i+3),color:main.color}];
 });
}

const sampleUsage={autoSwitchAt:90,accounts:[
 {n:1,weeklyPct:97,weeklyResets:'Dec 16, 1 AM',fiveHourPct:0,active:false},
 {n:2,weeklyPct:94,weeklyResets:'Dec 17, 4 AM',fiveHourPct:0,active:false},
 {n:3,weeklyPct:12,weeklyResets:'Dec 16, 4 AM',fiveHourPct:74,active:true}
]};
const assignments=[[0,1],[1,2],[5,3],[6,3]];
for(const [i,n] of assignments)WORLD.builders[i].account=n;
let liveUsage=false;
const naps=new Map();
function applyUsage(data){
 liveUsage=true;
 WORLD.usage={...data,accounts:data.accounts.map(a=>({...a}))};
 WORLD.transfer=null;
}
function resetUsageDemo(){
 if(liveUsage)return;
 naps.clear();
 WORLD.usage=sampleUsage;
 WORLD.transfer=null;
}
resetUsageDemo();
function updateUsage(t,dt){
 if(!liveUsage){
  // Account 1 resets before the banner comes around to it.
  const accounts=sampleUsage.accounts.map(a=>({...a})),[first,,last]=accounts;
  first.weeklyPct=t>=38?0:Math.min(100,97+Math.floor(t/4));
  last.fiveHourPct=t<60?Math.min(100,74+Math.floor(t*.8)):Math.max(0,100-Math.floor((t-60)*33.34));
  last.weeklyPct+=Math.max(0,Math.min(79,Math.floor((t-68)*4)));
  const autoSwitchAt=sampleUsage.autoSwitchAt;
  const age=t-68-(autoSwitchAt+1-sampleUsage.accounts[2].weeklyPct)/4;
  WORLD.transfer=age>=0&&age<6?{from:2,to:0,f:age/6}:null;
  if(age>=6){last.active=false;first.active=true}
  WORLD.usage={accounts,autoSwitchAt};
 }
 for(const [i,n] of assignments){
  const a=WORLD.usage.accounts.find(a=>a.n===n);
  const empty=a&&(a.weeklyPct>=100||a.fiveHourPct>=100);
  const nap=naps.get(i);
  if(liveUsage&&!empty&&!nap)continue;
  if(!liveUsage){
   if(n===2)continue;
   // Absolute times keep the demo in sync after skipped frames.
   const start=n===1?12:32.5,end=n===1?38:60.03;
   const age=Math.min(t-start,12-(t-end)*1.2);
   if(age<=0)naps.delete(i);else naps.set(i,Math.min(12,age));
  }else{
   const age=Math.min(12,(nap||0)+(empty?dt:-dt));
   if(age>0)naps.set(i,age);else naps.delete(i);
  }
 }
}
function napState(state){
 const {i}=state,age=naps.get(i);
 if(!age)return state;
 if(age===12)return;
 const {bunks}=WORLD.buildings;
 const route=i<4?hallRoute(i):wingRoute(i).reverse();
 if(age<2)return {i,action:WORLD.usage.accounts.some(a=>a.n===WORLD.builders[i].account&&(a.weeklyPct>=100||a.fiveHourPct>=100))?'yawn':'work',pos:route[0]};
 route.push(...road(i<4?'hall':'bench','bunks'),point(bunks,bunks.spots[WORLD.builders[i].name]));
 return {i,action:'walk',pos:walk(route,(age-2)/10)};
}

function season(date=new Date()){
 return ['winter','spring','summer','autumn'][Math.floor((date.getMonth()+1)%12/3)];
}
WORLD.season=season();
function launchDate(now){
 return new Date(now.getFullYear()+Number(now.getMonth()!==0||now.getDate()!==1),0,1);
}
function launchDays(now=new Date(),date=launchDate(now)){
 const day=d=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/86400000;
 return Math.max(0,day(date)-day(now));
}

// Illustrative counts for the demo launch. Completion always follows both lists.
function gate(n,name,piece,jobs,total,steps=0,human=1,locked=false){
 return {n,name,short:name,piece,jobs:{done:jobs,total},steps:{done:steps,total:human},locked,
  get state(){
   if(this.jobs.done===this.jobs.total&&this.steps.done===this.steps.total)
    return this.criticalFix?'reopened':'done';
   if(this.jobs.done||this.steps.done)return 'in progress';
   return this.locked?'not yet':'open';
  }};
}
const beta=WORLD.projects[0].launch={name:'beta',date:new Date(2027,0,1),gates:[
 gate(1,'Payments work end to end','till',0,4,0,3),
 gate(2,'A user signs up by themselves','welcome',6,6,1),
 gate(3,'First customer proven','gem',2,5,1,2),
 gate(4,"Second customer proven",'carts',0,4,0,2,true),
 gate(5,'Timing study done','clock',4,4,2,2),
 gate(6,'Nothing ships untested','taste',7,7,1),
 gate(7,'Beta terms set','terms',0,1,0,3),
 gate(8,'Billing screens polished','brass',5,6,1),
 gate(9,'The beta is open','stage',0,1,0,1,true),
 gate(10,'Trust before payments','scroll',0,2,0,2)
]};
const gateSigns=['Payments','Sign-up','Customer 1','Customer 2','Timing',
 'Tested first','Beta terms','Billing','Beta opens','Trust & legal'];
beta.gates.forEach((g,i)=>g.short=gateSigns[i]);
WORLD.projects[1].launch={name:'runner switch-over',sample:true,date:new Date(2027,0,15),gates:[
 gate(1,'Inventory runners','terms',3,3,1),gate(2,'Trial builds','clock',1,4),
 gate(3,'Approve migration','scroll',0,1),gate(4,'Switch runners','stage',0,2,0,1,true)
]};
function updateGates(t){
 const gem=beta.gates[2],sign=beta.gates[7];
 sign.jobs.done=t<30?5:6;
 gem.jobs.done=t<48?2:5;
 gem.steps.done=t<48?1:2;
 gem.criticalFix=t>=60&&t<70;
}
