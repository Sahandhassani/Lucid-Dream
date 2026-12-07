import {useEffect,useState} from 'react';
import {api} from './api.js';
import {PasswordForm} from './Access.jsx';
import {Dialog,PolicyLink} from './Shared.jsx';

export default function Settings({user,onUser,onClose,onPassword,onLogout,onDeleted,refresh}){
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[blocks,setBlocks]=useState([]);
  const [deleting,setDeleting]=useState(false),[agreeDelete,setAgreeDelete]=useState(false);
  useEffect(()=>{let active=true;api.blocks().then(rows=>{if(active)setBlocks(rows);}).catch(err=>{if(active)setError(err.message);});return()=>{active=false;};},[]);
  async function act(fn,msg){setBusy(true);setError('');setNotice('');try{await fn();if(msg)setNotice(msg);}catch(err){setError(err.message);}finally{setBusy(false);}}
  async function download(){const result=await api.exportData();const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download='lucid-dream-my-data.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),3000);}
  return <Dialog title="Profile settings" onClose={onClose}><h2>Settings</h2><div className="setting-list">
    <details open><summary>Profile</summary><form className="form-stack" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);act(async()=>onUser((await api.updateProfile({name:f.get('name'),bio:f.get('bio')})).user),'Profile saved.');}}><label>Display name<input name="name" defaultValue={user.name} required minLength={2} maxLength={60}/></label><label>Bio<textarea name="bio" defaultValue={user.bio} maxLength={300} rows={3}/></label><button className="button subtle" disabled={busy}>Save profile</button></form></details>
    <details><summary>Account and password</summary><p>{user.email}</p><PasswordForm onSubmit={async(current,next)=>{await onPassword(current,next);setNotice('Password changed.');}}/></details>
    <details><summary>Research preferences</summary><label className="check"><input type="checkbox" checked={!!user.researchConsent} disabled={busy} onChange={e=>{const researchConsent=e.target.checked;act(async()=>{onUser((await api.updateProfile({researchConsent})).user);await refresh();},'Preference saved.');}}/><span>Allow me to opt individual entries into research.</span></label><p>Choose entries in the dream editor. Turning this off withdraws all of your entries from the research collection.</p></details>
    <details><summary>Blocked accounts</summary>{blocks.length?blocks.map(p=><div className="row" key={p.id}><b>@{p.handle}</b><button className="button subtle" disabled={busy} onClick={()=>act(async()=>{await api.block(p.id,false);setBlocks(await api.blocks());await refresh();},'Account unblocked.')}>Unblock</button></div>):<p>You haven’t blocked anyone.</p>}</details>
    <details><summary>Privacy and account data</summary><div className="row"><PolicyLink kind="terms"/><PolicyLink kind="privacy"/></div><button className="button subtle" disabled={busy} onClick={()=>act(download,'Data export ready.')}>Export my data</button><button className="danger-link" onClick={()=>setDeleting(true)}>Delete my account</button></details>
    <button className="button outline" disabled={busy} onClick={()=>act(onLogout)}>Sign out</button>
    {error&&<p className="form-error" role="alert">{error}</p>}{notice&&<p role="status" className="notice">{notice}</p>}
    {deleting&&<div className="danger-box"><h3>Delete this account?</h3><p>Your journal, posts and direct conversations will be removed from the beta. This action is permanent.</p><label className="check"><input type="checkbox" checked={agreeDelete} onChange={e=>setAgreeDelete(e.target.checked)}/><span>I understand and want to delete this account.</span></label><div className="row"><button className="button" disabled={!agreeDelete||busy} onClick={()=>act(async()=>{await api.deleteAccount();onDeleted();})}>Delete permanently</button><button className="button subtle" onClick={()=>setDeleting(false)}>Cancel</button></div></div>}
  </div></Dialog>;
}
