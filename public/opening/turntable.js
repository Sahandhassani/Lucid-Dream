// Drag-to-rotate renderer for devices without WebGL. Each image is a view of the real 3D scene.
const FRAMES=90;
const TAU=2*Math.PI;
const offsets=[0,1,-1,2,3,-2,4,5];
const wrap=n=>((n%FRAMES)+FRAMES)%FRAMES;
const unit=x=>((x%1)+1)%1;
const clamp=(value,low,high)=>Math.min(high,Math.max(low,value));
function readImage(url){
  return new Promise((resolve,reject)=>{
    const img=new Image();img.decoding='async';
    img.onload=()=>resolve(img);img.onerror=()=>reject(new Error('Unable to load '+url));img.src=url;
  });
}
const source=i=>'./assets/open-mosaic/mosaic-turntable/f'+String(i).padStart(2,'0')+'.webp';
export async function buildTurntable(canvas,onScrub,onTile){
  // A canvas that has already acquired a WebGL context cannot switch to 2D.
  const ctxNative=canvas.getContext('2d');
  const surface=ctxNative?canvas:document.createElement('canvas');
  if(!ctxNative){
    surface.setAttribute('aria-hidden','true');
    surface.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    canvas.before(surface);canvas.style.opacity='0';
  }
  const ctx=ctxNative||surface.getContext('2d');
  if(!ctx)throw new Error('Canvas rendering is unavailable');
  const frames=new Map(),pending=new Map(),failures=new Set();
  const listeners=[],touches=new Map();
  let poster=null,shown=null,desired=0,turn=0,zoom=1,disposed=false,width=0,height=0,dirty=true;
  let active=false,gestureTurn=0,lastX=0,pinchDistance=0,pinchZoom=1;
  let shownFrame=0,displayRect=null,tap=null,pickMap=null,frameZoom=1;
  const frameOf=new WeakMap();
  function readPickMap(){
    if(!pickMap)pickMap=readImage('./assets/open-mosaic/tile-pick.png').then(img=>{
      const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;
      const cx=c.getContext('2d',{willReadFrequently:true});cx.drawImage(img,0,0);
      return {pixels:cx.getImageData(0,0,c.width,c.height).data,width:c.width,cellW:c.width/10,cellH:c.height/9};
    }).catch(()=>null);
    return pickMap;
  }
  async function pickAt(x,y,frame,rect){
    if(!rect)return;
    const u=(x-rect.x)/rect.w,v=(y-rect.y)/rect.h;
    if(u<0||v<0||u>=1||v>=1)return;
    const map=await readPickMap();if(!map)return;
    const col=frame%10*map.cellW+Math.floor(u*map.cellW),row=Math.floor(frame/10)*map.cellH+Math.floor(v*map.cellH);
    const value=map.pixels[4*(row*map.width+col)];if(value>0&&value<=48)onTile?.(value-1);
  }
  const nativePoster=readImage('./assets/open-mosaic/mosaic-poster.jpg');
  const firstFrame=readImage(source(0));
  nativePoster.then(img=>{if(!disposed){poster=img;render();}}).catch(()=>{});
  firstFrame.then(img=>{if(!disposed){frameOf.set(img,0);frames.set(0,img);render();}}).catch(()=>failures.add(0));
  try{await Promise.any([nativePoster,firstFrame]);}
  catch{
    const original=document.getElementById('still');
    poster=(original?.complete&&original.naturalWidth)?original:await readImage('./assets/open-mosaic/mosaic-poster.jpg');
  }
  function trim(){
    if(frames.size<=14)return;
    const ringDist=i=>Math.min(wrap(i-desired),wrap(desired-i));
    let remove=-1,max=-1;
    for(const k of frames.keys()){const d=ringDist(k);if(d>max){remove=k;max=d;}}
    if(remove>=0)frames.delete(remove);
  }
  function fillAhead(){
    for(const offset of offsets){
      if(disposed||pending.size>=3)return;
      const i=wrap(desired+offset);
      if(frames.has(i)||pending.has(i)||failures.has(i))continue;
      const task=readImage(source(i));
      pending.set(i,task);
      task.then(img=>{if(disposed)return;frameOf.set(img,i);frames.set(i,img);trim();render();})
        .catch(()=>{failures.add(i);})
        .finally(()=>{pending.delete(i);if(!disposed)fillAhead();});
    }
  }
  function render(){
    if(disposed||!width||!height)return;
    let best=frames.get(desired);
    if(!best){for(let d=1;d<FRAMES/2;d++){best=frames.get(wrap(desired-d))||frames.get(wrap(desired+d));if(best)break;}}
    best||=poster;
    if(!best||(!dirty&&shown===best))return;
    shown=best;dirty=false;
    const scale=Math.min(width*frameZoom/best.naturalWidth,height/best.naturalHeight)*zoom;
    const w=best.naturalWidth*scale,h=best.naturalHeight*scale;
    ctx.clearRect(0,0,width,height);
    displayRect={x:(width-w)/2,y:(height-h)/2,w,h};shownFrame=frameOf.get(best)||0;
    ctx.drawImage(best,displayRect.x,displayRect.y,w,h);
  }
  function resize(){
    const dpr=Math.min(devicePixelRatio||1,1.5);
    const w=Math.round(canvas.clientWidth*dpr),h=Math.round(canvas.clientHeight*dpr);
    if(!w||!h||(width===w&&height===h))return;
    frameZoom=parseFloat(getComputedStyle(canvas).getPropertyValue('--portrait-zoom'))||1;
    width=w;height=h;surface.width=w;surface.height=h;dirty=true;render();
  }
  function draw(angle){
    turn=unit(angle/TAU);const next=wrap(Math.round(turn*FRAMES));
    if(desired!==next){desired=next;fillAhead();}
    render();
  }
  function scrub(turns){turn=unit(turns);draw(turn*TAU);onScrub?.(turn);}
  function scaleTo(value){zoom=clamp(value,.72,3);dirty=true;render();}
  function home(){scaleTo(1);scrub(0);}
  function orbit(key){
    if(key==='ArrowLeft')scrub(turn-1/36);
    else if(key==='ArrowRight')scrub(turn+1/36);
    else if(key==='ArrowUp')scaleTo(zoom*1.12);
    else if(key==='ArrowDown')scaleTo(zoom/1.12);
  }
  function on(type,fn,options){canvas.addEventListener(type,fn,options);listeners.push([type,fn,options]);}
  function distance(){const t=touches.values(),a=t.next().value,b=t.next().value;return Math.hypot(a[0]-b[0],a[1]-b[1]);}
  on('pointerdown',e=>{
    if(e.pointerType==='mouse'&&e.button!==0)return;
    touches.set(e.pointerId,[e.clientX,e.clientY]);canvas.setPointerCapture?.(e.pointerId);
    active=true;gestureTurn=turn;lastX=e.clientX;tap=touches.size===1?{x:e.clientX,y:e.clientY,id:e.pointerId,frame:shownFrame}:null;
    if(touches.size===2){pinchDistance=distance();pinchZoom=zoom;}
    e.preventDefault();
  });
  on('pointermove',e=>{
    if(!active||!touches.has(e.pointerId))return;
    touches.set(e.pointerId,[e.clientX,e.clientY]);
    if(tap&&Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>6)tap=null;
    if(touches.size===2){if(pinchDistance>2)scaleTo(pinchZoom*distance()/pinchDistance);}
    else if(touches.size===1){gestureTurn+=(e.clientX-lastX)/Math.max(190,canvas.clientWidth*.78);lastX=e.clientX;scrub(gestureTurn);}
  });
  const release=e=>{
    if(!touches.delete(e.pointerId))return;
    if(e.type==='pointerup'&&tap&&e.pointerId===tap.id){
      const rect=canvas.getBoundingClientRect();
      pickAt((e.clientX-rect.left)*width/rect.width,(e.clientY-rect.top)*height/rect.height,shownFrame,displayRect);
    }
    tap=null;
    if(!touches.size)active=false;
    else if(touches.size===1){lastX=touches.values().next().value[0];gestureTurn=turn;}
  };
  on('pointerup',release);on('pointercancel',release);on('lostpointercapture',release);
  on('wheel',e=>{
    e.preventDefault();const magnitude=e.deltaMode===1?16:e.deltaMode===2?canvas.clientHeight:1;
    scaleTo(zoom*Math.exp(-clamp(e.deltaY*magnitude,-150,150)*.0025));
  },{passive:false});
  const ro=new ResizeObserver(resize);ro.observe(canvas);resize();fillAhead();render();
  function dispose(){
    disposed=true;ro.disconnect();
    for(const [type,fn,opts] of listeners)canvas.removeEventListener(type,fn,opts);
    if(surface!==canvas){surface.remove();canvas.style.opacity='';}
    frames.clear();touches.clear();poster=null;shown=null;
  }
  return {draw,home,orbit,dispose};
}
