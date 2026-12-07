import {useRef,useState} from 'react';
import {BookOpen, Feather, Image as ImageIcon, LoaderCircle, LockKeyhole, Palette, Sparkles, X} from 'lucide-react';
import {artStyles} from './data.js';
import {api} from './api.js';

export const dreamKinds=['Dream','Lucid dream','Recurring dream','Dream art','Reflection'];
const blank={title:'',text:'',mood:'Wonder',kind:'Dream',visibility:'private',tags:[],interpretation:'',imageUrl:'',researchShare:false};
export default function Studio({entry,aiConfigured,user,wallet,onWallet,onSaved,onCancel}) {
  const [draft,setDraft]=useState({...blank,...entry}),[style,setStyle]=useState('ethereal');
  const [tags,setTags]=useState((entry?.tags||[]).join(', ')),[consent,setConsent]=useState(false);
  const [busy,setBusy]=useState(''),[error,setError]=useState(''),[success,setSuccess]=useState('');
  const retries=useRef({}), operation=useRef(false);
  const update=(key,value)=>setDraft(d=>({...d,[key]:value}));
  const n=draft.text.trim().length;
  async function generate(task){
    if(operation.current)return;operation.current=true;
    setBusy(task);setError('');setSuccess('');
    const signature=JSON.stringify([task,draft.text,task==='art'?style:'']);
    if(!retries.current[signature]) retries.current[signature]=crypto.randomUUID();
    try{
      const result=await api.generateDream({task,text:draft.text,style,requestId:retries.current[signature],aiConsent:consent});
      if(task==='reading') {setDraft(d=>({...d,interpretation:result.interpretation,title:d.title||result.title}));if(!tags.trim()&&result.tags?.length)setTags(result.tags.join(', '));}
      else if(result.imageUrl) update('imageUrl',result.imageUrl);
      delete retries.current[signature];setSuccess('Complete · 1 Dream Dust used. Save your entry to keep the result.');
     } catch(err) {
      if(err.code==='ai_failed') delete retries.current[signature];
      setError(err.message);
    } finally {
      operation.current=false;setBusy('');await onWallet();
    }
  }
  async function save(e){
    e.preventDefault();if(operation.current)return;operation.current=true;setBusy('save');setError('');
    try{
      const payload={...draft,title:draft.title.trim()||draft.text.trim().slice(0,58),tags:[...new Set(tags.split(',').map(t=>t.trim().replace(/^#/,'')).filter(Boolean))]};
      if(payload.tags.length>10||payload.tags.some(t=>t.length>32))throw new Error('Use up to 10 tags, each 32 characters or fewer.');
      if(!user.researchConsent)payload.researchShare=false;
      const result=entry?.id?await api.updateDream(entry.id,payload):await api.saveDream(payload);
      await onSaved(result.dream);
    }catch(err){setError(err.message);}finally{setBusy('');operation.current=false;}
  }
  const disabledAI=!!busy||!aiConfigured||!consent||n<3||n>8000||!wallet||wallet.balance<1;
  return <section className="studio-page"><header className="screen-intro"><h1>{entry?.id?'Edit your dream':'Record a dream'}</h1><p>Start with whatever you can remember.</p></header>
    <form onSubmit={save} className="studio-form">
    <fieldset disabled={!!busy}><div className="paper-panel form-stack"><label>Title <small>optional</small><input value={draft.title} onChange={e=>update('title',e.target.value)} maxLength={160} placeholder="A garden above the clouds"/></label>
      <label>Your dream<textarea value={draft.text} onChange={e=>update('text',e.target.value)} rows={7} required maxLength={12000} placeholder="Last night I dreamed…"/></label>
      <div className="pair"><label>Dream type<select value={draft.kind} onChange={e=>update('kind',e.target.value)}>{[...new Set([...dreamKinds,draft.kind])].map(s=><option key={s}>{s}</option>)}</select></label>
      <label>Mood<select value={draft.mood} onChange={e=>update('mood',e.target.value)}>{[...new Set(['Wonder','Peaceful','Curious','Joyful','Confused','Uneasy','Intense',draft.mood])].map(s=><option key={s}>{s}</option>)}</select></label></div>
      <label>Tags <small>separate with commas</small><input value={tags} onChange={e=>setTags(e.target.value)} maxLength={330} placeholder="garden, flying, home"/></label></div>
      <section className="paper-panel form-stack"><div className="panel-heading"><Sparkles/><h2>Dream studio</h2></div><p className="muted">Try a coffee-cup-style reading in the language you wrote, or illustrate a scene. Each action uses 1 Dream Dust.</p>
      {aiConfigured?<><label className="check"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/><span>Allow OpenAI to process this entry when I request a reading or image.</span></label>
      {(n<3||n>8000)&&<p className="help">Write 3–8,000 characters to use the AI studio.</p>}</>:<p className="notice">Live AI is currently offline. You can write your own reading and save your journal entry.</p>}
      <div className="studio-buttons"><button type="button" className="button subtle" disabled={disabledAI} onClick={()=>generate('reading')}>{busy==='reading'?<LoaderCircle className="spin"/>:<Feather/>}Read my dream · 1</button>
      <label className="art-style">Art style<select value={style} onChange={e=>setStyle(e.target.value)}>{artStyles.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <button type="button" className="button subtle" disabled={disabledAI} onClick={()=>generate('art')}>{busy==='art'?<LoaderCircle className="spin"/>:<Palette/>}Create art · 1</button></div>
      <label>Symbolic reading <small>optional · editable</small><textarea value={draft.interpretation} onChange={e=>update('interpretation',e.target.value)} rows={3} maxLength={6000} placeholder="Add a thought of your own, or request a reading."/></label>
      {draft.imageUrl&&<figure className="generated-preview"><img src={draft.imageUrl} alt="Art attached to this dream"/><button type="button" className="button subtle" onClick={()=>update('imageUrl','')}><X size={16}/>Remove art</button></figure>}
      {success&&<p role="status" className="notice">{success}</p>}</section>
      <div className="paper-panel form-stack"><label>Visibility<select value={draft.visibility} onChange={e=>update('visibility',e.target.value)}><option value="private">Private · only my journal</option><option value="public">Public · share with the community</option></select></label>
      {draft.visibility==='public'&&<p className="help">Members can see your original dream, reading and any attached art.</p>}
      {user.researchConsent&&<label className="check"><input type="checkbox" checked={!!draft.researchShare} onChange={e=>update('researchShare',e.target.checked)}/><span>Include this entry in the voluntary research collection.</span></label>}
      <div className="row"><button className="button" disabled={!n||!!busy}>{busy==='save'?<LoaderCircle className="spin"/>:draft.visibility==='private'?<LockKeyhole/>:<BookOpen/>}{draft.visibility==='private'?'Save to journal':'Publish dream'}</button>{entry?.id&&<button className="button subtle" type="button" onClick={onCancel}>Cancel edit</button>}</div></div>
    </fieldset>{error&&<p className="form-error" role="alert">{error}</p>}
    </form></section>;
}
