import { useState } from 'react';
import { Orbit, Sparkles, Radio, Eye, EyeOff, LoaderCircle, KeyRound, Box, Expand, Shell } from 'lucide-react';
import {Agreements,Brand,Dialog,PolicyLink,TERMS_VERSION} from './Shared.jsx';

function PasswordField({name,label,autoComplete,minLength=1}) {
  const [visible,setVisible] = useState(false);
  return <label>{label}<span className="password-field"><input name={name} type={visible?'text':'password'} autoComplete={autoComplete}
    required minLength={minLength} maxLength={128}/><button type="button" aria-label={visible?'Hide '+label.toLowerCase():'Show '+label.toLowerCase()} aria-pressed={visible}
    onClick={()=>setVisible(v=>!v)}>{visible?<EyeOff size={18}/>:<Eye size={18}/>}</button></span></label>;
}

export function PasswordForm({onSubmit,submitLabel='Change password'}) {
  const [error,setError] = useState('');
  const [pending,setPending] = useState(false);
  async function submit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const values = new FormData(form);
    const next = String(values.get('newPassword'));
    if(next !== values.get('confirm')) {setError('Your new passwords do not match.'); return;}
    setError(''); setPending(true);
    try { await onSubmit(values.get('currentPassword'),next); form.reset(); } catch(err){ setError(err.message); }
    finally { setPending(false); }
  }
  return <form className="form-stack access-form" onSubmit={submit}>
    <PasswordField name="currentPassword" label="Current password" autoComplete="current-password"/>
    <PasswordField name="newPassword" label="New password" autoComplete="new-password" minLength={10}/>
    <span className="field-hint">Use at least 10 characters.</span>
    <PasswordField name="confirm" label="Confirm new password" autoComplete="new-password" minLength={10}/>
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="button access-submit" disabled={pending}>{pending?<LoaderCircle size={18} className="spin"/>:<KeyRound size={18}/>} {submitLabel}</button>
  </form>;
}

export default function Access({session,loading,onSubmit,onPassword,onLogout,onAccept,connectionError,retry}) {
  const [mode,setMode]=useState('login'),[error,setError]=useState(''),[pending,setPending]=useState(false);
  const [agreed,setAgreed]=useState(false),[artOpen,setArtOpen]=useState(false);
  const temporary=!!session.user?.mustChangePassword;
  const returning=!!session.user&&!temporary&&session.user.termsVersion!==TERMS_VERSION;
  const signup=mode==='signup'&&session.registrationOpen&&!temporary&&!returning;
  function choose(next){setMode(next);setError('');setAgreed(false);requestAnimationFrame(()=>document.getElementById('access')?.scrollIntoView({block:'start'}));}
  async function submit(e){
    e.preventDefault();setError('');setPending(true);
    const fields=Object.fromEntries(new FormData(e.currentTarget));
    try{if(returning) await onAccept(); else await onSubmit(signup,{...fields,acceptedTerms:agreed});}
    catch(err){setError(err.message);}finally{setPending(false);}
  }
  return <main className="landing">
    <header className="masthead"><Brand onClick={()=>window.scrollTo({top:0,behavior:'smooth'})}/><nav aria-label="Welcome page"><a href="#project">The project</a><a href="#access" className="mast-auth">{session.user?'Continue':'Sign in'}</a></nav></header>
    <section className="opening">
      <div className="opening-copy"><div className="hero-kicker"><span/> A lucid dreaming community</div><h1>Your dream<br/><em>journal.</em></h1>
        <p>Bring a little of the night back with you. Keep a private journal, turn a dream into art, and meet the people who dream alongside you.</p>
        <div className="hero-actions"><button type="button" className="button" onClick={()=>choose(session.user?'login':'signup')}>{session.user?'Continue to your account':session.registrationOpen?'Start your journal':'Enter the beta'}</button><button className="button outline" onClick={()=>setArtOpen(true)}><Box size={17}/>Explore in 3D</button></div>
      </div>
      <figure className="opening-art"><button onClick={()=>setArtOpen(true)} aria-label="Explore the interactive Dream Mosaic sculpture"><img src="/opening/assets/open-mosaic/mosaic-poster.jpg" onError={e=>{if(!e.currentTarget.src.endsWith('/assets/dreamscape.png')) e.currentTarget.src='/assets/dreamscape.png';}} alt="Forty-eight glowing dream images connected by fine wires to a sculpted half-brain"/></button><figcaption><span>Dream Mosaic</span><span>Interactive sculpture</span></figcaption></figure>
    </section>
    <section className="access-row" id="access"><div className="access-intro"><div className="section-mark"><Shell size={23}/></div><h2>{temporary?'Make this account yours.':returning?'Welcome back.':'Enter your dreamspace.'}</h2>
      <p>{temporary?'Set a personal password to activate your beta account.':returning?'Review the web beta terms before opening your journal.':'Your journal, community and Dream Dust are waiting here.'}</p></div>
      <div className="access-content">
      {!temporary&&!returning&&<div className="mode-tabs" aria-label="Account access"><button type="button" aria-pressed={!signup} onClick={()=>choose('login')}>Sign in</button>{session.registrationOpen&&<button type="button" aria-pressed={signup} onClick={()=>choose('signup')}>Create account</button>}</div>}
      {connectionError&&<p className="form-error" role="alert">{connectionError} <button type="button" className="inline-link" onClick={retry}>Retry</button></p>}
      {temporary?<PasswordForm onSubmit={onPassword} submitLabel="Save new password"/>:<form key={String(signup)+returning} className="form-stack access-form" onSubmit={submit}>
        {!returning&&<>{signup&&<div className="pair"><label>Display name<input name="name" autoComplete="name" minLength={2} maxLength={60} required/></label><label>Username<input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} minLength={3} maxLength={24} pattern="[A-Za-z0-9][A-Za-z0-9._]{2,23}" title="3–24 characters. Start with a letter or number. Periods and underscores are allowed." required/></label></div>}
        <label>{signup?'Email address':'Username or email'}<input name={signup?'email':'identifier'} type={signup?'email':'text'} autoComplete={signup?'email':'username'} autoCapitalize="none" spellCheck={false} required maxLength={254}/></label>
        <PasswordField name="password" label={signup?'Password · 10 characters minimum':'Password'} autoComplete={signup?'new-password':'current-password'} minLength={signup?10:1}/></>}
        {(signup||returning)&&<Agreements checked={agreed} onChange={setAgreed}/>}
        <button className="button" disabled={loading||pending||((signup||returning)&&!agreed)}>{(loading||pending)&&<LoaderCircle className="spin" size={17}/>} {returning?'Accept and open journal':signup?'Create account':'Sign in'}</button>
      </form>}
      {error&&<p role="alert" className="form-error">{error}</p>}
      {session.user&&<button type="button" className="inline-link" onClick={()=>onLogout().catch(err=>setError(err.message))}>Use another account</button>}
      </div>
    </section>
    <section className="project-section" id="project"><div><div className="hero-kicker"><span/> The project</div><h2>What stays with us<br/><em>after sleep?</em></h2></div>
      <div className="project-copy"><p>A lucid dream is a dream in which you realize you are dreaming. Lucid Dream welcomes everything you remember, from a single colour to a world you return to every night.</p><p>Our mission is to connect dreamers and explore the symbols that run through individual and shared lives. A playful reading or an artwork can give you a new way to talk about what you experienced.</p></div>
      <div className="research-grid"><article><Orbit/><h3>A shared curiosity</h3><p>In Türkiye’s 2022 Year in Search, “Rüyada deprem olması” (“experiencing an earthquake in a dream”) placed first in the “Rüyada…” category. The February 6, 2023 earthquakes affected Hatay the following year. The ranking records what people searched for. What draws so many people to the same dream image?</p><a href="https://trends.withgoogle.com/tr/year-in-search/2022/tr/" target="_blank" rel="noreferrer">Google Year in Search 2022</a></article>
      <article><Sparkles/><h3>Dream Twin</h3><p>We’re exploring opt-in connections through the imagery people remember. Imagine finding another dreamer who also returns to the same impossible staircase.</p><span className="future-note">Future project</span></article>
      <article><Radio/><h3>Dreams and the brain</h3><p>Our longer-term research asks how EEG recordings and wearable sleep sensors might complement first-person dream journals.</p><span className="future-note">Future project</span></article></div>
    </section>
    <footer className="welcome-footer"><Brand onClick={()=>window.scrollTo({top:0,behavior:'smooth'})}/><span><PolicyLink kind="terms"/> <PolicyLink kind="privacy"/></span></footer>
    {artOpen&&<Dialog title="Dream Mosaic interactive sculpture" onClose={()=>setArtOpen(false)} immersive><iframe title="Dream Mosaic 3D gallery" src="/opening/index.html" allowFullScreen/><a target="_blank" rel="noreferrer" href="/opening/index.html">Open sculpture in its own tab <Expand size={14}/></a></Dialog>}
  </main>;
}
