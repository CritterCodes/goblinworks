// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
// The Scribe's Hall (2026-12-14): Quill, a visiting scholar and outside advisor on the hand-off board, from the `quill`
// feed. A small stone hall with a lantern and an inkwell sign. Its desk, candle, windows and lantern are lit only while
// Quill is connected (a call in the last ten minutes); otherwise it is dark, with the letters waiting for Quill in the
// box by the door. Never shown as always working. And the courier: when a new letter passes between Quill and the
// chief, a goblin walks it between the hall and the market stall.
(()=>{
 const id='scribe',plot=WORLD.plots.find(p=>p.id===id),spots={door:[70,0],desk:[70,64]};
 const slate='#59586a',stone='#6c6b80',light='#888699',robe='#3d4f8f',night='#2c3550';
 let seen=null;
 function view(){
  const now=Date.now();
  if(!seen||seen.src!==WORLD.quill||now-seen.at>1000)seen={src:WORLD.quill,at:now,v:TownAdapters.quillView(WORLD.quill,now)};
  return seen.v;
 }
 function walls(c){
  frame(c,0,8,140,102,slate);
  for(let j=0;j<7;j++)for(let x=2;x<138;x+=20){
   const a=x+(j%2?10:0);
   if(a<138)frame(c,a,10+j*14,Math.min(20,138-a),14,(j+x)%3?slate:stone);
  }
 }
 const outside=cachedFacade(140,110,c=>{
  walls(c);
  // slate roof, stepped
  for(let j=0;j<6;j++){
   frame(c,-4+j*2,j*9-4,148-j*4,12,j%2?'#3c3f55':'#474b63');
   for(let x=4+j*2;x<136-j*2;x+=10)rect(c,x+j%2*5,j*9-2,2,8,ink);
  }
  // the door (top: the lane comes in there) and two windows' frames
  frame(c,58,0,24,30,wood);for(let x=61;x<80;x+=5)rect(c,x,2,3,26,'#9c6145');rect(c,76,15,3,3,gold);
  for(let x of [18,100])frame(c,x,62,24,24,light);
 },()=>0);
 function windows(c,lit){
  for(let x of [18,100]){
   rect(c,x+2,64,20,20,lit?gold:night);rect(c,x+11,64,2,20,ink);rect(c,x+2,73,20,2,ink);
   if(lit)glow(c,x+12,74,22);
  }
 }
 // The inkwell sign on its bracket, and the lantern: lit only with Quill in.
 function sign(c,t,lit){
  rect(c,84,-14,30,3,ink);rect(c,86,-11,1,4,ink);rect(c,111,-11,1,4,ink);
  frame(c,84,-8,30,18,cream);frame(c,93,-3,12,10,ink);rect(c,95,-5,8,3,'#44465c');
  for(let j=0;j<10;j++)rect(c,104+j*.6,-6-j,1,2,j>5?'#e6e6f0':wood);
  frame(c,42,-4,10,14,'#505466');rect(c,44,-1,6,8,lit?gold:'#4a4a58');
  if(lit){rect(c,46,0+Math.sin(t*7),2,3,cream);glow(c,47,3,18)}
 }
 // The letter box by the door: the letters waiting for Quill (at most six drawn).
 function mailbox(c,n){
  frame(c,112,22,22,16,wood);rect(c,114,24,18,3,ink);
  for(let j=0;j<Math.min(6,n||0);j++)letter(c,113+j%3*2-3+(j>2?6:0),12-j*2,false,true);
 }
 function inside(c,t,lit,v){
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
  walls(c);
  p(4,12,132,94,'#5b3d33');
  for(let y=14;y<104;y+=6)r(5,y,130,5,y%12?'#6e4636':'#7a4f3c');
  // shelves of books
  for(let y of [16,34])for(let j=0;j<16;j++){
   const x=8+j*7;p(x,y,7,16,['#aa3649','#286558','#b66a3f','#3d4f8f'][j%4]);r(x+2,y+3,3,2,gold);
  }
  // the desk, a scroll, the inkwell and the candle
  p(34,70,72,16,wood);p(32,68,76,6,'#a8643c');
  p(42,62,26,10,cream);for(let j=0;j<3;j++)r(45,64+j*2,20-j*3,1,wood);
  p(84,62,8,8,ink);for(let j=0;j<12;j++)r(89+j*.5,61-j,1,2,j>6?'#e6e6f0':wood);
  p(96,58,6,12,lit?cream:'#bdb8a4');
  if(lit){
   r(98,52+Math.sin(t*9),2,6,gold);r(98,54,2,3,'#ef5326');glow(c,99,55,30);
   goblin(c,70,62,3,t,'think',{color:robe,name:'Quill',session:true});
  }else{
   // an empty stool, the letters on the desk
   p(62,52,16,10,'#7a4f3c');
   for(let j=0;j<Math.min(6,v.waiting||0);j++)letter(c,50+j*3,70-j*2,false,true);
  }
 }
 function drawExterior(c,z,t){
  const v=view();
  outside(c,z,t);windows(c,v.lit);sign(c,t,v.lit);mailbox(c,v.lit?0:v.waiting);
 }
 function drawInterior(c,t){
  const v=view();
  inside(c,t,v.lit,v);sign(c,t,v.lit);
 }
 function title(){
  const v=view();
  return plot.name+(v.lit?' · Quill in':v.state==='none'?'':v.waiting?' · letters waiting: '+v.waitingText:'');
 }
 function labels(label,z){
  const v=view(),x=plot.x+plot.w/2;
  label(plot.name,x,plot.y+plot.h+14/z,13,ink,gold);
  v.lines.forEach((line,j)=>label(line,x,plot.y+plot.h+(38+24*j)/z,12,v.lit?ink:wood));
 }
 WORLD.buildings[id]={id,plot,spots,size:[plot.w,plot.h],view,title,labels,drawExterior,drawInterior,
  lights:()=>view().lit?[[47,3,40],[30,74,30],[112,74,30]]:[]};
})();
// The courier (Quill's letters): WORLD.courier {start, toStall}, set by the page when a new letter is seen (town.js);
// in the demo, once a loop. Walks the lane between the hall and the stall in COURIER_MS, a sealed letter in hand.
const COURIER_MS=14000;
function courierWalk(c,t,label,near,visible){
 const {scribe,goods}=WORLD.buildings;
 if(!scribe||!goods||!WORLD.plots.includes(scribe.plot)||!WORLD.plots.includes(goods.plot))return;
 let f,toStall;
 if(WORLD.live){
  const k=WORLD.courier;
  if(!k)return;
  k.start??=nowMs;
  f=(nowMs-k.start)/COURIER_MS;toStall=k.toStall;
  if(f>=1){WORLD.courier=null;return}
 }else{
  const s=t%cycle;
  if(s<60||s>=74)return;
  f=(s-60)/14;toStall=Math.floor(t/cycle)%2===0;
 }
 const route=road('scribe','goods');
 const [x,y]=walk(toStall?route:route.slice().reverse(),Math.max(0,Math.min(1,f)));
 if(!visible(x-110,y-160,220,230))return;
 c.save();c.translate(x,y);c.scale(4,4);
 goblin(c,0,0,4,t,'walk',{color:'#5a6fb0',name:'courier',session:true});letter(c,-9,-12,false,true);c.restore();
 if(near)label('Courier · a letter '+(toStall?'from Quill':'for Quill'),x,y+33);
}
