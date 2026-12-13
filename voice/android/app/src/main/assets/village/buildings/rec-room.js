// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
(()=>{
 const plot=WORLD.plots.find(p=>p.id==='rec'),spots={door:[87.5,0],darts:[60,79]};
 const oak='#bc7041',light='#eca95d',red='#d34740',felt='#256055';
 function target(c,x,y){
  for(let [d,color] of [[16,ink],[14,cream],[11,red],[8,ink],[5,cream],[2,red]])
   for(let j=-d;j<=d;j++){
    let w=Math.round(Math.sqrt(d*d-j*j));rect(c,x-w,y+j,2*w+1,1,color);
   }
 }
 function notes(c,x,y,t){
  if(t%20>=15)return;
  for(let j=0;j<3;j++){
   let d=(t*9+j*12)%36,a=x+Math.sin(d*.3)*5,b=y-d;
   frame(c,a,b,6,5,gold);rect(c,a+4,b-7,2,9,cream);rect(c,a+5,b-7,4,2,cream);
  }
 }
 const facade=cachedFacade(182,168,c=>{
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
  for(let j=0;j<10;j++){
   let a=8+Math.max(0,j-5)**2*2;
   p(a,99+j*7,182-2*a,9,wood);r(a+2,100+j*7,178-2*a,2,oak);
  }
  for(let x of [35,120]){
   p(x,113,26,26,gold);r(x+2,115,22,10,cream);r(x+11,114,3,24,wood);r(x,125,25,3,wood);
  }
  for(let j=0;j<14;j++){
   let a=Math.max(1,68-j*7);
   p(a,3+j*7,182-2*a,12,j%2?'#46796a':'#35635e');
   for(let x=a+2;x<176-a;x+=8)r(x,9+j*7,5,3,'#83a76d');
  }
  p(71,119,33,49,ink);
  for(let x=73;x<102;x+=6)r(x,121,5,45,oak);
  r(96,145,4,4,gold);target(c,87,103);
  p(106,120,11,17,gold);p(104,117,15,5,wood);r(109,123,5,10,cream);glow(c,111,128,26);

 });
 function drawExterior(c,z,t){
  facade(c,z,t);
  notes(c,150,55,t);
 }
 function fiddle(c,x,y){
  frame(c,x-2,y-16,5,18,oak);frame(c,x-5,y-7,11,8,light);
  frame(c,x-6,y,13,9,oak);rect(c,x,y-13,1,19,cream);rect(c,x-3,y+3,7,1,wood);
 }
 // Each new round the four regulars trade seats.
 function player(i,t){return 9+(i-6+Math.floor(t/20))%4}
 function drawInterior(c,t){
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
  p(0,0,182,167,wood);
  for(let y=3;y<162;y+=8){
   r(4,y,174,7,y<44?'#633039':y%16===3?'#995232':'#aa6039');
   for(let x=10+y%16*2;x<176;x+=42)r(x,y,1,7,wood);
  }
  for(let x of [1,106])p(x,0,75,6,oak);
  p(77,0,29,6,light);
  p(40,70,109,82,'#8e3241');p(44,74,101,74,light);p(46,76,97,70,'#ac4241');
  for(let x=48;x<144;x+=6)for(let y of [67,152])r(x,y,2,4,cream);
  target(c,24,26);p(44,12,25,27,'#243e39');
  for(let j=0;j<8;j++)r(48+j%4*4,16+Math.floor(j/4)*10,1,7,cream);
  for(let j=0;j<15;j++)r(47+j,23-j*.4,1,1,cream);
  function dart(x,y,color){r(x,y,11,2,steel);p(x+8,y-2,6,6,color)}
  dart(18,21,gold);dart(27,32,red);
  let s=t%cycle-54;
  if(s>=0&&s<12){
   let f=Math.min(1,s%3/.7);
   dart(47-23*f,60-34*f-11*Math.sin(f*Math.PI),'#63baf2');
  }
  // Games and the unfinished cart
  p(103,24,33,21,ink);
  for(let j=0;j<3;j++){p(105,25+j*6,29,6,[felt,red,gold][j]);r(111,27+j*6,12,1,cream)}
  p(105,15,22,7,oak);r(106,10,3,8,light);r(125,17,10,2,light);
  p(109,19,7,7,ink);r(111,21,3,3,gold);
  r(96,12,5,3,gold);fiddle(c,98,30);
  // Hearth and dog
  p(139,9,39,39,'#82646a');p(145,21,27,25,ink);p(137,7,43,7,oak);
  for(let j=0;j<7;j++){
   let h=Math.round(10+5*Math.sin(11*t+j));r(148+j*3,43-h,3,h,red);r(148+j*3,48-h,2,h-5,gold);
  }
  glow(c,158,39,31);
  p(149,53+Math.sin(t*2),25,11,light);p(142,51,14,13,light);p(151,50,6,10,wood);
  r(144,56,4,1,ink);r(140,59,5,3,ink);r(158,61,12,3,cream);
  const wag=!night()&&(t%20<3||!WORLD.live&&t%cycle>=53&&t%cycle<57);
  for(let j=0;j<9;j++)r(171+j,56-j*(wag?.7+.6*Math.sin(t*18):.2),3,3,light);
  // Bookcase and sofa
  p(5,83,25,46,wood);
  for(let y of [86,99,112])for(let j=0;j<5;j++){
   let x=7+j*4;p(x,y+j%3,5,12-j%3,[felt,red,gold,steel,oak][j]);r(x+1,y+8,3,1,cream);
  }
  for(let j=0;j<3;j++)p(34+j*18,117+j%2*3,20,30,'#528782');
  p(32,136,60,15,felt);
  for(let x of [29,83])p(x,127,12,24,'#669e92');
  p(67,122,14,14,light);r(70,125,7,7,red);
  for(let j=0;j<3;j++)r(69+j*4,124,1,3,cream);
  if(!night())goblin(c,53,139,player(7,t),t,'wait');
  for(let x of [42,53]){p(x,127,12,10,cream);r(x+2,130,7,1,wood)}
  if(!night()&&t%20<15){
   goblin(c,105,81,player(8,t),t,'wait');fiddle(c,110,71);
   for(let j=0;j<17;j++)r(100+j+Math.sin(t*9)*4,77-j,2,1,cream);
   notes(c,123,67,t);
  }
  // Darts, the shelf game, cards and a board by the sofa.
  const boards=WORLD.corners-3;
  const cols=Math.ceil(Math.sqrt(boards));
  for(let i=0;i<boards;i++){
   c.save();c.translate(76+i%cols*40/cols,96+Math.floor(i/cols)*24/cols);c.scale(1/cols,1/cols);
   p(0,0,38,22,wood);
   for(let j=0;j<24;j++)r(3+j%6*5,3+Math.floor(j/6)*4,5,4,(j+Math.floor(j/6))%2?cream:felt);
   p(9,4,5,5,red);p(24,12,5,5,gold);c.restore();
  }
  const win=!night()&&t%8>6;
  if(!night()){
   goblin(c,148,106,player(6,t),t,'wait');goblin(c,148,155,player(9,t),t,'wait');
  }
  if(win)for(let x of [134,157])p(x,80+Math.sin(t*14)*3,6,6,'#96cf54');
  p(119,102,58,29,oak);p(122,104,52,23,felt);
  for(let j=0;j<5;j++){
   let x=125+j*7,y=107+j%3*4;p(x,y,7,10,cream);r(x+2,y+3,3,3,j%2?ink:red);
  }
  for(let j=0;j<6;j++){
   let x=159+j%2*5,y=(win?112:122)-Math.floor(j/2)*3;p(x,y,6,5,gold);r(x+2,y+2,2,1,ink);
  }
 }
 function labels(label,z,t){
  if(!night()&&z>.34)for(let [i,x,y] of [[7,53,144],[6,149,72],[9,148,160],[8,104,87]])
   if(i!==8||t%20<15)label(i===6&&t%8>6?'I win!':WORLD.builders[player(i,t)]?.name||'Guest',plot.x+x*4,plot.y+y*4);
 }
 WORLD.buildings.rec={id:'rec',plot,size:[plot.w,plot.h],spots,drawExterior,drawInterior,labels};
})();
