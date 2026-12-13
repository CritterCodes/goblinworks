// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
(()=>{
 const plot=WORLD.plots.find(p=>p.id==='tower'),scale=2.5;
 const brass='#cb8036',oak='#af6437',slate='#555467',red='#dd4840';
 const spots={scope:[75,31],desk:[100,117],bell:[139,117],door:[96,200]};
 // The second watch catches the dock's red tag. Only confirmed trouble warrants a crow.
 function watch(t){
  if(WORLD.live)return WORLD.live.alert;
  if(WORLD.replay)return WORLD.replay.alert;
  const s=t%cycle,trip=delivery(t);
  if(memory('bench',t)==='amber')return {age:s-6,target:point(WORLD.buildings.bench,[180,150]),real:false};
  if(!trip.ok&&trip.s>=12&&trip.s<22)return {
   age:trip.s-12,target:point(WORLD.buildings.dock,[175,110]),real:trip.tagged
  };
 }
 function stair(f){return [36+19*Math.cos(f*Math.PI*4),184-134*f]}
 function watchPhase(t){
  const latest=WORLD.replay?.active.at(-1);
  const age=latest?WORLD.replay.age(latest):(nowMs-WORLD.writeAt)/1000;
  const s=age>=0&&age<3?12+age:t%20;
  return s;
 }
 function patrol(t){
  const s=watchPhase(t);
  if(s<4)return stair(s/4);
  if(s<5)return walk([stair(1),[86,50]],s-4);
  if(s<10)return [86,50];
  if(s<12)return walk([[86,50],...Array.from({length:11},(_,i)=>stair(1-i/20)),spots.desk],(s-10)/2);
  if(s<15)return spots.desk;
  if(s<16)return walk([spots.desk,spots.bell],s-15);
  if(s<17)return spots.bell;
  return walk([spots.bell,...Array.from({length:11},(_,i)=>stair(.5-i/20))],(s-17)/3);
 }
 function walls(c,inside){
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
  p(7,44,178,156,ink);
  for(let j=0;j<15;j++)for(let k=0;k<7;k++){
   let x=9+25*k,y=47+j*10;
   r(x,y,24,9,[slate,'#68687a','#777481'][(j*j+k*5)%3]);r(x,y,24,1,steel);
  }
  for(let x of [6,174]){p(x,48,12,152,wood);r(x+2,48,3,149,oak)}
  if(!inside){
   for(let x of [35,133])for(let y of [77,144]){
    p(x,y,24,32,wood);p(x+4,y+4,16,24,gold);r(x+10,y,4,30,wood);r(x,y+13,23,4,wood);
   }
   p(73,148,46,52,wood);
   for(let j=0;j<5;j++)r(76+8*j,151,6,47,oak);
   for(let y of [155,184])p(74,y,44,6,slate);
   r(106,173,5,5,gold);
  }
 }
 const facade=cachedFacade(192,201,c=>walls(c,false));
 function paint(c,t,inside,z){
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a),alert=watch(t),s=watchPhase(t);
  const pull=s>=16&&s<17?Math.sin((s-16)*Math.PI)*6:0;
  function title(str,x,y,n=6){
   c.font='bold '+n+'px monospace';c.fillStyle=ink;c.textAlign='center';c.fillText(str,x,y);
  }
  if(!inside)facade(c,z,t);
  else{
   walls(c,true);
   r(17,60,157,135,'#20193088');
   for(let y of [102,168])for(let j=0;j<5;j++)r(17,y+5*j,157,4,oak);
   p(33,52,7,136,wood);
   for(let j=0;j<=32;j++){
    const [x,y]=stair(j/32);p(x-10,y,22,6,wood);r(x-9,y,20,2,gold);
   }
   // Survey table, roofs and little painted figures
   p(70,145,94,42,wood);p(73,147,88,34,'#a9bb74');
   for(const b of WORLD.plots)if(!(t%cycle<WORLD.buildings[b.id].opens))
    p(117+b.x*86/WORLD.width,164+b.y*32/WORLD.height,Math.ceil(b.w*86/WORLD.width),Math.ceil(b.h*32/WORLD.height),red);
   for(let x of [86,115,143]){p(x,163,6,9,brass);p(x-1,159,8,6,'#aade52')}
   p(61,64,65,30,oak);title('tracking',93,72,7);
   for(let j=0;j<43;j++)r(72+j,78+Math.abs(21-j)*.36,2,2,red);
   for(let x of [67,87,108]){
    let y=x===87?74:80;p(x,y,12,11,cream);r(x+5,y,2,3,red);r(x+2,y+5,7,1,wood);
   }
   p(128,65,25,21,brass);p(130,67,21,17,cream);title('soul',140,78,7);
   p(67,101,71,20,wood);
   for(let j=0;j<6;j++){p(69+j%3*3,104-j*2,17,10,cream);r(72+j%3*3,106-j*2,10,1,wood)}
   r(159,59,2,49+pull,gold);p(154,72+pull,12,12,gold);p(151,82+pull,18,5,brass);p(156,105+pull,8,7,red);
   if(pull>2)for(let x of [148,171])r(x,77,2,7,cream);
  }
  for(let y of [48,124,193]){p(3,y,186,8,wood);r(4,y+1,184,2,oak);for(let x=9;x<188;x+=21)r(x,y+3,2,2,gold)}
  // Open observation deck
  p(0,34,192,22,wood);
  for(let x=3;x<190;x+=9)r(x,35,8,16,oak);
  for(let x=3;x<190;x+=20)p(x,23,5,16,wood);
  p(0,21,192,5,oak);
  for(let x of [106,121])p(x,38,5,13,wood);
  p(103,35,26,6,brass);p(120,29,9,5,steel);p(114,25,10,11,cream);
  p(136,4,36,38,brass);p(140,9,28,27,alert?'#ff841d':gold);
  for(let x of [143,153,163])r(x,11,3,23,cream);
  for(let j=0;j<4;j++)p(133+j*4,4-j*4,42-8*j,6,brass);
  p(132,38,44,6,gold);glow(c,154,21,alert?85+10*Math.sin(t*8):32);
  if(night()){
   p(112,19,16,21,oak);p(111,17,18,12,slate);r(118,26,3,4,gold);
   for(let j=0;j<2;j++){
    r(111+j*15,14,3,5,ink);r(113+j*8,20,6,6,cream);
    r(115+j*8,22,3,t%6<.25?1:3,ink);
   }
  }
  if(alert)glow(c,154,21,57);
  const [x,y]=patrol(t),moving=s<5||s>=10&&s<12||s>=15&&s<16||s>=17;
  if(inside||y<=52){
   goblin(c,x,y,3,t,moving?'walk':'wait',{color:'#427979'});
   r(x-9,y-14,19,4,red);
   for(let j=0;j<18;j++)r(x+7+j,y-13+Math.sin(t*4+j*.3)*2+j*.4,2,4,red);
   p(x-13,y-9,12,10,wood);r(x-11,y-12,7,5,cream);r(x-12,y-7,10,2,brass);
   if(s>=16&&s<17)p(x+15,y-13+pull,8,6,'#91cd61');
   if(inside){
    p(106,100,30,17,cream);title('notes',121,108,7);
    if(s>=12&&s<15){
     r(110,112,Math.floor(7*(s-12)),1,wood);
     for(let j=0;j<12;j++)r(110+7*(s-12)+j*.5,112-j,2,2,steel);
    }
   }
  }
  for(let j=0;j<17;j++)for(let d of [-1,0,1])r(73+d*j*.65,31+j,3,2,brass);
  c.save();c.translate(...spots.scope);
  const angle=alert&&alert.age<4?Math.atan2(plot.y+31*scale-alert.target[1],plot.x+75*scale-alert.target[0]):.55*Math.sin(t*1.7);
  c.rotate(angle);p(-33,-5,42,10,brass);p(-39,-8,11,16,gold);r(-38,-6,3,12,'#8af0eb');r(-24,-3,3,6,cream);c.restore();
 }
 function signals(c,t){
  const a=watch(t);if(!a)return;
  const [x,y]=point(WORLD.buildings.tower,spots.scope);
  if(a.age<4){
   c.save();c.beginPath();c.moveTo(x,y);c.lineTo(...a.target);c.strokeStyle='#ffcf71ce';c.lineWidth=5;c.stroke();c.restore();
   glow(c,...a.target,105);
  }
  if(a.real&&a.age>=7){
   const f=(a.age-7)/3;
   c.save();c.translate(x+(WORLD.exit[0]-x)*f,y+(WORLD.exit[1]-y)*f-240*Math.sin(f*Math.PI));c.scale(4,4);
   frame(c,-10,-4,19,10,'#34334d');frame(c,4,-9,10,11,ink);rect(c,10,-7,2,2,cream);rect(c,14,-4,5,3,gold);
   for(let j=0;j<13;j++)rect(c,-j,-4+j*Math.sin(t*14),6,6,ink);
   frame(c,-4,5,11,6,cream);rect(c,0,6,3,3,red);c.restore();
  }
 }
 WORLD.buildings.tower={id:'tower',plot,scale,spots,size:[plot.w,plot.h],signals,
  drawInterior:(c,t)=>paint(c,t,true),drawExterior:(c,z,t)=>paint(c,t,false,z),
  labels(label,z,t){const [x,y]=point(this,patrol(t));label(WORLD.chief?.name||'Chief',x,y-89)}};
})();
