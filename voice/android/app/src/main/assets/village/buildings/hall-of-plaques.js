// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
(()=>{
 const plot=WORLD.plots.find(p=>p.id==='plaques'),spots={door:[137.5,0],tribute:[217,114]};
 const portraits=[
  ['example-dev (first)','Example','Nov 02 – Nov 15','Laid the first stone','#e57772'],
  ['goblin-plan','Goblinworks','Nov 16 – Nov 30','Laid out the courtyard','#549fc6'],
  ['example-dev','Example','Dec 01 – Dec 13','Built the front page','#c779ba']
 ];
 const slate='#59586a',light='#888699',brass='#e4b668';
 function stone(c){
  frame(c,0,0,275,167,slate);
  for(let j=0;j<11;j++)for(let x=2;x<273;x+=28){
   const a=x+(j%2?14:0);
   if(a<273)frame(c,a,2+j*15,Math.min(28,273-a),15,(j+x)%3?slate:'#65667b');
  }
  frame(c,117,0,41,48,ink);rect(c,120,0,35,46,wood);
  for(let x=123;x<153;x+=6)rect(c,x,1,3,44,'#9c6145');
  rect(c,137,1,2,44,ink);rect(c,132,22,12,3,gold);
 }
 function drawExterior(c){
  stone(c);
  for(let j=0;j<9;j++){
   frame(c,2+j*6,145-j*12,271-j*12,16,'#394359');
   rect(c,4+j*6,146-j*12,267-j*12,3,light);
  }
  frame(c,102,79,71,52,brass);frame(c,106,83,63,44,slate);
  for(let j=-14;j<=14;j++)rect(c,137+j,87+Math.abs(j),1,31-2*Math.abs(j),gold);
  for(let x of [4,245])for(let y of [4,137])frame(c,x,y,26,26,light);
 }
 function drawInterior(c,time){
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
  stone(c);
  p(113,45,49,115,'#723750');p(116,47,43,111,brass);r(118,49,39,107,'#70334c');
  for(let x of [7,95,166,251]){
   p(x,6,16,33,light);p(x+2,9,12,27,'#b9dfe1');
   r(x+7,9,2,26,slate);r(x+3,20,10,2,slate);
   for(let j=0;j<90;j++)r(x-j*.1,36+j,15+Math.floor(j*.25),1,'rgba(255,244,196,'+(.21-j*.0023)+')');
   glow(c,x+8,25,29);
  }
  portraits.forEach(([name,project,dates,line,color],i)=>{
   const x=[58,137,216][i],y=i===1?55:10;
   c.save();if(i===2)c.globalAlpha*=Math.min(1,Math.max(0,(time%cycle-20)/2));
   p(x-24,y,49,43,brass);p(x-21,y+3,43,37,'#342335');
   for(let a of [-22,21])for(let b of [2,38])r(x+a,y+b,3,3,cream);
   goblin(c,x,y+37,i+4,1,'wait',{color,session:true});
   p(x-34,y+44,69,31,brass);r(x-32,y+46,65,1,cream);
   c.fillStyle=ink;c.textAlign='center';
   [name,project,dates,line].forEach((s,j)=>{
    c.font='bold '+(j?5:6)+'px monospace';c.fillText(s,x,y+52+j*7,64);
   });
   c.restore();
  });
  for(let x of [12,95,170,256]){
   p(x,102,8,12,brass);p(x+1,92,6,13,cream);r(x+2,87,4,6,gold);
   r(x+3,85+Math.sin(time*6+x),2,6,cream);glow(c,x+4,91,21);
  }
  for(let x of [28,83])p(x,139,8,17,wood);
  p(24,123,70,16,wood);r(26,125,66,4,'#ca8050');p(21,136,76,10,'#ab6545');
  p(201,149,39,9,wood);p(214,130,12,24,wood);p(195,121,51,22,wood);
  for(let x of [199,220]){
   p(x,118,22,21,cream);
   for(let j=0;j<4;j++)r(x+3,122+j*4,15-j,1,wood);
  }
  for(let j=0;j<16;j++)r(234+j*.6,133-j,j>7?4:1,2,j>7?gold:ink);
 }
 WORLD.buildings.plaques={id:'plaques',plot,size:[plot.w,plot.h],spots,drawExterior:cachedFacade(275,168,drawExterior),drawInterior,labels(){}};
})();
