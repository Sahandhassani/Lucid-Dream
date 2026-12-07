import {useEffect,useRef,useState} from 'react';
import {X} from 'lucide-react';

export const TERMS_VERSION='2026-12-07';
export function Brand({onClick}) {
  return <button type="button" className="brand" onClick={onClick} aria-label="Lucid Dream home"><img src="/assets/lucid-whale.webp" alt=""/><span>Lucid <em>Dream</em></span></button>;
}
export function Dialog({title,children,onClose,wide=false,immersive=false}) {
  const ref=useRef(null);
  useEffect(()=>{
    const el=ref.current; if(!el.open) el.showModal();
    const previous=document.body.style.overflow; document.body.style.overflow='hidden';
    return ()=>{document.body.style.overflow=previous;};
  },[]);
  return <dialog ref={ref} className={'modal'+(wide?' wide':'')+(immersive?' immersive':'')} aria-label={title}
    onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===ref.current){const r=ref.current.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) onClose();}}}>
    <button className="icon-button close-dialog" onClick={onClose} aria-label="Close"><X size={20}/></button>{children}</dialog>;
}
export function PolicyLink({kind}) {
  const [open,setOpen]=useState(false);
  const terms=kind==='terms', label=terms?'Beta terms':'Privacy notice';
  return <><button className="inline-link" type="button" onClick={()=>setOpen(true)}>{label}</button>{open&&<Dialog title={label} onClose={()=>setOpen(false)}>
    <h2>{label}</h2><p className="muted">Web beta · December 7, 2026</p>
    {terms?<div className="prose"><h3>Taking part</h3><p>Keep your account details private. Share dreams and artwork you have permission to post. Respect other dreamers’ privacy. Harassment, threats, exploitation, and sharing someone’s private details are prohibited.</p>
      <h3>Your work</h3><p>You retain your rights in what you write. You allow Lucid Dream to store and display your entries according to the visibility you choose. You can edit or delete an entry from your journal.</p>
      <h3>Dream Dust and AI</h3><p>Dream Dust is a beta credit for optional AI tasks. Test purchases are simulations and have no cash value. Readings are playful, symbolic interpretations for entertainment. Generated art and readings may be inaccurate or surprising.</p>
      <h3>Community</h3><p>Use Report on a post or profile to flag a concern for review. Blocking someone limits contact and visibility between your accounts. Account deletion is available in Profile settings.</p></div>:
      <div className="prose"><h3>What the beta stores</h3><p>The beta stores your email, username, profile, password hash, session information, dream entries, messages, social interactions and wallet activity. A session cookie keeps you signed in.</p>
      <h3>Who can see a dream?</h3><p>New entries are private. When you publish an entry, members can see the original text, reading, tags and any attached art. Direct messages are available to conversation participants. The service operator manages the underlying systems and data.</p>
      <h3>Optional AI and research</h3><p>When you agree and request a reading or image, your selected dream text is sent to OpenAI to complete that task. You can journal without AI. Research participation is optional and managed separately in Settings and on each entry.</p>
      <h3>Your controls</h3><p>Change your profile, export your data, or delete your account in Settings. Deleting an account also removes its direct conversations. You can change a public dream back to private in your journal.</p></div>}
  </Dialog>}</>;
}
export function Agreements({checked,onChange}) {
  return <div className="agreement"><input aria-label="Agree to beta terms and privacy notice" type="checkbox" required checked={checked} onChange={e=>onChange(e.target.checked)}/><span>I agree to the <PolicyLink kind="terms"/> and have read the <PolicyLink kind="privacy"/>.</span></div>;
}
export function Empty({title,children,action,label}) {
  return <section className="empty-state"><h3>{title}</h3>{children&&<p>{children}</p>}{action&&<button className="button subtle" onClick={action}>{label}</button>}</section>;
}
export function formatNumber(n){return new Intl.NumberFormat(undefined,{maximumFractionDigits:3}).format(n??0);}
export function shortDate(date){return new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric'}).format(new Date(date));}
