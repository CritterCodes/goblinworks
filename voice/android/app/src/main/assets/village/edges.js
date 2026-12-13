// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
// Courtyard coordinates. Cache terrain with the lanes, then animate only the inhabitants.
function outskirts(c,R,clear){
 const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a),rand=seed(817);
 const snow=WORLD.season==='winter',white='#efffff',oak='#ad683b',rock='#67637a';
 function at(x,y,draw){c.save();c.translate(x,y);draw();c.restore()}
 for(let layer=0;layer<2;layer++)for(let x=-R;x<R+90;x+=102){
  const h=60+rand()*85;
  for(let j=0;j<h;j+=5){
   const y=-R+150+layer*38-h+j;
   r(x-j,y,2*j+5,6,layer?'#55747a':'#829da2');
   r(x-j,y,j+4,6,j<h*.24?white:layer?'#759395':'#abc4c6');
  }
 }
 for(let y=-R+175;y<R;y+=47)for(let x=-R+24;x<R;x+=50){
  const a=x+rand()*28,b=y+rand()*30;
  if(Math.max(Math.abs(a),Math.abs(b))<770||a>930&&Math.abs(b-202)<90)continue;
  if(Math.hypot(a+R-145,b+780)<151||Math.hypot(a+R-144,b-625)<118||
    b>205&&b<520&&Math.abs(a+R-95-44*Math.sin(b/61))<36)continue;
  const thick=a<-R+245||b<-R+255||b>R-120||a>R-115;
  if(rand()>(thick?.71:.18)+.19*Math.sin(a/117+b/89)+.14*Math.cos(b/51)||!clear(a,b-35,48))continue;
  p(a-5,b-21,11,24,oak);
  for(let k=0;k<3;k++)for(let j=0;j<36;j+=5){
   const w=3+j*.58+k*4;
   r(a-w,b-87+k*20+j,2*w,7,j>=30?'#153e39':snow?(j<15?white:'#87b6b4'):j<15?'#508149':'#245b44');
  }
 }
 // Spring-fed tarn, trapper's shelter and a trail through the western pines.
 at(-R+145,-780,()=>{
  for(let j=-92;j<=92;j+=4){
   const w=Math.round(119*Math.sqrt(1-(j/96)**2)+6*Math.sin(j/12));
   r(-w-7,j,w*2+14,8,snow?white:'#9baf67');
   r(-w,j,w*2,5,'#508aa0');
   r(-w+6,j,w*2-12,5,'#9ddbe6');
  }
  for(let i=0;i<42;i++)r(rand()*155-89,rand()*140-70,rand()*23+4,2,white);
  p(-10,6,25,10,'#295473');r(-6,12,15,2,'#5999ac');
  p(-43,0,21,11,oak);goblin(c,-33,2,4,1,'wait');
  for(let j=0;j<24;j++)r(-23+j,-10-j*.6,2,2,wood);
  r(1,-23,1,34,ink);r(-1,5,5,4,'#ed5131');
 });
 at(-R+144,625,()=>{
  for(let j=0;j<17;j++){
   r(-56-j*3,-62+j*5,6*j+53,6,'#af5838');
   r(-56-j*3,-62+j*5,6*j+1,6,'#edab56');
   r(-56-j,-62+j*5,2*j+2,6,ink);
  }
  for(let j=0;j<12;j++){const [x,y]=polar(21,j*.524);p(x+36,y*.7+29,10,8,rock)}
  p(22,27,34,7,wood);r(30,12,17,19,'#e44c26');r(35,5,7,21,gold);glow(c,38,22,43);
  p(34,-31,44,5,wood);
  for(let x of [35,71])p(x,-31,6,39,oak);
  for(let x of [44,57]){p(x,-26,11,21,'#a48165');r(x+2,-22,4,13,cream)}
  c.translate(-51,64);c.rotate(.23);p(-44,-10,94,23,wood);
  for(let j=-7;j<10;j+=6)r(-42,j,85,3,j===-7&&snow?white:oak);
  p(38,-9,14,21,'#e3ae6f');p(42,-4,6,11,oak);
 });
 for(let j=0;j<29;j++){
  const b=218+j*10,a=-R+95+44*Math.sin(b/61)+j%2*7;
  for(let d of [0,4])r(a+d,b,3,5,snow?'#78999b':'#6a5034');
 }
 // Mine mouth and sleepers on the western slope.
 at(-R+98,-380,()=>{
  for(let i=0;i<64;i++){
   const x=rand()*170-85,y=rand()*72+Math.abs(x)*.58-100;
   p(x,y,18+rand()*23,31,rock);r(x+2,y+1,15,6,snow?white:steel);
  }
  r(-33,-45,66,56,ink);
  for(let x of [-37,27])p(x,-50,11,65,oak);
  p(-44,-55,88,12,wood);p(-28,-40,9,13,gold);glow(c,-24,-33,23);
  for(let j=0;j<13;j++)p(-23,j*10,48,6,wood);
  for(let x of [-15,13])p(x,0,5,132,steel);
 });
 // Terraces, scarecrow and mill.
 at(-570,R-108,()=>{
  for(let j=-2;j<=2;j++){
   const x=j*142;
   p(x-66,-81,132,163,'#804c34');
   for(let k=-72;k<=72;k+=12){
    r(x-61,k,122,7,snow?'#aacace':'#c68939');
    for(let i=-59;i<60;i+=9)r(x+i,k-3,5,7,snow?white:gold);
   }
  }
  p(-145,-23,7,61,wood);p(-165,-14,48,5,oak);p(-152,-16,22,29,'#bc493b');
  p(-150,-33,18,18,gold);p(-151,-41,20,9,wood);p(-156,-35,30,5,oak);
  for(let x of [-146,-139])r(x,-28,3,3,ink);
  for(let j=0;j<10;j++)p(-27-j,-49+j*11,54+2*j,12,cream);
  for(let j=0;j<8;j++)r(-5-j*5,-81+j*5,10+j*10,6,'#a53939');
  p(-10,29,20,32,wood);
 });
 at(R-108,-570,()=>{
  p(-50,-22,100,68,oak);p(21,-74,16,42,rock);
  for(let j=0;j<9;j++){
   p(-31-4*j,-62+j*6,62+j*8,9,'#59404a');
   r(-29-4*j,-61+j*6,58+j*8,3,snow?white:'#77934a');
  }
  p(-13,7,26,39,wood);p(-41,4,19,20,gold);glow(c,-31,14,27);
  for(let x of [-34,-29])r(x,5,2,18,wood);
 });
 at(R-115,R-320,()=>{
  for(let j=0;j<6;j++)for(let i=0;i<7-Math.floor(j*.8);i++){
   const x=j*17-51,y=40-i*16;
   p(x,y,18,17,rock);r(x+1,y+1,16,4,steel);
   if(i===3&&j===2)r(x+4,y,8,17,ink);
   if(i===6-Math.floor(j*.8))r(x,y-3,18,6,snow?white:'#849644');
  }
  for(let i=0;i<23;i++)p(rand()*113-55,60+rand()*31,13,9,rock);
 });
 const y=R-150,x=stream(y*4)/4;
 for(let j=0;j<12;j++)p(x-93+j*8,y,9,30,oak);
 for(let j of [-93,-55,-6])for(let k of [0,24])p(x+j,y+k-7,7,12,wood);
 r(985,183,R-985,41,'#916243');r(985,190,R-985,27,'#c2925c');
 for(let i=0;i<90;i++)r(985+rand()*(R-985),187+rand()*32,5,2,'#ab7348');
}
function edgeLife(c,R,t,visible=()=>true){
 const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
 function at(x,y,draw){if(!visible(x*4-500,y*4-500,1000,1000))return;c.save();c.translate(x,y);draw();c.restore()}
 at(-570,R-140,()=>{
  c.rotate(t*.45);
  for(let j=0;j<4;j++){
   c.rotate(Math.PI/2);p(-3,0,6,74,wood);p(2,22,16,51,cream);
   for(let i=25;i<74;i+=10)r(3,i,14,2,'#bc8451');
  }
  p(-7,-7,15,15,gold);
 });
 at(-R+98,-320+48*Math.sin(t*.55),()=>{
  for(let x of [-16,8])p(x,1,10,10,steel);
  p(-21,-18,43,23,'#57536a');p(-24,-19,49,6,steel);
  for(let x of [-14,-3,8])p(x,-24,12,9,x?steel:gold);
 });
 for(let j=0;j<7;j++)r(R-82+4*j,-650-(t*12+j*8)%56,12+j,10+j,'#ffffff88');
 const y=R-150,x=stream(4*y)/4;
 if(visible(x*4-180,y*4-180,360,360))goblin(c,x-17,y+20,1,t,'wait');
 for(let i=0;i<28;i++)r(x-9+i,y+7-i*.6,2,2,wood);
 r(x+18,y-9,1,21,cream);r(x+16,y+12,5,4,'#ef4932');
 const v=y-65+20*Math.sin(t*.7);
 at(stream(v*4)/4,v,()=>{
  p(-12,-24,25,48,wood);p(-9,-19,19,37,'#cd8543');
  for(let j of [-13,8])p(-11,j,23,6,cream);
  r(-18,-3,37,4,wood);r(-21,-6,7,10,gold);
 });
 const f=t%36;
 if(f<15)at(R-(R-1040)*Math.min(1,f/6,(15-f)/6),203,()=>{
  for(let x of [-24,14]){p(x,2,14,15,ink);r(x+4,6,6,6,gold)}
  p(-32,-18,65,26,'#b96a39');
  for(let j=0;j<8;j++)p(-32+j*8,-32,9,23,j%2?cream:'#bd3946');
  goblin(c,-35,3,4,t,'wait');
 });
 if(visible(-R*4+340,200,300,240))goblin(c,-R+110,96,0,t,'work');p(-R+123,80,24,17,wood);r(-R+124,79,22,5,gold);
 for(let j=0;j<6;j++){
  const deer=j<3,fox=j===3,h=deer?16:6,color=deer?'#bb7741':fox?'#e2682d':'#e3d7be';
  at(deer?(night()?-WORLD.wall/4+28:-R+95)+53*Math.sin((WORLD.sky.still?0:t)*.34+j):R-110+50*Math.cos(t+j),deer?260+j*57:460+j*54-Math.abs(Math.sin(t*5))*8,()=>{
   if(Math.cos(t*(deer?.34:1)+j)<0)c.scale(-1,1);
   for(let a of [-10,6])r(a,-h,4,h+2*Math.sin(t*8+a),ink);
   p(-14,-h-12,27,14,color);r(-16,-h-11,6,7,cream);
   if(fox){r(-28,-21,17,9,color);r(-31,-21,6,9,cream)}
   if(deer)r(6,-34,7,16,color);
   const b=deer?-41:-24;
   p(5,b,16,13,color);r(15,b+3,3,3,ink);
   for(let a of [6,12]){r(a,b-9,4,10,color);if(deer)r(a-3,b-6,6,3,wood)}
  });
 }
}
function crossingBirds(c,t,visible=()=>true){
 const R=WORLD.width/2;
 for(let j=0;j<5;j++){
  const x=t*210%(2*R)-R-Math.abs(j-2)*95,y=-R*.58+j*70+200*Math.sin(t*.4);
  if(!visible(x-65,y-65,130,100))continue;
  c.save();c.translate(x,y);c.scale(3,3);crow(c,0,0,t+j,true);c.restore();
 }
}

// Continue the square terrain in visible, world-anchored patches on wide or tall screens.
function hinterland(c,R,left,top,right,bottom,snow){
 const r=(...a)=>rect(c,...a),tile=800;
 for(let y=Math.floor((top-400)/tile)*tile;y<bottom+400;y+=tile){
  for(let x=Math.floor((left-400)/tile)*tile;x<right+400;x+=tile){
   if(x>=-R&&x+tile<=R&&y>=-R&&y+tile<=R)continue;
   const random=seed(x*137+y*73+135);
   const outside=(a,b,d)=>Math.max(Math.abs(a),Math.abs(b))>R+d&&Math.abs(a-stream(b))>150+d;
   for(let j=0;j<20;j++){
    const a=x+random()*tile,b=y+random()*tile;
    const density=.47+.33*Math.sin(a/647+b/490)+.28*Math.cos(b/321-a/855);
    if(!outside(a,b,115)||random()>density)continue;
    const size=.57+random()*.68;
    c.save();c.translate(a,b);c.scale(size,size);c.translate(-a,-b);
    r(a-17,b-63,34,69,wood);
    for(let k=0;k<3;k++){
     const d=52+k*23;
     r(a-d,b-260+k*71,d*2,86,'#245348');
     r(a-d,b-260+k*71,d*2,48,snow?'#f3ffff':'#629455');
    }
    c.restore();
   }
  }
 }
 for(let y=Math.floor(top/16)*16;y<bottom;y+=16){
  if(y>=-R&&y<R-16)continue;
  const x=stream(y);
  r(x-143,y,286,17,snow?'#efffff':'#c2aa69');
  r(x-115,y,230,17,'#398996');r(x-68,y,136,17,'#326b80');
 }
}
