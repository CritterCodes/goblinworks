// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
(()=>{
 const steam=Array.from({length:27},(_,d)=>'rgba(255,244,212,'+(.7-d*.025)+')');
 const smoke=Array.from({length:42},(_,d)=>'rgba(255,237,205,'+(.82-d*.019)+')');
 const plot=WORLD.plots.find(p=>p.id==='mess');
 const spots={door:[137.5,167.5],aisle:[78,145],counter:[84,83],seat:[138,125]};
 const oak='#b96939',light='#f1ac59',iron='#484457',coal='#382332',sage='#82b84e';
 let layer;
 function bowl(c,x,y){
  frame(c,x-5,y,11,6,'#cc6940');frame(c,x-7,y-2,15,5,cream);
  rect(c,x-5,y-1,11,2,'#e67b22');rect(c,x+1,y-1,3,2,sage);
 }
 function stone(c,x,y,w,h){
  const rand=seed(335);
  rect(c,x,y,w,h,coal);
  for(let j=0;j<h;j+=8)for(let a=0;a<w;){
   let n=Math.min(w-a,a===0&&j%16?10:19);
   rect(c,x+a,y+j,n-1,7,rand()<.5?'#76616a':'#907775');
   rect(c,x+a+1,y+j,n-2,1,'#b99a83');a+=n;
  }
 }
 const facade=cachedFacade(275,168,c=>{
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
  stone(c,5,110,265,56);
  for(let x of [6,92,111,155,183,259])p(x,107,10,60,wood);
  for(let x of [48,193]){
   p(x,120,36,29,gold);r(x+2,122,32,11,cream);
   r(x+16,120,4,29,wood);r(x,132,36,3,wood);p(x-3,147,42,5,oak);
  }
  p(120,115,35,53,ink);
  for(let x=122;x<154;x+=6)r(x,118,5,48,oak);
  for(let y of [135,159])p(121,y,33,4,wood);
  r(146,147,4,4,gold);
  const rand=seed(48);
  p(0,0,275,114,coal);
  for(let y=3;y<103;y+=10)for(let x=2+y%20/2;x<263;x+=15){
   p(x,y,16,13,['#823342','#a84437','#c46137'][Math.floor(rand()*3)]);
   r(x+1,y+10,14,2,'#ee9250');
  }
  p(0,0,275,8,oak);p(0,108,275,8,wood);
  for(let j=0;j<9;j++)stone(c,49-Math.max(0,j-3)*3,50-j*8,27,8);
  p(28,-21,35,10,iron);
  p(88,99,99,26,light);p(90,101,95,22,wood);bowl(c,102,111);
  for(let j=0;j<3;j++)r(98+j*4,104+j%2,1,4,cream);
  c.fillStyle=cream;c.font='bold 13px monospace';c.textAlign='center';c.fillText('Mess Hall',147,117);
  p(14,135,28,32,wood);
  for(let x=16;x<41;x+=6)r(x,136,4,29,oak);
  for(let y of [141,158])p(13,y,30,5,steel);
  p(13,132,30,8,'#539bad');r(18,134,13,2,cream);
  p(60,138,14,10,'#d05636');p(58,135,18,5,oak);
  for(let j=0;j<15;j++)r(57+rand()*18,126+rand()*9,4,5,j%2?sage:'#386840');
  for(let j=0;j<3;j++)for(let k=0;k<4-j;k++){
   let x=219+j*5+k*10,y=156-j*9;
   p(x-10,y,21,10,wood);p(x,y,10,10,light);r(x+3,y+3,4,4,oak);
  }
 });
 function drawExterior(c,z,t){
  facade(c,z,t);
  const r=(...a)=>rect(c,...a);
  for(let j=0;j<7;j++){
   if(night())break;
   let d=((WORLD.sky.still?0:t)*12+j*6)%42;
   r(38+d*.8+Math.sin(d*.3)*3,-23-d,12+d*.42,9+d*.2,smoke[Math.floor(d)]);
  }

 }
 function paint(c){
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a),rand=seed(327);
  r(0,0,275,168,coal);
  for(let y=44;y<162;y+=9)for(let x=5;x<270;){
   const w=Math.min(270-x,26+Math.floor(rand()*34));
   r(x,y,w-1,8,rand()<.5?'#945033':'#a95d39');r(x,y,w-1,1,'#d68647');
   if(w>8){r(x+2,y+2,1,1,ink);r(x+5,y+5,w-8,1,wood)}x+=w;
  }
  stone(c,2,2,272,40);
  for(let x of [1,65,205,266]){
   p(x,1,8,x===1||x===266?166:45,wood);r(x+1,3,2,41,oak);
  }
  p(0,0,275,8,oak);r(1,2,273,1,light);
  for(let x of [2,157])p(x,158,116,9,oak);
  r(118,158,39,10,wood);r(118,162,39,2,light);
  // Cookware and braided pantry strings
  for(let j=0;j<4;j++){
   let x=17+j*13,y=19+j%3*5;
   p(x,6,4,y,steel);p(x-3,y,j%2?9:13,j%2?7:11,j%2?steel:'#c36237');
   r(x-1,y+2,5,2,cream);
  }
  for(let x of [80,92,178,190,201]){
   r(x,6,1,29,light);
   for(let j=0;j<4;j++){
    let a=x+j%2*3-2,y=10+j*7;
    p(a-2,y,6,8,cream);
    if(x>150){p(a-4,y,10,5,'#bc4832');r(a-2,y+1,2,1,cream)}
    else r(a,y+3,1,4,light);
   }
  }
  p(101,8,70,34,light);p(103,10,66,30,'#213c39');r(155,38,8,2,cream);
  p(215,7,49,47,wood);
  for(let y of [11,31]){
   r(217,y,45,16,coal);p(213,y+15,52,5,oak);
   for(let j=0;j<(y===11?4:2);j++){
    let x=218+j*11;
    p(x,y+3,10,13,['#b24237','#65a885','#c38342','#99709e'][j]);
    r(x+1,y+1,8,3,light);r(x+2,y+5,1,7,cream);r(x+3,y+7,6,5,cream);
   }
  }
  for(let y of [39,32]){
   p(241,y,20,8,gold);r(243,y+1,16,2,cream);
   for(let x of [245,252,256])r(x,y+4,2,2,oak);
  }
  stone(c,12,48,46,48);p(15,53,40,39,ink);
 }
 function table(c){
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a),rand=seed(327);
  // Trestles, stretcher and painted stools
  r(101,99,145,23,'#39162477');p(109,113,122,5,wood);
  for(let x of [107,224])for(let j=0;j<16;j++){
   for(let side of [-1,1])p(x+side*j*.55,103+j,7,3,oak);
  }
  for(let [j,x] of [113,148,188,226,105,138,182,222].entries()){
   let y=j<4?77:121+j%2*3;
   for(let a of [-7,3])p(x+a,y,5,11,wood);
   p(x-9,y-5,19,9,[oak,'#448585',light,'#be4637'][j%4]);r(x-7,y-4,14,1,cream);
  }
  p(95,84,150,26,wood);
  for(let y of [85,92,99]){
   r(96,y,148,6,oak);r(96,y,148,1,light);
   for(let j=0;j<14;j++)r(98+rand()*135,y+3,6,1,wood);
  }
  for(let x of [107,150,194,229]){
   bowl(c,x,95);p(x+5,89,7,7,steel);p(x+1,86,8,11,cream);r(x+2,87,6,2,wood);
  }
  for(let x of [122,202]){
   p(x,89,18,10,light);r(x+2,88,14,3,gold);
   for(let j=0;j<3;j++)r(x+3+j*4,90,2,4,cream);
   for(let j=0;j<24;j++)r(x+rand()*20,99+rand()*6,1,1,gold);
  }
  p(165,95,16,4,iron);p(170,85,7,12,cream);r(173,82,1,4,ink);
  for(let j=0;j<27;j++)r(192+rand()*44,136+rand()*13,2,1,light);
  for(let j=0;j<12;j++)r(206+j,143-j*.5,2,2,steel);
  p(215,134,7,5,steel);
 }
 function drawInterior(c,t){
  if(!layer){
   layer=document.createElement('canvas');layer.width=275;layer.height=168;paint(layer.getContext('2d'));
  }
  c.drawImage(layer,0,0);
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
  const cols=Math.ceil(Math.sqrt(WORLD.tables)),rows=Math.ceil(WORLD.tables/cols);
  const scale=Math.min(170/(cols*158),103/(rows*70));
  for(let i=0;i<WORLD.tables;i++){
   const x=94+i%cols*170/cols,y=53+Math.floor(i/cols)*103/rows;
   c.save();c.translate(x,y);c.scale(scale,scale);c.translate(-93,-70);table(c);c.restore();
  }
  let flicker=Math.sin(17*t)+Math.cos(11*t);
  c.save();c.translate(94,53);c.scale(scale,scale);c.translate(-93,-70);
  r(172,77+flicker,3,6,gold);r(173,80,1,3,cream);glow(c,173,82,24+flicker);c.restore();
  for(let j=0;j<10;j++){
   let h=Math.round(9+Math.sin(t*13+j)*5);
   r(18+3*j,90-h,4,h,'#ff5122');r(19+3*j,94-h,2,h-4,gold);
  }
  glow(c,34,84,42+3*flicker);
  p(19,64,32,18,iron);p(22,78,26,6,iron);
  p(14,60,42,9,steel);p(17,61,36,7,'#e87725');r(23,70,3,7,steel);
  for(let j=0;j<9;j++){
   let d=(t*11+j*3)%27,x=20+j*3.6;
   r(x,63+j%3,3,2,j%2?sage:gold);
   if(d<7)p(x,62-d,5,5,gold);
   r(x+Math.sin(d*.4)*3,59-d,3,5,steam[Math.floor(d)]);
  }
  // Mags moves the ladle from the stew to her mouth, then seasons the pot.
  goblin(c,60,77,13,t,'wait');
  p(52,45,17,8,cream);
  for(let j=0;j<3;j++)p(49+j*7,40-j%2*3,10,9,'#fff6db');
  const beat=t%9,taste=Math.max(0,Math.min(1,beat-4,7-beat));
  const x=34+8*Math.sin(t*4)*(1-taste)+21*taste,y=64+2*Math.cos(t*4)-3*taste;
  for(let j=0;j<18;j++)r(x+(50-x)*j/18,y+(53-y)*j/18,2,2,light);
  p(x-3,y-2,8,5,steel);r(x-2,y-1,6,2,gold);p(47,52,6,6,'#a2cd59');
  if(beat>7)for(let j=0;j<6;j++)r(43-j,48+(j*4+t*14)%17,3,2,cream);
  const loop=t%cycle,serve=loop<50?loop-27:loop-75;
  if(serve>=0&&serve<1)bowl(c,66+16*serve,68+6*serve);
  const dart=t%12;
  if(dart<2&&(dart<1.22||dart>1.82)){
   let a=259-88*dart;
   for(let j=0;j<11;j++)r(a+j,141-dart*15+Math.sin(j+t*12),2,1,'#ffad92');
   let b=141-dart*15;
   p(a-10,b-5,13,7,steel);p(a-8,b-8,5,5,'#ffa290');r(a-9,b-3,2,2,ink);r(a-12,b,3,2,'#ffa290');
  }
 }
 function labels(label,z){
  const at=(s,x,y,n,bg,color)=>label(s,plot.x+4*x,plot.y+4*y,n,bg,color);
  at('Mags',58,89,12,ink,cream);
  if(z>.31){
   at('stew · bread',136,19,Math.min(22,z*27),'#213c39',cream);
   at('· moss tea',136,31,Math.min(22,z*27),'#213c39',cream);
  }
 }
 WORLD.buildings.mess={id:'mess',plot,size:[plot.w,plot.h],spots,bowl,drawInterior,drawExterior,labels};
})();
