import { setupGallery } from './gallery.js';
const id=k=>document.getElementById(k),body=document.body,canvas=id('canvas'),film=id('film'),bar=id('timeline'),status=id('status');
if(new URLSearchParams(location.search).has('embed'))body.classList.add('embed');
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const isTouch=matchMedia('(pointer:coarse)').matches;
const loop=16,tau=Math.PI*2;
let lightweight=false,fallbackPending=false,scene=null,mode='3d',playing=!reduced,angle=0,clock=0,previous=0,drawing=false,held=false,lastUpdate=-1,unavailable=false;
function say(text){status.textContent=text;status.hidden=!text;}
function showPlay(){
  id('play-icon').innerHTML=playing?'<path d="M9 6v12m6-12v12"/>':'<path d="m8 5 11 7-11 7Z" fill="currentColor" stroke-width="1"/>';
  const label=playing?'Pause rotation':'Play rotation';id('play').setAttribute('aria-label',label);id('play').title=label;
}
function showAngle(value){const n=Math.round(value*360);if(lastUpdate===n&&!held)return;lastUpdate=n;const display=n+'°';id('angle').textContent=display;if(!held)bar.value=value*360;bar.style.setProperty('--progress',(value*100)+'%');bar.setAttribute('aria-valuetext',display);}
async function playVideo(){
  try{await film.play();}catch{playing=false;showPlay();}
}
function setFilmSource(){if(!film.getAttribute('src')){film.src='assets/open-mosaic/lucid-dream-mosaic-loop.mp4';film.load();}}
function seekVideo(){if(Number.isFinite(film.duration))film.currentTime=Math.min(film.duration-.001,angle*film.duration);}
function setMode(next){
  if(next==='3d'&&unavailable)return;
  if(mode==='film'&&next==='3d'&&Number.isFinite(film.duration))angle=film.currentTime/film.duration;
  mode=next;body.classList.toggle('film-mode',mode==='film');id('mode-3d').setAttribute('aria-pressed',mode==='3d');id('mode-film').setAttribute('aria-pressed',mode==='film');
  if(mode==='film'){setFilmSource();seekVideo();if(playing)playVideo();say('');}else{film.pause();say(scene?'':'Loading 3D scene…');}
  id('hint').textContent=mode==='3d'?(lightweight?'Drag to turn':'Drag to orbit')+' · '+(isTouch?'Tap':'Click')+' a tile to enlarge':'Seamless opening film';
  previous=0;schedule();
}
function toggle(){
  playing=!playing;if(mode==='film'){if(playing)playVideo();else film.pause();}
  showPlay();schedule();
}
let resumeAfterGallery=false;
const openTile=setupGallery(()=>{
  resumeAfterGallery=playing;if(playing)toggle();
},()=>{if(resumeAfterGallery&&!playing)toggle();resumeAfterGallery=false;});
function reset(){angle=0;clock=0;scene?.home();if(mode==='film')seekVideo();showAngle(0);schedule();}
function schedule(){if(!drawing&&!document.hidden){drawing=true;requestAnimationFrame(frame);}}
function frame(now){
  drawing=false;if(document.hidden)return;
  const dt=previous?Math.min(.1,(now-previous)/1000):0;previous=now;
  if(mode==='3d'&&scene){
    if(playing&&!held){angle=(angle+dt/loop)%1;clock+=dt;}
    scene.draw(angle*tau,clock);
  }else if(mode==='film'&&Number.isFinite(film.duration)&&!held){angle=film.currentTime/film.duration;}
  showAngle(angle);schedule();
}
bar.addEventListener('input',()=>{angle=Number(bar.value)/360;clock=angle*loop;if(mode==='film')seekVideo();showAngle(angle);});
bar.addEventListener('pointerdown',()=>{held=true;if(mode==='film')film.pause();});
const release=()=>{if(!held)return;held=false;previous=0;if(mode==='film'&&playing)playVideo();};
window.addEventListener('pointerup',release);window.addEventListener('pointercancel',release);
id('play').onclick=toggle;id('reset').onclick=reset;
id('mode-film').onclick=()=>setMode('film');id('mode-3d').onclick=()=>setMode('3d');
id('expand').onclick=async()=>{
  try{if(document.fullscreenElement)await document.exitFullscreen();else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen();else if(film.webkitEnterFullscreen){setMode('film');film.webkitEnterFullscreen();}}catch{}
};
if(!document.documentElement.requestFullscreen&&!film.webkitEnterFullscreen)id('expand').hidden=true;
document.addEventListener('fullscreenchange',()=>{id('expand').title=document.fullscreenElement?'Exit full screen':'Full screen';id('expand').setAttribute('aria-label',id('expand').title);});
canvas.addEventListener('keydown',e=>{if(e.code==='Space'){e.preventDefault();toggle();}else if(e.key.startsWith('Arrow')){e.preventDefault();scene?.orbit(e.key);}else if(e.key==='Home'){e.preventDefault();reset();}});
document.addEventListener('visibilitychange',()=>{previous=0;if(document.hidden)film.pause();else{if(mode==='film'&&playing)playVideo();schedule();}});
film.addEventListener('loadedmetadata',()=>{if(mode==='film')seekVideo();});
film.addEventListener('error',()=>{if(mode==='film')say('The film could not be loaded.');});
async function fallback(){
  if(fallbackPending||lightweight)return;
  fallbackPending=true;scene=null;say('Loading 360° view…');
  try{
    const {buildTurntable}=await import('./turntable.js?art=open-mosaic');
    const replacement=canvas.cloneNode(false);canvas.after(replacement);canvas.remove();replacement.setAttribute('aria-label','360 degree turntable. Drag or use the arrow keys to turn. Scroll or pinch to zoom.');
    replacement.addEventListener('keydown',e=>{if(e.code==='Space'){e.preventDefault();toggle();}else if(e.key.startsWith('Arrow')){e.preventDefault();scene?.orbit(e.key);}else if(e.key==='Home'){e.preventDefault();reset();}});
    scene=await buildTurntable(replacement,value=>{angle=((value%1)+1)%1;clock=angle*loop;showAngle(angle);},openTile);
    lightweight=true;id('mode-3d').textContent='360° view';body.classList.add('ready');scene.draw(angle*tau,clock);setMode(mode);say('');
  }catch(error){
    console.warn('Turntable unavailable',error);unavailable=true;id('mode-3d').disabled=true;id('mode-3d').title='3D graphics are unavailable in this browser';setMode('film');id('hint').textContent='Playing the rendered 3D scene';
  }finally{fallbackPending=false;}
}
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();fallback();});
showPlay();setMode('3d');
try{const {buildScene}=await import('./scene.js?art=open-mosaic');scene=await buildScene(canvas,openTile);scene.draw(0,0);body.classList.add('ready');if(mode==='3d')say('');previous=0;schedule();}
catch(error){console.error('Interactive scene unavailable',error);fallback();}
