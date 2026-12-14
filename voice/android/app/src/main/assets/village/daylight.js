// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
// Solar cues use the viewer's local civil time. Previews leave the lunar calendar alone.
function timeOfDay(now=new Date(),preview=''){
 const [h,m]=localClock.format(now).split(':').map(Number);
 const hour=({dawn:6.5,day:12,dusk:17.5,night:23})[preview]??h+m/60+now.getSeconds()/3600;
 const smooth=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x)};
 const dawn=smooth(1-Math.abs(hour-6.5)/1.5),dusk=smooth(1-Math.abs(hour-17.5)/1.5);
 const dark=smooth((Math.abs(hour-12.25)-5)/1.5);
 const phase=hour<5||hour>=18?'night':hour<8?'dawn':hour<16?'day':'dusk';
 const lunations=(now-Date.UTC(2000,0,6,18,14))/(29.53058885*86400000);
 return {phase,dark,dawn,dusk,night:hour<6.5||hour>=18,moon:lunations-Math.floor(lunations)};
}
function night(date){
 return date instanceof Date?timeOfDay(date).night:(WORLD.sky??timeOfDay()).night;
}
function updateSky(now,preview,ms,reduced){
 const old=WORLD.sky,second=Math.floor(now.getTime()/1000);
 const sky=old&&old.second===second&&old.preview===preview?old:timeOfDay(now,preview);
 sky.second=second;sky.preview=preview;
 sky.start=old&&old.phase===sky.phase&&old.night===sky.night?old.start:ms;
 sky.elapsed=reduced?20:Math.max(0,ms-sky.start)/1000;
 sky.still=reduced;
 WORLD.sky=sky;
}
function bunkLight(i){
 return night()&&WORLD.sky.elapsed<1+i*.85;
}
function shiftCrew(crew){
 const sky=WORLD.sky;
 WORLD.sleepers=new Set();
 if(WORLD.replay||WORLD.live)return crew;
 const morning=sky.phase==='dawn'&&!sky.night&&sky.elapsed<12;
 if(!sky.night&&!morning)return crew;
 // A parcel at a staffed bench represents an active build.
 const working=new Set(crew.filter(a=>a.action==='work'&&WORLD.builders[a.i].parcel).map(a=>a.i));
 WORLD.builders.forEach((b,i)=>{
  if(!working.has(i)&&(sky.night||sky.elapsed<i*.25))WORLD.sleepers.add(b.name);
 });
 return crew.flatMap(a=>{
  const i=a.i;
  if(working.has(i))return [a];
  if(WORLD.sleepers.has(WORLD.builders[i].name))return [];
  const f=(sky.elapsed-i*.25)/7;
  if(f>=1)return [a];
  const id=i<4?'hall':i<7?'bench':i<9?'bush':'anvil';
  const bunk=WORLD.buildings.bunks;
  return [{i,action:'walk',pos:walk([point(bunk,bunk.spots[WORLD.builders[i].name]),...road('bunks',id),a.pos],f)}];
 });
}
function shadows(c,visible){
 const {dawn,dusk}=WORLD.sky,dx=510*(dawn-dusk);
 if(Math.abs(dx)<1)return;
 c.save();c.fillStyle='#26193e';c.globalAlpha=.27*(dawn+dusk);
 for(const {x,y,w,h,id} of WORLD.plots){
  const b=WORLD.buildings[id];
  if(!b||b.opens>previous||b.launch||!visible(x+Math.min(dx,0),y,w+Math.abs(dx),h+190))continue;
  c.beginPath();c.moveTo(x,y+h);c.lineTo(x+dx,y+h+190);
  c.lineTo(x+w+dx,y+h+190);c.lineTo(x+w,y+h);c.fill();
 }
 c.restore();
}
function lightMap(c,w,h,z,t,fade,visible){
 const {dark,dawn,dusk,moon,still}=WORLD.sky;
 if(still)t=0;
 c.save();c.setTransform(1,0,0,1,0,0);
 for(const [amount,color] of [[dark,WORLD.season==='winter'?'#123577':'#080f40'],[dawn*.38,'#ffae80'],[dusk*.48,'#ea5822']]){
  c.globalAlpha=amount*.64;rect(c,0,0,w,h,color);
 }
 if(dark){
  c.globalAlpha=dark;
  const rand=seed(723);
  for(let i=0;i<w/12;i++){
   const x=rand()*w,y=48+rand()*h*.22;
   rect(c,x,y,i%4?1:3,2,'#eaf6ff');
  }
  const angle=moon*Math.PI*2;
  for(let y=-9;y<=9;y++)for(let x=-9;x<=9;x++){
   const d=81-x*x-y*y;
   if(d>=0)rect(c,w-48+x*2,78+y*2,2,2,x*Math.sin(angle)>Math.sqrt(d)*Math.cos(angle)?'#fff2c7':'#293455');
  }
 }
 c.restore();
 if(!dark)return;
 c.save();c.globalCompositeOperation='screen';c.globalAlpha=dark;
 for(const p of WORLD.plots){
  const [u,v]=p.path[Math.max(0,p.path.length-6)];
  if(visible(u-200,v-410,600,600))glow(c,u+92,v-140,260);
  const b=WORLD.buildings[p.id];
  if(!b||b.opens>previous||!visible(p.x-400,p.y-400,p.w+800,p.h+800))continue;
  const pool=(x,y,r)=>glow(c,...point(b,[x,y]),r*(b.scale||4));
  if(b.id==='tower')pool(154,21,106);
  if(b.lights)for(const [x,y,r] of b.lights())pool(x,y,r);
  if(b.id==='bunks'&&night())pool(235,144,55);
  if(b.machine&&memory(b.id,t)!=='dark'){
   if(b.id==='bench')pool(266,146,85);
   if(WORLD.lit.has(b.machine.name))pool(180,119,150);
  }
  c.globalAlpha=dark*(1-fade);
  if(b.machine&&memory(b.id,t)!=='dark')for(const x of [43,118,238,313])pool(x,162,55);
  if(b.color)for(const x of [51,223])pool(x,120,52);
  if(b.id==='founder')for(const x of [70,188])pool(x,111,50);
  if(b.id.startsWith('bunks'))for(let i=0;i<8;i++)if(bunkLight(i))pool([40,92,187,236][i%4],62+47*(i>>2),44);
  c.globalAlpha=dark;
 }
 if(WORLD.season==='summer'){
  const rand=seed(82);
  for(let i=0;i<100;i++){
   const x=(rand()-.5)*8000+54*Math.sin(i+t),y=(rand()-.5)*7500+35*Math.cos(i+t*.7);
   if(!visible(x-58,y-58,116,116))continue;
   c.globalAlpha=dark*(.65+.35*Math.sin(t*2+i));
   glow(c,x,y,58);rect(c,x,y,Math.max(6,2/z),Math.max(6,2/z),'#eaff69');
  }
 }
 c.restore();
}
