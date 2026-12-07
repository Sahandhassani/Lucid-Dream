import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {BookOpen,Bookmark,Compass,Feather,Flag,Home,LockKeyhole,MessageCircle,Plus,Search,Send,Settings2,Sparkles,UserRound,Wallet as WalletIcon,X} from 'lucide-react';
import {api,sessionChanged} from './api.js';
import Messages,{Avatar} from './Messages.jsx';
import Access from './Access.jsx';
import Studio,{dreamKinds} from './Studio.jsx';
import Wallet from './Wallet.jsx';
import Settings from './Settings.jsx';
import {DreamDetail,PostCard,Report} from './Community.jsx';
import {Brand,Dialog,Empty,TERMS_VERSION,formatNumber} from './Shared.jsx';
const emptySession={user:null,registrationOpen:false,aiConfigured:false};
const nav=[['following','Following',Home],['explore','Explore',Compass],['create','Create',Plus],['wallet','Wallet',WalletIcon],['profile','Profile',UserRound]];
const pages=new Set([...nav.map(tab=>tab[0]),'messages']);
function currentPage(){const value=location.hash.slice(1);return pages.has(value)?value:'following';}
export default function App() {
  const [session,setSession] = useState(emptySession);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const ticket = useRef(0);
  const replaceSession = useCallback(next=>{
    sessionChanged(); ticket.current++;
    setSession(next); setError(''); setLoading(false);
  },[]);
  const verify = useCallback(async()=>{
    const sequence=++ticket.current;
    try {
      const next=await api.session();
      if(sequence===ticket.current){setSession(next);setError('');}
    } catch(err) {if(sequence===ticket.current) setError(err.message);}
    finally {if(sequence===ticket.current) setLoading(false);}
  },[]);
  useEffect(()=>{
    verify();
    const expire=()=>{replaceSession(emptySession); verify();};
    const visible=()=>{if(document.visibilityState==='visible') verify();};
    window.addEventListener('astral-session-expired',expire);
    document.addEventListener('visibilitychange',visible);
    window.addEventListener('pageshow',verify);
    return ()=>{ticket.current++;window.removeEventListener('astral-session-expired',expire);document.removeEventListener('visibilitychange',visible);window.removeEventListener('pageshow',verify);};
  },[verify,replaceSession]);
  async function auth(signup,fields) {
    const user = signup ? await api.register(fields) : await api.login(fields.identifier,fields.password);
    replaceSession({...session,user}); await verify();
  }
  async function changePassword(currentPassword,newPassword) {
    const user=await api.changePassword(currentPassword,newPassword);
    replaceSession({...session,user});
  }
  async function logout() {await api.logout();replaceSession({...session,user:null});}
  if(!session.user || session.user.mustChangePassword || session.user.termsVersion!==TERMS_VERSION) {
    return <Access key={session.user?.id || 'login'} session={session} loading={loading} connectionError={error} retry={verify}
      onAccept={async()=>{await api.acceptTerms();await verify();}} onSubmit={auth} onPassword={changePassword} onLogout={logout}/>;
  }
  return <Dreamspace key={session.user.id} session={session} checkSession={verify} onLogout={logout} onPassword={changePassword}
    onUser={user=>replaceSession({...session,user})} onDeleted={()=>replaceSession({...session,user:null})}/>;
}

function Dreamspace({session,checkSession,onLogout,onPassword,onUser,onDeleted}) {
  const user=session.user;
  const [content,setContent]=useState({feed:[],following:[],saved:[],journal:[],people:[]});
  const [page,setPage]=useState(currentPage),[query,setQuery]=useState(''),[filter,setFilter]=useState('All'),[profileTab,setProfileTab]=useState('Journal');
  const [detail,setDetail]=useState(null),[member,setMember]=useState(null),[settings,setSettings]=useState(false),[report,setReport]=useState(null),[confirm,setConfirm]=useState(null);
  const [entry,setEntry]=useState(null),[studioVersion,setStudioVersion]=useState(0);
  const [error,setError]=useState(''),[loaded,setLoaded]=useState(false),[notice,setNotice]=useState('');
  const [wallet,setWallet]=useState(null),[walletError,setWalletError]=useState('');
  const [threads,setThreads]=useState([]),[inboxError,setInboxError]=useState(''),[peer,setPeer]=useState(null);
  const [signal,setSignal]=useState({people:0,thread:0}),[connected,setConnected]=useState(null);
  const pagesRead=useRef({explore:1,following:1}),loadingOlder=useRef(false);
  const [paging,setPaging]=useState(false);
  const feedSerial=useRef(0),walletSerial=useRef(0),inboxSerial=useRef(0),memberSerial=useRef(0);
  const refresh=useCallback(async()=>{
    const key=++feedSerial.current;try{const result=await api.content({...pagesRead.current});if(key===feedSerial.current){setContent(result);setError('');}}
    catch(err){if(key===feedSerial.current)setError(err.message);}finally{if(key===feedSerial.current)setLoaded(true);}
  },[]);
  async function older(scope) {
    const cursor=content.cursors?.[scope];if(!cursor||loadingOlder.current)return;
    loadingOlder.current=true;setPaging(true);
    const key=feedSerial.current;
    try {
      const next=await api.feedPage(scope,cursor);pagesRead.current[scope]++;
      if(key!==feedSerial.current){await refresh();return;}
      const field=scope==='following'?'following':'feed';
      setContent(old=>{
        const merged=new Map(old[field].map(post=>[post.id,post]));
        for(const post of next.posts)merged.set(post.id,post);
        return {...old,[field]:[...merged.values()],cursors:{...old.cursors,[scope]:next.nextCursor}};
      });
    } catch(err) {setNotice(err.message);} finally {loadingOlder.current=false;setPaging(false);}
  }
  function olderButton(scope){return content.cursors?.[scope]&&<button className="button subtle load-older" disabled={paging} onClick={()=>older(scope)}>{paging?'Loading…':'Load older dreams'}</button>;}
  const reloadWallet=useCallback(async()=>{
    const key=++walletSerial.current;try{const result=await api.wallet();if(key===walletSerial.current){setWallet(result);setWalletError('');}}
    catch(err){if(key===walletSerial.current)setWalletError(err.message);}
  },[]);
  const syncInbox=useCallback(async()=>{
    const key=++inboxSerial.current;try{const list=await api.inbox();if(key===inboxSerial.current){setThreads(list);setInboxError('');}}catch(err){if(key===inboxSerial.current)setInboxError(err.message);}
  },[]);
  useEffect(()=>{
    const sync=()=>{refresh();reloadWallet();syncInbox();setSignal(s=>({people:s.people+1,thread:s.thread+1}));};
    sync();
    const ev=new EventSource('/api/events');
    ev.addEventListener('ready',()=>{setConnected(true);sync();});
    ev.addEventListener('message',()=>{syncInbox();setSignal(s=>({...s,thread:s.thread+1}));});
    ev.addEventListener('read',syncInbox);ev.addEventListener('feed',refresh);
    ev.onerror=()=>{setConnected(false);checkSession();};
    const timer=setInterval(()=>{if(document.visibilityState==='visible'){if(ev.readyState!==EventSource.OPEN)sync();else reloadWallet();}},60000);
    const visible=()=>{if(document.visibilityState==='visible')sync();};
    document.addEventListener('visibilitychange',visible);
    return ()=>{ev.close();clearInterval(timer);document.removeEventListener('visibilitychange',visible);feedSerial.current++;inboxSerial.current++;walletSerial.current++;memberSerial.current++;};
  },[refresh,reloadWallet,syncInbox,checkSession]);
  useEffect(()=>{const pop=()=>{setPage(currentPage());setMember(null);setDetail(null);};window.addEventListener('hashchange',pop);return()=>window.removeEventListener('hashchange',pop);},[]);
  useEffect(()=>{window.scrollTo(0,0);},[page]);
  useEffect(()=>{if(!notice)return;const t=setTimeout(()=>setNotice(''),5000);return()=>clearTimeout(t);},[notice]);
  function go(id){memberSerial.current++;setDetail(null);setMember(null);setPage(id);if(location.hash!=='#'+id)history.pushState(null,'','#'+id);if(id==='wallet')reloadWallet();}
  function openStudio(post){setEntry(post||null);setStudioVersion(v=>v+1);go('create');}
  const publicMap=useMemo(()=>new Map([...content.saved,...content.following,...content.feed,...content.journal].map(post=>[post.id,post])),[content]);
  const activePost=detail?(publicMap.get(detail.id)||detail):null;
  async function memberPage(person){
    setDetail(null);
    if(person.id===user.id){go('profile');return;}
    const key=++memberSerial.current;
    try{const m=await api.member(person.id);if(key===memberSerial.current)setMember(m);}catch(err){if(key===memberSerial.current)setNotice(err.message);}
  }
  async function toggleFollow(person){
    try{await api.follow(person.id,!person.following);if(member?.person.id===person.id)await memberPage(person);await refresh();}
    catch(err){setNotice(err.message);}
  }
  async function action(fn){try{await fn();await refresh();}catch(err){setNotice(err.message);}}
  async function message(person){setPeer(person.id);go('messages');}
  function askRemove(post){setConfirm({title:'Delete this dream?',copy:'This removes the entry and its comments.',label:'Delete dream',run:async()=>{await api.deleteDream(post.id);setDetail(null);await refresh();}});}
  function askBlock(person){setConfirm({title:'Block @'+person.handle+'?',copy:'You can unblock this account from your profile settings.',label:'Block account',run:async()=>{await api.block(person.id,true);setMember(null);setDetail(null);await refresh();await syncInbox();setSignal(s=>({people:s.people+1,thread:s.thread+1}));}});}
  function postCard(post){return <PostCard key={post.id} post={post} open={setDetail} author={memberPage} like={id=>action(()=>api.toggleLike(id))} save={id=>action(()=>api.toggleSave(id))} showVisibility={page==='profile'}/>;}
  function suggest(person){return <div className="suggestion" key={person.id}><button className="author-line" onClick={()=>memberPage(person)}><Avatar person={person}/><span><b>{person.name}</b><small>@{person.handle}</small></span></button><button className="follow-button" aria-label={(person.following?'Unfollow ':'Follow ')+person.name} onClick={()=>toggleFollow(person)}>{person.following?'Following':'Follow'}</button></div>;}
  const q=query.toLocaleLowerCase().trim().replace(/^#/,'');
  const matches=content.feed.filter(p=>(filter==='All'||p.kind===filter||(filter==='Recurring dream'&&p.tags?.some(tag=>tag.toLowerCase()==='recurring')))&&(q===''||[p.title,p.text,p.author?.handle,p.author?.name,...(p.tags||[])].join(' ').toLocaleLowerCase().includes(q)));
  const peopleMatches=content.people.filter(p=>p.id!==user.id&&(!q||(p.name+' '+p.handle).toLocaleLowerCase().includes(q)));
  const recommendations=content.people.filter(p=>p.id!==user.id&&!p.following).slice(0,5);
  const unread=threads.reduce((n,t)=>n+(t.unread||0),0);
  const profilePosts=profileTab==='Bookmarks'?content.saved:profileTab==='Public posts'?content.journal.filter(p=>p.visibility==='public'):content.journal;
  return <div className="app">
    <header className="app-header"><div><Brand onClick={()=>go('following')}/><nav className="desktop-nav" aria-label="Main navigation">{nav.map(([id,label,Icon])=><button key={id} aria-current={id===page?'page':undefined} onClick={()=>go(id)}><Icon size={17}/>{label}</button>)}</nav><button className={'inbox-button'+(page==='messages'?' active':'')} aria-label={'Messages'+(unread?', '+unread+' unread':'')} onClick={()=>{setPeer(null);go('messages');}}><Send size={20}/>{unread>0&&<span>{unread}</span>}</button></div></header>
    <main className="app-content">
    {error&&<p className="form-error" role="alert">{error} <button className="inline-link" onClick={refresh}>Retry</button></p>}
    {page==='following'&&<div className="stream-layout"><section><header className="screen-intro"><h1>Following</h1><p>The latest dreams from people you follow.</p></header><button className="quick-write" onClick={()=>go('create')}><Avatar person={user}/><span>What did you dream last night?</span><Feather size={19}/></button>
      <div className="posts">{content.following.map(postCard)}{olderButton('following')}</div>{loaded&&!error&&!content.following.length&&<Empty title="Your feed starts with a follow" action={()=>go('explore')} label="Explore dreamers">Follow someone to see their public dreams here.</Empty>}</section>
      <aside className="rail"><div className="rail-balance"><Sparkles/><div><small>Dream Dust</small><b>{wallet?formatNumber(wallet.balance)+' credits':'Your wallet'}</b></div><button className="inline-link" onClick={()=>go('wallet')}>View</button></div>{recommendations.length>0&&<section className="people-panel"><h2>Discover dreamers</h2>{recommendations.map(suggest)}</section>}</aside></div>}
    {page==='explore'&&<section><header className="screen-intro"><h1>Explore</h1><p>Discover public dreams and the people who remember them.</p></header><label className="searchbox"><Search/><input aria-label="Search public dreams and people" placeholder="Search dreams, tags or people" value={query} onChange={e=>setQuery(e.target.value)}/>{q&&<button onClick={()=>setQuery('')} aria-label="Clear search"><X size={16}/></button>}</label>
      <div className="filter-row" aria-label="Filter dreams">{['All','Recurring dream','Lucid dream','Dream art','Reflection'].map(f=><button key={f} aria-pressed={filter===f} onClick={()=>setFilter(f)}>{f==='All'?'All dreams':f}</button>)}</div>
      <div className="stream-layout"><div className="posts">{matches.map(postCard)}{loaded&&!error&&!matches.length&&<Empty title="No dreams found">Try a different search or dream type.</Empty>}{olderButton('explore')}</div><aside className="rail"><section className="people-panel"><h2>People</h2>{peopleMatches.slice(0,q?40:8).map(suggest)}{!peopleMatches.length&&<p className="muted">No matching dreamers.</p>}</section></aside></div></section>}
    {!loaded&&['following','explore'].includes(page)&&<p role="status" className="muted">Loading dreams…</p>}
    <div hidden={page!=='create'}><Studio key={studioVersion} entry={entry} aiConfigured={session.aiConfigured} wallet={wallet} user={user} onWallet={reloadWallet} onCancel={()=>{setEntry(null);setStudioVersion(v=>v+1);go('profile');}} onSaved={async post=>{await refresh();setEntry(null);setStudioVersion(v=>v+1);setProfileTab('Journal');go('profile');setNotice(post.visibility==='private'?'Saved to your private journal.':'Your dream is published.');}}/></div>
    {page==='wallet'&&<Wallet wallet={wallet} error={walletError} reload={reloadWallet} update={setWallet}/>}
    {page==='messages'&&<Messages key={peer||'inbox'} initialPeer={peer} userId={user.id} threads={threads} signal={signal} inboxError={inboxError} onSync={syncInbox} connected={connected}/>}
    {page==='profile'&&<section><div className="profile-heading"><Avatar person={user} large/><div><span className="kind-label">@{user.handle}</span><h1>{user.name}</h1>{user.bio&&<p>{user.bio}</p>}</div><button className="button subtle" onClick={()=>setSettings(true)}><Settings2 size={17}/>Settings</button></div><div className="filter-row">{['Journal','Public posts','Bookmarks'].map(t=><button key={t} aria-pressed={profileTab===t} onClick={()=>setProfileTab(t)}>{t}</button>)}</div>
    <div className="profile-posts">{profilePosts.map(postCard)}</div>{loaded&&!error&&!profilePosts.length&&<Empty title={profileTab==='Journal'?'Your journal is ready':profileTab==='Bookmarks'?'No bookmarks yet':'No public dreams yet'} action={()=>go(profileTab==='Bookmarks'?'explore':'create')} label={profileTab==='Bookmarks'?'Explore dreams':'Record a dream'}>{profileTab==='Bookmarks'?'Bookmark a public dream to revisit it here.':'Save a dream for yourself or choose to share it.'}</Empty>}</section>}
    </main>
    <nav className="bottom-nav" aria-label="Mobile navigation">{nav.map(([id,label,Icon])=><button key={id} aria-current={page===id?'page':undefined} onClick={()=>go(id)}><Icon/>{label}</button>)}</nav>
    {member&&!detail&&!confirm&&!report&&<Dialog title={member.person.name+' profile'} onClose={()=>{memberSerial.current++;setMember(null);}} wide><div className="member-summary"><Avatar person={member.person} large/><h2>{member.person.name}</h2><p>@{member.person.handle}</p>{member.person.bio&&<p>{member.person.bio}</p>}<div className="row"><button className="button" onClick={()=>toggleFollow(member.person)}>{member.person.following?'Unfollow':'Follow'}</button><button className="button subtle" onClick={()=>message(member.person)}><Send size={16}/>Message</button></div></div><div className="posts">{member.posts.map(postCard)}</div>{!member.posts.length&&<p className="muted">No public dreams yet.</p>}<div className="row"><button className="quiet-button" onClick={()=>setReport({type:'person',id:member.person.id})}><Flag size={15}/>Report profile</button><button className="quiet-button" onClick={()=>askBlock(member.person)}>Block account</button></div></Dialog>}
    {activePost&&!confirm&&!report&&<DreamDetail post={activePost} user={user} onClose={()=>setDetail(null)} comment={async(id,text)=>{await api.addComment(id,text);await refresh();if(member)await memberPage(member.person);}} edit={openStudio} remove={askRemove} report={(type,id)=>setReport({type,id})}/>}
    {settings&&<Settings user={user} onUser={onUser} onClose={()=>setSettings(false)} onPassword={onPassword} onLogout={onLogout} onDeleted={onDeleted} refresh={refresh}/>}
    {report&&<Report target={report} onClose={()=>setReport(null)} onSend={async reason=>{await api.report(report.type,report.id,reason);setReport(null);setNotice('Report received for review.');}}/>}
    {confirm&&<Confirm action={confirm} onClose={()=>setConfirm(null)}/>}
    {notice&&<div className="toast" role="status"><span>{notice}</span><button onClick={()=>setNotice('')} aria-label="Dismiss notification"><X size={16}/></button></div>}
  </div>;
}
function Confirm({action,onClose}){
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  return <Dialog title={action.title} onClose={onClose}><h2>{action.title}</h2><p>{action.copy}</p><div className="row"><button className="button subtle" disabled={busy} onClick={onClose}>Cancel</button><button className="button" disabled={busy} onClick={async()=>{setBusy(true);try{await action.run();onClose();}catch(err){setError(err.message);}finally{setBusy(false);}}}>{action.label}</button></div>{error&&<p role="alert" className="form-error">{error}</p>}</Dialog>;
}
