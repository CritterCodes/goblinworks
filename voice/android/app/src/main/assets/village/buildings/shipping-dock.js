// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
(()=>{
 const plot=WORLD.plots.find(p=>p.id==='dock'),spots={scale:[86,115]};
 const oak='#bb6937',light='#eaa356',iron='#505466',red='#ff4039';
 function parcel(c,x,y,n,tag){
  frame(c,x-14,y-10,29,20,'#ce7937');rect(c,x-13,y-9,27,4,light);
  rect(c,x-2,y-9,4,18,cream);rect(c,x-13,y-3,27,2,cream);
  rect(c,x-10,y-5,21,10,cream);c.fillStyle=ink;c.font='bold 8px monospace';c.textAlign='center';c.fillText('#'+n,x,y+3);
  if(tag)frame(c,x+8,y,8,10,red);
 }
 function rail(c,end){
  for(let x=150;x<end;x+=12)frame(c,x,103,6,33,wood);
  for(let y of [107,128]){
   frame(c,148,y,end-148,5,iron);rect(c,149,y+1,end-149,1,steel);
  }
 }
 function cart(c,s,ok){
  const d=ok?Math.max(0,Math.min(1,(s-14)/4,(24-s)/4)):0;
  if(d>=1)return;
  c.save();c.translate(Math.round(183+d*230),0);
  for(let x of [-17,12]){
   frame(c,x,124,10,11,iron);rect(c,x+3,127,4,4,steel);
  }
  frame(c,-23,96,48,29,wood);frame(c,-21,98,44,22,ink);
  if(!WORLD.replay&&ok&&s>=14&&s<18)parcel(c,0,104,809);
  frame(c,-25,114,52,12,oak);rect(c,-23,115,48,2,light);
  for(let x of [-21,18])frame(c,x,113,5,14,steel);
  c.restore();
 }
 function track(c,z,t,visible){
  if(!visible(plot.x,plot.y+320,1500,260))return;
  c.save();c.translate(plot.x,plot.y);c.scale(4,4);rail(c,362);
  const {s,ok}=delivery(t);cart(c,s,ok);c.restore();
 }
 function drawInterior(c,t){
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
  const {s,ok,phase}=delivery(t),active=s>=12&&s<19;
  p(31,0,244,168,ink);
  for(let y=2;y<165;y+=9){
   r(33,y,240,8,y%2?'#975137':'#a65b38');r(33,y,240,1,oak);
   for(let x=45+y%2*23;x<270;x+=47){r(x,y,1,8,wood);r(x-3,y+2,1,1,light)}
  }
  for(let x of [32,132,264])for(let y of [1,143]){p(x,y,10,24,wood);p(x-1,y,12,6,steel)}
  for(let j=0;j<8;j++)p(j*6,94-j,7,44+j*2,light);
  for(let y of [92,136])p(0,y,49,5,wood);
  // Clerk's window and open ledger
  p(45,5,80,64,wood);p(51,14,68,43,'#412536');
  p(42,3,86,11,'#29716b');r(43,5,84,2,'#64b297');
  c.save();c.translate(84,49);goblin(c,0,0,15,t,'wait');c.restore();
  p(43,42,84,23,oak);p(41,42,88,6,light);
  for(let x of [65,85]){
   p(x,41,21,16,cream);
   for(let j=0;j<4;j++)r(x+3,44+j*3,14-j,1,j===2?'#ba4234':wood);
  }
  p(110,41,7,7,ink);for(let j=0;j<11;j++)r(113+j*.5,41-j,2,2,cream);
  p(148,6,112,65,wood);
  for(let y of [23,52]){
   r(152,y-12,104,24,'#472637');
   for(let j=0;j<3;j++)parcel(c,170+j*34,y,813+j+(y===23?0:3));
   p(146,y+10,116,6,light);
  }
  rail(c,275);cart(c,s,ok);
  // Dial scale
  p(108,85,7,34,iron);p(101,74,21,17,steel);p(104,76,15,12,cream);
  for(let j=0;j<6;j++)r(111+j*(phase==='weigh'?1:-1),85-j,2,2,red);
  p(96,113,32,12,iron);p(93,109,38,6,steel);
  if(phase==='weigh'||phase==='check'){
   let f=phase==='weigh'?0:(s-12)/2;
   parcel(c,112+(ok?71:-26)*f,99-15*Math.sin(Math.PI*f),ok?809:812,!ok&&s>=12);
  }
  if(ok&&s>=14&&s<24)r(226,82,38,3,gold);
  gate(c,s,active,ok);
 }
 function gate(c,s,active,ok){
  frame(c,218,76,8,38,wood);
  const open=ok&&s>=13&&s<24;
  for(let j=0;j<38;j++)rect(c,219+(open?j:0),108+(open?0:j),6,6,'#efb35f');
  frame(c,216,105,12,11,iron);rect(c,220,108,4,4,steel);
  frame(c,213,71,18,19,iron);frame(c,215,73,14,15,active?(ok?'#55ff75':red):'#886344');
  if(active){rect(c,218,75,5,4,cream);glow(c,222,80,16)}
 }
 const facade=cachedFacade(285,168,c=>{
  frame(c,31,12,244,154,wood);
  for(let x=37;x<270;x+=12)rect(c,x,78,8,85,oak);
  rect(c,32,93,243,47,ink);rail(c,275);
  for(let y=0;y<85;y+=10)for(let x=23;x<270;x+=18){
   frame(c,x,y,19,13,(x+y)%4?'#286062':'#397a72');rect(c,x+1,y+9,17,2,'#71aa8a');
  }
  frame(c,20,0,262,8,light);
 });
 function drawExterior(c,z,t){
  facade(c,z,t);
  const {s,ok}=delivery(t);cart(c,s,ok);gate(c,s,s>=12&&s<19,ok);
 }
 function labels(label,z,t){
  if(WORLD.live){label("Open PRs · "+WORLD.queue.open.length,plot.x+550,plot.y+270);return}
  if(WORLD.replay||z<.32)return;
  const at=(str,x,y)=>label(str,plot.x+x*4,plot.y+y*4,12,ink,gold);
  at('Queue checker',84,65);at('GATE',224,151);
  const {phase,ok,s}=delivery(t);
  if(phase==='weigh')at('Weighing #'+(ok?809:812),111,139);
  else if(s>=12&&s<19)at(ok?'Approved':'Return #812',111,139);
  else at('Merge cart',177,145);
 }
 WORLD.buildings.dock={id:'dock',plot,size:[plot.w,plot.h],spots,track,drawInterior,drawExterior,labels};
})();
