// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
// The page as the app's world (?embed=1): no demo, only the host's data; the app's bundle and the hub's events in;
// taps out through the one bridge method; the frame loop capped and paused by the host.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
process.chdir(path.join(__dirname,'../app/src/main/assets/village'));
const noop=()=>{};
let frame=null,frames=0;
const ctx=new Proxy({measureText:s=>({width:s.length*8}),createRadialGradient:()=>({addColorStop:noop}),
 fillRect(x,y,w,h){assert.ok(Number.isFinite(x+y+w+h))}},{get:(o,k)=>o[k]??noop});
let dialogs=0;
const element=()=>({style:{},getContext:()=>ctx,append:noop,setAttribute:noop,showModal(){dialogs++},
 querySelector:element,setPointerCapture:noop,getBoundingClientRect:()=>({left:0,top:0})});
const controls={canvas:{...element(),clientWidth:390,clientHeight:844}};
const bridged=[];
let fetched=0;
const body={classes:new Set(),classList:{add(c){body.classes.add(c)}}};
const env=vm.createContext({Math,Intl,Date,performance,JSON,
 window:{location:{search:'?embed=1',hash:''},addEventListener:noop,GoblinBridge:{tap:s=>bridged.push(JSON.parse(s))}},
 fetch:async()=>{fetched++;throw new Error('the page must not fetch in embed mode')},
 document:{body,hidden:false,addEventListener:(name,fn)=>{if(name==='visibilitychange')env.onVisibility=fn},
  createElement:()=>element(),querySelector:k=>controls[k]??=element()},
 matchMedia:()=>({matches:true}),requestAnimationFrame:f=>{frames++;frame=f;return frames}});
for(const [,file] of fs.readFileSync('index.html','utf8').matchAll(/<script src="([^"]+)"/g))
 vm.runInContext(fs.readFileSync(file,'utf8'),env,{filename:file});
const run=s=>vm.runInContext(s,env);
const world=run('start();WORLD');
const api=env.window.GoblinTown;
const plain=x=>JSON.parse(JSON.stringify(x));
const fixture=name=>JSON.parse(fs.readFileSync('data/fixtures/'+name+'.json'));

// before the app sends anything: an empty live world, no demo goblins or halls
assert.ok(body.classes.has('embed'));
assert.ok(world.live,'live from the start: the demo story never plays');
assert.equal(world.projects.length,0);
assert.equal(world.builders.length,0);
assert.ok(!world.buildings.main&&!world.buildings.works,'the demo\'s project halls are gone');
assert.ok(!world.plots.some(p=>p.id.startsWith('festival')),'no festival ground without a launch');
assert.equal(world.usage.accounts.length,0);
frame(1000);

// the app's bundle
api.hub(fixture('hub-bundle'));
assert.deepEqual(plain(world.projects.map(p=>p.name)),['Example','Goblinworks']);
assert.equal(world.buildings.main.plot.name,'Example');
assert.equal(world.buildings.works.plot.name,'Goblinworks');
const third=world.plots.find(p=>p.id==='project-Workshop');
assert.ok(third.free&&third.name==='Free plot'&&!world.buildings['project-Workshop']);
assert.equal(world.founder.name,'Founder');
assert.equal(world.chief.name,'chief');
assert.equal(world.buildings.hall.machine.name,'Laptop');
assert.equal(world.buildings.bench.machine.name,'Server');
assert.ok(world.buildings.bush.machine.spare,'a third wing with no machine is a spare');
assert.deepEqual(plain(world.builders.map(b=>b.parcel)),[7,9,3]);
assert.deepEqual(Array.from(api.troubles,t=>t.kind).sort(),['parcel','parcel']);
frame(1040);

// a second bundle with another project list replaces the first: nothing stale stays
api.hub({...fixture('hub-bundle'),projects:[{name:'Solo'}],requests:{},pulls:{}});
assert.deepEqual(plain(world.projects.map(p=>p.name)),['Solo']);
assert.equal(world.buildings.main.plot.name,'Solo');
assert.ok(!world.buildings.works&&world.plots.find(p=>p.id==='works').free);
assert.equal(world.builders.length,0);
api.hub(fixture('hub-bundle'));

// the hub's events animate; an unknown type is skipped, never thrown
assert.equal(api.hubEvents(fixture('hub-events').events),13);
for(let i=0;i<20;i++)frame(1100+i*40);
assert.equal(api.hubEvents([]),0);

// taps go to the app's bridge, and the page's own dialogs stay shut
const at=(x,y)=>({pointerId:1,clientX:195+x*390/world.width,clientY:422+y*390/world.width});
function tap(x,y){const e=at(x,y);controls.canvas.onpointerdown(e);controls.canvas.onpointerup(e)}
frame(3000);
const plot=id=>world.plots.find(p=>p.id===id);
const centre=id=>[plot(id).x+plot(id).w/2,plot(id).y+plot(id).h/2];
tap(...centre('tower'));
assert.deepEqual(bridged.at(-1),{type:'chief'});
tap(...centre('main'));
assert.deepEqual(bridged.at(-1),{type:'project',project:'Example'});
tap(...centre('dock'));
assert.deepEqual(bridged.at(-1),{type:'dock'});
tap(...centre('granary'));
assert.equal(bridged.at(-1).type,'usage');
const n=bridged.length;
controls['#whole'].onclick();frame(3100);
tap(...centre('project-Workshop'));
assert.equal(bridged.length,n,'a free plot opens nothing: '+JSON.stringify(bridged.at(-1)));
assert.equal(dialogs,0);

// the frame loop: at most 30 a second, none at all while paused
const drawn=()=>run('nowMs');
frame(5000);assert.equal(drawn(),5000);
frame(5010);assert.equal(drawn(),5000,'a frame 10 ms later is skipped');
frame(5040);assert.equal(drawn(),5040);
api.setRunning(false);
assert.equal(api.running,false);
const asked=frames;
frame(5100);
assert.equal(frames,asked,'paused: no next frame is asked for');
assert.equal(drawn(),5040);
api.setRunning(true);
assert.equal(frames,asked+1,'resumed: the loop asks again');
frame(9000);assert.equal(drawn(),9000);
env.document.hidden=true;
const hidden=frames;frame(9100);
assert.equal(frames,hidden,'a hidden page asks for no frames');
env.document.hidden=false;env.onVisibility();
assert.equal(frames,hidden+1);
assert.equal(fetched,0,'the page made no network call');
console.log('Embed mode: empty start, hub bundle, events, taps to the bridge, capped and paused frames passed');
