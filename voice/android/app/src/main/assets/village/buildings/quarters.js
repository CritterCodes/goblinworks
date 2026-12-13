// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
(()=>{
 function makeBunks(plot,house){
 const spots={door:[137.5,0],moss:[137,26],chair:[218,161]};
 const oak='#b46b40',light='#e3a461',blue='#39445e';
 const ember={name:'Ember',color:'#f06a36'};
 function residents(){
  const all=[...WORLD.builders,ember,...WORLD.sessions.map((s,i)=>({...s,color:['#af78be','#669eda','#86af66'][i%3]}))];
  if(WORLD.corners&&WORLD.extraResident)all.push({name:'goblinworks-2',color:'#669eda'});
  if(all.length>4)[all[2],all[4]]=[all[4],all[2]];
  return all.slice(house*24,house*24+24);
 }
 function porch(c,t){
  if(WORLD.sky.still)t=0;
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
  p(0,134,275,34,wood);
  for(let x=3;x<270;x+=9)r(x,136,8,29,oak);
  for(let x of [5,95,261]){p(x,126,7,40,wood);p(x-1,124,9,5,light)}
  for(let j=0;j<86;j++){
   let d=Math.sin(j*Math.PI/85),y=129+d*(20+Math.sin(t*2));
   r(10+j,y,1,2,cream);
   if(j>12&&j<73){r(10+j,y+1,1,8,j%6<3?'#54978b':'#94c6a3');r(10+j,y+8,1,2,ink)}
  }
  p(108,141,62,17,blue);c.fillStyle=cream;c.font='bold 8px monospace';c.textAlign='center';c.fillText('NIGHT PORCH',139,152);
  c.save();c.translate(...spots.chair);if(!WORLD.sky.still)c.rotate(.08*Math.sin(3*t));
  for(let x of [-13,-6,3,10])p(x,-35,5,34,wood);
  p(-14,-36,30,6,light);p(-14,-13,30,6,oak);
  for(let j=-18;j<=18;j++)r(j,1-j*j/70,2,3,ink);
  if(!house&&night(t)){
   goblin(c,0,-3,5,t,'work',ember);
   for(let x of [-9,3])p(x,-7,8,5,wood);
   p(12,-21,10,15,gold);r(15,-19,4,10,cream);p(10,-24,14,5,wood);glow(c,17,-14,25);
  }
  c.restore();
 }
 const facade=cachedFacade(275,168,(c,z,t)=>{
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
  p(6,14,263,123,oak);
  for(let y of [42,89]){
   for(let j=0;j<6;j++)r(8,y+7*j,258,2,wood);
   for(let x of [10,64,112,155,204,257])p(x,y,8,45,wood);
   for(let x of [25,77,172,221]){
    p(x,y+6,30,28,night()?bunkLight((y===89?4:0)+[25,77,172,221].indexOf(x))?gold:'#242641':'#9fc7c4');r(x+14,y+7,3,26,wood);r(x,y+18,29,3,wood);
    p(x-2,y+32,34,5,light);
   }
   p(3,y+41,269,7,wood);
  }
  for(let j=0;j<6;j++)for(let x=12-j*2;x<261+j*2;x+=17){
   p(x,j*7,18,11,(x+j)%3?blue:'#525b74');r(x+1,j*7+8,16,2,'#778595');
  }
  p(119,90,37,45,wood);for(let x=122;x<153;x+=6)r(x,93,5,40,oak);
  r(145,113,4,4,gold);
  for(let j=0;j<126;j++)r(13+j,57+12*Math.sin(j*Math.PI/125),1,2,cream);
  for(let j=0;j<6;j++){
   let x=24+j*19,y=58+12*Math.sin((x-13)*Math.PI/125),color=WORLD.builders[j]?.color||gold;
   p(x,y,9,11,color);p(x-3,y+8,15,12,color);r(x+1,y+12,7,4,cream);r(x+3,y-3,2,5,light);
  }
  if(night(t))r(5,0,264,135,'#22174155');
 },()=>night()?1+Math.min(8,Math.max(0,1+Math.floor((WORLD.sky.elapsed-1)/.85))):0);
 function drawExterior(c,z,t){
  facade(c,z,t);porch(c,t);
 }
 function bed(i){return [5+Math.floor(i/8)*90+i%2*43,9+Math.floor(i%8/2)*31]}
 residents().forEach((b,i)=>{const [x,y]=bed(i);spots[b.name]=[x+22,y+18]});
 function drawInterior(c,t){
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
  p(0,0,275,136,wood);
  for(let y=5;y<134;y+=7)r(4,y,267,6,y%2?'#985237':'#874330');
  for(let x of [1,154])p(x,0,120,6,oak);
  p(121,0,33,6,light);
  for(let j=0;j<Math.min(3,WORLD.rooms-house*3);j++){
   p(2+j*90,6,90,128,oak);r(5+j*90,8,84,124,'#82402c');
  }
  const bubbles=[];
  residents().forEach((b,i)=>{
   let [x,y]=bed(i);
   c.save();c.translate(x,y);c.scale(.8,1);c.translate(-x,-y);
   p(x,y,44,24,wood);p(x+2,y+2,40,16,'#e2c397');p(x+3,y+3,12,14,cream);
   const index=b.bench-1;
   const resting=!WORLD.live&&(naps.get(index)===12||[4,7,8].includes(index)&&!wingState(index,t));
   const asleep=b===ember?!night():!WORLD.replay&&(WORLD.sleepers.has(b.name)||resting||night()&&!b.bench);
   if(asleep){
    let h=y+6+Math.sin(t*3);
    p(x+4,h,14,10,'#91c85a');r(x+1,h+1,5,4,'#91c85a');r(x+6,h+4,4,1,ink);r(x+13,h+4,3,1,ink);
    r(x+4,h-2,14,3,b.color);bubbles.push([x+5,y]);
   }
   p(x+16,y+2,26,16,b.color);
   for(let j=0;j<3;j++)for(let k=0;k<2;k++){
    let a=x+20+j*8,d=y+6+k*7;r(a-2,d,5,1,cream);r(a,d-2,1,5,cream);
   }
   for(let a of [x,x+41])p(a,y-1,4,24,oak);
   p(x+3,y+18,38,9,light);
   for(let a of [x+45,x+49]){r(a,y+19,3,6,ink);r(a-1,y+24,4,2,ink);r(a,y+20,3,1,light)}
   p(x+44,y+8,8,9,oak);r(x+47,y+10,2,2,gold);r(x+47,y+3,2,6,cream);
   r(x+47,y+Math.sin(t*9+i),2,3,gold);c.restore();
  });
  if(night(t))r(1,1,273,133,'#19184166');
  p(64,-12,34,18,night(t)?blue:'#96cdd4');
  if(night(t)){
   r(71,-9,8,8,cream);r(74,-10,6,7,blue);
   for(let j=0;j<40;j++)r(65+j*.6,6+j,32+j,1,'#b0dfff33');
   for(let i=0;i<residents().length;i++){let [x,y]=bed(i);glow(c,x+48,y,12)}
  }
  r(80,-11,2,16,wood);r(65,-4,32,2,wood);
  porch(c,t);
  p(175,144,24,17,oak);p(173,140,28,11,steel);p(175,141,24,7,'#4787a3');r(178,143,10,1,cream);
  for(let [x,y] of bubbles){
   let d=t*5%8;p(x-3,y-10-d,20,12,cream);r(x,y+2-d,3,3,cream);
   c.fillStyle=ink;c.font='bold 8px monospace';c.textAlign='center';c.fillText('Zzz',x+7,y-1-d);
  }
 }
 function labels(label,z,t){
  residents().forEach((b,i)=>{
   let [x,y]=bed(i);
   if(z>.32||b.name==='Moss'||b===ember)label(b.name,plot.x+4*(x+22),plot.y+4*(y+22),Math.min(17,z*21),light,ink);
  });
  if(!house&&night(t))label('Ember',plot.x+872,plot.y+664);
 }
 WORLD.buildings[plot.id]={id:plot.id,plot,size:[plot.w,plot.h],spots,drawExterior,drawInterior,labels};
 }
 globalThis.makeBunks=makeBunks;makeBunks(WORLD.plots.find(p=>p.id==='bunks'),0);
})();
