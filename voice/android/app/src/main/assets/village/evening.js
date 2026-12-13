// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
function eveningControls(camera,overview){
 const watch=document.querySelector('#watch'),sound=document.querySelector('#sound');
 const menu=document.querySelector('details');
 const closeMenu=()=>{menu.open=false};
 closeMenu();
 // Fragment navigation can reveal a control inside the closed menu.
 window.addEventListener('pageshow',()=>requestAnimationFrame(closeMenu));
 window.addEventListener('hashchange',closeMenu);
 menu.onclick=event=>{if(event.target.closest('button'))closeMenu()};
 menu.onchange=closeMenu;
 function setWatch(on){
  WORLD.watch=on;
  watch.setAttribute?.('aria-pressed',String(on));
  watch.textContent=on?'✓ Night watch':'Night watch';
  if(on)overview();
 }
 setWatch(window.location?.hash==='#watch');
 watch.onclick=()=>setWatch(!WORLD.watch);
 window.addEventListener('hashchange',()=>setWatch(window.location.hash==='#watch'));
 let audio,timer;
 sound.onclick=()=>{
  if(audio){
   clearInterval(timer);audio.close();audio=null;
  }else{
   const Context=window.AudioContext||window.webkitAudioContext;
   if(!Context){sound.textContent='Audio unavailable';return}
   audio=new Context();audio.resume();
   const buffer=audio.createBuffer(1,audio.sampleRate*2,audio.sampleRate),samples=buffer.getChannelData(0);
   for(let i=0;i<samples.length;i++)samples[i]=Math.random()*2-1;
   const wind=audio.createBufferSource(),filter=audio.createBiquadFilter(),level=audio.createGain();
   wind.buffer=buffer;wind.loop=true;filter.frequency.value=430;level.gain.value=0;
   wind.connect(filter).connect(level).connect(audio.destination);wind.start();
   function note(hz,duration,volume,delay=0){
    const src=hz?audio.createOscillator():audio.createBufferSource(),gain=audio.createGain();
    if(hz)src.frequency.value=hz;else src.buffer=buffer;
    const at=audio.currentTime+delay;
    gain.gain.setValueAtTime(0,at);gain.gain.linearRampToValueAtTime(volume,at+.009);
    gain.gain.exponentialRampToValueAtTime(.00001,at+duration);
    src.connect(gain).connect(audio.destination);src.start(at);src.stop(at+duration);
   }
   let tick=0;
   function play(){
    tick++;
    level.gain.setTargetAtTime(WORLD.season==='winter'?.035+.012*Math.sin(tick/7):0,audio.currentTime,.6);
    const cam=camera();
    if(cam.z>.13&&Math.random()<.46){
     for(const id of fireRooms){
      const p=WORLD.buildings[id].plot;
      if(Math.hypot(cam.x-p.x-p.w/2,cam.y-p.y-p.h/2)<780){
       note(0,.04+Math.random()*.08,.016);break;
      }
     }
    }
    if(tick%17===0&&WORLD.lit?.size){note(1130,.25,.009);note(1710,.15,.004)}
    if(tick%61===7&&night()){note(395,.55,.016);note(334,.85,.018,.48)}
   }
   timer=setInterval(play,240);
  }
  sound.setAttribute('aria-pressed',String(!!audio));
  sound.textContent=audio?'Sound: on':'Sound: off';
 };
}
const fireRooms=['rec','mess','hall'];
function readNotice(x,y,z){
 let spot,dist=18/z;
 if(WORLD.watch){
  for(const a of WORLD.troubles){
   const d=Math.hypot(a.x-x,a.y-y);
   if(d<dist){dist=d;spot=a}
  }
  if(!spot)return false;
 }else if(!WORLD.brief||Math.abs(x+360)>Math.max(85,12/z)||Math.abs(y-310)>Math.max(65,12/z))return false;
 const dlg=document.querySelector('dialog'),brief=WORLD.brief;
 dlg.querySelector('h2').textContent=spot?spot.what:brief.kind+' brief · '+brief.at;
 dlg.querySelector('p').innerText=spot?'Since '+spot.since:brief.lines.join('\n');
 dlg.showModal();emitTap(spot?{type:'trouble',trouble:spot}:{type:'brief',brief});
 return true;
}
function eveningLayer(c,w,h,X,Y,z,t,reduced,day){
 if(!WORLD.watch){
  if(!WORLD.brief)return;
  const size=Math.max(.42,4*z);
  c.save();c.translate(X-360*z,Y+310*z);c.scale(size,size);
  frame(c,-17,6,5,15,wood);frame(c,12,6,5,15,wood);
  frame(c,-22,-14,44,27,'#ac6034');frame(c,-16,-11,32,21,cream);
  rect(c,-2,-10,4,3,'#b43131');
  for(let i=0;i<3;i++)rect(c,-12,-5+i*5,Math.min(24,WORLD.brief.lines[i].length),2,wood);
  if(day?.brief&&day.age(day.brief)<3)glow(c,0,0,38);
  c.restore();return;
 }
 rect(c,0,0,w,h,'#02030df0');
 const b=WORLD.buildings.tower,x=X+(b.plot.x+154*b.scale)*z,y=Y+(b.plot.y+21*b.scale)*z;
 const pulse=reduced?0:Math.sin(t*2);
 c.save();c.translate(x,y);c.rotate(.65+(reduced?0:.42*Math.sin(t*.45)));
 for(let i=1;i<=8;i++){
  c.beginPath();c.moveTo(0,0);c.lineTo(100+i*8,-3*i);c.lineTo(100+i*8,3*i);
  c.fillStyle='#ffdb8109';c.fill();
 }
 c.restore();glow(c,x,y,36);frame(c,x-4,y-6,9,12,cream);
 if(!WORLD.troubles.length){
  c.font='bold 13px monospace';c.textAlign='center';c.fillStyle=cream;c.fillText('all quiet',x,y-17);
 }
 for(let i=0;i<WORLD.troubles.length;i++){
  const a=WORLD.troubles[i],u=X+a.x*z,v=Y+a.y*z;
  glow(c,u,v,21+3*pulse);
  frame(c,u-5,v-6,11,14,a.kind==='silo'||a.kind==='claim'?gold:'#ff5342');
  rect(c,u-1,v-4,3,6,ink);rect(c,u-1,v+3,3,2,ink);
 }
}
