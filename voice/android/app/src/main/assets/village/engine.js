// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
const ink='#251923', gold='#ffbf52',cream='#fff0ae',steel='#acc1bf',wood='#763d2d';
function rect(c,x,y,w,h,color){
 c.fillStyle=color;
 c.fillRect(Math.round(x),Math.round(y),w,h);
}
function frame(c,x,y,w,h,color){
 rect(c,x,y,w,h,ink);rect(c,x+1,y+1,w-2,h-2,color);
}
let halo;
function glow(c,x,y,r){
 if(!halo){
  halo=document.createElement('canvas');halo.width=halo.height=128;
  const ctx=halo.getContext('2d'),g=ctx.createRadialGradient(64,64,0,64,64,64);
  g.addColorStop(0,'#ffcb5388');g.addColorStop(1,'#ff982000');
  rect(ctx,0,0,128,128,g);
 }
 c.drawImage(halo,x-r,y-r,r*2,r*2);
}
function seed(n){
 return ()=>((n=Math.imul(n,1664525)+1013904223>>>0)/4294967296);
}
// Cache both eye poses. Feet, gestures, tools and winter breath stay animated.
const bodies=new Map();
function goblinBody(skin,color,retired,blink){
 let variants=bodies.get(color);
 if(!variants){
  if(bodies.size>=128)bodies.clear();
  bodies.set(color,variants=new Map());
 }
 let poses=variants.get(skin);
 if(!poses)variants.set(skin,poses=[]);
 const index=2*Number(retired)+Number(blink);
 if(poses[index])return poses[index];
 const tile=document.createElement('canvas');
 tile.width=31;tile.height=30;
 const c=tile.getContext('2d'),r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
 c.translate(15,29);
 p(-7,-16,15,13,color);if(!retired){p(-5,-14,11,11,'#994929');r(-3,-9,7,3,'#ce7341')}
 for(let a of [-1,1]){
  c.save();c.scale(a,1);
  for(let j=0;j<6;j++){r(7+j,-21-j,3,9-j,ink);r(7+j,-20-j,2,7-j,skin)}
  c.restore();
 }
 p(-9,-25,19,12,skin);r(-7,-15,15,3,ink);r(-6,-16,13,3,skin);
 r(-8,-24,17,2,'#568441');p(-8,-28,14,5,color);r(-9,-25,19,2,color);r(-5,-27,6,1,cream);
 for(let a of [-5,3]){
  r(a,-20,4,3,cream);r(a+1,-20,2,3,ink);
  if(blink)r(a,-20,4,3,skin),r(a,-19,4,1,ink);
 }
 r(-2,-17,5,2,'#548337');r(-1,-18,4,2,'#c3e779');
 r(-3,-14,7,1,ink);r(2,-14,1,2,cream);
 poses[index]=tile;
 return tile;
}
function goblin(c,x,y,i,t,action,b=WORLD.builders[i]||{color:gold}){
 const skin=['#96cf54','#6fbb66','#b4d458','#7aca89','#86bf57','#a2cd59'][i%6];
 const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
 const walking=['carry','return','walk','bowl'].includes(action);
 const phase=(t+i*4)%24,idle=!walking&&phase>21;
 const step=walking?Math.sign(Math.sin(t*13)):0;
 c.save();c.translate(Math.round(x),Math.round(y));
 r(-11,-2,22,3,'#30172477');
 for(let side of [-1,1])p(side*4-3,-5+step*side,7,5,'#6c392b');
 c.translate(0,walking?Math.round(Math.sin(t*15)):Math.round(Math.sin(t*3)));
 c.drawImage(goblinBody(skin,b.color,!!b.retired,phase<.22||idle),-15,-29);
 if(WORLD.season==='winter'&&action==='walk'){
  p(-8,-32,16,8,b.color);p(-10,-27,20,5,b.color);p(-3,-36,7,6,cream);
  for(let j=-8;j<9;j+=3)r(j,-26,1,3,cream);
  p(-9,-13,19,5,b.color);p(-8,-10,6,9,b.color);r(-7,-5,4,2,cream);
  const d=(t*9+i)%22;
  if(d<12)r(8+d,-17-d*.55,3+d*.4,3+d*.3,'#ffffff99');
 }
 let hand=(x,y)=>p(x,y,6,6,skin);
 hand(-10,-12+step);
 if(b.name==='Tansy'&&t%5<2){
  for(let j=0;j<2;j++){
   const v=-32-6*(t%5)-j*5,u=9+j*7;
   frame(c,u,v,6,5,cream);rect(c,u+4,v-6,2,8,ink);rect(c,u+5,v-6,4,2,ink);
  }
 }
 if(b.name==='Grub'&&action==='work'&&(t%cycle<1.4||Math.abs(t%cycle-72.7)<.7)){
  hand(6+Math.sin(t*16)*2,-29);
 }else if(b.name==='Pell'&&action==='work'&&t%7<2){
  p(-4,-11,17,9,steel);r(9,-10,2,7,cream);
  const wipe=3-6*Math.cos(t*2*Math.PI);
  p(wipe,-12,9,8,cream);hand(wipe,-8);
 }else if(action==='yawn'){
  for(let a of [-5,3]){r(a,-20,4,3,skin);r(a,-19,4,1,ink)}
  r(-2,-15,5,5,ink);hand(2,-13);
 }else if(idle&&action==="work"){
  if(phase<22){hand(-12,-24);hand(8,-24)}
  else if(phase<23){r(-2,-15,5,4,ink);hand(2,-13)}
  else{hand(5,-13);p(0,-15,7,6,steel);r(1,-15,5,1,cream)}
 }else if(action==='carry'||action==='deliver'){
  p(-11,-16,23,13,'#d89147');r(-1,-15,3,11,cream);r(-10,-11,21,2,cream);hand(8,-11);
 }else if(['serve','eat','bowl'].includes(action)){
  const lift=action==='eat'?(1-Math.cos(t*5))/2:0;
  if(action==='eat'){p(-9,-4,7,5,wood);p(4,-4,7,5,wood)}
  WORLD.buildings.mess.bowl(c,-2,-9);
  hand(-10,-8);hand(6,-9-lift*4);
  r(2,-9-lift*6,7,2,steel);r(0,-10-lift*6,4,3,cream);
 }else if(b.session){hand(7,action==='think'?-18:-11+step)}else if(action==='darts'){hand(-14,t%cycle%3<.7?-19:-10);hand(7,-11)}else if(action==='wait'||action==='return'){hand(7,-12-step)}else if(i===0){
  c.save();c.translate(9,-10);c.rotate(.6+Math.sin(t*6)*.95);
  p(-1,-16,4,18,'#d48a49');p(-6,-18,13,6,steel);r(-5,-17,10,1,cream);c.restore();hand(7,-12);
 }else if(i===1){
  p(-13,-14,16,12,cream);for(let j=0;j<3;j++)r(-10,-11+j*3,9-j,1,wood);
  hand(7,t%4<2?-23+Math.sin(t*10)*2:-11);
 }else if(i===2){
  p(4,-8,15,8,'#d58f4e');let dx=Math.sin(t*12)*4;
  p(7+dx,-11,10,4,steel);hand(9+dx,-15);
  for(let j=0;j<7;j++)r(18+(t*15+j*3)%10,-6-(t*9+j*7)%13,1,1,cream);
 }else{hand(7,-12-step);r(11,-15-step,2,10,steel);r(9,-16-step,6,3,steel)}
 c.restore();
}
// Cache opaque artwork only. Smoke, signals and snow stay on the animation pass.
function cachedFacade(width,height,paint,variant=()=>0){
 const layers=new Map();
 return (c,z,t)=>{
  const scale=Math.min(3,Math.max(1,Math.ceil(z*4))),key=variant(t);
  let layer=layers.get(scale);
  if(!layer||layer.variant!==key){
   layer=document.createElement('canvas');
   layer.width=(width+16)*scale;layer.height=(height+88)*scale;
   const ctx=layer.getContext('2d');
   ctx.scale(scale,scale);ctx.translate(8,80);
   paint(ctx,z,t);layer.variant=key;layers.set(scale,layer);
  }
  c.drawImage(layer,-8,-80,width+16,height+88);
 };
}
// At most this many frames a second (a phone's battery: the world is a background, not a game).
const MAX_FPS=30;
function start(){
 const canvas=document.querySelector('canvas'),c=canvas.getContext('2d');
 const api=window.GoblinTown;
 if(embedMode)document.body?.classList?.add('embed');
 // Labels keep clear of the page's own bars, or in embed mode of the host's (status bar above, floating bar below).
 const top=embedMode?44:55,bottom=embedMode?130:32;
 api.applyState(fixtureMode||embedMode?TownAdapters.merge():demoState);
 if(fixtureMode)loadFixtures().catch(error=>{
  document.querySelector('footer').textContent='Fixture load failed · '+error.message;
 });
 const meter=document.querySelector('#fps'),debug=window.location?.hash==='#debug';
 meter.hidden=!debug;
 let frames=0,since=0;
 let epoch=0,overview=true;
 const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
 let w,h,min,fit,cam,goal,hits=[],last=0;
 const clockPicker=document.querySelector('#clock');
 const picker=document.querySelector('#season');
 const tour=document.querySelector('#tour');
 let stops=[],nextStop=0;
 const replay=timeline=setupReplay(()=>{stopTour();focus()},()=>last,event=>{
  if(!event)return focus();
  overview=false;
  const id=KINDS[event.kind];
  const p=WORLD.buildings[id].plot;
  const [x,y]=event.kind==='brief'?[-360,390]:[p.x+p.w/2,p.y+p.h/2];
  const z=Math.max(min,Math.min(w/2200,h/1550));
  goal={x,y:y+40/z,z};
 });
 function stopTour(){stops=[];tour.textContent='Tour';tour.removeAttribute?.('data-active')}
 tour.onclick=()=>{
  replay.exit();
  if(stops.length)return stopTour();
  const hall=WORLD.buildings.hall;
  stops=[hall,...Object.values(WORLD.buildings).filter(b=>b!==hall&&b!==WORLD.buildings.courtyard),WORLD.buildings.courtyard];
  nextStop=0;tour.textContent='Stop';tour.setAttribute?.('data-active','');
 };
 tour.hidden=reduced;
 function focus(p){
  overview=!p;
  const building=p&&WORLD.buildings[p.id];
  const wing=building?.machine?.slots>4||building?.color&&roster(p.name,previous).length>=4?320:0;
  goal=p?{x:p.x+p.w/2,y:p.y+(p.h-wing)/2,z:Math.min(w/(p.w+120),h/(p.h+wing+120))}:{x:0,y:0,z:min};
  if(reduced)cam={...goal};
 }
 function resize(){
  w=canvas.width=canvas.clientWidth;h=canvas.height=canvas.clientHeight;
  min=Math.min(w/WORLD.width,h/WORLD.height);fit=Math.min(w/1560,h/920);
  stopTour();focus();cam={...goal};
 }
 eveningControls(()=>cam,()=>{stopTour();focus()});
 resize();window.addEventListener('resize',resize);
 function zoom(k,x=w/2,y=h/2){
  stopTour();
  overview=false;
  let z=Math.max(min,Math.min(Math.max(2,fit*3),goal.z*k));
  goal.x+=(x-w/2)*(1/goal.z-1/z);goal.y+=(y-h/2)*(1/goal.z-1/z);goal.z=z;
 }
 document.querySelector('#fit').onclick=()=>{stopTour();focus(WORLD.buildings.hall.plot)};
 document.querySelector('#whole').onclick=()=>{stopTour();focus()}
 document.querySelector('#plus').onclick=()=>zoom(1.5);
 document.querySelector('#minus').onclick=()=>zoom(1/1.5);
 const pointerPosition=e=>[e.clientX-canvas.getBoundingClientRect().left,e.clientY-canvas.getBoundingClientRect().top];
 canvas.onwheel=e=>{e.preventDefault();zoom(Math.exp(-e.deltaY*.002),...pointerPosition(e))};
 const fingers=new Map();
 let origin,tap;
 canvas.onpointerdown=e=>{
  document.querySelector('details').open=false;
  stopTour();canvas.setPointerCapture(e.pointerId);fingers.set(e.pointerId,pointerPosition(e));
  origin=fingers.size===1?pointerPosition(e):null;
 };
 function gesture(){
  let [a,b=a]=fingers.values();
  return [(a[0]+b[0])/2,(a[1]+b[1])/2,Math.hypot(a[0]-b[0],a[1]-b[1])];
 }
 canvas.onpointermove=e=>{
  if(!fingers.has(e.pointerId))return;
  let [x,y,d]=gesture();fingers.set(e.pointerId,pointerPosition(e));let [a,b,l]=gesture();
  if(origin&&Math.hypot(a-origin[0],b-origin[1])>6)origin=null;
  if(d&&l)zoom(l/d,x,y);
  if(x!==a||y!==b){overview=false;if(!origin&&replay.following){goal={...cam};replay.detach()}}
  goal.x+=(x-a)/goal.z;goal.y+=(y-b)/goal.z;
 };
 canvas.onpointercancel=e=>{origin=null;fingers.delete(e.pointerId)};
 canvas.onpointerup=e=>{
  fingers.delete(e.pointerId);if(!origin)return;
  let [x,y]=pointerPosition(e),now=performance.now();
  if(readNotice(cam.x+(x-w/2)/cam.z,cam.y+(y-h/2)/cam.z,cam.z)){tap=null;return}
  for(const b of Object.values(WORLD.buildings))if(b.launch&&b.inspect(cam.x+(x-w/2)/cam.z,cam.y+(y-h/2)/cam.z)){focus(b.plot);tap=null;return}
  const granary=WORLD.buildings.granary,g=granary.plot;
  if(Math.abs(x-w/2+cam.x*cam.z)<=g.w*cam.z/2&&Math.abs(y-h/2-(g.y+g.h/2-cam.y)*cam.z)<=g.h*cam.z/2){
   focus(g);if(!embedMode)granary.card();emitTap({type:'usage',accounts:WORLD.replay?.accounts??WORLD.usage.accounts});tap=null;return;
  }
  const hit=hits.slice().reverse().find(o=>Math.hypot(o.x-x,o.y-y)<o.r);
  if(hit){
   const b=WORLD.builders[hit.i],dlg=document.querySelector('dialog');
   dlg.querySelector('h2').textContent=b.name+' · '+b.role;
   dlg.querySelector('p').innerText='Bench '+b.bench+' · '+b.machine+'\nCurrent parcel · '+(b.parcel?'req '+b.parcel:'None');
   if(!embedMode)dlg.showModal();
   emitTap({type:'builder',builder:b});tap=null;return;
  }
  if(embedMode){
   // In the app a building opens its card there: a project's hall, the chief's tower, the dock.
   const a=cam.x+(x-w/2)/cam.z,b=cam.y+(y-h/2)/cam.z;
   const p=WORLD.plots.find(p=>a>=p.x&&a<p.x+p.w&&b>=p.y&&b<p.y+p.h);
   const building=p&&WORLD.buildings[p.id];
   const card=!building?null:p.id==='tower'?{type:'chief'}:p.id==='dock'?{type:'dock'}:
    building.color&&p.district==='projects'?{type:'project',project:p.name}:null;
   if(card){emitTap(card);tap=null;return}
  }
  if(tap&&now-tap.time<380&&Math.hypot(x-tap.x,y-tap.y)<32){
   const a=cam.x+(x-w/2)/cam.z,b=cam.y+(y-h/2)/cam.z;
   const p=WORLD.plots.find(p=>a>=p.x&&a<p.x+p.w&&b>=p.y&&b<p.y+p.h);
   if(p)focus(p);else if(Math.hypot(a,b)<1000)focus(WORLD.buildings.courtyard.plot);tap=null;
  }else tap={time:now,x,y};
 };
 document.querySelector('#grow').onclick=()=>{replay.exit();stopTour();if(WORLD.live)api.applyState(demoState);api.event({kind:'demo',grow:true})};
 document.querySelector('#reset').onclick=()=>{replay.exit();stopTour();api.applyState(demoState);epoch=last;focus()};
 // Keep the main pixel-art buffer at CSS resolution. Supersample text only.
 const density=Math.min(2,window.devicePixelRatio||1);
 // Wings are named for the machine in them (snapshot.machines), the hall for the founder.
 const names={bunks:'Bunkhouse'},wingWord={hall:' Build Hall',bench:' forge',bush:' wing'};
 const ground=new Map(),badges=new Map(),roofs=new WeakMap();
 let paths,seasonKey;
 function badge(str,size,bg,color){
  let tile=badges.get(str);
  if(tile&&tile.size===size&&tile.bg===bg&&tile.color===color)return tile;
  const layer=document.createElement('canvas'),ctx=layer.getContext('2d');
  const font='bold '+size+'px monospace';
  ctx.font=font;
  const width=Math.ceil(ctx.measureText(str).width)+10;
  layer.width=Math.ceil(width*density);layer.height=Math.ceil((size+6)*density);
  ctx.scale(density,density);ctx.font=font;ctx.textAlign='center';ctx.textBaseline='middle';
  rect(ctx,0,0,width,size+6,bg);ctx.fillStyle=color;ctx.fillText(str,width/2,size/2+3);
  tile={layer,width,size,bg,color};
  if(badges.size>=256)badges.clear();
  badges.set(str,tile);return tile;
 }
 function render(ms){
  nowMs=ms;
  if(debug&&++frames&&ms-since>=1000){
   meter.textContent=Math.round(frames*1000/(ms-since))+' FPS';frames=0;since=ms;
  }
  if(WORLD.live)updateLive();
  if(replay.active){
   epoch+=ms-last;
   replay.tick(ms);
  }
  const day=WORLD.replay||WORLD.live;
  const t=(ms-epoch)/(reduced?2500:1000),loop=t%cycle;
  updateSky(new Date(),clockPicker.value,ms,reduced);
  WORLD.season=picker.value||season();
  const winter=WORLD.season==='winter';
  if(!day)api.event({kind:'demo',seconds:loop});
  const hall=WORLD.buildings.hall,R=WORLD.width/2;
  min=Math.min(w,h)/(2*(WORLD.wall+650));
  if(overview)goal.z=min;

  if(stops.length&&ms>=nextStop){
   while(stops.length&&(!WORLD.buildings[stops[0].id]||stops[0].opens>loop))stops.shift();
   if(stops.length)focus(stops.shift().plot);
   nextStop=ms+4200;
   if(!stops.length)stopTour();
  }
  const ease=reduced?1:1-Math.exp(-Math.min(80,ms-last)/(replay.following?200:stops.length?320:75));last=ms;
  function clamp(view){
   view.z=Math.max(min,view.z);
   for(const [key,length] of [['x',w],['y',h]]){
    const limit=Math.max(0,R-length/(2*view.z));
    view[key]=Math.max(-limit,Math.min(limit,view[key]));
   }
  }
  clamp(goal);
  for(let key in goal)cam[key]=Math.abs(goal[key]-cam[key])<1e-7?goal[key]:cam[key]+(goal[key]-cam[key])*ease;
  clamp(cam);
  const z=cam.z,X=Math.round(w/2-cam.x*z),Y=Math.round(h/2-cam.y*z);
  const visible=(x,y,a,b)=>X+x*z<w&&Y+y*z<h&&X+(x+a)*z>0&&Y+(y+b)*z>0;
  hits=[];c.imageSmoothingEnabled=false;c.setTransform(1,0,0,1,0,0);rect(c,0,0,w,h,winter?'#c6dce1':'#526d40');
  c.setTransform(z,0,0,z,X,Y);
  // World-aligned tiles keep panning independent of camera offsets.
  if(paths!==WORLD.paths||seasonKey!==WORLD.season){
   ground.clear();paths=WORLD.paths;seasonKey=WORLD.season;
  }
  const bucket=Math.ceil(Math.log2(z)*2),scale=2**(bucket/2);
  const span=512/scale,screen=span*z;
  for(let i=Math.floor(-X/screen);i<(w-X)/screen;i++)
   for(let j=Math.floor(-Y/screen);j<(h-Y)/screen;j++){
    const key=bucket*1e9+i*30000+j;
    let tile=ground.get(key);
    if(!tile){
     tile=document.createElement('canvas');tile.width=tile.height=512;
     const ctx=tile.getContext('2d'),left=i*span,top=j*span;
     ctx.imageSmoothingEnabled=false;ctx.setTransform(scale,0,0,scale,-512*i,-512*j);
     hinterland(ctx,R,left,top,left+span,top+span,winter);
     for(let x=Math.max(-R,Math.floor((left-20)/200)*200);x<Math.min(R,left+span);x+=200)
      for(let y=Math.max(-R,Math.floor((top-20)/200)*200);y<Math.min(R,top+span+10);y+=200){
       const rand=seed(x*77+y);
       for(let k=0;k<(scale<.15?1:scale<.35?5:18);k++){
        const a=x+rand()*190,b=y+rand()*190;
        rect(ctx,a,b,12,5,winter?'#a4c4ce':'#385c39');
        rect(ctx,a+5,b-6,5,7,winter?'#f5ffff':k?'#829349':'#ffcf63');
       }
      }
     WORLD.buildings.courtyard.terrain(ctx);
    }
    ground.delete(key);ground.set(key,tile);
    if(ground.size>48)ground.delete(ground.keys().next().value);
    c.drawImage(tile,i*span,j*span,span,span);
   }
  const trip=delivery(t),yard=WORLD.buildings.courtyard,dock=WORLD.buildings.dock;
  let builders=day?day.crew.slice():[{i:0,pos:hallRoute(0)[0],action:"work"},breakState(t),builderState(2,t,trip),builderState(3,t,trip),...[4,5,6,7,8].map(i=>wingState(i,t))].filter(Boolean).map(napState).filter(Boolean);
  const anvil=WORLD.buildings.anvil;
  if(anvil&&!WORLD.live)for(let i=10;i<14;i++)builders.push({i,action:'work',pos:point(anvil,anvil.spots['bench'+(i-10)])});
  builders=shiftCrew(builders);
  WORLD.nib=null;
  for(let j=0;j<builders.length;j++){
   const a=builders[j];
   if(WORLD.builders[a.i].name==='Nib')WORLD.nib=a.pos;
  }
  WORLD.lit=new Set(builders.filter(a=>a.action==='work').map(a=>WORLD.builders[a.i].machine));
  const walkers=day||night()?[]:[14,15].map((i,j)=>({i,pos:walk(WORLD.paths[j?9:7],(1-Math.cos(t*.16+i))/2)}));
  yard.drawExterior(c,z,t,visible,[...builders.map(b=>b.pos),...walkers.map(b=>b.pos)]);
  dock.track(c,z,t,visible);
  shadows(c,visible);
  const fade=Math.min(1,Math.max(0,(z/fit-.64)/.28));
  const signs=[];
  function label(str,x,y,size=13,bg=ink,color=cream){
   if(typeof str!=='string'||!str.trim())return;
   size=Math.max(12,Math.round(size));
   const {layer,width}=badge(str,size,bg,color);
   let a=Math.round(X+x*z),b=Math.round(Y+y*z);
   if(a<0||a>w||b<top||b>h-bottom||width>w-4)return;
   a=Math.max(width/2+2,Math.min(w-width/2-2,a));
   for(const dy of (fade<.5?[0,-22,22,-44,44,-66,66,-88,88]:[0])){
    const row=b+dy;
    if(row<top||row>h-bottom||signs.some(s=>Math.abs(s.a-a)<(width+s.width)/2+3&&Math.abs(s.b-row)<(size+s.size)/2+9))continue;
    signs.push({layer,a,b:row,width,size});return;
   }
  }
  function actor(x,y,i,action,near){
   if(!visible(x-100,y-170,200,200))return;
   if(z<.14&&!near){frame(c,x-22,y-22,44,44,'#b5ec62');return}
   c.save();c.translate(x,y);
   const size=i>=4&&i<=13&&action==='work'?3:4;
   c.scale(size,size);goblin(c,0,0,i,t,action);c.restore();
   if(i===trip.i&&trip.tagged){frame(c,x+5,y-59,26,32,"#ef3932");rect(c,x+13,y-53,8,7,cream)}
   hits.push({x:X+x*z,y:Y+(y-56)*z,r:Math.max(16,62*z),i});
   if(near){
    label(WORLD.builders[i].name,x,y+18+10/z);
    if(action==='yawn')label('Yaaawn…',x,y-142,13,cream,ink);
    if(!day&&i===1&&t%cycle>=46&&t%cycle<48)label('Red parcel! Darts?',x,y-142,13,'#ae3030',cream);
    if(!day&&i<4&&action==="work"&&(t+i*4)%16<2&&z>.42)label(['Clink!','req 808…','Smooth!','Packed!'][i],x,y-142,13,cream,ink);
   }
  }
  for(const p of WORLD.plots){
   if(!visible(p.x-50,p.y-340,p.w+100,p.h+410))continue;
   const {x,y,w:a,h:b}=p;
   const building=WORLD.buildings[p.id];
   if(!building||t%cycle<building.opens){
    if(building&&t%cycle>=building.opens-2){building.puff(c,t%cycle-building.opens+2);continue}
    rect(c,x,y,a,b,'#687945');
    for(let side of [0,1]){
     for(let j of [0,22]){
      rect(c,x,y+b*side-j,a,12,wood);rect(c,x+a*side-j,y,12,b,wood);
     }
     for(let j=0;j<=10;j++){
      rect(c,x+j*a/10-10,y+b*side-42,22,56,'#b57842');
      rect(c,x+a*side-20,y+j*b/10-24,32,32,'#c28b53');
     }
    }
    rect(c,x+a/2-12,y+b/2,24,115,wood);
    if(fade<.5&&building?.color)label(p.name+' hall',x+a/2,y+b*.55,12);
    else if(p.free){if(a*z>45)label(p.name,x+a/2,y+b/2)}
    else if(a*z>220)label(p.name+' — coming soon',x+a/2,y+b/2);
    else if(a*z>95){
     label(p.name,x+a/2,y+b/2-9/z);
     label('coming soon',x+a/2,y+b/2+9/z,12,wood);
    }
    else if(a*z>45)label(p.name,x+a/2,y+b/2);
    else rect(c,x+a/2-80,y+b/2-40,160,80,wood);
    continue;
   }
   c.save();
   // Pivot roofs at their thresholds and straighten them as the interior opens.
   if(p.district&&p.id!=='dock'&&fade<1){
    c.translate(...p.door);
    c.rotate(.068*Math.sin(x*.08+y)*(1-fade));
    c.translate(-p.door[0],-p.door[1]);
   }
   c.translate(x,y);c.scale(building.scale||4,building.scale||4);
   if(fade)building.drawInterior(c,t,Math.ceil(z*4));
   if(fade<1){
    c.globalAlpha=1-fade;building.drawExterior(c,z,t);
    if(winter&&!building.launch&&p.id!=='granary'){
     let roof=roofs.get(building);
     if(!roof){
      roof=cachedFacade(370,215,ctx=>snowRoof(ctx,building));
      roofs.set(building,roof);
     }
     roof(c,z,t);roofSmoke(c,building,t);
    }
   }
   c.restore();
   if(p.id==='main'&&loop-WORLD.puffAt<2)building.puff(c,WORLD.puffAt-loop-.01);
   if(building.launch){building.labels(label,z,t);continue}
   if(p.id==='granary'){
    if(a*z<185)label(p.name,x+a/2,y+b+9/z,12,wood);
    else building.labels(label,z,t);
    continue;
   }
   if(fade<.5){
    label(building.title?.()||names[p.id]||(p.id==='founder'?founderHall():null)||(building.machine?(building.machine.spare?'Spare':building.machine.name)+(wingWord[p.id]||''):null)||(building.color?p.name+' hall':p.name),x+a/2,y+b*.55,12);
    continue;
   }
   building.labels(label,z,t);

  }
  const near=z/fit>=.78;
  for(const {i,pos:[x,y],action} of builders){
   if(day&&i<4&&action!=='work')continue;
   const inside=WORLD.plots.some(p=>
    x>=p.x&&x<p.x+p.w&&y>=p.y&&y<p.y+p.h);
   if(near||!inside)actor(x,y,i,action,near);
  }
  WORLD.buildings.tower.signals(c,t);
  courierWalk(c,t,label,near,visible);
  if(!day&&!night()){
  founderMail(c,loop,label,near,visible);
  festivalBuilders(c,loop,visible);
  for(const visitor of [succession(loop),...arrivals(loop)].filter(Boolean)){
   const [x,y]=visitor.pos;
   if(visible(x-100,y-170,200,220)&&(near||!WORLD.plots.some(p=>x>p.x&&x<p.x+p.w&&y>p.y&&y<p.y+p.h))){
    if(z<.14&&!near)frame(c,x-22,y-22,44,44,'#b5ec62');
    else{
     c.save();c.translate(x,y);c.scale(4,4);
     goblin(c,0,0,6,t,'walk',{...visitor,session:true});c.restore();
     if(near)label(visitor.name,x,y+36);
    }
   }
  }
  for(const {i,pos} of walkers)actor(...pos,i,'walk',false);
  crossingBirds(c,t,visible);
  }
  lightMap(c,w,h,z,t,fade,visible);
  if(day)drawReplay(c,day,z,visible);

  if(winter&&!reduced)snowfall(c,w,h,t);
  c.setTransform(1,0,0,1,0,0);
  c.imageSmoothingEnabled=true;
  for(const {layer,a,b,width,size} of signs){
   if(day&&day.marks.some(([x,y])=>Math.abs(X+x*z-a)<width/2+42&&Math.abs(Y+y*z-b)<34))continue;
   c.drawImage(layer,Math.round(a-width/2),Math.round(b-size/2-3),width,size+6);
  }
  eveningLayer(c,w,h,X,Y,z,t,reduced,day);
 }
 // The frame loop: capped at MAX_FPS, and stopped (no frame asked for at all) while paused by the host
 // (GoblinTown.setRunning: the world covered, the app in the background, the screen off) or while the page is hidden.
 let hostRunning=true,frameId=0,drawnAt=-Infinity;
 const frameMs=1000/MAX_FPS;
 const running=()=>hostRunning&&!document.hidden;
 function loop(ms){
  frameId=0;
  if(!running())return;
  frameId=requestAnimationFrame(loop);
  if(ms>drawnAt&&ms-drawnAt<frameMs-4)return;
  drawnAt=ms;
  // a WebView can lay the page out before it has its size, with no resize event after: follow the canvas's own size
  if(canvas.clientWidth!==w||canvas.clientHeight!==h)resize();
  render(ms);api.frames=(api.frames||0)+1;
 }
 function wake(){if(running()&&!frameId)frameId=requestAnimationFrame(loop)}
 // What the host asks when the village looks wrong (the app's one-time check, Village.DIAG): sizes, frames, errors.
 api.errors=[];window.addEventListener?.('error',e=>{if(api.errors.length<10)api.errors.push(String(e.message).slice(0,300)+' @'+(e.filename||'').split('/').pop()+':'+e.lineno)});
 api.diag=()=>JSON.stringify({cw:canvas.clientWidth,ch:canvas.clientHeight,w,h,iw:window.innerWidth,ih:window.innerHeight,dpr:window.devicePixelRatio,
  frames:api.frames||0,hostRunning,hidden:document.hidden,frameId,errors:api.errors,ua:String(navigator.userAgent).slice(0,160)});
 api.setRunning=on=>{hostRunning=!!on;wake()};
 Object.defineProperty(api,'running',{get:running,configurable:true});
 document.addEventListener?.('visibilitychange',wake);
 wake();
}
