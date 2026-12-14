// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
// The chief's market stall (2026-12-14): his `goblin-goods` feed as an open stall below the dock. Busy (coins, a buyer)
// when a sale landed in the last two hours; his team (scout, makers, critic …) behind the counter when working, on the
// crates in front when idle; the sign's lines (listings, orders, revenue, fees of the budget) as labels when close. No
// feed, or one over three hours old: quiet, a cloth over the counter, "No news". Everything from the feed is text only.
(()=>{
 const id='goods',plot=WORLD.plots.find(p=>p.id===id),spots={door:[90,0],front:[90,112]};
 const red='#c8453a',oak='#b66a3f',light='#eaa356',pine='#286558';
 const roleColors=['#aa3649','#589cca','#d593db','#efad39','#619991','#cf8360','#7d6bd1','#4f9a52'];
 let seen=null;
 // The view, read again at most once a second (the feed's age and the sale's are read against the clock).
 function view(){
  const now=Date.now();
  if(!seen||seen.src!==WORLD.goods||now-seen.at>1000)seen={src:WORLD.goods,at:now,v:TownAdapters.goodsView(WORLD.goods,now)};
  return seen.v;
 }
 // Where each of the team stands: the working behind the counter, the idle on the crates in front.
 function places(team){
  const working=team.filter(r=>r.state==='working'),idle=team.filter(r=>r.state!=='working');
  const row=(list,y,from,to)=>list.map((r,k)=>({r,i:team.indexOf(r),x:from+(to-from)*(k+.5)/list.length,y}));
  return [...row(working,74,24,156),...row(idle,114,14,166)];
 }
 const facade=cachedFacade(180,120,c=>{
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
  // the platform and its planks
  p(4,30,172,88,wood);
  for(let y=32;y<116;y+=7){r(5,y,170,6,y%14?'#9a5a38':'#a8643c');r(5,y,170,1,oak)}
  // back shelves of goods (packs of tiles and cards)
  p(14,34,152,22,'#5b3326');
  for(let x=18;x<162;x+=12){
   const k=(x/12|0)%5;
   p(x,37,10,8,['#e57772','#549fc6','#efad39','#93bb51','#c779ba'][k]);r(x+2,39,6,1,cream);
   p(x+1,47,9,7,['#efad39','#c779ba','#e57772','#549fc6','#93bb51'][k]);
  }
  // posts
  for(let x of [6,170])p(x,8,6,104,'#5b3326');
  // crates and a barrel at the sides
  for(let [x,y] of [[8,96],[150,96]]){p(x,y,22,18,oak);r(x+1,y+8,20,2,wood);r(x+10,y+1,2,16,wood)}
 });
 function awning(c,inside){
  const r=(...a)=>rect(c,...a);
  if(inside){for(let x=0;x<180;x+=12)r(x,0,6,6,(x/12)%2?cream:red);return}
  for(let x=0;x<180;x+=12){
   frame(c,x,2,12,26,(x/12)%2?cream:red);
   r(x+1,26,10,4,(x/12)%2?cream:red);r(x+3,30,6,2,(x/12)%2?cream:red);
  }
  frame(c,-2,0,184,5,wood);
 }
 function sign(c){
  frame(c,58,-18,64,16,gold);rect(c,60,-16,60,12,'#5b3326');
  for(let x of [66,114])rect(c,x,-4,2,6,ink);
  c.fillStyle=cream;c.font='bold 8px monospace';c.textAlign='center';c.fillText(plot.name.slice(0,14).toUpperCase(),90,-7,58);
 }
 function lantern(c,t,lit){
  frame(c,160,-6,10,14,'#505466');rect(c,162,-3,6,8,lit?gold:'#4a4a58');
  if(lit){rect(c,164,-2+Math.sin(t*7),2,3,cream);glow(c,165,1,16)}
 }
 function counter(c,v){
  const p=(...a)=>frame(c,...a),r=(...a)=>rect(c,...a);
  p(18,78,144,14,oak);r(19,79,142,3,light);
  if(v.state==='none'||v.state==='stale'){
   // a cloth over the counter: shut for now
   p(20,72,140,20,'#7a6a8c');for(let x=24;x<158;x+=10)r(x,74,4,16,'#8c7ca0');
   return;
  }
  // wares on the counter, a ledger and the till
  for(let x of [26,40]){p(x,70,12,9,x===26?'#549fc6':'#e57772');r(x+2,72,8,1,cream)}
  p(130,68,22,11,steel);r(133,70,16,4,ink);p(138,64,6,5,gold);
 }
 function scene(c,t,inside,z){
  const v=view();
  facade(c,z,t);
  const team=places(v.team);
  for(const {r,i,x,y} of team)if(r.state==='working')goblin(c,x,y,i,t,'work',{color:roleColors[i%roleColors.length],name:r.role});
  counter(c,v);
  if(v.busy){
   // a buyer at the counter, coins jumping off the till
   goblin(c,90,104,5,t,'carry',{color:'#3f7f8f',name:'buyer'});
   for(let j=0;j<4;j++){
    const f=(t*1.6+j/4)%1;
    frame(c,140+j*3-8*f,62-26*Math.sin(Math.PI*f),5,5,gold);
   }
  }
  for(const {r,i,x,y} of team)if(r.state!=='working')goblin(c,x,y,i,t,'wait',{color:roleColors[i%roleColors.length],name:r.role});
  awning(c,inside);
  if(!inside){sign(c);lantern(c,t,v.state==='busy'||v.state==='quiet')}
 }
 function title(){
  const v=view();
  return plot.name+(v.busy?' · a sale!':v.state==='none'||v.state==='stale'?' · no news':'');
 }
 function labels(label,z,t){
  const v=view(),x=plot.x+plot.w/2,step=24/z;
  let y=plot.y+plot.h+14/z;
  label(title(),x,y,13,ink,gold);
  for(const line of [...(v.sale?[v.sale]:[]),...v.lines]){y+=step;label(line,x,y,12)}
  if(WORLD.goods?.experiment&&v.state!=='none'&&v.state!=='stale'){y+=step;label(TownAdapters.clean('Trying: '+WORLD.goods.experiment,40),x,y,12,wood)}
  if(z<.5)return;
  for(const {r,i,x:gx,y:gy} of places(v.team)){
   const [a,b]=point(WORLD.buildings[id],[gx,gy]);
   label(r.role+(r.state==='working'&&r.doing?' · '+r.doing:''),a,b+14/z,12,r.state==='working'?ink:wood);
  }
 }
 WORLD.buildings[id]={id,plot,spots,size:[plot.w,plot.h],view,title,labels,
  lights:()=>view().state==='none'||view().state==='stale'?[]:[[165,1,40]],
  drawExterior:(c,z,t)=>scene(c,t,false,z),drawInterior:(c,t,k=4)=>scene(c,t,true,k/4)};
})();
