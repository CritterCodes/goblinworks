// SPDX-License-Identifier: MIT
// Copyright (c) 2026 CritterCodes. Part of Goblinworks: the goblin village (DECISIONS 83); see LICENSE at the repository root.
(()=>{
 const oak='#b76a40',edge='#ecac60',shadow='#492832';
 function lettering(c,str,x,y,size,width,color=ink){
  c.font='bold '+size+'px monospace';c.fillStyle=color;c.textAlign='center';c.fillText(str,x,y,width);
 }
 function projectHall(name,index){
  const plot=projectPlot(name),scale=plot.w/275,south=plot.y<1490;
  const color=['#c779ba','#549fc6','#91b959','#e87b44'][index%4];
  const spots={door:[137.5,south?167:0],hook:[158,38],board:[56,61]};
  const opens=!WORLD.live&&name==='Workshop'?44:0;
  function puff(c,s){
   c.save();c.translate(plot.x+plot.w/2,plot.y+(s<0?-150:plot.h/2));
   s=Math.abs(s);const rand=seed(513);
   for(let i=0;i<65;i++){
    const a=i*2.4,d=rand()*s*145,w=30+rand()*85;
    frame(c,Math.cos(a)*d-w/2,Math.sin(a)*d*.65-w/2,w,w,[cream,steel,'#e3b988'][i%3]);
   }
   c.restore();
  }
  function drawExterior(c,z,t){
   const r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
   if(roster(name,t%cycle).length>=4){
    p(12,-73,250,79,wood);
    for(let j=0;j<6;j++)p(8,-75+j*8,258,10,j%2?shadow:color);
    for(let x=24;x<250;x+=44)p(x,-22,24,18,gold);
    lettering(c,'ANNEX',137,-43,14,100,cream);
   }
   p(4,6,267,158,wood);
   for(let y=77;y<160;y+=7)r(7,y,261,5,oak);
   for(let x of [12,100,170,255])p(x,78,8,85,wood);
   for(let x of [30,202]){
    p(x,101,42,38,night(t)?gold:'#85bebe');
    r(x+19,102,4,36,wood);r(x,116,42,4,wood);p(x-3,137,48,6,edge);
   }
   for(let j=0;j<10;j++)for(let x=11-j;x<251+j;x+=19){
    p(x,j*8,20,12,j%3?'#494459':'#575369');r(x+1,j*8+8,18,2,color);
   }
   p(0,79,275,10,color);r(2,81,271,2,cream);
   const y=south?118:0;
   p(118,y,39,49,ink);
   for(let x=121;x<155;x+=6)r(x,y+2,5,45,wood);
   r(145,y+26,5,4,gold);
   p(82,91,111,23,wood);p(85,93,105,18,edge);lettering(c,name,137,106,12,98);
   p(28,12,44,5,gold);p(33,16,34,49,color);
   for(let j=0;j<8;j++)r(34+j,64+j,32-2*j,1,color);
   lettering(c,name[0],50,51,26,29,cream);
   p(174,142,6,24,wood);
   for(let j=0;j<4;j++){p(163+j*6,121+j%2*5,11,18,cream);r(166+j*6,124+j%2*5,5,1,wood)}
   p(161,134,32,15,color);r(171,138,12,3,gold);
  }
  function drawInterior(c,time){
   const t=time%cycle,team=roster(name,t),r=(...a)=>rect(c,...a),p=(...a)=>frame(c,...a);
   p(0,0,275,167,shadow);
   for(let j=0;j<15;j++)for(let x=4;x<265;x+=53){
    r(x,45+j*8,52,7,(x+j)%3?'#925039':'#9e5c3e');r(x+2,47+j*8,2,1,edge);
   }
   for(let x of [4,110,193,263])p(x,2,7,45,oak);
   r(120,south?154:0,35,south?13:47,oak);
   p(118,46,39,23,color);r(121,49,33,17,shadow);
   lettering(c,name,137,60,7,32,cream);
   const hy=8;
   p(157,hy,33,5,edge);
   for(let j=0;j<3;j++){
    const x=160+j*10;r(x,hy+3,2,5,steel);
    if(!j&&name==='Example'&&!WORLD.live&&t<9)continue;
    p(x-2,hy+7,7,10,wood);p(x-3,hy+12,9,11,'#bc6038');r(x-2,hy+17,7,2,gold);
   }
   p(201,4,60,41,wood);
   for(let y of [7,25]){
    for(let j=0;j<8;j++){
     const x=204+j*7;p(x,y,7,16,[color,'#923947','#355659'][j%3]);r(x+1,y+4,5,2,gold);
    }
    r(203,y+16,56,2,edge);
   }
   p(12,80,15,13,oak);
   for(let j=-2;j<=2;j++){p(16+j*4,61+Math.abs(j)*5,7,15,'#437645');r(18+j*4,64+Math.abs(j)*5,2,8,'#a9ce55')}
   p(9,4,100,40,oak);p(11,6,96,36,'#453039');
   function card(x,y){
    p(x,y,12,10,cream);r(x+5,y,2,3,'#e94438');r(x+2,y+4,8,1,wood);r(x+2,y+6,5,1,wood);
   }
   ['filed','building','shipped'].forEach((s,i)=>{
    const x=14+i*31;lettering(c,s,x+14,14,6,29,cream);
    card(x,17);card(x+14,17);card(x,29);
   });
   const phase=t%16,move=Math.min(1,Math.max(0,phase-11));
   card(28+move*31,29);
   function table(x,y,w,h){
    for(let a of [x+3,x+w-9])p(a,y+h-2,6,8,wood);
    p(x,y,w,h,oak);r(x+1,y+1,w-2,2,edge);r(x+1,y+h-4,w-2,3,wood);
   }
   table(93,76,86,29);p(101,78,70,22,'#386583');
   for(let x=105;x<168;x+=6)r(x,79,1,19,'#53859b');
   for(let x of [112,130,149]){r(x,82,12,11,cream);r(x+1,83,10,9,'#386583');r(x+5,91,2,6,cream)}
   for(let x of [100,165]){
    p(x+6,82,6,6,steel);p(x,80,9,11,cream);r(x+1,81,7,3,wood);
   }
   table(200,70,61,27);
   if(name==='Example'&&!WORLD.live){
    p(203,76,22,15,'#76214a');r(205,77,18,10,'#ae3365');
    p(209,73,10,11,gold);r(211,75,6,7,shadow);p(211,70,6,6,'#84ffff');
    p(227,77,9,9,steel);r(229,79,5,5,'#8eddeb');r(234,84,3,7,ink);
    r(247,64,2,25,gold);r(239,66,19,2,gold);p(241,87,14,4,wood);
    for(let x of [240,255]){r(x,68,1,10,cream);p(x-4,77,9,4,gold)}
   }else if(name==='Goblinworks'&&!WORLD.live){
    for(let x of [211,226]){
     for(let j=0;j<8;j++)r(x+7*Math.cos(j*.785)-2,77+7*Math.sin(j*.785)-2,4,4,gold);
     p(x-6,71,13,13,gold);p(x-2,75,5,5,wood);
    }
    p(234,71,25,21,'#668747');r(245,72,2,19,edge);
    for(let j=0;j<12;j++)if(j!==5){
     const x=236+j%4*6,y=73+Math.floor(j/4)*6;r(x,y,4,5,cream);r(x,y,4,3,color);
    }
   }else for(let x=205;x<255;x+=13)p(x,74,10,14,color);
   const count=team.length+1;
   if(count>4){
    p(12,-73,250,75,shadow);p(16,-69,242,67,oak);r(119,-5,32,12,edge);
   }
   for(let i=0;i<count;i++){
    // Keep occupied desks fixed as the spare is claimed.
    const annex=i>=4,cols=annex?Math.max(3,Math.ceil(Math.sqrt(count-4)*1.6)):4;
    const zoom=annex?Math.min(1,240/(cols*76),66/(Math.ceil((count-4)/cols)*62)):count>=4?.86:1;
    const x=annex?17+((i-4)%cols+.5)*240/cols:count<=3?[52,223,137][i]:[38,236,104,170][i];
    const y=annex?-38+Math.floor((i-4)/cols)*62*zoom:132;
    c.save();c.translate(x,y);c.scale(zoom,zoom);c.translate(-x,-132);
    const s=team[i],seat=[x,132];spots['desk'+i]=[x,y];
    const away=!WORLD.live&&name==='Example'&&!i&&t>=7&&t<36;
    const visit=!annex&&s&&!away&&i===Math.floor(t/16)%team.length&&phase>=8&&phase<15;
    const writing=s&&!away&&!visit&&phase<6;
    p(x-10,119,21,17,wood);
    if(s&&!away&&(!night()||WORLD.replay)){
     const f=visit?Math.min(1,(phase-8)/3,(15-phase)/3):0;
     const [a,b]=walk([seat,[x,112],[63,112],[63,61],[43+move*31,61]],f);
     goblin(c,a,b,index+6+i,time,f?'walk':writing?'wait':'think',{color,session:true});
     if(!writing&&!visit){
      r(x+13,108,3,3,cream);p(x+16,96,18,12,cream);lettering(c,'…',x+25,104,9,14);
     }
    }
    table(x-36,128,72,25);
    for(let j=0;j<3;j++)p(x-33,130+j*5,17,5,cream);
    p(x-12,130,24,14,cream);p(x+14,134,8,8,'#353556');
    const q=writing?x+Math.sin(time*11)*5:x+17;
    for(let j=0;j<15;j++)r(q+j*.55,137-j,j>6?4:1,2,j>6?cream:ink);
    for(let j=0;j<3;j++)r(x-9,133+j*3,writing?8+Math.round(Math.sin(time*11)*5):12,1,wood);
    p(x+25,124,8,14,gold);r(x+27,126,4,9,cream);p(x+24,122,10,4,wood);glow(c,x+29,130,16);
    p(x-25,144,50,10,gold);lettering(c,away?'vacant':s?.name||'spare',x,151,6,47);c.restore();
   }
  }
  spots.desk0=[52,132];
  WORLD.buildings[plot.id]={id:plot.id,plot,scale,color,spots,opens,puff,size:[plot.w,plot.h],drawExterior:cachedFacade(275,168,drawExterior,t=>night()*2+Number(roster(name,t%cycle).length>=4)),drawInterior,labels(){}};
 }
 globalThis.makeProject=projectHall;
 WORLD.projects.forEach(({name},i)=>projectHall(name,i));
})();
