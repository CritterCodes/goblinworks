// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
(()=>{

 const oak='#b66d39',honey='#edac56',slate='#616070';
 function paint(c){
  const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a),rand=seed(428);
  const side=WORLD.width/8,winter=WORLD.season==='winter';
  const spring=WORLD.season==='spring',autumn=WORLD.season==='autumn';
  function patch(x,y,w,h,color){
   for(let i=-h;i<h;i+=3){
    const a=w*Math.sqrt(1-(i/h)**2)+2*rand();
    r(x-a,y+i,2*a,4,color);
   }
  }
  // Layered turf on the rise and trampled ground at its foot.
  patch(-7,-51,111,102,'#394e32');patch(-7,-61,108,101,'#91a64d');
  patch(-7,-62,101,97,'#748e42');
  patch(-41,80,164,75,'#b8824d');patch(96,83,76,54,'#b8824d');
  for(let j=0;j<350;j++)r(rand()*260-150,rand()*92+36,4,2,j%2?'#ce9b5b':'#996237');
  for(let y=-side;y<side;y+=3){
   const x=stream(y*4)/4,w=bank(y*4)/4;
   for(const [d,color] of [[10,'#87994b'],[5,'#c2aa69'],[0,'#79c6b1'],[-5,'#398996'],[-13,'#326b80']])
    r(x-w-d,y,2*(w+d),4,color);
   if(winter){
    for(const edge of [x-w-10,x+w])r(edge,y,11,4,'#f3ffff');
    if(w>30)r(x-w+2,y,w*2-4,4,'#8ccadd');
   }
   r(x+(rand()-.5)*w,y,3+rand()*11,1,'#87ccc3');
   if(rand()<.25)for(let i=-1;i<=1;i++)r(x+w+3+i*3,y-6,2,6+rand()*6,'#426732');
  }
  const nodes=[...new Set(WORLD.paths.flat())].map(([x,y])=>[x/4,y/4]);
  const clear=(x,y,d)=>Math.abs(x-stream(y*4)/4)>bank(y*4)/4+d&&
   !WORLD.plots.some(q=>nearPlot(q,x*4,y*4,d*4))&&
   !nodes.some(([u,v])=>Math.abs(x-u)<d+19&&Math.abs(y-v)<d+19);
  function tree(x,y,apple){
   patch(x,y,26,10,'#354e32');p(x-5,y-29,11,30,oak);
   for(const [u,v] of [[-13,-29],[12,-30],[0,-46]]){
    for(const [dy,w,color] of [[4,21,'#213f33'],[0,20,'#356436'],[-5,17,winter?'#abced2':apple?(autumn?'#c65c32':'#8ba43d'):'#518435'],[-11,10,winter?'#f5ffff':apple&&spring?'#ffc2ca':apple&&autumn?'#ffad3a':'#9caf43']])
     patch(x+u,y+v+dy,w,w*.75,color);
    if(apple&&!winter){p(x+u,y+v,6,6,spring?'#ffb3bd':'#ee5030');r(x+u+1,y+v+1,2,2,cream)}
   }
  }
  // Keep grove positions stable when a neighbouring plot is cleared.
  outskirts(c,side,clear);
  const grove=seed(918);
  for(let j=0;j<65;j++){
   const a=grove()*1980-990,b=grove()*1990-995;
   if(Math.hypot(a,b)<340)continue;
   for(let i=0;i<18;i++){
    const x=a+grove()*176-88,y=b+grove()*162-81;
    if(!clear(x,y-25,42))continue;
    if(i%9)tree(x,y,false);
    else{p(x,y,18,13,wood);p(x-2,y-4,22,9,honey);r(x+4,y-1,10,2,oak)}
   }
  }
  for(let i=0;i<12;i++){
   const x=-855+i%3*62,y=330+Math.floor(i/3)*67;
   if(clear(x,y-22,36))tree(x,y,true);
  }
  for(let j=0;j<3;j++){
   const x=-625+j*92,y=-996;
   if(!clear(x+42,y+70,76))continue;
   p(x,y,85,140,'#875332');
   for(let i=0;i<28;i++){
    const u=x+10+i%4*20,v=y+12+Math.floor(i/4)*19;
    r(u-8,v-6,18,14,'#633e2c');r(u-6,v-4,13,9,'#619236');
    r(u-4,v-7,6,8,'#acc757');r(u,v,6,5,j?'#ef933a':'#d86131');
   }
  }
  // Broken runs of hedge, timber and dry stone along the village boundary.
  for(let i=0;i<660;i++){
   const a=i*.00952,d=905+58*Math.sin(5*a)+34*Math.sin(13*a);
   const x=d*Math.sign(Math.cos(a))*Math.abs(Math.cos(a))**.61;
   const y=d*.88*Math.sign(Math.sin(a))*Math.abs(Math.sin(a))**.61;
   if(!clear(x,y,24)||i%71<6||Math.abs(y-202)<50&&x>600)continue;
   if(i%132<56){p(x,y,24,16,'#376232');r(x+2,y-4,19,9,'#819b3c')}
   else if(i%132<90){p(x,y,21,12,slate);r(x+2,y+1,17,3,steel)}
   else{p(x,y-10,13,28,wood);r(x+2,y-9,9,5,honey)}
   r(x+4,y+23,4,5,i%2?cream:'#ee7956');
  }
  const drawn=new Set();
  for(const route of WORLD.paths){
   const path=route.slice(Math.max(0,route.findIndex(a=>!drawn.has(a))-1));
   path.forEach(a=>drawn.add(a));
   for(const [width,color] of winter?[[44,'#eefafa'],[32,'#916549'],[23,'#61433b']]:[[33,'#936541'],[29,'#b8824d'],[20,'#c99659']]){
    c.beginPath();for(const [x,y] of path)c.lineTo(x/4,y/4);
    c.lineJoin=c.lineCap='round';c.lineWidth=width;c.strokeStyle=color;c.stroke();
   }
   for(const [x,y] of path)for(let j=0;j<6;j++)
    r(x/4+rand()*36-18,y/4+rand()*36-18,2+rand()*4,2,winter?'#926949':j%2?'#d4a262':'#a57448');
  }
  for(const [x,y] of [[276,-344],[293,94]]){
   p(x-55,y-22,110,46,wood);
   for(let i=-52;i<52;i+=8){r(x+i,y-20,7,41,i%3?oak:honey);r(x+i,y-18,2,36,honey)}
   for(const v of [-23,17]){
    p(x-56,y+v,112,6,honey);
    for(const u of [-54,-4,46]){p(x+u,y+v-8,10,16,wood);r(x+u+1,y+v-7,8,4,cream)}
   }
  }
  c.save();c.translate(WORLD.exit[0]/4-117.5-1470,WORLD.exit[1]/4-540);
  for(let y of [465,597]){
   p(1424,y,55,34,slate);p(1420,y-7,63,17,wood);r(1423,y-5,57,4,honey);
   for(let j=0;j<5;j++)p(1424+j*11,y+12,12,10,steel);
  }
  p(1412,420,5,81,oak);
  for(let j=0;j<48;j++)r(1417+j,424,1,27+Math.floor(j/6)%2*4,'#bd3934');
  for(let j=-9;j<=9;j++)r(1440+j,430+Math.abs(j),1,18-2*Math.abs(j)+1,gold);
  c.restore();c.save();c.translate(-660,-490);
  // Crooked oak, roots and layered leaf clusters
  for(let j=0;j<65;j++){
   let x=796+Math.sin(j*.11)*4;
   r(x,510-j,16,2,ink);r(x+2,510-j,12,2,wood);r(x+4,510-j,3,2,oak);
   if(j<26){r(799-j,504+j*.42,9,4,wood);r(807+j,503+j*.5,8,4,wood)}
  }
  p(763,449,52,6,wood);
  for(let j=0;j<44;j++){
   let x=768+rand()*51,y=406+rand()*31;
   r(x-6,y+3,26,16,'#234635');r(x-4,y,22,15,'#427039');r(x,y-3,15,10,'#7c9d36');
   r(x+2,y-3,6,3,'#bbbc49');
  }
  for(let j=0;j<55;j++)r(761+rand()*72,508+rand()*27,3,2,j%2?gold:'#b5522b');
  c.restore();c.save();c.translate(-830,-490);
  // Well
  p(666,478,54,30,slate);
  for(let j=0;j<3;j++)for(let k=0;k<4;k++){
   let x=666+k*13+j%2*3,y=481+j*9;p(x,y,14,10,slate);r(x+1,y+1,12,2,steel);
  }
  p(664,473,58,13,steel);p(671,475,44,8,'#224455');r(679,479,16,1,steel);
  for(let x of [667,713])p(x,439,6,41,oak);
  p(660,445,67,6,wood);p(685,442,17,12,honey);
  for(let x=687;x<701;x+=3)r(x,443,1,10,wood);
  r(693,453,2,25,cream);p(706,493,13,16,steel);p(704,498,17,13,oak);r(705,501,15,2,steel);
  for(let j=0;j<5;j++)p(669-j*3,422+j*4,48+j*6,6,j%2?'#a44432':'#da6f37');
  for(let x of [648,693])p(x,557,6,36,wood);
  p(644,540,60,36,oak);p(640,536,68,7,wood);
  for(let j=0;j<5;j++){
   let x=648+j*10,y=545+j%3*5;p(x,y,12,16,cream);r(x+4,y,3,3,'#ce352a');
   for(let k=0;k<3;k++)r(x+2,y+5+k*3,6-k,1,wood);
  }
  for(let [x,y] of [[845,598],[911,543],[731,361]]){
   p(x,y,24,24,oak);
   for(let j=1;j<21;j++){r(x+j,y+j,3,2,honey);r(x+j,y+22-j,3,2,honey)}
   p(x+21,y+5,18,24,wood);
   for(let k=0;k<4;k++)r(x+23+k*4,y+6,2,21,oak);
   for(let k of [8,22])p(x+20,y+k,20,4,steel);
  }
  c.restore();
 }
 let layer,cachedPaths,cachedSeason;
 function terrain(c){
  c.save();c.scale(4,4);
  const side=WORLD.width/4;
  if(side<=6144){
   if(cachedPaths!==WORLD.paths||cachedSeason!==WORLD.season){
    cachedSeason=WORLD.season;
    cachedPaths=WORLD.paths;
    layer=document.createElement('canvas');layer.width=layer.height=side;
    const ctx=layer.getContext('2d');ctx.translate(side/2,side/2);paint(ctx);
   }
   c.drawImage(layer,-side/2,-side/2);
  }else paint(c);
  c.restore();
 }
 function drawExterior(c,z,t,visible,people){
  c.save();c.scale(4,4);
  edgeLife(c,WORLD.width/8,t,visible);
  if(WORLD.season==='winter'&&visible(0,-200,1500,2200))winterSquare(c,t);
  const dusk=WORLD.sky.dark;

  c.save();c.translate(-660,-490);
  for(let x of [766,779])for(let j=0;j<41;j++)rect(c,x+j*.1*Math.sin(t*2),455+j,1,1,cream);
  frame(c,763+4*Math.sin(t*2),495,21,4,oak);
  c.restore();
  for(const q of WORLD.plots){
   const [u,v]=q.path[Math.max(0,q.path.length-6)],x=u/4+21,y=v/4;
   const age=previous-q.born;
   if(age>=0&&age<1.6&&visible(q.x-800,q.y-800,q.w+1600,q.h+1600))for(let j=0;j<24;j++){
    const [dx,dy]=polar(35+age*82,j*2.4),size=23-13*age;
    rect(c,(q.x+q.w/2)/4+dx,q.y/4+dy-age*25,size,size,j%2?cream:steel);
   }
   if(!visible(x*4-160,y*4-320,320,480))continue;
   frame(c,x,y-37,5,39,wood);frame(c,x-4,y-44,13,17,gold);
   rect(c,x-1,y-42,7,12,cream);frame(c,x-6,y-47,17,5,oak);
   if(dusk>.2){c.globalAlpha=dusk;glow(c,x+2,y-35,39);c.globalAlpha=1}
  }
  for(let [i,[a,b]] of [[-28,-111],[22,-90],[53,97],[-70,109],[138,70]].entries()){
   if(!visible(a*4-300,b*4-300,600,600))continue;
   if(night()){
    if(i>2)continue;
    const y=b+(WORLD.sky.still?0:5*Math.sin(t+i));
    frame(c,a-10,y-15,21,23,'#875442');
    for(const k of [-7,2]){
     frame(c,a+k,y-10,7,8,gold);rect(c,a+k+3,y-8,2,4,ink);
     rect(c,a+k,y-18,5,4,wood);
    }
    rect(c,a-1,y-2,3,4,gold);continue;
   }
   let x=a+12*Math.sin(t+i),y=b+7*Math.cos(t*.8+i),f=0;
   for(let [u,v] of people)f=Math.max(f,1-Math.hypot(x-u/4,y-v/4)/55);
   y+=(i%2?1:-1)*f*32;x+=f*10;
   if(!i&&WORLD.sky.phase==='dawn'){
    frame(c,x-5,y-39,19,22,cream);rect(c,x+2,y-36,4,11,ink);rect(c,x+2,y-23,4,3,ink);
    rect(c,x+3,y-18,4,4,cream);
   }
   for(let k of [-2,2])rect(c,x+k,y,1,4+Math.round(Math.sin(t*14+k)),gold);
   frame(c,x-6,y-6,13,9,cream);frame(c,x+3,y-11,7,8,cream);
   rect(c,x+4,y-13,4,3,'#de3727');rect(c,x+7,y-9,1,2,ink);rect(c,x+10,y-7,3,2,gold);
   rect(c,x-8,y-8,4,5,wood);
  }
  c.restore();
 }
 WORLD.buildings.courtyard={id:'courtyard',plot:{x:-990,y:-990,w:1980,h:1980},size:[1980,1980],spots:{},terrain,drawExterior,drawInterior(){}};
})();
