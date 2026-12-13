// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
// Drawing, tour, growth, cards and replay checks of the demo, in a stubbed canvas.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
process.chdir(path.join(__dirname,'../app/src/main/assets/village'));
let render,depth=0;
const noop=()=>{};
const ctx=new Proxy({
 fillRect(x,y,w,h){assert.ok(Number.isFinite(x+y+w+h))},
 save(){depth++},restore(){assert.ok(--depth>=0)},
 measureText:s=>({width:s.length*8}),createRadialGradient:()=>({addColorStop:noop})
},{get:(o,k)=>o[k]??((...args)=>args.forEach(a=>{if(typeof a==='number')assert.ok(Number.isFinite(a))}))});
const canvas={clientWidth:1200,clientHeight:800,getContext:()=>ctx};
const controls={canvas};
const env=vm.createContext({Math,window:{addEventListener:noop},matchMedia:()=>({matches:false}),
 document:{querySelector:k=>controls[k]??={},createElement:()=>({...canvas})},requestAnimationFrame:f=>render=f});
const run=s=>vm.runInContext(s,env);
for(const [,file] of fs.readFileSync('index.html','utf8').matchAll(/<script src="([^"]+)"/g))run(fs.readFileSync(file,'utf8'));
run('start()');
const buildings=run('WORLD.buildings');
render(0);
for(const value of ['','dawn','day','dusk','night']){
 controls['#clock'].value=value;
 assert.equal(run("timeOfDay(new Date(2026,5,1,12,0),'"+value+"').phase"),value||'day');
 render(0);
 if(value)assert.equal(run('WORLD.sky.phase'),value);
 if(value==='night'){
  assert.ok(run('WORLD.sleepers.size>WORLD.builders.length/2'));
  assert.ok(run("WORLD.lit.has('Laptop')"));
  assert.ok(run('bunkLight(0)'));
  render(3000);
  assert.ok(run('!bunkLight(0)&&bunkLight(7)'));
 }
}
controls['#clock'].value='';
console.log('Local clock and all four previews passed');
controls['#whole'].onclick();
for(let t of [0,6,9,10,12,18,21,29,36,43,45,54,65,80,82,86,90,91,92,95,99,107]){
 if([0,10,21,29,43,45,80,82,86,90,91,92,95,99,107].includes(t))render(t*1000);
 for(const b of Object.values(buildings)){
  if(b===buildings.tower)b.signals(ctx,t);
  if(b===buildings.courtyard)continue;
  ctx.save();b.drawExterior(ctx,.2,t);b.drawInterior(ctx,t,3);ctx.restore();
 }
 assert.equal(depth,0);
}
assert.equal(run('roster("Example",36)[0].name'),'example-dev-2');
assert.equal(run('roster("Goblinworks",18).length'),2);
assert.equal(run('succession(29).pos[0]'),run('WORLD.exit[0]'));
assert.equal(buildings['project-Workshop'].opens,44);
for(const b of Object.values(buildings).filter(b=>b.machine)){
 assert.equal(Object.keys(b.spots).filter(k=>k.startsWith('bench')).length,b.machine.slots);
}
assert.equal(run("memory('bench',8)"),'amber');
assert.equal(run("memory('bench',12)"),'green');
assert.equal(run("memory('bush',20)"),'dark');
for(const i of [7,8]){
 assert.equal(run('wingState('+i+',20)'),undefined);
 assert.equal(run('wingState('+i+',25).action'),'walk');
 assert.equal(run('wingState('+i+',45).action'),'work');
 assert.equal(run('wingState('+i+',79)'),undefined);
}
assert.equal(run("roster('Example',107).length"),5);
assert.ok(buildings.anvil&&buildings['project-Studio']&&buildings['project-Ledger']&&buildings.bunks1);
assert.equal(run("WORLD.builders.filter(b=>b.machine==='Anvil').map(b=>b.name).join()"),'Bramble,Sorrel,Pip,Quill');
controls['#reset'].onclick();
for(let i=0;i<3;i++)controls['#grow'].onclick();
assert.equal(run('WORLD.machines[0].slots'),7);
assert.ok(buildings.bunks1);
buildings.hall.drawInterior(ctx,0,2);
buildings.main.drawInterior(ctx,0);
controls['#reset'].onclick();
assert.ok(!buildings.anvil&&!buildings.bunks1);
controls['#tour'].onclick();
for(let i=0;i<Object.keys(buildings).length;i++)render(108000+4300*i);
assert.equal(controls['#tour'].textContent,'Tour');
env.matchMedia=()=>({matches:true});
run('start()');
assert.ok(controls['#tour'].hidden);
render(20000);
assert.equal(depth,0);
console.log('Compound smoke test passed');

for(const [month,name] of [[11,'winter'],[0,'winter'],[2,'spring'],[5,'summer'],[8,'autumn']]){
 assert.equal(run('season(new Date(2026,'+month+',1))'),name);
 controls['#season'].value=name;
 render(21000+month*100);
 assert.equal(run('WORLD.season'),name);
}
controls['#season'].value='';
assert.equal(run('launchDays(new Date(2026,11,13),launchDate(new Date(2026,11,13)))'),19);
assert.equal(run('launchDays(new Date(2027,0,1),launchDate(new Date(2027,0,1)))'),0);
run('resetTown()');
const launches=run('WORLD.projects.filter(p=>p.launch)');
assert.equal(launches.length,2);
for(const project of launches){
 const grounds=Object.values(buildings).filter(b=>b.launch===project.launch);
 assert.equal(grounds.length,1);
 const {cells,plot}=grounds[0];
 assert.equal(cells.length,project.launch.gates.length);
 assert.equal(new Set(cells.map(({x,y})=>[x,y].join())).size,cells.length);
 assert.ok(cells.every(({x,y})=>x>0&&x<plot.w&&y>0&&y<plot.h));
}
assert.equal(run('launchDays(new Date(2026,11,12),beta.date)'),20);
assert.equal(run('beta.gates.map(g=>g.state).join()'),'open,done,in progress,not yet,done,done,open,in progress,not yet,open');
for(const [t,a,b] of [[30,'done','in progress'],[51,'done','done'],[63,'done','reopened'],[71,'done','done'],[0,'in progress','in progress']]){
 run('updateTown('+t+')');
 assert.equal(run('beta.gates[7].state'),a);
 assert.equal(run('beta.gates[2].state'),b);
 buildings.festival.drawInterior(ctx,t);
}
run('var savedCounts=beta.gates.map(g=>[g.jobs.done,g.steps.done]);beta.gates.forEach(g=>{g.jobs.done=g.jobs.total;g.steps.done=g.steps.total})');
buildings.festival.drawInterior(ctx,32);
run('beta.gates.forEach((g,i)=>[g.jobs.done,g.steps.done]=savedCounts[i])');
assert.equal(run('proposal(13).status'),'Approved · Example');
assert.equal(run('proposal(67).status'),'Declined');
for(const t of [4,9,12,16,29,35,63,67]){
 buildings.founder.drawInterior(ctx,t);
 run('founderMail(document.querySelector("canvas").getContext("2d"),'+t+',()=>{},true)');
}
assert.equal(depth,0);
console.log('Seasons, countdown, gates and founder mail passed');

const detail={},dialog={querySelector:k=>detail[k]??={},showModal(){this.open=true}};
controls.dialog=dialog;
canvas.getBoundingClientRect=()=>({left:0,top:0});
canvas.setPointerCapture=noop;
env.performance={now:()=>100};
const tap={pointerId:1,clientX:600,clientY:400+690*800/run("WORLD.height")};
canvas.onpointerdown(tap);canvas.onpointerup(tap);
assert.ok(dialog.open);
assert.match(detail.p.innerText,/Account 3 · active/);
assert.match(detail.p.innerText,/Dec 17, 4 AM/);
controls["#whole"].onclick();
const field=buildings.festival;
assert.equal(field.cells.map(o=>o.gate.n).join(),'1,2,3,4,5,6,7,8,10,9');
for(const b of Object.values(buildings).filter(b=>b.launch)){
 const signs=[];
 b.labels((str,x,y,size)=>{assert.ok(size>=12);signs.push(str)},390/(b.plot.w+120));
 assert.equal(b.cells.at(-1).gate.piece,'stage');
 for(const {gate,x,y} of b.cells){
  assert.ok(signs.includes(gate.short));
  assert.ok(b.inspect(b.plot.x+x,b.plot.y+y));
  assert.equal(detail.h2.textContent,gate.n+' · '+gate.name);
 }
 if(b===field)assert.match(signs[0],/^Road to Example beta — 3 of 10 · /);
}
const gateTap={pointerId:1,clientX:600+(field.plot.x+field.cells[2].x)*800/run('WORLD.height'),
 clientY:400+(field.plot.y+field.cells[2].y)*800/run('WORLD.height')};
canvas.onpointerdown(gateTap);canvas.onpointerup(gateTap);
assert.match(detail.h2.textContent,/First customer proven/);
assert.match(detail.p.innerText,/in progress.*Jobs 2\/5.*steps 1\/2/s);
run('resetTown();updateTown(25)');
assert.equal(run('naps.get(0)'),12);
run('updateTown(33)');
assert.equal(run('napState(wingState(5,33)).action'),'yawn');
run('updateTown(40)');
assert.equal(run('napState(wingState(6,40)).action'),'walk');
run('updateTown(50)');
assert.equal(run('naps.size'),2);
assert.equal(run('WORLD.usage.accounts[2].fiveHourPct'),100);
buildings.bunks.drawInterior(ctx,50);
run('updateTown(65)');
assert.equal(run('WORLD.usage.accounts[2].fiveHourPct'),0);
assert.equal(run('napState(wingState(5,65)).action'),'walk');
run('updateTown(90)');
assert.equal(run('naps.size'),0);
assert.ok(run('WORLD.transfer.f>0&&WORLD.transfer.f<1'));
buildings.granary.drawInterior(ctx,90);
run('updateTown(96)');
assert.equal(run('WORLD.usage.accounts[0].active'),true);
run('resetTown();applyUsage({...sampleUsage,accounts:[...sampleUsage.accounts,{...sampleUsage.accounts[0],n:4}]});updateTown(50)');
buildings.granary.drawInterior(ctx,50);
buildings.granary.card();
assert.match(detail.p.innerText,/Account 4/);
assert.equal(run('naps.size'),0);
run('applyUsage({...sampleUsage,accounts:sampleUsage.accounts.map(a=>({...a,weeklyPct:100}))});updateTown(64)');
assert.equal(run('naps.get(6)'),12);
run('applyUsage(sampleUsage);updateTown(78)');
assert.equal(run('naps.size'),0);
run('resetTown()');
assert.equal(depth,0);
console.log('Granary smoke test passed');

const world=run('WORLD'),base=world.plots.length;
let worst=1;
for(let i=0;i<40;i++){
 const district=['projects','work','living','gate'][i%4];
 run(`allocate('${district}','test${i}','Test ${i}',${district==='work'?1440:1100},800);makeProject('Test ${i}',${i})`);
 const {width,height,plots}=world;
 const ratio=run("bounds(WORLD.plots)");worst=Math.max(worst,ratio);
 worst=Math.max(worst,width/height,height/width);
 assert.ok(worst<=1.4);
 plots.forEach((p,j)=>{
  assert.ok(world.buildings[p.id]);
  for(const q of plots)if(q!==p)
   assert.ok(!p.path.some(([x,y])=>x>q.x&&x<q.x+q.w&&y>q.y&&y<q.y+q.h),p.id+' crosses '+q.id);
  assert.ok(world.paths.includes(p.path));
  assert.equal(p.path[0],plots[0].path[0]);
  assert.equal(p.path.at(-1),p.door);
  const path=run("road('tower',"+JSON.stringify(p.id)+")");
  assert.equal(path[0],plots[0].door);
  assert.equal(path.at(-1),p.door);
  for(let k=1;k<path.length;k++)
   assert.ok(Math.hypot(path[k][0]-path[k-1][0],path[k][1]-path[k-1][1])<100);
  assert.ok(p.x>=-width/2&&p.y>=-height/2&&p.x+p.w<=width/2&&p.y+p.h<=height/2);
  for(const q of plots.slice(0,j))
   assert.ok(p.x+p.w+360<=q.x||q.x+q.w+360<=p.x||p.y+p.h+360<=q.y||q.y+q.h+360<=p.y,p.id+' overlaps '+q.id);
 });
}
assert.equal(world.plots.length,base+40);
console.log('40 additions, 360-unit gap, all doors connected, worst aspect ratio '+worst.toFixed(2)+':1');
run("addProject('Orchard',{name:'Harvest',date:new Date(2027,8,1),gates:[gate(1,'Open stalls','welcome',0,1)]})");
const orchard=buildings['festival-project-Orchard'];
assert.equal(orchard.launch,world.projects.at(-1).launch);
for(const q of world.plots){
 const p=orchard.plot;
 if(q!==p)assert.ok(p.x+p.w+360<=q.x||q.x+q.w+360<=p.x||p.y+p.h+360<=q.y||q.y+q.h+360<=p.y);
}
run('resetTown()');
assert.ok(!buildings[orchard.id]);
console.log('Dynamic festival placement and reset passed');

async function replaySmoke(){
 const data=JSON.parse(fs.readFileSync('data/sample-day.json','utf8'));
 const ticks=[];
 env.fetch=async url=>{
  assert.equal(url,'data/sample-day.json');
  return {json:async()=>data};
 };
 controls['#rail'].append=tick=>ticks.push(tick);
 controls['#head']={style:{}};
 env.document.createElement=()=>({...canvas,style:{},setAttribute:noop});
 run('start()');
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(ticks.length,data.events.length);
 render(1000);
 const schedule=run('replaySchedule(dayEvents('+JSON.stringify(data.events)+'))');
 const stops=[...new Set(data.events.map(e=>{
  const [h,m]=e.t.split(':').map(Number);
  return (h-12)*60+m;
 })),719];
 for(let i=1;i<stops.length;i++){
  assert.ok(schedule(stops[i],'minute','ms')-schedule(stops[i-1],'minute','ms')>=2000);
 }
 const before=run('previous');
 controls['#chip'].onclick();
 for(const [i,e] of data.events.entries()){
  ticks[i].onclick();
  assert.equal(controls['#caption'].textContent,e.what);
  assert.ok(world.replay.active.some(a=>a.what===e.what));
  render(2000+i*100);
  assert.equal(depth,0);
  if(e.kind==='builders')assert.equal(run("memory('hall',0)"),e.state==='on'?'green':'dark');
 }
 canvas.getBoundingClientRect=()=>({left:0,top:0});
 canvas.setPointerCapture=noop;
 let following;
 controls['#follow'].setAttribute=(_,v)=>following=v;
 canvas.onpointerdown({pointerId:1,clientX:100,clientY:100});
 canvas.onpointermove({pointerId:1,clientX:120,clientY:100});
 canvas.onpointerup({pointerId:1});
 assert.equal(following,'false');
 controls['#follow'].onclick();
 assert.equal(following,'true');
 const rail=controls['#rail'];
 rail.getBoundingClientRect=()=>({left:0,width:719});
 rail.setPointerCapture=noop;
 rail.onpointerdown({clientX:500});
 assert.equal(world.replay.off,'hall');
 rail.onpointermove({clientX:360});
 rail.onpointerup();
 assert.equal(world.replay.off,null);
 assert.equal(controls['#time'].textContent,'18:00');
 ticks[0].onclick();
 assert.equal(world.replay.off,null);
 assert.equal(world.replay.brief,undefined);
 controls['#play'].onclick();
 render(94400);
 assert.equal(controls['#time'].textContent,'23:59');
 assert.equal(world.replay.accounts[2].fiveHourPct,0);
 assert.equal(run('previous'),before);
 controls['#leave'].onclick();
 assert.equal(world.replay,null);
 for(const [h,m,dark] of [[18,0,true],[6,29,true],[6,30,false],[17,59,false]])
  assert.equal(run('night(new Date(2026,11,12,'+h+','+m+'))'),dark);
 console.log('Replay smoke passed for '+ticks.length+' events and local sky boundaries');
}
replaySmoke().catch(error=>{console.error(error);process.exitCode=1});
