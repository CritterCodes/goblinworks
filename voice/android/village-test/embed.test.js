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

// the chief's market stall and Scribe's Hall, from his feeds in the bundle
{
 const now=Date.now(),iso=ms=>new Date(ms).toISOString();
 const goods={name:'goblin-goods',title:'Goblin Goods',updatedAt:now,receivedAt:now,data:{asOf:iso(now-5*60e3),
  listings:{etsy:3},team:[{role:'scout',state:'working',doing:'<b>scan</b>'},{role:'critic',state:'idle'}]}};
 const quill=(data)=>({name:'quill',updatedAt:now,receivedAt:now,data});
 const ids=()=>world.plots.map(p=>p.id);
 // no chief: no feeds, so no stall or hall
 api.hub({...fixture('hub-bundle'),chief:null,feeds:[goods]});
 assert.ok(!ids().includes('goods')&&!ids().includes('scribe')&&!world.buildings.goods);
 frame(3200);
 // with the chief and no feed: neither building (the village is general; most users have neither feed)
 api.hub(fixture('hub-bundle'));
 assert.ok(!ids().includes('goods')&&!ids().includes('scribe')&&!world.buildings.goods&&!world.buildings.scribe);
 assert.equal(world.courier??null,null);
 // only his shop's feed: the stall, no hall
 api.hub({...fixture('hub-bundle'),feeds:[goods]});
 assert.ok(ids().includes('goods')&&!ids().includes('scribe')&&!world.buildings.scribe);
 assert.equal(world.buildings.goods.view().state,'quiet');
 // only Quill's, with a fresh letter: the hall, no stall, and no courier walking to a stall that is not there
 api.hub({...fixture('hub-bundle'),feeds:[quill({connected:false,unreadForQuill:120,lastLetter:{at:iso(now-2*60e3),from:'quill',to:'bolin'}})]});
 assert.ok(!ids().includes('goods')&&ids().includes('scribe')&&!world.buildings.goods);
 assert.equal(world.buildings.scribe.title(),'Scribe’s Hall · letters waiting: 99+');
 assert.equal(world.courier??null,null,'no courier without both buildings');
 // his feeds: the stall takes the feed's title, its team and sign; Quill's desk lit by a recent call
 const letter={at:iso(now-60e3),from:'quill',to:'bolin'};
 api.hub({...fixture('hub-bundle'),feeds:[goods,quill({connected:true,lastCallAt:iso(now-60e3),unreadForQuill:1,lastLetter:letter})]});
 assert.equal(world.plots.find(p=>p.id==='goods').name,'Goblin Goods');
 assert.equal(world.buildings.goods.view().lines[0],'Listings: Etsy 3 · itch —');
 assert.equal(world.goods.team[0].doing,'scan','markup taken out');
 assert.equal(world.buildings.scribe.view().lit,true);
 assert.equal(world.buildings.scribe.title(),'Scribe’s Hall · Quill in');
 assert.deepEqual(plain(world.courier),{start:null,toStall:true},'a fresh letter sends the courier from the hall');
 for(let i=0;i<5;i++)frame(3300+i*40);
 assert.equal(world.courier.start,3300);
 frame(3300+14100);
 assert.equal(world.courier,null,'the walk ends');
 // the same letter in the next bundle: no second walk; Quill gone quiet: the desk dark, letters waiting
 api.hub({...fixture('hub-bundle'),feeds:[goods,quill({connected:true,lastCallAt:iso(now-30*60e3),unreadForQuill:3,lastLetter:letter})]});
 assert.equal(world.courier,null);
 assert.equal(world.buildings.scribe.view().lit,false);
 assert.equal(world.buildings.scribe.title(),'Scribe’s Hall · letters waiting: 3');
 // a newer letter, from the chief: the courier walks back to the hall
 api.hub({...fixture('hub-bundle'),feeds:[goods,quill({connected:false,unreadForQuill:4,lastLetter:{at:iso(now),from:'bolin',to:'quill'}})]});
 assert.deepEqual(plain(world.courier),{start:null,toStall:false});
 // a feed over three hours old: no news
 api.hub({...fixture('hub-bundle'),feeds:[{...goods,updatedAt:now-4*3600e3,receivedAt:now-4*3600e3,data:{...goods.data,asOf:iso(now-4*3600e3)}}]});
 assert.equal(world.buildings.goods.view().state,'stale');
 assert.equal(world.buildings.goods.title(),'Goblin Goods · no news');
 assert.equal(world.courier??null,null,'the hall gone with Quill\'s feed: the walk in flight is dropped');
 for(let i=0;i<20;i++)frame(17500+i*40);
 // a tap on either opens nothing in the app (no card yet)
 api.hub({...fixture('hub-bundle'),feeds:[goods,quill({connected:false})]});
 const before=bridged.length;
 tap(...centre('goods'));tap(...centre('scribe'));
 assert.equal(bridged.length,before);
 api.hub(fixture('hub-bundle'));
}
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
