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

// ---- the chief's village feeds: Goblin Goods' stall and Quill at the Scribe's Hall (2026-12-14) ----
const {fromFeeds,goodsView,quillView,courier,clean,FEEDS}=require(PAGE+'/adapters.js');
const AT=Date.parse('2026-12-14T05:00:00Z'),MIN=60e3;

test('fromFeeds: the two village feeds are read, others left out, the input unchanged',()=>{
 const {feeds}=fixture('chief-feeds');
 const before=JSON.stringify(feeds);
 const {goods,quill}=fromFeeds(feeds);
 assert.deepEqual(FEEDS,['goblin-goods','quill']);
 assert.equal(goods.title,'Goblin Goods');
 assert.equal(goods.at,Date.parse('2026-12-14T04:55:19Z'),'the feed\'s own asOf');
 assert.deepEqual(goods.listings,{etsy:21,itch:5});
 assert.deepEqual(goods.orders,{today:null,month:3},'a missing field is null, never 0');
 assert.equal(goods.revenueCents,123456);
 assert.deepEqual(goods.fees,{spentCents:680,budgetCents:1500});
 assert.deepEqual(goods.lastSale,{at:Date.parse('2026-12-14T04:10:00Z'),what:'Swamp tiles',where:'itch'});
 assert.deepEqual(goods.team.map(r=>r.role+':'+r.state),['chief:working','maker:idle','scout:idle','critic:idle',
  'publisher:working','bookkeeper:idle','marketer:idle']);
 assert.equal(goods.team[3].doing,null);
 assert.deepEqual(quill,{at:1797224120000,connected:true,lastCallAt:Date.parse('2026-12-14T04:52:00Z'),unread:2,
  lastLetter:{at:Date.parse('2026-12-14T04:50:00Z'),from:'quill',to:'bolin'}});
 assert.equal(JSON.stringify(feeds),before);
 assert.deepEqual(fromFeeds(undefined),{goods:null,quill:null});
 assert.deepEqual(fromFeeds([null,'x',{name:'other'}]),{goods:null,quill:null});
});

test('goodsView: the sign\'s lines, "—" for what is missing, busy only after a recent sale',()=>{
 const {goods}=fromFeeds(fixture('chief-feeds').feeds);
 const v=goodsView(goods,AT);
 assert.equal(v.state,'busy');
 assert.deepEqual(v.lines,['Listings: Etsy 21 · itch 5','Orders, last 30 days: 3','Revenue: $1,234.56','Fees: $6.80 of $15.00']);
 assert.equal(v.sale,'Sold: Swamp tiles (itch)');
 assert.equal(v.team.filter(r=>r.state==='working').length,2);
 // the sale three hours back: quiet, not busy
 assert.equal(goodsView(goods,AT+3*60*MIN-10*MIN).state,'quiet');
 // every field missing: dashes, never zeros
 const bare=fromFeeds([{name:'goblin-goods',updatedAt:AT,data:{}}]).goods;
 const b=goodsView(bare,AT);
 assert.equal(b.state,'quiet');
 assert.deepEqual(b.lines,['Listings: Etsy — · itch —','Orders, last 30 days: —','Revenue: —','Fees: — of —']);
 assert.deepEqual(b.team,[]);
 // today shown when sent, and zero is zero
 const zero=fromFeeds([{name:'goblin-goods',updatedAt:AT,data:{orders:{today:0,month:0},revenueCents:{month:0}}}]).goods;
 assert.deepEqual(goodsView(zero,AT).lines.slice(1,3),['Orders, last 30 days: 0 · today 0','Revenue: $0.00']);
});

test('goodsView: no feed, or one over three hours old, is a quiet stall with no news',()=>{
 assert.deepEqual(goodsView(null,AT),{state:'none',busy:false,lines:['No news'],team:[],sale:null});
 const {goods}=fromFeeds(fixture('chief-feeds').feeds);
 const old=goodsView(goods,goods.at+3*60*MIN+1);
 assert.equal(old.state,'stale');
 assert.equal(old.busy,false);
 assert.deepEqual(old.lines,['No news','last word 3 h ago']);
 assert.ok(old.team.length===7&&old.team.every(r=>r.state==='idle'),'without fresh news no one is shown working');
 assert.notEqual(goodsView(goods,goods.at+3*60*MIN).state,'stale','three hours exactly is still news');
 // an asOf in the future is not believed: the hub's time is used
 const ahead=fromFeeds([{name:'goblin-goods',updatedAt:AT-4*60*MIN,data:{asOf:'2030-01-01T00:00:00Z'}}]).goods;
 assert.equal(ahead.at,AT-4*60*MIN);
 assert.equal(goodsView(ahead,AT).state,'stale');
 // no time at all: stale
 assert.equal(goodsView(fromFeeds([{name:'goblin-goods',data:{}}]).goods,AT).state,'stale');
});

test('quillView: the desk is lit only while connected with a call in the last ten minutes',()=>{
 const q=(data)=>fromFeeds([{name:'quill',updatedAt:AT,data}]).quill;
 const call=iso=>({connected:true,lastCallAt:iso,unreadForQuill:4});
 assert.deepEqual(quillView(q(call(new Date(AT-2*MIN).toISOString())),AT),
  {state:'desk',lit:true,waiting:4,waitingText:'4',lines:['Quill · at the desk','visiting scholar']});
 // connected, but the last call is older than ten minutes: dark (never shown as always working)
 const late=quillView(q(call(new Date(AT-11*MIN).toISOString())),AT);
 assert.equal(late.lit,false);
 assert.deepEqual(late.lines,['Quill · away','letters waiting: 4']);
 // a recent call but not connected; connected as a string; no call time
 assert.equal(quillView(q({connected:false,lastCallAt:new Date(AT).toISOString()}),AT).lit,false);
 assert.equal(quillView(q({connected:'true',lastCallAt:new Date(AT).toISOString()}),AT).lit,false);
 assert.equal(quillView(q({connected:true,lastCallAt:null}),AT).lit,false);
 // a call time far ahead of the clock is not believed
 assert.equal(quillView(q(call(new Date(AT+60*MIN).toISOString())),AT).lit,false);
 // unread missing or bad: "—"
 assert.deepEqual(quillView(q({connected:false}),AT).lines,['Quill · away','letters waiting: —']);
 assert.equal(quillView(q({unreadForQuill:-3}),AT).waiting,null);
 assert.equal(quillView(q({unreadForQuill:2.7}),AT).waiting,2);
 assert.deepEqual(quillView(null,AT),{state:'none',lit:false,waiting:null,waitingText:'—',lines:['Quill','no news']});
});

test('courier: walks for a letter newer than the last seen, not for an old one at first sight',()=>{
 const q=(at,from='quill')=>fromFeeds([{name:'quill',updatedAt:AT,data:{lastLetter:{at,from,to:'bolin'}}}]).quill;
 const at=AT-2*MIN;
 let r=courier(undefined,q(new Date(at).toISOString()),AT);
 assert.deepEqual(r,{due:true,seen:at,toStall:true},'a letter under ten minutes old, first seen: the courier goes');
 r=courier(r.seen,q(new Date(at).toISOString()),AT+MIN);
 assert.equal(r.due,false,'the same letter again: no second walk');
 r=courier(r.seen,q(new Date(at+MIN).toISOString(),'bolin'),AT+2*MIN);
 assert.deepEqual(r,{due:true,seen:at+MIN,toStall:false},'a new letter from the chief: back to the hall');
 assert.equal(courier(undefined,q(new Date(AT-60*MIN).toISOString()),AT).due,false,'an old letter at first sight: no walk');
 assert.equal(courier(undefined,q(new Date(AT-60*MIN).toISOString()),AT).seen,AT-60*MIN);
 assert.deepEqual(courier(5,null,AT),{due:false,seen:5,toStall:false});
 assert.equal(courier(at,q(new Date(at-MIN).toISOString()),AT).due,false,'an older letter never walks');
 assert.equal(fromFeeds([{name:'quill',data:{lastLetter:{at:'not a time'}}}]).quill.lastLetter,null);
});

test('feed text is cleaned and capped, never markup',()=>{
 assert.equal(clean('<b>Swamp</b> <img src=x onerror=alert(1)>tiles'),'Swamp tiles');
 assert.equal(clean('a‮b​c\u0000d\nе'),'a b c d е');
 assert.equal(clean('x'.repeat(100),10),'xxxxxxxxx…');
 assert.equal(clean('😀'.repeat(5),3),'😀😀…','never inside a character');
 assert.equal(clean(42),'42');
 for(const v of [null,undefined,{},[],'   ',NaN,true])assert.equal(clean(v),null);
 const {goods}=fromFeeds([{name:'goblin-goods',updatedAt:AT,data:{experiment:'<script>x</script>'+'long '.repeat(40),
  lastSale:{at:new Date(AT).toISOString(),what:'<i>Tiles</i>'.repeat(10),where:'etsy'},
  team:Array.from({length:20},(_,i)=>({role:i?'r'+i:{x:1},state:i%2?'working':'WORKING',doing:'d'.repeat(99)}))}}]);
 assert.ok(Array.from(goods.experiment).length<=90&&!goods.experiment.includes('<'));
 assert.ok(Array.from(goods.lastSale.what).length<=40&&!goods.lastSale.what.includes('<'));
 assert.equal(goods.team.length,12,'at most twelve of the team');
 assert.equal(goods.team[0].role,'goblin','a role that is not text is "goblin"');
 assert.equal(goods.team[0].state,'idle','only "working" is working');
 assert.ok(goods.team.every(r=>Array.from(r.doing).length<=40));
});

test('counts below zero are 0; letters waiting past 99 read "99+"',()=>{
 const g=fromFeeds([{name:'goblin-goods',updatedAt:AT,data:{listings:{etsy:-4,itch:'-1'},orders:{today:-2,month:-7}}}]).goods;
 assert.deepEqual(g.listings,{etsy:0,itch:0});
 assert.deepEqual(g.orders,{today:0,month:0});
 assert.deepEqual(goodsView(g,AT).lines.slice(0,2),['Listings: Etsy 0 · itch 0','Orders, last 30 days: 0 · today 0']);
 const q=n=>quillView(fromFeeds([{name:'quill',updatedAt:AT,data:{unreadForQuill:n}}]).quill,AT);
 assert.equal(q(99).lines[1],'letters waiting: 99');
 assert.equal(q(100).lines[1],'letters waiting: 99+');
 assert.equal(q(100).waitingText,'99+');
 assert.equal(q(100).waiting,100,'the number itself is kept (the letter box draws at most six)');
 assert.equal(q(null).waitingText,'\u2014');
});

test('fromHub: the bundle\'s feeds become the snapshot\'s goods and quill',()=>{
 const s=fromHub({...fixture('hub-bundle'),feeds:fixture('chief-feeds').feeds});
 assert.equal(s.goods.title,'Goblin Goods');
 assert.equal(s.quill.unread,2);
 const t=fromHub(fixture('hub-bundle'));
 assert.equal(t.goods,null);
 assert.equal(t.quill,null);
});
