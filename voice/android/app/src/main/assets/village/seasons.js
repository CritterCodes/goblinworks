// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
function snowfall(c,w,h,t){
 c.save();c.setTransform(1,0,0,1,0,0);
 const rand=seed(915);
 for(let j=0;j<Math.min(160,w*h/6800);j++){
  const size=1+j%3;
  rect(c,(rand()*w+t*13+12*Math.sin(j+t)+w)%w,(rand()*h+t*(19+size*10))%h,size,size,'#ffffffba');
 }
 c.restore();
}
function snowRoof(c,b){
 const r=(...a)=>rect(c,...a),snow='#f4ffff';
 function drift(x,y,w,ice=false){
  for(let j=0;j<w;j+=6){
   const depth=4+Math.round(3*Math.sin(j*.09)**2+2*Math.cos(j*.4));
   r(x+j,y,Math.min(6,w-j),depth+2,'#a4c9dc');
   r(x+j,y-1,Math.min(6,w-j),depth,snow);
   if(ice&&j%30===6){
    r(x+j,y+depth,3,7,'#aaddec');r(x+j,y+depth,1,10+j%7,snow);
   }
  }
 }
 if(b.launch||b.id==='granary')return;
 if(b.id==='tower'){
  drift(0,20,190,true);
  for(let j=0;j<24;j++){
   const [x,y]=polar(15,j*Math.PI/12);
   frame(c,91+x,157+y,11,11,j%2?'#288359':'#145041');
   if(j%4===0)r(94+x,160+y,5,5,'#ff4834');
  }
  for(let x of [84,96])frame(c,x,140,13,10,'#d83636');
  return;
 }
 const [x,y,w,eave]=b.machine?[0,0,360,129]:b.color?[10,0,254,80]:
  b.id.startsWith('bunks')?[12,0,251,40]:({
   rec:[68,3,46,99],mess:[0,0,275,106],dock:[22,0,258,87],
   plaques:[50,49,175,152],founder:[32,8,196,76],goods:[0,0,180,28],scribe:[-4,-4,148,48]
  })[b.id];
 drift(x,y,w);
 const edge={rec:2,plaques:3}[b.id]??x;
 const span=w+2*(x-edge);
 drift(edge,eave,span*.31,true);drift(edge+span*.69,eave,span*.31,true);
}
const smokeColors=Array.from({length:73},(_,d)=>'rgba(248,244,233,'+(.68-d*.009)+')');
function roofSmoke(c,b,t){
 if(!night()&&(b.machine&&!WORLD.replay||b.id==='mess'||b.id==='founder')){
  const [a,v]=b.machine?[290,-19]:b.id==='mess'?[44,-23]:[194,-8];
  for(let j=0;j<12;j++){
   const d=((WORLD.sky.still?0:t)*15+j*6)%72;
   rect(c,a-9+d*.6+4*Math.sin(d*.16),v-d,19+d*.42,14+d*.28,smokeColors[Math.floor(d)]);
  }
 }
}
function winterSquare(c,t){
 const r=(...a)=>rect(c,...a);
 for(let j=0;j<32;j++){
  const x=205+j*37%136,y=333+j*61%134;
  r(x,y,12+j%17,2,'#cbf4ff');
 }
 const x=265+61*Math.cos(t),y=407+38*Math.sin(2*t);
 c.save();c.translate(x,y);c.rotate(.16*Math.sin(t));
 for(let a of [-8,1])r(a,0,10,2,'#506681');
 if(!night())goblin(c,0,0,9,t,'walk',{color:'#cd4460',session:true});c.restore();
 c.save();c.translate(85,97);
 frame(c,-6,-25,13,26,wood);
 for(let j=0;j<3;j++){
  const y=-80+j*20;
  for(let k=0;k<32;k+=4){
   const w=4+k*.7+j*4;
   r(-w,y+k,w*2,6,k<8?'#eefbff':k<24?'#267555':'#164c42');
  }
  for(let a=-2;a<=2;a++){
   const u=a*(8+j*2),v=y+25-Math.abs(a)*3;
   r(u,v,4,4,a%2?gold:'#ff6249');glow(c,u+2,v,10);
  }
 }
 r(-3,-89,7,16,gold);r(-8,-84,17,6,cream);glow(c,0,-81,24);c.restore();
}
