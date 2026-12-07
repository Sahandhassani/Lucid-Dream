import * as THREE from 'three';
import { GLTFLoader } from './vendor/loaders/GLTFLoader.js';
import { OrbitControls } from './vendor/controls/OrbitControls.js';

function studioReflections(renderer) {
  const width=192,height=96,pixels=new Float32Array(width*height*4);
  const softboxes=[
    [[-.8,.84,.6],[3.3,2.4,2.1],8],[[.8,.6,.3],[2,2.4,3.2],12],
    [[-.25,.2,-.95],[.8,.43,2.5],23],[[.94,-.15,-.2],[.2,1.25,1.85],26],
    [[-.2,-.58,.8],[.75,.38,.48],10],[[0,1,0],[2,2.1,2.5],16]
  ].map(([direction,color,power])=>({dir:new THREE.Vector3(...direction).normalize(),color,power}));
  const n=new THREE.Vector3();
  for(let y=0;y<height;y++){
    const theta=Math.PI*((y+.5)/height-.5);
    for(let x=0;x<width;x++){
      const phi=2*Math.PI*((x+.5)/width-.5);
      n.set(Math.cos(theta)*Math.cos(phi),Math.sin(theta),Math.cos(theta)*Math.sin(phi));
      const k=(y*width+x)*4;pixels.set([.085,.073,.12,1],k);
      for(const {dir,color,power} of softboxes){const brightness=Math.pow(Math.max(0,n.dot(dir)),power);for(let c=0;c<3;c++)pixels[k+c]+=color[c]*brightness;}
    }
  }
  const texture=new THREE.DataTexture(pixels,width,height,THREE.RGBAFormat,THREE.FloatType);
  texture.mapping=THREE.EquirectangularReflectionMapping;texture.needsUpdate=true;
  const pmrem=new THREE.PMREMGenerator(renderer),env=pmrem.fromEquirectangular(texture);
  texture.dispose();pmrem.dispose();return env;
}
export async function buildScene(canvas,onTile) {
  const renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'high-performance'});
  renderer.setClearColor(0,0);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.10;
  const scene=new THREE.Scene();scene.environment=studioReflections(renderer).texture;
  const camera=new THREE.PerspectiveCamera(26,1,.08,100);
  const controls=new OrbitControls(camera,canvas);controls.enableDamping=true;controls.dampingFactor=.1;controls.enablePan=false;controls.zoomSpeed=.85;controls.rotateSpeed=.6;controls.minPolarAngle=.08;controls.maxPolarAngle=Math.PI-.08;
  controls.mouseButtons.LEFT=THREE.MOUSE.ROTATE;controls.mouseButtons.RIGHT=THREE.MOUSE.ROTATE;
  controls.touches.ONE=THREE.TOUCH.ROTATE;controls.touches.TWO=THREE.TOUCH.DOLLY_PAN;
  scene.add(new THREE.HemisphereLight(0xffe6ed,0x76658c,.68));
  function key(hex,intensity,position){const l=new THREE.DirectionalLight(hex,intensity);l.position.set(...position);scene.add(l);}
  key(0xffede0,2.15,[-3,6,4]);key(0xe3e4ff,1.05,[3,2.5,3]);key(0xac74ff,1.8,[-2,3,-3]);key(0x7ac5dd,1.30,[4,1,-3]);key(0xfbbaa5,.25,[-2,-2,2]);
  const model=await new GLTFLoader().loadAsync('assets/open-mosaic/lucid-dream-mosaic.glb');
  // Lighting and camera belong to this viewer. The reusable GLB includes its own animation.
  const sculpture=new THREE.Group();
  model.scene.traverse(node=>{if(node.isLight)node.visible=false;});
  sculpture.add(model.scene);scene.add(sculpture);
  const raycaster=new THREE.Raycaster(),pointer=new THREE.Vector2();
  const touches=new Set();let contact=null;
  canvas.addEventListener('pointerdown',event=>{
    touches.add(event.pointerId);
    contact=touches.size===1?{id:event.pointerId,x:event.clientX,y:event.clientY}:null;
  });
  canvas.addEventListener('pointermove',event=>{
    if(contact&&Math.hypot(event.clientX-contact.x,event.clientY-contact.y)>6)contact=null;
  });
  canvas.addEventListener('pointercancel',event=>{touches.delete(event.pointerId);contact=null;});
  canvas.addEventListener('pointerup',event=>{
    touches.delete(event.pointerId);
    if(!contact||event.pointerId!==contact.id||event.button>0){contact=null;return;}
    contact=null;
    const rect=canvas.getBoundingClientRect();
    pointer.set((event.clientX-rect.left)/rect.width*2-1,1-(event.clientY-rect.top)/rect.height*2);
    raycaster.setFromCamera(pointer,camera);
    const hit=raycaster.intersectObject(sculpture,true).find(h=>h.object.isMesh);
    if(!hit)return;
    const data=hit.object.userData,ids=data.tileImageIndices;
    const index=ids?.[Math.floor(hit.faceIndex/(data.trianglesPerTile||8))];
    if(Number.isInteger(index))onTile?.(index);
  });
  let width=0,height=0,homeDistance=1;
  function home(){
    const ratio=width/height, embed=document.body.classList.contains('embed');
    const footer=embed?0:(width<761?118:83),header=embed?0:64;
    const usable=Math.max(.62,(height-footer-header)/height);
    // Keep the outer brain and the image shell inside the phone viewport at every rotation.
    const viewHeight=Math.max(3.81/usable,4.03/ratio);
    homeDistance=viewHeight/(2*Math.tan(THREE.MathUtils.degToRad(camera.fov)/2));
    controls.minDistance=homeDistance*.42;controls.maxDistance=homeDistance*2.1;
    const dir=new THREE.Vector3(.0795,.2453,.9662).normalize(),target=new THREE.Vector3();
    const verticalOffset=embed?0:(footer-header)*viewHeight/(2*height);
    target.addScaledVector(new THREE.Vector3(0,dir.z,-dir.y).normalize(),-verticalOffset);
    controls.target.copy(target);camera.position.copy(target).addScaledVector(dir,homeDistance);camera.lookAt(target);controls.update();controls.saveState();
  }
  function resize(){
    const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h||(w===width&&h===height))return;
    width=w;height=h;renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,w<720?1.5:1.65));renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();home();
  }
  resize();const observer=new ResizeObserver(resize);observer.observe(canvas);
  function orbit(key){
    const v=camera.position.clone().sub(controls.target),s=new THREE.Spherical().setFromVector3(v);
    if(key==='ArrowLeft')s.theta-=.13;else if(key==='ArrowRight')s.theta+=.13;else if(key==='ArrowUp')s.phi-=.10;else if(key==='ArrowDown')s.phi+=.10;else return;
    s.makeSafe();camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(s));controls.update();
  }
  const lastPosition=new THREE.Vector3(),lastOrientation=new THREE.Quaternion();
  let lastAngle=NaN,lastTime=NaN,lastWidth=0,lastHeight=0;
  return {home,orbit,draw(angle,time){
    resize();controls.update();
    if(angle===lastAngle&&time===lastTime&&lastWidth===width&&lastHeight===height&&camera.position.equals(lastPosition)&&camera.quaternion.equals(lastOrientation))return;
    sculpture.rotation.y=angle;renderer.render(scene,camera);
    lastPosition.copy(camera.position);lastOrientation.copy(camera.quaternion);lastAngle=angle;lastTime=time;lastWidth=width;lastHeight=height;
  }};
}
