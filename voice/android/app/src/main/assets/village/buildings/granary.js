// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
(()=>{
 const plot=WORLD.plots.find(p=>p.id==='granary'),scale=2.5;
 const oak='#ba6836',light='#efaa56',slate='#585368',red='#d73738';
 function card(){
  const dlg=document.querySelector('dialog');
  dlg.querySelector('h2').textContent='Granary · usage';
  dlg.querySelector('p').innerText=(WORLD.replay?.accounts??WORLD.usage.accounts).map(a=>
   'Account '+a.n+(a.active?' · active':'')+'\nWeek '+a.weeklyPct+'% used · 5-hour '+a.fiveHourPct+'% used\nWeekly reset '+a.weeklyResets
  ).join('\n\n');
  dlg.showModal();
 }
 const silos=[];
 function silo(target,i,a,z){
  const old=silos[i],winter=WORLD.season==='winter';
  if(!old||old.n!==a.n||old.week!==a.weeklyPct||old.reset!==a.weeklyResets||old.winter!==winter){
   const left=100-a.weeklyPct,h=Math.round(left*.56);
   const draw=cachedFacade(88,175,c=>{
    const r=(...args)=>rect(c,...args),p=(...args)=>frame(c,...args);
    function text(s,x,y,size,color=cream){
     c.font='bold '+size+'px monospace';c.fillStyle=color;c.textAlign='center';c.fillText(s,x,y,76);
    }
    p(0,118,88,42,ink);
    for(let j=0;j<5;j++)for(let u=0;u<88;u+=22){
     r(u+1,120+j*8,21,7,(j+u/22)%2?slate:'#787589');r(u+2,120+j*8,18,1,steel);
    }
    p(6,41,76,82,wood);
    for(let j=0;j<10;j++){
     const u=9+j*7;
     r(u,43,6,77,j>7?wood:oak);r(u,44,1,75,light);
    }
    for(let j=0;j<6;j++){
     let u=34-j*6;
     p(u,25+j*4,88-u*2,7,j%2?'#276562':'#367976');r(u+2,26+j*4,84-u*2,1,'#8fc39e');
     if(WORLD.season==="winter"&&j<3)r(u,25+j*4,88-u*2,5,"#efffff");
    }
    for(let y of [50,112]){
     p(4,y,80,6,slate);r(6,y+1,76,1,steel);
     for(let u=9;u<84;u+=14)r(u,y+3,2,2,steel);
    }
    p(20,55,48,58,ink);r(22,112-h,44,h,gold);
    const rand=seed(i+19);
    for(let j=0;j<h*2;j++)r(22+rand()*41,112-h+Math.floor(rand()*h),2,1,j%2?cream:'#d68023');
    for(let y=64;y<110;y+=11){r(18,y,52,3,wood);r(19,y,50,1,light)}
    p(28,134,32,26,ink);
    for(let u=31;u<58;u+=6)r(u,136,5,23,wood);
    r(49,147,4,3,gold);
    if(!left){
     r(5,47,78,112,'#131426aa');
     for(let j=0;j<36;j++){
      for(let d of [.35,1]){r(21+j,56+j*d,1,1,steel);r(21+j*d,56+j,1,1,steel)}
      if(j<26)r(21+j,81-j,1,1,steel);
     }
    }else if(left<15){
     for(let u of [16,69])r(u,57,3,55,gold);
    }
    p(7,38,74,15,wood);text('Account '+a.n,44,49,10);
    p(6,116,76,17,ink);text(left+'% left',44,129,12,left<15?gold:cream);
    p(3,159,82,13,light);text('refills '+(a.weeklyResets||'unknown').split(',')[0],44,169,8,ink);
   });
   silos[i]={n:a.n,week:a.weeklyPct,reset:a.weeklyResets,winter,draw};
  }
  silos[i].draw(target,z,0);
 }
 function paint(c,t,z){
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
  const {accounts}=WORLD.replay||WORLD.usage,cart=!WORLD.replay&&WORLD.transfer;
  const k=Math.min(1,3/accounts.length),width=88*accounts.length;
  c.save();c.translate(132-width*k/2,0);c.scale(k,1);
  function banner(x,y){
   p(x-2,y,5,30,wood);p(x-3,y-3,7,6,gold);
   for(let j=0;j<32;j++){
    let v=y+3+Math.sin(t*5-j*.18)*2;
    r(x+2+j,v,1,17,red);r(x+2+j,v+14,1,2,gold);
    if(j>7&&j<19)r(x+2+j,v+Math.abs(j-13)+1,1,13-2*Math.abs(j-13),cream);
   }
  }
  const low=[];
  for(const [i,a] of accounts.entries()){
   const x=i*88,left=100-a.weeklyPct;
   c.save();c.translate(x,0);
   silo(c,i,a,z);
   if(left>0&&left<15){
    low.push(x+44);glow(c,44,88,62+5*Math.sin(t*4));
   }
   if(a.active){
    if(!cart)banner(43,0);
    const fill=Math.round((100-a.fiveHourPct)*.2);
    p(55,134,20,6,light);p(58,138,14,5,wood);p(52,141,26,19,light);
    r(55,141,20,18,wood);r(55,159-fill*.9,20,fill*.9,gold);
    c.fillStyle=ink;c.font='bold 9px monospace';c.textAlign='center';c.fillText('5h',65,154);
   }
   c.restore();
  }
  if(low.length){
   const s=t/5,i=Math.floor(s)%low.length,f=Math.max(0,s%1*3-2);
   const x=low[i]*(1-f)+low[(i+1)%low.length]*f-24;
   for(let j=0;j<2;j++){
    const dart=Math.min(1,s%1*9),u=x+20+j*12+(1-j*2)*dart*37;
    r(u-6,164,8,1,'#ea9990');p(u,159+j*3,10,6,steel);
    r(u+5,157+j*3,3,3,slate);r(u+7,161+j*3,2,2,ink);
   }
   goblin(c,x,158,5,t,f?'walk':'wait',{color:'#bc4e32'});
   for(let j=0;j<4;j++)for(let d of [-1,1])r(x+d*(j+2),135+j,2,1,ink);
   p(x+10,141,11,15,gold);p(x+9,139,13,5,wood);r(x+13,145,5,8,cream);
   glow(c,x+15,150,22+3*Math.sin(t*11));
   p(x-18,173,37,11,ink);c.fillStyle=cream;c.font='bold 8px monospace';c.textAlign='center';c.fillText('Barley',x,182);
  }
  if(cart){
   const {from,to,f}=cart,x=44+88*(from+(to-from)*f);
   p(x-19,142,38,13,oak);r(x-17,144,34,2,light);
   for(let u of [-13,7]){p(x+u,152,9,9,slate);r(x+u+3,155,3,3,gold)}
   banner(x,114*Math.min(1,f*6,(1-f)*6));
  }
  c.restore();
 }
 WORLD.buildings.granary={id:plot.id,plot,scale,size:[plot.w,plot.h],spots:{door:[132,160]},card,
  drawInterior:(c,t,scale=1)=>paint(c,t,scale/4),drawExterior:(c,z,t)=>paint(c,t,z),
  labels(label){label('Granary',0,plot.y+plot.h+18,13,wood)}};
})();
