// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
// The page's public API in a stubbed browser: fixtures, cards, events, replay, tour, reset, troubles and frame timing.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
process.chdir(path.join(__dirname,'../app/src/main/assets/village'));
const noop=()=>{};
let render;
const labels=new Set();
const badges=new WeakMap();
const ctx=new Proxy({
 drawImage(layer){if(badges.has(layer))labels.add(badges.get(layer))},
 measureText:s=>({width:s.length*8}),createRadialGradient:()=>({addColorStop:noop}),
 fillRect(x,y,w,h){assert.ok(Number.isFinite(x+y+w+h))}},{get:(o,k)=>o[k]??noop});
const element=()=>({style:{},getContext:()=>ctx,append:noop,setAttribute:noop,showModal:noop,
 querySelector:element,setPointerCapture:noop,getBoundingClientRect:()=>({left:0,top:0})});
const controls={canvas:{...element(),clientWidth:390,clientHeight:844}};
const env=vm.createContext({Math,performance,window:{location:{search:'?fixtures=1',hash:'#debug'},addEventListener:noop},
 fetch:async path=>({json:async()=>JSON.parse(fs.readFileSync(path))}),
 document:{createElement:tag=>{
  const el=element();
  // Follow the cached centered text through its final blit onto the screen.
  if(tag==='canvas'){
   const offscreen=Object.create(ctx);
   offscreen.fillText=(str,x,y)=>{
    if(x===el.width/2&&y===el.height/2)badges.set(el,str);
   };
   el.getContext=()=>offscreen;
  }
  return el;
 },querySelector:k=>controls[k]??=element()},
 matchMedia:()=>({matches:true}),requestAnimationFrame:f=>render=f});
for(const [,file] of fs.readFileSync('index.html','utf8').matchAll(/<script src="([^"]+)"/g))
 vm.runInContext(fs.readFileSync(file,'utf8'),env,{filename:file});
let started=0,closed=0,tick;
env.setInterval=fn=>{tick=fn;return 1};
env.clearInterval=()=>{tick=null};
const node=()=>({connect(dest){return dest},start(){started++},stop:noop,
 frequency:{},gain:{setTargetAtTime:noop,setValueAtTime:noop,linearRampToValueAtTime:noop,exponentialRampToValueAtTime:noop}});
env.window.AudioContext=class {
 sampleRate=8000;
 currentTime=0;
 resume(){}
 close(){closed++}
 createBuffer(n,length){return {getChannelData:()=>new Float32Array(length)}}
 createGain=node;
 createBufferSource=node;
 createBiquadFilter=node;
 createOscillator=node;
};
const world=vm.runInContext('start();WORLD',env);
const api=env.window.GoblinTown;
setImmediate(()=>{
 assert.deepEqual(Array.from(api.troubles,a=>a.key),['silo:1','silo:2']);
 assert.equal(world.builders.length,4);
 assert.equal(world.queue.open[0].pr,42);
 api.setSeason('spring');api.setTimeOfDay('day');
 render(1000);
 assert.equal(world.season,'spring');assert.equal(world.sky.phase,'day');
 assert.equal(controls['#fps'].hidden,false);
 assert.equal(started,0);
 controls['#sound'].onclick();
 assert.equal(started,1);
 for(let i=0;i<17;i++)tick();
 assert.equal(started,3);
 controls['#sound'].onclick();
 assert.equal(closed,1);assert.equal(tick,null);
 const canvas=controls.canvas;
 let card;
 const off=api.on('tap',c=>card=c);
 const tap={clientX:195,clientY:422+690*390/world.width};
 canvas.onpointerdown(tap);canvas.onpointerup(tap);
 assert.equal(card.type,'usage');off();
 controls['#whole'].onclick();
 render(2000);render(2020);
 const start=performance.now();
 for(let i=0;i<100;i++)render(2040+i*16);
 console.log('Warm fixture overview, 390x844, stub canvas:',((performance.now()-start)/100).toFixed(2),'ms/frame');
 const day=JSON.parse(fs.readFileSync('data/sample-day.json'));
 for(const e of day.events){api.event(e);render(4000)}
 assert.equal(world.usage.accounts[2].fiveHourPct,0);
 api.replay(day);render(4100);assert.ok(world.replay);
 controls['#leave'].onclick();render(4300);
 assert.equal(world.builders.length,4);
 assert.ok(world.live);
 assert.equal(world.usage.accounts[2].fiveHourPct,0);
 controls['#tour'].onclick();
 for(let i=0;i<20;i++)render(5000+i*4500);
 assert.equal(world.projects.length,3);
 const extra={founder:{name:'Tester'},projects:[{name:'Orchard'}],
  sessions:[{name:'Orchard desk',project:'Orchard'}],machines:[{name:'Forge',slots:6}],
  builders:Array.from({length:5},(_,i)=>({name:'Worker '+i,bench:i+1,machine:'Forge'})),
  usage:{accounts:[]},queue:{open:[]},launches:[{project:'Orchard',name:'Harvest',date:'2027-09-01',
   gates:[{name:'Welcome',n:1,piece:'welcome',jobs:{done:1,total:1},steps:{done:1,total:1}}]}]};
 api.applyState(extra);
 render(95000);
 assert.equal(api.troubles.length,0);
 controls['#watch'].onclick();render(95000);
 const brief={kind:'Morning',at:'07:00',lines:['First','Second','Third']};
 api.applyState({brief,machines:[{name:'Forge',online:false,staleClaims:[{n:5}]}],
  queue:{open:[{pr:8,red:true,troubleSince:'06:00'}]},
  launches:[{...extra.launches[0],gates:[{...extra.launches[0].gates[0],criticalFix:true}]}]});
 assert.deepEqual(Array.from(api.troubles,a=>a.kind).sort(),['claim','gate','machine','parcel']);
 render(95000);
 const unsubscribe=api.on('tap',c=>card=c);
 const red=api.troubles.find(a=>a.kind==='parcel');
 vm.runInContext('readNotice('+red.x+','+red.y+',1)',env);
 assert.equal(card.trouble.since,'06:00');
 controls['#watch'].onclick();
 vm.runInContext('readNotice(-360,310,1)',env);
 assert.equal(card.brief,brief);unsubscribe();
 api.applyState({...extra,machines:[{...extra.machines[0],online:true,staleClaims:[]}]});
 assert.equal(api.troubles.length,0);
 assert.equal(world.buildings.anvil.machine.name,'Forge');
 assert.equal(world.buildings['festival-project-Orchard'].launch.gates[0].state,'done');
 world.buildings.anvil.drawInterior(ctx,1,2);
 world.buildings.bunks.drawInterior(ctx,1);
 api.applyState({...extra,projects:[],sessions:[],machines:[],builders:[],launches:[]});
 assert.ok(world.buildings['project-Orchard']&&world.buildings.anvil);
 assert.ok(world.buildings['festival-project-Orchard']);
 controls['#reset'].onclick();render(96000);
 assert.equal(world.builders.length,16);
 const adapters=require(path.resolve('adapters.js'));
 const parts=['queue-state','builders','runner','usage'].map((name,i)=>
  [adapters.fromQueueState,adapters.fromBuilders,adapters.fromRunner,adapters.fromUsage][i](
   JSON.parse(fs.readFileSync('data/fixtures/'+name+'.json'))));
 function overview(){
  labels.clear();render(96000);
  assert.ok([...labels].every(s=>s.trim()));
  return {ids:Object.keys(world.buildings).sort(),labels:[...labels].sort()};
 }
 const demo=overview();
 for(const name of ['Watchtower','Granary','Mess Hall','Example hall','Bunkhouse'])
  assert.ok(demo.labels.includes(name),JSON.stringify(demo.labels));
 for(const patch of [...parts,adapters.merge(...parts)]){
  controls['#reset'].onclick();
  api.applyState(patch);
  assert.deepEqual(overview(),demo);
 }
 console.log('Fixture startup, cards, events, replay, tour and reset passed');
});
