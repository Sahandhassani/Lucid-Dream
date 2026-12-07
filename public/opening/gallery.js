export function setupGallery(onOpen,onClose){
  const get=id=>document.getElementById(id);
  const dialog=get('tile-dialog'),grid=get('tile-grid'),detail=get('tile-detail'),picture=get('tile-image');
  let tiles=[],loading=null,active=-1,last=-1,origin=null;
  async function load(){
    if(tiles.length)return;
    if(!loading)loading=fetch('./assets/tiles/gallery.json').then(r=>{if(!r.ok)throw new Error('Gallery unavailable');return r.json();}).then(entries=>{
      tiles=entries;const fragment=document.createDocumentFragment();
      for(const [i,tile] of tiles.entries()){
        const button=document.createElement('button');button.type='button';button.setAttribute('aria-label',tile.title);
        const img=new Image();img.loading='lazy';img.decoding='async';img.src=tile.src;img.alt='';button.appendChild(img);
        button.onclick=()=>show(i);fragment.appendChild(button);
      }
      grid.replaceChildren(fragment);
    }).catch(()=>{loading=null;throw new Error('Gallery unavailable');});
    return loading;
  }
  function show(index){
    if(!tiles.length)return;
    active=(index+tiles.length)%tiles.length;last=active;
    const t=tiles[active];picture.src=t.src;picture.alt=t.title;
    get('tile-caption').textContent=t.title;get('gallery-title').textContent='Dream tile '+(active+1)+' of '+tiles.length;
    grid.hidden=true;detail.hidden=false;get('tile-back').focus({preventScroll:true});
  }
  function browse(){
    active=-1;detail.hidden=true;grid.hidden=false;get('gallery-title').textContent='Dream tiles';
    if(last>=0&&grid.children[last])grid.children[last].focus({preventScroll:true});
  }
  async function open(index){
    if(!dialog.open){origin=document.activeElement;dialog.showModal();onOpen();get('tile-close').focus();}
    try{await load();if(!dialog.open)return;if(Number.isInteger(index))show(index);else browse();}
    catch{get('gallery-title').textContent='Dream tiles could not load';}
  }
  get('browse-tiles').onclick=()=>open();
  get('tile-close').onclick=()=>dialog.close();get('tile-back').onclick=browse;
  get('tile-next').onclick=()=>show(active+1);get('tile-prev').onclick=()=>show(active-1);
  dialog.addEventListener('keydown',e=>{if(active<0)return;if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();show(active+(e.key==='ArrowRight'?1:-1));}});
  dialog.addEventListener('click',e=>{if(e.target!==dialog)return;const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();});
  dialog.addEventListener('close',()=>{onClose();if(origin&&origin.isConnected)origin.focus({preventScroll:true});});
  return open;
}
