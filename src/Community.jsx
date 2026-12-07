import {useState} from 'react';
import {Bookmark,Flag,Globe2,Heart,LockKeyhole,MessageCircle,Pencil,Send,Sparkles,Trash2} from 'lucide-react';
import {Avatar} from './Messages.jsx';
import {Dialog,shortDate} from './Shared.jsx';

export function PostCard({post,open,author,like,save,showVisibility=false}) {
  const [busy,setBusy]=useState('');
  async function change(kind,fn){if(busy)return;setBusy(kind);try{await fn(post.id);}finally{setBusy('');}}
  return <article className={'dream-card'+(post.imageUrl?' illustrated':' text-only')}>
    <header className="card-header"><button className="author-line" onClick={()=>author(post.author)}><Avatar person={post.author}/><span><b>{post.author.name}</b><small>@{post.author.handle}</small></span></button><span>{post.isSample&&<small>Fictional dream</small>}{showVisibility&&(post.visibility==='private'?<LockKeyhole size={14} aria-label="Private"/>:<Globe2 size={14} aria-label="Public"/>)}{shortDate(post.createdAt)}</span></header>
    {post.imageUrl&&<button className="art-button" aria-label={'Read '+post.title} onClick={()=>open(post)}><img src={post.imageUrl} loading="lazy" alt={'Dream art for '+post.title}/></button>}
    <div className="card-story"><span className="kind-label">{post.kind}</span><h2><button onClick={()=>open(post)}>{post.title}</button></h2><p>{post.text}</p></div>
    <footer className="card-actions">{post.visibility==='public'&&<><button className={post.liked?'liked':''} aria-pressed={post.liked} aria-label={'Like '+post.title} disabled={!!busy} onClick={()=>change('like',like)}><Heart fill={post.liked?'currentColor':'none'}/>{post.likes||0}</button><button onClick={()=>open(post)} aria-label={'Comments on '+post.title}><MessageCircle/>{post.comments?.length||0}</button><button className="save" disabled={!!busy} aria-label={'Bookmark '+post.title} aria-pressed={post.saved} onClick={()=>change('save',save)}><Bookmark fill={post.saved?'currentColor':'none'}/></button></>}{post.visibility==='private'&&<button onClick={()=>open(post)}><LockKeyhole size={15}/> Open private entry</button>}</footer>
  </article>;
}
export function DreamDetail({post,user,onClose,comment,edit,remove,report}){
  const [text,setText]=useState(''),[pending,setPending]=useState(false),[error,setError]=useState('');const own=post.author?.id===user.id;
  async function send(e){e.preventDefault();if(!text.trim()||pending)return;setPending(true);setError('');try{await comment(post.id,text.trim());setText('');}catch(err){setError(err.message);}finally{setPending(false);}}
  return <Dialog title={post.title} onClose={onClose} wide><div className="detail"><p className="kind-label">{post.kind} · {post.mood}</p><h2>{post.title}</h2>
    <div className="author-line static"><Avatar person={post.author}/><span><b>{post.author.name}</b><small>{shortDate(post.createdAt)} · {post.visibility==='private'?'Private journal':'Community post'}</small></span></div>
    {post.imageUrl&&<img className="detail-image" src={post.imageUrl} alt={'Artwork for '+post.title}/>}<p className="detail-prose">{post.text}</p>
    {post.interpretation&&<blockquote><span><Sparkles size={15}/>Symbolic reading</span><p>{post.interpretation}</p></blockquote>}{post.tags?.length>0&&<p className="tags">{post.tags.map(tag=><span key={tag}>#{tag}</span>)}</p>}
    <div className="row">{own?<><button className="button subtle" onClick={()=>edit(post)}><Pencil/>Edit entry</button><button className="button outline" onClick={()=>remove(post)}><Trash2/>Delete</button></>:<button className="quiet-button" onClick={()=>report('dream',post.id)}><Flag size={16}/>Report dream</button>}</div>
    {post.visibility==='public'&&<section className="comments"><h3>Comments</h3>{(post.comments||[]).map(c=><div key={c.id}><Avatar person={c.author}/><p><b>{c.author?.name||'Dreamer'}</b>{c.text}</p></div>)}
      <form onSubmit={send} className="row"><input aria-label="Comment text" placeholder="Write a comment…" value={text} maxLength={1000} onChange={e=>setText(e.target.value)}/><button className="button subtle" disabled={pending||!text.trim()} aria-label="Send comment"><Send size={17}/></button></form></section>}
    {error&&<p className="form-error" role="alert">{error}</p>}</div></Dialog>;
}
export function Report({target,onClose,onSend}){
  const [reason,setReason]=useState(''),[pending,setPending]=useState(false),[error,setError]=useState('');
  return <Dialog title={'Report '+target.type} onClose={onClose}><h2>Report {target.type}</h2><form className="form-stack" onSubmit={async e=>{e.preventDefault();setPending(true);try{await onSend(reason);}catch(err){setError(err.message);}finally{setPending(false);}}}><label>What should the team review?<textarea rows={4} minLength={3} maxLength={500} required value={reason} onChange={e=>setReason(e.target.value)}/></label>{error&&<p className="form-error" role="alert">{error}</p>}<button className="button" disabled={pending||reason.trim().length<3}>Send report</button></form></Dialog>;
}
