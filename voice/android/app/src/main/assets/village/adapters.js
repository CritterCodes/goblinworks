// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks (see LICENSE at the repository root).
//
// Pure converters from what a host reads to the village's snapshot and events (no DOM, no network; also CommonJS for
// the node tests). fromQueueState, fromBuilders, fromRunner and fromUsage read a collector's four feeds; fromHub reads
// what the Goblinworks app gathers from its hub; fromEvents turns the hub's event history (GET /events) into
// GoblinTown.event calls; merge joins partial snapshots. fromFeeds, goodsView, quillView and courier read the chief's two
// village feeds (Goblin Goods' market stall and Quill at the Scribe's Hall, 2026-12-14): untrusted text, kept as text.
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
   usage:bundle.usage?fromUsage(bundle.usage).usage:{accounts:[]},launches:[],...fromFeeds(bundle.feeds)};
 }
 // ---- the chief's village feeds (his `PUT /chief/feeds/<name>`; the app passes on these two only) ----
 const GOODS='goblin-goods',QUILL='quill',DASH='\u2014';
 const MIN=60e3,HOUR=60*MIN;
 /** Older than this, the stall is quiet with "no news"; a sale this recent makes it busy; a call this recent lights Quill's desk. */
 const FEED_STALE_MS=3*HOUR,SALE_BUSY_MS=2*HOUR,QUILL_LIT_MS=10*MIN,LETTER_FRESH_MS=10*MIN,SKEW_MS=5*MIN;
 /**
  * Untrusted text → plain text or null: a string (or finite number) with tags, control, bidi and zero-width characters
  * taken out, white space folded, cut at `max` characters (never inside one) with "…". Never HTML: the page draws text.
  */
 function clean(v,max=60){
  if(typeof v==='number'&&Number.isFinite(v))v=String(v);
  if(typeof v!=='string')return null;
  const s=v.replace(/<[^>]*>/g,'').replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g,' ')
   .replace(/\s+/g,' ').trim();
  if(!s)return null;
  const chars=Array.from(s);
  return chars.length>max?chars.slice(0,max-1).join('').trimEnd()+'\u2026':s;
 }
 /** A count or amount: a finite number (or a string that is one), else null (shown as "—", never 0). */
 function num(v){
  if(typeof v==='string'&&v.trim())v=Number(v);
  return typeof v==='number'&&Number.isFinite(v)?v:null;
 }
 /** A count (listings, orders): as num, below zero read as 0. */
 const tally=v=>{const n=num(v);return n==null?null:Math.max(0,n)};
 /** A time: ms, or an ISO string → ms; else null. */
 function ms(v){
  if(typeof v==='number')return Number.isFinite(v)?v:null;
  if(typeof v!=='string')return null;
  const t=Date.parse(v);
  return Number.isNaN(t)?null:t;
 }
 const obj=v=>v&&typeof v==='object'&&!Array.isArray(v)?v:{};
 /** The feed's own time (asOf) unless it claims to be later than the hub got it; else the hub's. */
 function feedAt(f,d){
  const hub=ms(f.updatedAt)??ms(f.receivedAt),own=ms(d.asOf);
  return own!=null&&(hub==null||own<=hub+SKEW_MS)?own:hub;
 }
 function goodsFeed(f){
  if(!f)return null;
  const d=obj(f.data),l=obj(d.listings),o=obj(d.orders),fees=obj(d.fees),sale=d.lastSale&&typeof d.lastSale==='object'?d.lastSale:null;
  return {title:clean(f.title,30),at:feedAt(f,d),listings:{etsy:tally(l.etsy),itch:tally(l.itch)},favorites:num(d.favorites),
   orders:{today:tally(o.today),month:tally(o.month)},revenueCents:num(obj(d.revenueCents).month),
   fees:{spentCents:num(fees.spentCents),budgetCents:num(fees.budgetCents)},
   lastSale:sale?{at:ms(sale.at),what:clean(sale.what,40),where:clean(sale.where,12)}:null,
   experiment:clean(d.experiment,90),
   team:(Array.isArray(d.team)?d.team:[]).filter(r=>r&&typeof r==='object').slice(0,12).map(r=>({
    role:clean(r.role,20)||'goblin',state:r.state==='working'?'working':'idle',doing:clean(r.doing,40)})),
   missing:(Array.isArray(d.missing)?d.missing:[]).map(m=>clean(m,30)).filter(Boolean).slice(0,10)};
 }
 function quillFeed(f){
  if(!f)return null;
  const d=obj(f.data),letter=d.lastLetter&&typeof d.lastLetter==='object'?d.lastLetter:null,n=num(d.unreadForQuill);
  return {at:ms(f.updatedAt)??ms(f.receivedAt),connected:d.connected===true,lastCallAt:ms(d.lastCallAt),
   unread:n!=null&&n>=0?Math.floor(n):null,
   lastLetter:letter&&ms(letter.at)!=null?{at:ms(letter.at),from:clean(letter.from,20),to:clean(letter.to,20)}:null};
 }
 /** The bundle's feeds ([{name, updatedAt, receivedAt, data}]) → {goods, quill}, each null when not sent. */
 function fromFeeds(feeds){
  const list=Array.isArray(feeds)?feeds:[];
  const by=name=>list.find(f=>f&&typeof f==='object'&&f.name===name)||null;
  return {goods:goodsFeed(by(GOODS)),quill:quillFeed(by(QUILL))};
 }
 const count=v=>v==null?DASH:Math.round(v).toLocaleString('en-US');
 const money=c=>c==null?DASH:(c<0?'-':'')+'$'+(Math.abs(c)/100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g,',');
 const ago=m=>m<60?m+' min':m<2880?Math.floor(m/60)+' h':Math.floor(m/1440)+' days';
 /**
  * What the stall shows now: state none (no feed) | stale (older than 3 hours) | quiet | busy (a sale in the last 2
  * hours); its sign's lines; the team as idle or working (all idle without fresh news).
  */
 function goodsView(g,now=Date.now()){
  if(!g)return {state:'none',busy:false,lines:['No news'],team:[],sale:null};
  const age=g.at==null?Infinity:now-g.at;
  if(!(age<=FEED_STALE_MS)||g.at>now+SKEW_MS)return {state:'stale',busy:false,
   lines:['No news',g.at==null||g.at>now?'feed time unknown':'last word '+ago(Math.floor(age/MIN))+' ago'],
   team:g.team.map(r=>({...r,state:'idle'})),sale:null};
  const s=g.lastSale,busy=!!(s&&s.at!=null&&now-s.at<=SALE_BUSY_MS&&s.at<=now+SKEW_MS);
  const lines=['Listings: Etsy '+count(g.listings.etsy)+' \u00b7 itch '+count(g.listings.itch),
   'Orders, last 30 days: '+count(g.orders.month)+(g.orders.today!=null?' \u00b7 today '+count(g.orders.today):''),
   'Revenue: '+money(g.revenueCents),
   'Fees: '+money(g.fees.spentCents)+' of '+money(g.fees.budgetCents)];
  return {state:busy?'busy':'quiet',busy,lines,team:g.team,
   sale:busy?'Sold'+(s.what?': '+s.what:'')+(s.where?' ('+s.where+')':''):null};
 }
 /**
  * Quill, the visiting scholar: its desk lit (and candle) only while connected with a call in the last 10 minutes;
  * otherwise dark, with the letters waiting for it (waitingText: past 99, "99+"). Never shown as always working.
  */
 function quillView(q,now=Date.now()){
  if(!q)return {state:'none',lit:false,waiting:null,waitingText:DASH,lines:['Quill','no news']};
  const c=q.lastCallAt,lit=q.connected&&c!=null&&now-c<=QUILL_LIT_MS&&c<=now+SKEW_MS;
  const waitingText=q.unread!=null&&q.unread>99?'99+':count(q.unread);
  return lit?{state:'desk',lit:true,waiting:q.unread,waitingText,lines:['Quill \u00b7 at the desk','visiting scholar']}
   :{state:'away',lit:false,waiting:q.unread,waitingText,lines:['Quill \u00b7 away','letters waiting: '+waitingText]};
 }
 /**
  * The courier: due when Quill's last letter is newer than the one last seen ([seen], ms; undefined before any). The
  * first one seen walks only if it is under 10 minutes old (a page just opened does not replay an old letter). From
  * Quill, the courier walks from the hall to the stall; else back. → {due, seen, toStall}.
  */
 function courier(seen,q,now=Date.now()){
  const l=q&&q.lastLetter;
  if(!l||l.at==null)return {due:false,seen,toStall:false};
  const due=seen===undefined?now-l.at<=LETTER_FRESH_MS&&l.at<=now+SKEW_MS:l.at>seen;
  return {due,seen:seen===undefined?l.at:Math.max(seen,l.at),toStall:String(l.from||'').toLowerCase()==='quill'};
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
 return {fromQueueState,fromBuilders,fromRunner,fromUsage,fromHub,fromEvents,merge,fromFeeds,goodsView,quillView,courier,clean,
  FEEDS:[GOODS,QUILL]};
})();
if(typeof module!=='undefined')module.exports=TownAdapters;
