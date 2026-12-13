// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
// The village's pure adapters: the four collector feeds, the app's hub bundle, the hub's event history, merge.
// Run: node --test voice/android/village-test/
const assert=require('node:assert/strict'),path=require('node:path'),test=require('node:test');
const PAGE=path.join(__dirname,'../app/src/main/assets/village');
const {fromQueueState,fromBuilders,fromRunner,fromUsage,fromHub,fromEvents,merge}=require(PAGE+'/adapters.js');
const fixture=name=>require(PAGE+'/data/fixtures/'+name+'.json');

test('four fixture adapters and snapshot merge',()=>{
 const inputs=['queue-state','builders','runner','usage'].map(fixture);
 const before=JSON.stringify(inputs);
 const parts=[fromQueueState,fromBuilders,fromRunner,fromUsage].map((convert,i)=>convert(inputs[i]));
 const [q,b,r,u]=parts;
 assert.equal(q.queue.open[0].pr,42);
 assert.deepEqual(b.builders.map(b=>b.parcel),[106,62,125,152]);
 assert.ok(b.builders.every((b,i)=>b.machine==='Laptop'&&b.name&&b.bench===i+1));
 assert.equal(r.machines.find(m=>m.name==='Server').runner.active,true);
 assert.equal(u.usage.autoSwitchAt,90);
 assert.deepEqual(u.usage.accounts.map(a=>[a.n,a.weeklyPct,a.fiveHourPct]),[[1,97,0],[2,94,0],[3,15,4]]);
 const s=merge(...parts);
 assert.deepEqual(Object.keys(s).sort(),'builders founder launches machines projects queue sessions usage'.split(' '));
 assert.ok(s.founder.name&&[s.projects,s.launches,s.sessions,s.builders,s.machines,s.usage.accounts,s.queue.open].every(Array.isArray));
 assert.equal(s.machines.length,2);
 assert.deepEqual(merge(...parts.slice().reverse()),s);
 const laptop=s.machines.find(m=>m.name==='Laptop');
 assert.equal(laptop.slots,4);
 assert.ok(laptop.online&&!laptop.runner.installed);
 assert.equal(JSON.stringify(inputs),before,'the adapters never change their input');
});

test('a failing hub check and stale claims mark a machine',()=>{
 const b=fromBuilders({builders:[{machine:'server',reachable:true,service:'active',running:0,sessions:[],
  lastHubOk:{state:'failing'},staleClaims:{list:[{n:5,silentH:3}]}}]});
 assert.equal(b.machines[0].failing,true);
 assert.deepEqual(b.machines[0].staleClaims,[{n:5,silentH:3}]);
});

test('usage with missing windows and no auto-switch reads as zero, not a crash',()=>{
 const u=fromUsage({accounts:[{number:2,active:true}]});
 assert.equal(u.usage.autoSwitchAt,90);
 assert.deepEqual(u.usage.accounts,[{n:2,active:true,weeklyPct:0,weeklyResets:null,fiveHourPct:0,fiveHourResets:null}]);
 assert.deepEqual(fromUsage().usage.accounts,[]);
});

test('fromHub: the app bundle becomes a whole snapshot',()=>{
 const bundle=fixture('hub-bundle');
 const before=JSON.stringify(bundle);
 const s=fromHub(bundle);
 assert.equal(s.founder.name,'Founder');
 assert.equal(s.chief.name,'chief');
 assert.deepEqual(s.projects.map(p=>p.name),['Example','Goblinworks']);
 assert.deepEqual(s.sessions,[{name:'example-dev',project:'Example'},{name:'goblinworks',project:'Goblinworks'}]);
 // only requests being built are builders, at their machine's benches in order
 assert.deepEqual(s.builders.map(b=>[b.name,b.machine,b.bench,b.parcel,b.project]),
  [['Request 7','Laptop',1,7,'Example'],['Request 9','Laptop',2,9,'Example'],['Request 3','Server',1,3,'Goblinworks']]);
 assert.deepEqual(s.machines,[{name:'Laptop',slots:2,online:true},{name:'Server',slots:1,online:true}]);
 // open pull requests wait at the dock; a red or held one is a red parcel
 assert.deepEqual(s.queue.open.map(p=>[p.pr,p.project,p.red,p.safe]),
  [[21,'Example',null,true],[6,'Goblinworks',true,false],[8,'Goblinworks',true,false]]);
 assert.deepEqual(s.usage.accounts.map(a=>[a.n,a.weeklyPct,a.fiveHourPct,a.active]),[[1,40,12,true]]);
 assert.deepEqual(s.launches,[]);
 assert.equal(JSON.stringify(bundle),before);
});

test('fromHub: an empty or partial bundle is a quiet empty world',()=>{
 const s=fromHub({});
 assert.equal(s.founder.name,'Founder');
 assert.equal(s.chief,null);
 for(const k of ['projects','sessions','machines','builders','launches'])assert.deepEqual(s[k],[]);
 assert.deepEqual(s.queue.open,[]);
 assert.deepEqual(s.usage.accounts,[]);
 const t=fromHub({requests:{X:[{n:1,state:'working'},{n:'x',state:'working'},null]},pulls:{X:[{number:0},{}]}});
 assert.deepEqual(t.builders.map(b=>b.machine),['Runner'],'a request with no machine named is the runner\'s');
 assert.deepEqual(t.queue.open,[]);
});

test('fromEvents: the hub\'s event history becomes village events',()=>{
 const {events}=fixture('hub-events');
 const out=fromEvents(events);
 const kinds=out.map(e=>[e.id,e.kind]);
 assert.deepEqual(kinds,[
  [102,'builders'],[103,'builders'],[104,'runner'],[105,'proposal'],[107,'red'],[108,'merge'],[109,'release'],
  [110,'fix'],[111,'restart'],[112,'proposal'],[113,'alert'],[114,'alert'],[115,'builders']]);
 // filed and opened are shown by the next snapshot; an unknown type is skipped, never thrown
 assert.ok(!out.some(e=>[101,106,116].includes(e.id)));
 for(const e of out){
  assert.match(e.t,/^\d\d:\d\d$/);
  assert.ok(typeof e.what==='string'&&e.what.length>0);
 }
 const byId=Object.fromEntries(out.map(e=>[e.id,e]));
 assert.equal(byId[102].machine,'Laptop');
 assert.equal(byId[102].state,'on');
 assert.equal(byId[104].cost,1.25);
 assert.equal(byId[104].project,'Example');
 assert.equal(byId[107].pr,8);
 assert.match(byId[107].what,/review is pending/);
 assert.equal(byId[108].pr,21);
 assert.equal(byId[109].what.split(' ')[0],'R9','the release cart is tagged with the first word');
 assert.equal(byId[114].what,'The runner on server needs a sign-in.');
 assert.equal(byId[115].state,'failing');
 // the local time of the event
 const d=new Date('2026-12-13T14:06:00Z');
 assert.equal(byId[102].t,String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0'));
});

test('fromEvents: bad input is skipped',()=>{
 assert.deepEqual(fromEvents(null),[]);
 assert.deepEqual(fromEvents([null,{},{type:'pr.merged',at:'not a time',data:{number:1}},
  {type:'pr.merged',at:'2026-12-13T10:00:00Z',data:{}},{type:'request.stopped',at:'2026-12-13T10:00:00Z',data:{for:'runner'}}]),[]);
 const [e]=fromEvents([{id:1,type:'pr.closed',at:'2026-12-13T10:00:00Z'}]);
 assert.equal(e,undefined,'a pull request event without its number shows nothing');
});
