// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
function letter(c,x,y,grey,sealed){
 frame(c,x,y,19,13,grey?'#a3a4ae':cream);
 for(let j=0;j<8;j++)for(let d of [-1,1])rect(c,x+9+d*j,y+6-j*.55,1,1,wood);
 if(sealed){frame(c,x+6,y+4,7,7,grey?'#666372':'#ed3932');rect(c,x+8,y+5,2,2,cream)}
}
function crow(c,x,y,t,flying){
 frame(c,x-11,y-9,21,11,'#393450');frame(c,x+4,y-16,11,12,ink);
 rect(c,x+10,y-13,2,2,cream);rect(c,x+15,y-10,5,3,gold);
 rect(c,x-16,y-6,9,4,ink);
 for(let j=0;j<14;j++)rect(c,x-j,y-9+j*(flying?Math.sin(t*14):.28),6,5,j<9?'#514f69':ink);
}
// The founder's hall is named for the host's founder (snapshot.founder.name), never a hard-coded name.
function founderHall(){return (WORLD.founder?.name||'Founder')+'’s Hall'}
function proposal(t){
 if(WORLD.live)return {s:0,grey:false,status:WORLD.live.approved?'Approved':founderHall()};
 if(WORLD.replay)return {s:0,grey:false,status:WORLD.replay.approved?'Approved · Example':founderHall()};
 const s=t%54,grey=t>=54;
 return {s,grey,status:s<7?'Incoming proposal':s<12?'Reading…':grey?'Declined':s<15?'Approved · Example':s<28?'En route to Example':'Delivered to Example'};
}
(()=>{
 const id='founder',plot=WORLD.plots.find(p=>p.id===id),spots={door:[130,180],roost:[242,79],desk:[137,95]};
 const slate='#56566c',oak='#b66a3f',red='#aa3649',pine='#286558';
 function paint(c,t,inside){
  const p=(...a)=>frame(c,...a),r=(...a)=>rect(c,...a);
  const {s,grey}=proposal(t%cycle),winter=WORLD.season==='winter';
  for(let y=-8;y<180;y+=4){
   const w=96+42*Math.sqrt(1-((y-86)/95)**2);
   r(130-w,y+10,2*w,5,'#526554');r(130-w,y,2*w,5,winter?'#e7f2f3':'#98aa5d');
  }
  for(let y=146;y<186;y+=6)p(105,y,50,7,steel);
  for(let x of [16,164]){
   p(x,151,80,25,wood);
   for(let j=0;j<6;j++){
    const a=x+j*13;
    p(a,147+j%2*5,15,17,pine);r(a+2,148+j%2*5,11,5,winter?'#f3ffff':'#93bb51');
    r(a+5,156+j%2*5,5,4,j%2?gold:red);
   }
  }
  p(239,75,7,57,wood);p(226,78,32,6,oak);
  for(let j=0;j<5;j++)r(228+j*5,76-j%2*3,7,4,gold);
  if(s>=6&&s<32)crow(c,242,77,t,false);
  p(32,8,196,140,ink);
  for(let j=0;j<14;j++)for(let k=0;k<8;k++){
   const x=34+k*24,y=9+j*10;
   r(x,y,23,9,(j+k)%3?slate:'#777888');r(x+1,y,21,1,steel);
  }
  if(!inside){
   for(let x of [53,171]){
    p(x,93,35,36,gold);r(x+3,95,29,13,cream);r(x+16,94,3,34,wood);r(x,108,35,4,wood);glow(c,x+17,111,25);
   }
   p(111,97,38,51,wood);
   for(let x=114;x<148;x+=6)r(x,99,4,47,oak);
   for(let y of [103,134])p(112,y,36,5,slate);
   r(138,122,4,5,gold);
   for(let j=0;j<10;j++){
    p(32-j,8+j*7,196+2*j,10,j%2?'#315260':'#3c6772');
    for(let x=40;x<220;x+=16)r(x+j%2*6,10+j*7,2,6,ink);
   }
   p(182,-4,24,44,slate);p(178,-10,32,10,steel);
   p(107,15,46,6,gold);p(113,20,34,49,red);
   for(let j=-11;j<=11;j++)r(130+j,30+Math.abs(j),1,24-2*Math.abs(j),gold);
   return;
  }
  for(let y=48;y<145;y+=8)r(38,y,184,7,y%16?wood:'#935237');
  p(86,54,117,83,red);p(90,58,109,75,gold);p(93,61,103,69,'#75354b');
  for(let j=0;j<14;j++)r(96+j*7,125,3,3,gold);
  p(43,16,43,40,steel);p(47,23,35,31,ink);p(39,13,51,8,oak);
  for(let j=0;j<9;j++){
   const h=13+6*Math.sin(t*11+j);
   r(51+j*3,51-h,4,h,'#ef5326');r(52+j*3,57-h,2,h-6,gold);
  }
  glow(c,64,44,39);
  p(45,72,35,40,red);p(48,93,29,17,'#e16645');
  for(let x of [41,75])p(x,86,9,29,red);
  for(let y of [15,33])for(let j=0;j<7;j++){
   const x=166+j*7;p(x,y,8,18,[red,pine,oak][j%3]);r(x+2,y+4,4,2,gold);
  }
  goblin(c,137,95,5,t,'wait',{color:pine});
  p(128,53,19,17,ink);r(129,64,17,4,red);p(123,68,29,4,ink);
  r(131,83,13,12,pine);r(137,84,2,10,gold);
  p(96,93,113,28,wood);p(94,90,117,25,oak);
  for(let x of [99,121]){
   p(x,91,23,21,cream);
   for(let j=0;j<5;j++)r(x+3,94+j*3,16-j,1,j===2?red:wood);
  }
  if(s>=6&&(grey||s<15)){
   const f=Math.min(1,s-6),aside=grey?Math.min(1,Math.max(0,s-12)):0;
   const read=Math.max(0,Math.min(1,s-7,11-s));
   const left=231-85*f+42*aside-18*read,top=69+27*f-12*Math.sin(Math.PI*f)-14*read;
   letter(c,left,top,grey,s<7||!grey&&s>=12);
   if(read){
    for(let j=0;j<3;j++)r(left+3,top+3+j*3,13-j,1,wood);
    for(let a of [-3,16])p(left+a,top+6,6,6,'#a2cd59');
   }
  }
  const press=!grey&&s>11&&s<13?1-Math.abs(s-12):0;
  const x=178-23*press,y=95+9*press;
  p(x-3,y-15,7,15,wood);p(x-6,y-18,13,8,red);p(x-6,y-3,13,5,gold);
 }
 WORLD.buildings[id]={id,plot,spots,size:[1040,720],drawExterior:cachedFacade(260,200,(c,z,t)=>paint(c,t,false),t=>{
  const {s}=proposal(t%cycle);
  return 2*Number(WORLD.season==='winter')+Number(s>=6&&s<32);
 }),drawInterior:(c,t)=>paint(c,t,true),
  labels(label,z,t){
   label((WORLD.founder && WORLD.founder.name) || 'Founder',plot.x+548,plot.y+169);
   label(proposal(t%cycle).status,plot.x+595,plot.y+526,13,ink,gold);
  }};
})();
function founderMail(c,t,label,near,visible=()=>true){
 const {s,grey}=proposal(t),{tower,founder,main}=WORLD.buildings;
 const voice=s>=32&&s<39;
 if(s<6||voice){
  const a=point(tower,tower.spots.scope),b=point(founder,founder.spots.roost);
  const f=voice?1-(s-32)/7:s/6;
  const [x,y]=walk([a,b],f);
  if(!visible(x-120,y-340*Math.sin(f*Math.PI)-100,240,200))return;
  c.save();c.translate(x,y-340*Math.sin(f*Math.PI));c.scale(voice?-4:4,4);
  crow(c,0,0,t,true);
  if(voice){
   for(let j=0;j<7;j++){
    const h=4+8*Math.abs(Math.sin(t*8+j));rect(c,-8+j*3,9-h/2,2,h,gold);
   }
  }else letter(c,-7,1,grey,true);
  c.restore();
  if(near&&voice)label('Voice message',x,y-340*Math.sin(f*Math.PI)+83);
 }
 if(!grey&&s>=15&&s<28){
  const route=[point(founder,[155,110]),...road('founder','main')];
  const [x,y]=walk(route,(s-15)/13);
  if(!visible(x-110,y-160,220,230))return;
  if(!near&&nearPlot(founder.plot,x,y,0))return;
  c.save();c.translate(x,y);c.scale(4,4);
  goblin(c,0,0,6,t,'walk',{color:'#aa3649',session:true});letter(c,-9,-12,false,true);c.restore();
  if(near)label('Example',x,y+33);
 }
 if(!grey&&s>=28&&s<40){
  c.save();c.translate(...point(main,[163,144]));c.scale(4,4);letter(c,0,0,false,true);c.restore();
 }
}
