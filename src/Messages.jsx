import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, MessageCircle, Search, Send, LoaderCircle } from 'lucide-react';
import { api } from './api.js';

export function Avatar({ person, large = false }) {
  const [failed,setFailed] = useState('');
  const src = person?.avatarUrl;
  const initials = person?.avatar || (person?.name || 'Dreamer').split(/\s+/).map(s=>s[0]).slice(0,2).join('');
  return <span aria-hidden="true" className={'avatar '+(large?'avatar-large':'')} style={{'--avatar-color': person?.color || '#b4a0e9'}}>
    {src && failed!==src ? <img src={src} alt="" onError={()=>setFailed(src)}/> : String(initials).slice(0,2)}
  </span>;
}

const clock = time => new Date(time).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
const dateLabel = time => new Date(time).toLocaleDateString([], {month:'short', day:'numeric',year:'numeric'});
function requestId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]&15)|64; bytes[8] = (bytes[8]&63)|128;
  const s = Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  return [s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20)].join('-');
}

function Thread({person,userId,messageSignal,onBack,onSync}) {
  const [messages,setMessages] = useState([]);
  const [hasMore,setHasMore] = useState(false);
  const [initial,setInitial] = useState(true);
  const [older,setOlder] = useState(false);
  const [draft,setDraft] = useState('');
  const [sending,setSending] = useState(false);
  const [fetchError,setFetchError] = useState('');
  const [writeError,setWriteError] = useState('');
  const [retry,setRetry] = useState(0);
  const list = useRef(null);
  const stickToBottom = useRef(true);
  const retryMessage = useRef(null);
  const marked = useRef(0);
  const reading = useRef(0);
  const active = useRef(false);
  const paging = useRef(false);
  const latestReceived = useRef(0);
  const privateRef = useRef(null);
  useEffect(()=>{active.current=true;return ()=>{active.current=false;};},[]);
  function merge(rows) {
    setMessages(old=>{
      const byId = new Map(old.map(m=>[m.id,m]));
      for(const message of rows) byId.set(message.id,message);
      return [...byId.values()].sort((a,b)=>a.id-b.id);
    });
  }
  useEffect(()=>{
    let current = true;
    async function readThread() {
      try {
        const result = await api.messages(person.id);
        if(!current) return;
        const newest=result.messages.at(-1)?.id || 0;
        const oldest=result.messages[0]?.id || 0;
        // A busy conversation may advance an entire page while the client is offline.
        // Restart pagination at the new window so every intervening message is reachable.
        if(result.hasMore && latestReceived.current && oldest>latestReceived.current) {
          paging.current=false;
          setMessages(result.messages);
        } else {
          merge(result.messages);
        }
        latestReceived.current=Math.max(latestReceived.current,newest);
        if(!paging.current) setHasMore(result.hasMore);
        setFetchError('');
      } catch(err){if(current) setFetchError(err.message);}
      finally {if(current) setInitial(false);}
    }
    readThread();
    return ()=>{current=false;};
  },[person.id,messageSignal,retry]);

  useEffect(()=>{
    const newest=messages.at(-1)?.id;
    if(!newest || marked.current>=newest || reading.current===newest || document.visibilityState==='hidden') return;
    reading.current=newest;
    api.read(person.id,newest).then(()=>{
      if(active.current) {
        marked.current=Math.max(marked.current,newest);
        onSync();
      }
    }).catch(err=>{if(active.current) setFetchError(err.message);}).finally(()=>{if(reading.current===newest) reading.current=0;});
  },[messages,person.id,onSync,messageSignal]);
  useEffect(()=>{
    const el=list.current;
    if(!el) return;
    if(privateRef.current!==null) {el.scrollTop=el.scrollHeight-privateRef.current;privateRef.current=null;}
    else if(stickToBottom.current) el.scrollTop=el.scrollHeight;
  },[messages]);
  async function previous() {
    setOlder(true); setFetchError('');
    try {
      const result=await api.messages(person.id,messages[0].id);
      if(!active.current) return;
      if(list.current) privateRef.current=list.current.scrollHeight-list.current.scrollTop;
      paging.current=true;
      merge(result.messages);
      setHasMore(result.hasMore);
    } catch(err){if(active.current) setFetchError(err.message);}
    finally {if(active.current) setOlder(false);}
  }
  async function send(e) {
    e.preventDefault();
    const text=draft.trim();
    if(!text||sending) return;
    setSending(true); setWriteError('');
    if(retryMessage.current?.text!==text) retryMessage.current={text,id:requestId()};
    try {
      const message = await api.send(person.id,text,retryMessage.current.id);
      if(!active.current) return;
      stickToBottom.current=true;
      merge([message]); setDraft(''); retryMessage.current=null; onSync();
    } catch(err){if(active.current) setWriteError(err.message);}
    finally {if(active.current) setSending(false);}
  }
  return <section className="dm-thread" aria-label={'Conversation with '+person.name}>
    <header className="dm-header"><button className="icon-button dm-back" type="button" onClick={onBack} aria-label="Back to conversations"><ChevronLeft/></button>
      <Avatar person={person}/><div><h3>{person.name}</h3><p>@{person.handle}</p></div></header>
    <div className="dm-log" ref={list} onScroll={()=>{const el=list.current;if(el) stickToBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<95;}}>
      {hasMore&&<button className="text-button dm-older" disabled={older} onClick={previous}>{older?'Loading…':'Load earlier messages'}</button>}
      {initial&&<p className="dm-hint" role="status">Opening conversation…</p>}
      {!initial&&!fetchError&&!messages.length&&<div className="dm-empty"><MessageCircle size={29}/><h3>Say hello to {person.name.split(' ')[0]}.</h3><p>Your first message starts this conversation.</p></div>}
      <ol aria-label="Messages">{messages.map((m,i)=><li key={m.id} className={m.senderId===userId?'dm-mine':'dm-theirs'}>
        {(i===0||dateLabel(messages[i-1].createdAt)!==dateLabel(m.createdAt))&&<div className="dm-date">{dateLabel(m.createdAt)}</div>}
        <p className="dm-bubble">{m.text}</p><time dateTime={m.createdAt}>{m.senderId===userId?'You':person.name.split(' ')[0]} · {clock(m.createdAt)}</time>
      </li>)}</ol>
    </div>
    {fetchError&&<div className="dm-error" role="alert">{fetchError} <button className="text-button" onClick={()=>setRetry(n=>n+1)}>Retry</button></div>}
    {writeError&&<div className="dm-error" role="alert">{writeError}</div>}
    <form className="dm-compose" onSubmit={send}>
      <label className="sr-only" htmlFor="dm-text">Message to {person.name}</label>
      <textarea id="dm-text" value={draft} onChange={e=>setDraft(e.target.value)} placeholder={'Message '+person.name.split(' ')[0]+'…'} maxLength={2000} rows={2} disabled={sending}/>
      <button className="button" aria-label="Send message" disabled={sending||!draft.trim()}>{sending?<LoaderCircle size={18} className="spin"/>:<Send size={18}/>}<span>Send</span></button>
    </form>
  </section>;
}

export default function Messages({userId,threads,signal,inboxError,onSync,connected,initialPeer}) {
  const [people,setPeople]=useState([]);
  const [selected,setSelected]=useState(initialPeer || null);
  const [search,setSearch]=useState('');
  const [peopleError,setPeopleError]=useState('');
  const [pending,setPending]=useState(true);
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    let current=true;
    api.people().then(result=>{if(current){setPeople(result);setPeopleError('');}}).catch(err=>{if(current)setPeopleError(err.message);}).finally(()=>{if(current)setPending(false);});
    return ()=>{current=false;};
  },[retry,signal.people]);
  const person=people.find(p=>p.id===selected)||threads.find(t=>t.peer.id===selected)?.peer;
  const history=new Map(threads.map(t=>[t.peer.id,t]));
  const all=[...threads.map(t=>t.peer),...people.filter(p=>!history.has(p.id))];
  const q=search.trim().replace(/^@/,'').toLowerCase();
  const matches=all.filter(p=>[p.name,p.handle].some(v=>v?.toLowerCase().includes(q)));
  const groups=[{name:'Conversations',items:matches.filter(p=>history.has(p.id))},{name:'Start a conversation',items:matches.filter(p=>!history.has(p.id))}];
  return <section className="messages-page"><div className="page-heading"><div><h1>Messages</h1><p>Your private conversations with other dreamers.</p></div></div>
    {connected===false&&<p className="dm-status" role="status">Reconnecting to live updates…</p>}
    <div className={'dm-grid'+(person?' dm-open':'')}>
      <aside className="dm-directory"><div className="dm-search"><Search size={17}/><input aria-label="Search people" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Find a dreamer"/></div>
        {(peopleError||inboxError)&&<p className="dm-error" role="alert">{peopleError||inboxError} <button className="text-button" onClick={()=>{setRetry(n=>n+1);onSync();}}>Retry</button></p>}
        <div className="dm-people">{groups.map(g=>g.items.length>0&&<section key={g.name}><h3>{g.name}</h3>{g.items.map(p=>{
          const thread=history.get(p.id);return <button key={p.id} className={'dm-person'+(selected===p.id?' selected':'')} onClick={()=>setSelected(p.id)} aria-pressed={selected===p.id}>
            <Avatar person={p}/><span><b>{p.name}</b><small>{thread?.lastMessage?.text||'@'+p.handle}</small></span>{thread?.unread>0&&<span className="dm-unread" aria-label={thread.unread+' unread'}>{thread.unread}</span>}
          </button>;
        })}</section>)}
        {!matches.length&&!peopleError&&!inboxError&&<p className="dm-hint">{pending?'Loading people…':q?'No matching dreamers.':'Other members will appear here.'}</p>}</div>
      </aside>
      {person?<Thread key={person.id} userId={userId} person={person} messageSignal={signal.thread} onBack={()=>setSelected(null)} onSync={onSync}/>:
        <section className="dm-choose"><MessageCircle size={36} strokeWidth={1.35}/><h3>Choose a conversation</h3><p>Select a person to read or send messages.</p></section>}
    </div>
  </section>;
}
