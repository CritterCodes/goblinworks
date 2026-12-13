// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
function makeFestival(project){
 const {name,launch}=project,hall=projectPlot(name);
 const id='festival'+(hall.id==='main'?'':'-'+hall.id);
 const plot=WORLD.plots.find(p=>p.id===id)||allocate('projects',id,name+' festival',1100,800,hall);
 const {gates}=launch,{w,h}=plot;
 const roadOrder=gates.slice().sort((a,b)=>Number(a.piece==='stage')-Number(b.piece==='stage'));
 const tall=h>w,entry=plot.door[1]===plot.y+h?h-54:54;
 const count=roadOrder.filter(g=>g.piece!=='stage').length;
 const stride=tall?(h-397)/Math.max(1,count):w/(count+1);
 const scale=Math.min(tall?stride/49:stride/108,2.45,h/205);
 const cells=roadOrder.map((gate,i)=>{
  const stage=gate.piece==='stage',side=i%2?1:-1;
  const x=tall?(stage?w/2:w*(.5+side*.245)):(i+.5)*stride;
  const y=tall?(stage?h-147:142+i*stride):h*(stage?.44:.47+side*.16);
  return {gate,x,y,stage,rx:stage?x:tall?x-side*104:x,ry:stage?y:tall?y:y-side*h*.13};
 });
 const oak='#b76b40',light='#efb96a',red='#c54041',teal='#327875';
 function stage(c,fireworks){
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
  for(let x of [22,230]){
   p(x,9,8,129,wood);r(x+1,11,2,124,oak);p(x-2,4,12,10,gold);
  }
  for(let j=0;j<208;j++){
   const y=15+Math.sin(j*Math.PI/208)*18;
   r(26+j,y,1,2,ink);
   const d=Math.abs(j%16-8);
   if(d<7)r(26+j,y+2,1,14-d*2,[red,gold,teal][Math.floor(j/16)%3]);
  }
  for(let x of [66,183])p(x,49,9,90,wood);
  for(let x of [73,161])for(let j=0;j<4;j++)p(x+j*6,67,8,52,j%2?red:'#912944');
  p(60,96,138,46,'#513037');
  for(let j=0;j<14;j++){
   const x=62+j*9.6;
   r(x,99,4,39,oak);
   p(x,96,11,39,oak);r(x+2,97,2,36,light);
   for(let y of [99,130])r(x+6,y,2,2,ink);
  }
  p(57,134,144,10,oak);
  for(let j=0;j<3;j++)p(102-j*3,143+j*6,55+j*6,7,light);
  p(57,47,145,23,red);r(59,49,141,2,gold);r(59,66,141,2,gold);
  for(let x of [26,70,187,234]){
   p(x-6,76,13,21,gold);r(x-3,78,7,15,cream);p(x-8,72,17,6,wood);glow(c,x,85,24);
  }
  if(fireworks)for(const [x,y] of [[205,132],[230,132],[216,109]]){
   p(x,y,25,24,wood);p(x+2,y+2,21,20,oak);p(x-1,y,27,5,light);
   for(let j=0;j<8;j++){
    const [u,v]=polar(6,j*Math.PI/4);r(x+11+u,y+12+v,3,3,gold);
   }
   r(x+11,y+12,4,4,red);
  }
  for(let j=0;j<4;j++)p(9+j*3,145+j*5,66,6,j%2?oak:light);
 }
 function piece(c,g,t){
  const p=(...a)=>frame(c,...a),r=(...a)=>rect(c,...a);
  const {piece:k,state,jobs,steps}=g,working=state==='in progress',repair=state==='reopened';
  const ready=state==='done'||repair;
  r(-40,18,77,6,'#37253b44');
  if(k==='stage'){
   const readyToOpen=gates.every(a=>a===g||a.state==='done');
   const finale=readyToOpen&&state==='done';
   c.save();c.scale(.85,.85);c.translate(-130,-83);stage(c,finale);c.restore();
   return;
  }
  if(state==='not yet'){
   p(-4,-16,5,37,oak);
   for(let i=0;i<18;i++)r(i,-16+i*.3,1,13-i*.6,red);
  }else if(state==='open'){
   for(let i=-32;i<=32;i+=4)for(const y of [1,21])r(i,y,3,2,cream);
   for(const x of [-32,32]){
    r(x,1,2,21,cream);
    for(const y of [1,21]){p(x-2,y-13,6,15,oak);r(x-1,y-11,4,3,light)}
   }
  }else{
   if(working){
    for(let x of [-25,20])p(x,-14,6,36,wood);
    for(let j=0;j<4;j++)p(-28+j*8,-13,9,29,oak);
    p(-29,9,58,8,light);
   }else if(k==='clock'){    p(-15,-20,30,42,oak);p(-11,-16,22,21,cream);
    r(-1,-14,2,10,ink);r(0,-6,7,2,ink);p(-4,9,9,13,wood);
    for(let j=0;j<6;j++)r(-3-j*3,-31+j*2,6+j*6,3,teal);
   }else if(k==='carts'){
    for(let x of [-34,1]){
     for(let a of [3,21])p(x+a,13,10,10,steel);
     p(x,-3,33,19,red);r(x+2,1,29,3,gold);p(x+7,-13,18,12,oak);
    }
   }else{
    for(let x of [-25,20])p(x,-15,6,37,wood);
    p(-30,6,61,11,oak);r(-28,7,57,3,light);
    if(k==='terms'||k==='scroll'){
     p(-3,-28,7,50,wood);p(-22,-22,44,30,cream);
     for(let j=0;j<5;j++)r(-16,-17+j*4,27-j*2,2,wood);
     if(k==='scroll')for(let y of [-24,4])p(-25,y,50,6,light);
     p(9,-2,9,9,red);
    }else{
     const color=k==='welcome'?teal:k==='taste'?red:'#634174';
     for(let j=0;j<6;j++)r(-6-j*5,-29+j*3,12+j*10,4,color);
     for(let i=-32;i<32;i+=8)p(i,-12,9,7,i%16?cream:color);
     if(k==='brass'){p(-19,-9,38,15,gold);r(-16,-7,29,3,cream);r(7,-10,3,9,cream)}
     else if(k==='till'){p(-13,-7,26,13,steel);p(-9,-16,18,10,ink);r(-6,-13,12,3,gold)}
     else if(k==='gem')for(let j=-5;j<=5;j++)r(-8+Math.abs(j),j,16-2*Math.abs(j),1,j<0?cream:'#41ced6');
     else if(k==='taste')for(let x of [-15,0,15]){p(x-6,-1,12,7,cream);r(x-4,-2,8,3,red)}
     else {p(-9,-6,18,12,gold);r(-3,-5,6,11,red)}
    }
   }
   if(working){
    for(let x of [-36,31])p(x,-27,5,50,oak);
    for(let y of [-19,12])p(-39,y,78,5,light);
    const fraction=(jobs.done+steps.done)/(jobs.total+steps.total);
    for(let j=0;j<10;j++)p(-30+j*6,-30,6,10,j<Math.floor(10*fraction)?gold:wood);
   }
   if(ready)for(let i=-34;i<=34;i++){
    const y=-31+7*Math.cos(i*.046);
    r(i,y,1,2,wood);
    if(i%10===0){p(i-3,y,7,7,i%20?red:gold);glow(c,i,y+3,12)}
   }
  }
  if(steps.total&&state!=='not yet'){
   p(36,6,5,20,wood);p(28,-5,21,23,oak);r(30,-3,17,19,cream);
   for(let j=0;j<Math.min(3,steps.total);j++){
    const y=-2+j*6;r(37,y+2,8,1,wood);r(31,y,5,5,steel);
    if(j<steps.done){r(31,y,5,5,red);r(32,y+2,2,2,cream);r(34,y+1,1,2,cream)}
   }
  }
 }
 function backdrop(c,z,t){
  c.save();c.scale(.25,.25);
  let lit=0;
  while(lit<cells.length&&cells[lit].gate.state==='done')lit++;
  const start={rx:w/2,ry:entry};
  const route=[start,...cells];
  if(!tall)route.splice(1,0,{rx:stride*.5,ry:entry});

  for(const [radius,color] of [[38,'#825335'],[31,'#daa560']]){
   for(let i=1;i<route.length;i++){
    const a=route[i-1],b=route[i],n=Math.ceil(Math.hypot(b.rx-a.rx,b.ry-a.ry)/6);
    for(let j=0;j<=n;j++){
     const f=j/n,e=(1-Math.cos(Math.PI*f))/2;
     const x=a.rx+(b.rx-a.rx)*(tall?e:f),y=a.ry+(b.ry-a.ry)*(tall?f:e);
     rect(c,x-radius,y-radius,2*radius,2*radius,color);
     if(radius===31&&j%4===0)rect(c,x-17+j*17%30,y,13,6,'#f4c27d');
    }
   }
  }
  cells.forEach(({gate,x,y,rx,ry,stage},i)=>{
   const a=rx+(tall?Math.sign(rx-x)*32:0),b=ry+(tall?0:Math.sign(ry-y)*32);
   if(!stage){
    frame(c,a-5,b-29,11,44,wood);
    frame(c,a-12,b-42,25,27,i<=lit?gold:steel);
    frame(c,a-15,b-49,31,9,wood);
    if(i<=lit){rect(c,a-7,b-39,15,20,cream);glow(c,a,b-30,55)}
   }
   c.save();c.translate(x,y);
   const k=stage?Math.min(tall?2.05:stride/232,h/180):scale;
   c.scale(k,k);piece(c,gate,t);c.restore();
  });
  for(const x of [w*.1,w*.9]){
   frame(c,x-10,entry-47,21,100,wood);
   frame(c,x-16,entry-52,33,17,gold);
   glow(c,x,entry-45,40);
  }
  frame(c,w*.08,entry-33,w*.84,58,red);
  for(const y of [-30,18])rect(c,w*.08+2,entry+y,w*.84-4,5,gold);
  c.restore();
 }
 // Gate artwork changes with progress. Workers and fireworks move independently.
 const progress=[];
 let revision=0;
 const backdropLayer=cachedFacade(w/4,h/4+12,backdrop,()=>{
  gates.forEach((g,i)=>{
   const old=progress[i];
   if(old&&old.state===g.state&&old.jobs===g.jobs.done&&old.steps===g.steps.done)return;
   progress[i]={state:g.state,jobs:g.jobs.done,steps:g.steps.done};revision++;
  });
  return revision;
 });
 function paint(c,t,z){
  backdropLayer(c,z,t);
  c.save();c.scale(.25,.25);
  for(const {gate,x,y,stage} of cells){
   const state=gate.state,repair=state==='reopened',working=state==='in progress';
   if(!stage&&!working&&!repair&&state!=='done')continue;
   const k=stage?Math.min(tall?2.05:stride/232,h/180):scale;
   c.save();c.translate(x,y);c.scale(k,k);
   if(stage){
    const readyToOpen=gates.every(a=>a===gate||a.state==='done'),finale=readyToOpen&&state==='done';
    const r=(...a)=>rect(c,...a);
    if(readyToOpen)goblin(c,0,35,4,t,'wait');
    if(finale)for(let i=0;i<32;i++){
     const f=(t+i%2*.5)%1,[x,y]=polar(f*36,i*Math.PI/16);
     r((i%2?65:-65)+x,y-54,4,4,i%2?gold:cream);
    }
   }else{
    const r=(...a)=>rect(c,...a);
    if(state==='done'){
     c.save();c.translate(-22,22+Math.round(2*Math.sin(t*5)));
     goblin(c,0,0,5,t,'wait',{color:red,session:true});
     r(-4,-16,2,2,ink);r(3,-16,2,2,ink);c.restore();
    }
    if(repair)for(let i=-33;i<=33;i++)r(i,i*.35,1,7,'#ff2433');
    if(working||repair)for(let i=0;i<2;i++){
     c.save();c.translate(i?12:-28,24);c.scale(.73,.73);goblin(c,0,0,0,t+i,'work');c.restore();
    }
   }
   c.restore();
  }
  c.restore();
 }
 function labels(label,z){
  if(w*z<135){
   if(w*z>48)label(name+' road',plot.x+w/2,plot.y+h/2,12,wood);
   return;
  }
  const done=gates.filter(g=>g.state==='done').length,days=launchDays(new Date(),launch.date);
  const title='Road to '+name+' '+launch.name+(launch.sample?' (sample)':'');
  const banner=title+' — '+done+' of '+gates.length+' · '+days+(days===1?' day':' days');
  label(w*z>banner.length*7.4?banner:name+(launch.sample?' sample':' road')+' · '+done+'/'+gates.length,
   plot.x+w/2,plot.y+entry,12,'#942f42');
  if(stride*z<(tall?32:79))return;
  for(const {gate,x,y,stage} of cells){
   const offset=stage?(tall?133:stride*.3):26*scale;
   label(gate.short,plot.x+x,plot.y+y+offset,12,gate.state==='done'?teal:gate.state==='reopened'?red:ink);
  }
 }
 function inspect(a,b){
  const cell=cells.find(({x,y,stage})=>{
   const dx=Math.abs(a-plot.x-x),dy=b-plot.y-y;
   if(stage)return dx<(tall?240:stride/2)&&Math.abs(dy)<(tall?155:stride*.36);
   return dx<(tall?118:stride/2)&&dy>=-34*scale&&dy<=39*scale;
  });
  if(!cell)return false;
  const {n,name,state,jobs,steps}=cell.gate,dlg=document.querySelector('dialog');
  dlg.querySelector('h2').textContent=n+' · '+name;
  dlg.querySelector('p').innerText=project.name+' · '+launch.name+(launch.sample?' (sample)':'')+'\n'+state+
   '\nJobs '+jobs.done+'/'+jobs.total+'\nFounder steps '+steps.done+'/'+steps.total;
  dlg.showModal();emitTap({type:'gate',project:project.name,gate:cell.gate});return true;
 }
 WORLD.buildings[id]={id,plot,launch,cells,inspect,size:[plot.w,plot.h],spots:{door:plot.door.map((a,i)=>(a-[plot.x,plot.y][i])/4)},
  drawExterior:(c,z,t)=>paint(c,t,z),drawInterior:(c,t,scale=1)=>paint(c,t,scale/4),labels};
}
for(const project of WORLD.projects)if(project.launch)makeFestival(project);
function festivalBuilders(c,t,visible=()=>true){
 const s=t%36;
 if(s>29)return;
 const route=[...road('hall','festival'),point(WORLD.buildings.festival,[75,20])];
 const [x,y]=walk(route,Math.min(1,s/14,(29-s)/14));
 if(!visible(x-120,y-165,240,220))return;
 c.save();c.translate(x,y);c.scale(4,4);
 goblin(c,0,0,9,t,'walk',{color:WORLD.builders[9].color,session:true});
 if(s<15){frame(c,-26,-12,52,8,'#c57c48');rect(c,-25,-11,50,2,gold)}
 c.restore();
}
