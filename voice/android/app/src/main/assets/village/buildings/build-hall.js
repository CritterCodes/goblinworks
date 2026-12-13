// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
(()=>{
 const steam=Array.from({length:25},(_,d)=>'rgba(255,245,216,'+(.8-d*.03)+')');
 const smoke=Array.from({length:50},(_,d)=>'rgba(250,238,212,'+(.8-d*.016)+')');
 function makeWing(machine,index){
 const id=['hall','bench','bush','anvil'][index]||'machine-'+index,plot=WORLD.plots.find(p=>p.id===id),cache=new Map();
 const scale=plot.w/360,green=id==='bush',iron=id==='bench';
 const crew=WORLD.builders.filter(b=>b.machine===machine.name);
 function lamp(c,t,y){
  const state=memory(id,t),color={green:'#64ff84',amber:'#ff922b',dark:'#343141'}[state];
  frame(c,169,y,22,19,ink);frame(c,172,y+2,16,15,color);
  if(state!=='dark'){
   rect(c,176,y+4,5,8,cream);glow(c,180,y+9,state==='amber'?48+9*Math.sin(t*6):19);
  }
 }
 const spots={door:[180,200],bench0:[82,107],bench1:[266,107],bench2:[82,167],bench3:[266,167],stack:[191,177]};
 const benches=[[44,69],[228,69],[44,129],[228,129]].slice(0,machine.slots);
 for(let i=machine.slots;i<4;i++)delete spots["bench"+i];
 const extra=machine.slots-4,cols=Math.max(3,Math.ceil(Math.sqrt(extra)*2));
 const zoom=Math.min(1,330/(cols*106),67/(Math.ceil(extra/cols)*64));
 for(let j=0;j<extra;j++)spots['bench'+(4+j)]=[15+(j%cols+.5)*330/cols,-72+(Math.floor(j/cols)*64+53)*zoom];
 function paint(c){
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a),random=seed(708);
  const oak='#b86739',light='#efaa58',shade='#522935',dark='#40232a';
  r(0,0,360,200,ink);r(4,4,352,192,dark);
  for(let y=45;y<195;y+=10){
   for(let x=8;x<352;){
    let w=Math.min(352-x,32+Math.floor(random()*46));
    r(x,y,w-1,9,['#995033','#a75b36','#95472f','#ad603b'][Math.floor(random()*4)]);
    r(x,y,w-1,1,'#c67b45');
    if(w>10){
     r(x+2,y+2,1,1,shade);r(x+w-4,y+6,1,1,shade);
     r(x+5,y+4,w-10,1,'#81402c');
     if(random()<.4){r(x+8,y+3,6,3,wood);r(x+10,y+4,2,1,dark)}
    }
    x+=w;
   }
  }
  for(let y=4;y<48;y+=6){r(6,y,348,5,wood);r(6,y,348,1,'#a35432')}
  for(let x of [3,55,149,208,297,347]){
   p(x,1,10,52,oak);r(x+2,2,2,48,light);
   for(let y of [6,41]){p(x-1,y,12,6,'#535063');r(x+2,y+2,2,1,steel)}
  }
  for(let x of [3,347])for(let y=52;y<190;y+=23)p(x,y,10,23,wood);
  for(let x of [3,203]){p(x,189,154,9,oak);r(x+1,190,152,2,light)}
  r(157,192,46,8,wood);r(157,194,46,2,light);
  // Inset windows and hanging tools
  for(let x of [20,309]){
   p(x,10,32,30,gold);
   for(let j=0;j<3;j++)r(x+2+j*10,12,8,11,cream);
   for(let j of [10,20])r(x+j,11,2,28,wood);
   r(x,23,32,2,wood);p(x-2,38,36,5,oak);glow(c,x+16,28,29);
  }
  for(let x of [66,219]){
   p(x,12,75,7,oak);p(x,29,75,5,wood);
   for(let j=0;j<6;j++){
    let a=x+5+j*12;
    r(a,14,2,2,cream);
    if(j%3===0){
     p(a-3,16,9,7,light);r(a-2,23,5,17,steel);
     for(let k=0;k<6;k++)r(a+3,23+k*3,2,1,cream);
    }else if(j%3===1){
     p(a-1,19,5,22,light);p(a-4,17,11,7,'#738496');r(a-3,18,9,2,steel);
    }else{
     r(a,20,3,18,steel);r(a-2,18,7,6,steel);r(a,17,3,4,wood);p(a-1,36,5,5,steel);
    }
   }
  }
  p(155,5,50,44,light);p(158,8,44,38,'#203c39');
  r(165,18,31,1,'#a4bd95');r(190,44,6,1,cream);
  // Parts cabinet
  p(15,53,25,57,wood);
  for(let j=0;j<3;j++){
   let y=55+j*18;
   r(17,y,21,16,dark);p(14,y+15,27,4,oak);
   for(let x of [18,29]){
    p(x,y+3,9,12,['#68aea3','#d57647','#ac94ca'][j]);
    r(x+1,y+2,7,2,light);r(x+2,y+5,1,7,cream);r(x+1,y+7,7,4,cream);
    r(x+3,y+8,3,1,wood);
   }
  }
  function parcel(x,y){
   p(x,y,18,12,'#d2813c');r(x+1,y+1,16,3,light);r(x+7,y+1,3,10,cream);r(x+1,y+5,16,2,cream);
   r(x+12,y+2,4,3,'#f9dfa0');
  }
  benches.forEach(([x,y],i)=>{
   r(x-2,y+8,102,23,'#48212c88');
   for(let j=0;j<95;j++)r(x+random()*96,y+24+random()*15,1+Math.floor(random()*2),1,light);
   for(let a of [x+3,x+83]){p(a,y+9,9,21,wood);r(a+2,y+10,2,18,oak)}
   p(x,y,96,23,wood);p(x,y,96,16,'#ce7840');
   for(let j of [1,6,11])r(x+1,y+j,94,1,light);
   for(let j=0;j<19;j++)r(x+3+random()*85,y+random()*14,5,1,oak);
   p(x+60,y+15,33,10,'#62302a');
   parcel(x+41,y-3);
   // Bench vise, file, mallet and brass lamp
   p(x+3,y+7,19,7,'#566479');p(x+4,y+3,6,9,steel);p(x+15,y+3,6,9,steel);
   r(x+9,y+14,6,5,steel);r(x+6,y+18,12,2,ink);
   r(x+29,y+2,3,11,wood);p(x+25,y+1,11,5,steel);
   r(x+63,y+7,13,2,steel);r(x+73,y+6,6,4,wood);
   p(x+81,y+5,12,5,ink);p(x+83,y-7,8,13,gold);
   r(x+85,y-5,4,9,cream);p(x+81,y-10,12,5,wood);r(x+85,y-12,4,2,gold);
   glow(c,x+87,y,24);
  });
  if(iron){
   for(let x of [215,267,307]){
    p(x,98,13,71,'#454353');r(x+2,99,3,69,steel);
    for(let y=101;y<168;y+=13)p(x+5,y,5,5,steel);
   }
   p(224,116,85,55,'#595868');p(231,124,71,39,steel);p(235,128,63,32,ink);
   for(let j=0;j<4;j++)p(249+j*8,98,8,19,'#454353');
  }
  if(green){
   for(let x of [35,212]){
    p(x,129,109,37,'#347269');
    for(let j=0;j<5;j++){
     let a=x+4+j*21;
     p(a,131,18,32,'#93d3bc');p(a,147,18,14,'#b85937');p(a-1,145,20,5,'#ed9351');
     for(let k=0;k<6;k++){
      let y=142-k*4-j%3*3;
      r(a+8,y,2,6,'#305736');p(a+(k%2?8:0),y,10,6,k%2?'#74ae41':'#afe25d');
     }
     p(a+6,118-j%3*3,7,7,j%2?gold:'#fc7667');
    }
   }
  }
  parcel(158,172);parcel(176,172);parcel(165,161);
  // Stove and kettle
  p(326,39,10,28,'#434354');p(322,55,19,6,steel);
  p(317,69,27,26,'#474354');p(320,75,21,14,ink);
  for(let j=0;j<5;j++)r(322+j*3,80+j%3,2,7-j%3,j%2?gold:'#fa5b29');
  glow(c,330,83,22);p(315,66,31,5,steel);
  p(325,55,10,9,wood);p(322,60,16,8,'#65808b');r(319,59,4,4,steel);r(325,61,6,1,cream);
  // Sleeping ginger cat
  p(17,150,24,23,oak);
  for(let j=0;j<19;j++){r(19+j,152+j,2,2,light);r(19+j,170-j,2,2,light)}
  for(let j=0;j<30;j++)r(339-j/3,139+j,3,2,light);
  p(323,168,14,13,gold);r(323,170,14,3,wood);
  for(let j=0;j<6;j++)r(324+j*2,177,1,4,oak);
  for(let j=0;j<23;j++){
   r(346-j,5+j,1,1,steel);r(346-j,5+j*.4,1,1,steel);r(346-j*.4,5+j,1,1,steel);
   if(j<14)r(346-j,19-j,1,1,steel);
  }
 }
 function drawInterior(c,t,bucket){
  const scale=Math.min(3,bucket);
  if(!cache.has(scale)){
   const layer=document.createElement('canvas');layer.width=360*scale;layer.height=200*scale;
   let ctx=layer.getContext('2d');ctx.scale(scale,scale);paint(ctx);cache.set(scale,layer);
  }
  if(extra>0){
   frame(c,8,-77,344,80,wood);
   for(let j=0;j<extra;j++){
    c.save();c.translate(...spots['bench'+(4+j)]);c.scale(zoom,zoom);
    frame(c,-46,-34,92,24,'#ca7439');rect(c,-43,-31,84,3,gold);
    frame(c,25,-39,11,15,gold);frame(c,-32,-32,16,8,steel);
    const worker=crew[j+4];
    if(worker&&!WORLD.sleepers.has(worker.name))goblin(c,0,0,WORLD.builders.indexOf(worker),t,'work',worker);
    c.restore();
   }
  }
  c.drawImage(cache.get(scale),0,0,360,200);
  if(id==='hall'){
   const s=t%18,n=WORLD.nib;
   const follow=n?Math.max(0,Math.min(1,(s-7)/2,(15-s)/2)):0;
   const stretch=s>5&&s<7?Math.sin((s-5)*Math.PI):0;
   const dx=follow?Math.min(310,Math.max(0,(n[0]-plot.x)/(plot.w/360)-49))*follow:0;
   const dy=follow?Math.min(33,Math.max(-100,(n[1]-plot.y)/(plot.w/360)-139))*follow:0;
   c.save();c.translate(16+dx,151+dy);c.scale(1+stretch*.45,1-stretch*.22);
   frame(c,0,-11,26,12,'#ed8536');frame(c,14,-14,12,13,'#ffbd70');
   for(let j=0;j<2;j++){
    rect(c,14+j*9,-17,3,5,ink);rect(c,16+j*5,-8,3,follow?3:1,ink);
    rect(c,3+j*15,-2,6,follow?3+j*Math.sin(t*13):2,cream);
   }
   for(let j=0;j<3;j++)rect(c,2+j*4,-10,2,4,wood);
   for(let j=0;j<10;j++)rect(c,-j*.7,-6-j*follow,3,3,'#ed8536');
   c.restore();
  }
  if(iron){
   for(let j=0;j<14;j++){
    const h=15+Math.round(10*Math.sin(t*7+j*13));
    rect(c,238+j*4,158-h,4,h,'#ff6824');rect(c,238+j*4,158-h/2,4,h/2,gold);
   }
   for(let x=240;x<298;x+=10)rect(c,x,130,3,30,ink);
   glow(c,266,146,52);
  }
  lamp(c,t,181);
  if(memory(id,t)==='dark')rect(c,0,0,360,200,'#15132999');
  for(let j=0;j<5;j++){
   let d=(t*10+j*5)%25;
   rect(c,319+Math.sin(d*.5)*2,57-d,3,3,steam[Math.floor(d)]);
  }
 }
 const facade=cachedFacade(360,200,c=>{
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
  if(extra>0){
   p(8,-77,344,80,wood);
   for(let j=0;j<6;j++)p(4,-77+j*9,352,11,'#a34936');
   for(let x=20;x<330;x+=48)p(x,-20,30,18,gold);
  }
  p(10,27,340,172,wood);
  for(let j=0;j<9;j++)r(12,125+j*8,336,2,'#b2683a');
  for(let x of [20,95,215,290]){
   p(x,144,47,38,gold);r(x+3,147,41,14,cream);r(x+22,145,4,36,wood);r(x,161,47,4,wood);glow(c,x+23,161,37);
  }
  p(154,146,52,54,'#44252b');
  for(let j=0;j<6;j++)r(157+j*8,149,6,49,'#925031');
  p(0,0,360,134,ink);
  let random=seed(102);
  for(let y=4;y<120;y+=10)for(let x=3+(y%20===4?0:6);x<346;x+=16){
   p(x,y,17,14,['#9a3e35','#b35236','#813338','#b96341'][Math.floor(random()*4)]);
   r(x+1,y+10,15,2,'#db7845');
  }
  p(0,0,360,10,'#d17544');p(275,-12,32,62,wood);
  for(let j=0;j<8;j++)r(277+j%2*10,-10+j*7,15,5,'#b9674f');
  p(270,-17,42,12,'#654048');
  if(index){
   for(let x=2;x<360;x+=36){
    p(x,0,36,134,green?'#397169':'#434151');
    for(let y=4;y<130;y+=32){
     p(x+2,y,32,30,green?'#71b9ac':'#626171');
     if(green){
      r(x+5,y+3,4,21,'#bcebd5');
      for(let j=0;j<3;j++)r(x+10+j*6,y+15+Math.sin(x+j)*7,8,9,'#468550');
     }else for(let a of [5,26])p(x+a,y+3,5,5,steel);
    }
   }
   if(iron)for(let x of [257,292]){p(x,-24,28,89,'#454453');p(x-3,-24,34,10,steel)}
  }
  p(118,117,124,24,wood);
 });
 function drawExterior(c,z,t){
  facade(c,z,t);
  lamp(c,t,141);
  if(memory(id,t)==='dark')rect(c,0,0,360,200,'#15132999');
  const r=(...a)=>rect(c,...a);
  for(let j=0;j<5;j++){
   if(WORLD.live&&memory(id,t)==='dark'||WORLD.live&&!WORLD.lit.has(machine.name)||night()&&!WORLD.lit.has(machine.name)||WORLD.replay?.off===id&&!WORLD.replay.restart)break;
   let d=((WORLD.sky.still?0:WORLD.replay?.seconds??t)*13+j*10)%50;r(285+d*.55,-19-d,10+d*.3,9+d*.2,smoke[Math.floor(d)]);
  }

 }
 function labels(label,z){
  const at=(s,x,y,n,bg,color)=>label(s,plot.x+x*scale,plot.y+y*scale,n,bg,color);
  if(z>.31){
   if(!index&&!WORLD.live)
   ['TODAY','req 808','req 809','req 812'].forEach((s,j)=>at(s,180,14+j*9,Math.min(19,z*24),'#203c39',j?cream:gold));
   benches.forEach(([x,y],i)=>at(crew[i]?.name||'open',x+77,y+20,Math.min(18,z*23),'#62302a'));
  }
  if(z>.75)['Pins','Nuts','Cogs'].forEach((s,i)=>at(s,27,64+i*18,12,cream,ink));
 }
 WORLD.buildings[id]={id,plot,scale,machine,size:[plot.w,plot.h],spots,drawInterior,drawExterior,labels};
 }
 globalThis.makeWing=makeWing;WORLD.machines.forEach(makeWing);
})();
