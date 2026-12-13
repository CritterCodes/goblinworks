// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
// Minutes since noon. Rebuild from the prefix so seeking backwards undoes changes.
function dayEvents(events){
 return events.map(e=>{
  const [h,m]=e.t.split(':').map(Number);
  return {...e,at:(h-12)*60+m};
 });
}
function replayFrame(events,minute,seats){
 const past=events.filter(e=>e.at<=minute);
 const latest=kind=>past.findLast(e=>e.kind===kind);
 const age=e=>(minute-e.at)/8;
 const active=past.filter(e=>age(e)<3);
 const machine=latest('builders'),reset=latest('usage'),restart=latest('restart');
 const off=machine?.state==='failing'?'hall':null;
 const crew=seats?seats.map(b=>b.id===off?{...b,action:'wait',pos:WORLD.buildings.hall.plot.door}:b):[];
 for(let i=0;!seats&&i<9;i++){
  const route=i<4?hallRoute(i).reverse():wingRoute(i);
  if(i<4&&machine){
   const [x,y]=route[0],wait=[x+(i-1.5)*132,y+138];
   const f=off?0:Math.min(1,age(machine)/2);
   crew.push({i,pos:walk([wait,...route],f),action:off?'wait':f<1?'walk':'work'});
  }else crew.push({i,pos:route.at(-1),action:'work'});
 }
 const signal=active.findLast(e=>['alert','found'].includes(e.kind));
 const alert=signal&&{age:age(signal),target:WORLD.buildings[signal.kind==='found'?'hall':'dock'].plot.door};
 const gate=active.findLast(e=>['release','merge','red','closed'].includes(e.kind));
 const ok=gate&&['release','merge'].includes(gate.kind);
 const trip={ok,s:!gate?0:gate.kind==='release'?14+4*age(gate)/3:13,phase:'work'};
 const accounts=(seats?WORLD.usage:sampleUsage).accounts.map(a=>({...a}));
 const account=reset&&accounts.find(a=>a.n===reset.account);
 if(account)account.fiveHourPct=Math.round(74*Math.max(0,1-age(reset)/2));
 return {active,machine,age,seconds:minute/8,crew,alert,off,trip,marks:[],accounts,
  restart:restart&&restart.at>machine?.at,brief:latest('brief'),approved:latest('proposal')};
}
// Reserve two seconds for each distinct timestamp, sharing simultaneous dispatches.
function replaySchedule(events){
 const stops=[...new Set([0,...events.map(e=>e.at),719])];
 const rate=(90000-2000*(stops.length-2))/719;
 const keys=[{minute:0,ms:0}];
 for(let i=1;i<stops.length;i++){
  const start=stops[i-1],end=stops[i],hold=i===1?0:2000;
  const split=Math.min(end,start+16),ms=keys.at(-1).ms;
  keys.push({minute:split,ms:ms+(split-start)*rate+hold});
  if(split<end)keys.push({minute:end,ms:ms+(end-start)*rate+hold});
 }
 return (value,from,to)=>{
  const i=keys.findIndex(k=>k[from]>value);
  if(i<0)return keys.at(-1)[to];
  const a=keys[i-1],b=keys[i];
  return a[to]+(value-a[from])/(b[from]-a[from])*(b[to]-a[to]);
 };
}
function setupReplay(begin,clock,focusEvent){
 const get=id=>document.querySelector('#'+id);
 const bar=get('day'),rail=get('rail'),play=get('play'),chip=get('chip'),menu=get('replay');
 let source,events,minute=0,last,playing=false,drag;
 const ticks=[],follow=get('follow');
 let following=true,current,schedule;
 function setFollow(value){
  following=value;follow.setAttribute?.('aria-pressed',String(value));
  if(value)focusEvent(current);
 }
 follow.onclick=()=>setFollow(!following);
 function pause(value){
  playing=!value;play.textContent=playing?'Ⅱ':'▶';last=clock();
 }
 function seek(value,selected){
  minute=Math.max(0,Math.min(719,value));
  WORLD.replay=replayFrame(events,minute);
  const next=selected||events.findLast(e=>e.at<=minute);
  if(following&&next!==current)focusEvent(next);
  current=next;
  get('time').textContent=(12+Math.floor(minute/60))+':'+String(Math.floor(minute%60)).padStart(2,'0');
  get('caption').textContent=current?events.filter(e=>selected?e===selected:e.at===current.at).map(e=>e.what).join(' · '):source.day+' · Waiting for the first dispatch';
  get('head').style.left=minute/719*100+'%';
  ticks.forEach((tick,i)=>tick.setAttribute('aria-current',String(events[i]===current)));
  if(minute===719)pause(true);
 }
 function exit(){
  if(!WORLD.replay)return;
  playing=false;
  WORLD.replay=null;bar.hidden=true;chip.textContent='▶';menu.textContent='Replay today';
  if(liveSnapshot)installSnapshot(liveSnapshot);
 }
 chip.onclick=menu.onclick=()=>{
  document.querySelector('details').open=false;
  if(WORLD.replay)return exit();
  window.GoblinTown.replay(source);
 };
 function playDay(data){
  if(source!==data)load(data);
  if(WORLD.live)installSnapshot(demoState);
  begin();bar.hidden=false;chip.textContent='■';menu.textContent=liveSnapshot?'Return to town':'Return to demo';
  current=null;setFollow(true);seek(0);pause(false);
 };
 get('leave').onclick=exit;
 play.onclick=()=>{if(minute===719)seek(0);pause(playing)};
 function scrub(e){
  const box=rail.getBoundingClientRect();
  seek((e.clientX-box.left)*719/box.width);
 }
 rail.onpointerdown=e=>{
  pause(true);drag=e.clientX;
  if(!ticks.includes(e.target)){rail.setPointerCapture(e.pointerId);scrub(e)}
 };
 rail.onpointermove=e=>{
  if(drag===undefined||Math.abs(e.clientX-drag)<3)return;
  rail.setPointerCapture(e.pointerId);scrub(e);
 };
 rail.onpointerup=rail.onpointercancel=()=>{drag=undefined};
 function load(data){
  source=data;
  for(const tick of ticks)tick.remove?.();
  ticks.length=0;
  events=dayEvents(data.events);schedule=replaySchedule(events);
  const rows=[-100,-100,-100,-100,-100];
  for(const e of events){
   const tick=document.createElement('button');
   const lane=rows.indexOf(Math.min(...rows));rows[lane]=e.at;
   tick.style.cssText='left:'+e.at/719*100+'%;top:'+lane*10+'px';
   tick.title=e.t+' · '+e.what;tick.setAttribute('aria-label',tick.title);
   tick.onclick=()=>{pause(true);seek(e.at,e)};
   rail.append(tick);ticks.push(tick);
  }
  if(events.length)chip.hidden=menu.hidden=false;
 }
 // The sample day (a made-up afternoon); the page reads no other file and nothing off the device.
 if(!embedMode&&typeof fetch==='function')fetch('data/sample-day.json').then(r=>r.json()).then(data=>{
  if(!source)load(data);
 }).catch(()=>{}); // The scripted tour remains available offline.
 return {exit,playDay,detach(){if(WORLD.replay&&following)setFollow(false)},
  get following(){return !!WORLD.replay&&following},get active(){return !!WORLD.replay},tick(ms){
  if(playing)seek(schedule(schedule(minute,'minute','ms')+ms-last,'ms','minute'));
  last=ms;
 }};
}
function drawReplay(c,d,z,visible=()=>true){
 const {tower,founder,hall,dock,plaques,granary}=WORLD.buildings;
 const scale=Math.max(4,.83/z),red='#fc4635',green='#67ef79';
 d.marks.length=0;
 function sprite(pos,paint){
  const r=scale*90;
  if(!visible(pos[0]-r,pos[1]-r,2*r,2*r))return;
  d.marks.push(pos);c.save();c.translate(...pos);c.scale(scale,scale);paint();c.restore();
 }
 function tag(text,y,color=cream){
  if(!text?.trim())return;
  const w=text.length*9+9;
  frame(c,-w/2,y-10,w,20,color);
  c.fillStyle=ink;c.font='bold 14px monospace';c.textAlign='center';c.textBaseline='middle';c.fillText(text,0,y);
 }
 const box=(x,y,w,h,color)=>frame(c,x,y,w,h,color);
 for(const b of d.crew.slice(0,4)){
  if(b.action==='work')continue;
  if(!d.off){
   sprite(b.pos,()=>goblin(c,0,0,b.i,d.seconds,'walk'));
   continue;
  }
  const [x,y]=b.pos;
  sprite([x+(b.i-1.5)*Math.max(0,29*scale-132),y],()=>{goblin(c,0,0,b.i,d.seconds,'wait');tag('?',-40,gold)});
 }
 for(const e of d.active){
  const t=d.age(e),f=t/3;
  const along=path=>walk(path,f);
  const courier=(pos,i,action='walk',extra=()=>{})=>sprite(pos,()=>{
   goblin(c,0,0,i,t,action);extra();
  });
  switch(e.kind){
   case 'release':
    sprite(point(dock,[183+230*f,114]),()=>{
     for(const x of [-16,9])box(x,7,9,10,steel);
     box(-22,-8,44,17,'#bd7034');box(-3,-35,5,29,wood);
     tag((e.what||'Release').split(' ')[0],-35,gold);
    });break;
   case 'closed':case 'red':case 'merge':{
    const pass=e.kind==='merge',bin=e.kind==='closed';
    const path=pass?[dock.plot.door,WORLD.exit]:[point(dock,[219,115]),...road('dock',bin?'plaques':'main')];
    if(bin)sprite(plaques.plot.door,()=>{box(-20,-15,40,22,wood);box(-23,-18,46,8,steel)});
    const pos=along(path);
    const siblings=d.active.filter(a=>a.kind===e.kind&&a.at===e.at);
    pos[0]+=scale*54*(siblings.indexOf(e)-(siblings.length-1)/2);
    sprite(pos,()=>{
     box(-16,-16,32,21,'#d88b44');rect(c,-2,-15,5,19,cream);
     box(7,-12,11,14,pass?green:red);tag('#'+e.pr,-26,pass?green:red);
    });break;
   }
   case 'deploy-failed':case 'restart':{
    const crash=e.kind==='deploy-failed';
    sprite(crash?point(dock,[222,80]):point(hall,[290,-18]),()=>{
     if(crash){
      box(-21,-12,42,23,'#cf7845');
      for(let j=0;j<7;j++)rect(c,j%3*3-4,-12+j*3,5,5,ink);
     }
     for(let j=0;j<7;j++){
      const h=(t*30+j*9)%65,a=5+h*.22;
      if(!crash&&t<1&&j%3)continue;
      rect(c,Math.sin(h*.21)*6-a/2,-15-h,a,a,crash?'#160f20dd':t<1?'#685157':cream);
     }
    });break;
   }
   case 'alert':case 'found':
    sprite(point(tower,[154,21]),()=>{glow(c,0,0,57+12*Math.sin(t*10));box(-6,-9,13,19,gold)});
    sprite(d.alert.target,()=>tag('!',-9,gold));break;
   case 'proposal':case 'ask':{
    const ask=e.kind==='ask',home=point(founder,founder.spots.roost);
    const path=ask?[home,point(tower,tower.spots.scope)]:[plotOf('main').door,home];
    sprite(walk(path,Math.min(1,f*1.5)),()=>{crow(c,0,-13,t,true);letter(c,-10,-12,false,!ask)});
    if(!ask)courier(along(road('main','founder')),9);
    break;
   }
   case 'runner':
    courier(along(road('works','dock')),10,'carry',()=>{if(e.cost)tag('$'+e.cost.toFixed(2),-40,gold)});break;
   case 'fix':
    courier(along(hall.plot.path),5,'walk',()=>{box(6,-19,11,7,steel);box(1,-14,22,13,red);box(9,-10,6,5,gold)});break;
   case 'hotfix':courier(walk([WORLD.exit,...road('dock','main')],Math.min(1,t)),3,'carry');break;
   case 'usage':
    sprite(point(granary,[241,154]),()=>{
     box(-10,-25,20,6,wood);box(-14,-20,28,23,'#a55c33');
     const h=Math.round(20*Math.min(1,t/2));rect(c,-11,1-h,22,h,gold);
    });break;
   case 'builders':
    sprite(hall.plot.door,()=>box(-6,-11,13,13,d.off?ink:green));break;
   case 'brief':break; // The square layer draws the sheet.
  }
 }
}
