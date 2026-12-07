import {useRef,useState} from 'react';
import {Coins, Gem, LoaderCircle, MoonStar, Sparkles} from 'lucide-react';
import {formatNumber,shortDate} from './Shared.jsx';
import {api} from './api.js';
const titles={1:'Dreamer',2:'Monthly dreamer',3:'Collector',4:'Lunar dreamer',5:'Stellar dreamer',6:'Cosmic dreamer',7:'Board member'};
const pc=n=>new Intl.NumberFormat(undefined,{style:'percent',maximumFractionDigits:3}).format(n||0);
export default function Wallet({wallet,error,reload,update}) {
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState('');const purchase=useRef(null);
  async function testBuy(){
    if(busy)return;setBusy(true);setNotice('');purchase.current??=crypto.randomUUID();
    try{const next=await api.testPurchase(purchase.current);update(next);purchase.current=null;setNotice('Test pack added to your balance. No payment was taken.');}
    catch(err){setNotice(err.message);}finally{setBusy(false);}
  }
  if(!wallet)return <section><h1>Dream Dust</h1>{error?<p role="alert">{error} <button className="inline-link" onClick={reload}>Retry</button></p>:<p role="status">Opening wallet…</p>}</section>;
  return <section className="wallet-page"><header className="screen-intro"><h1>Dream Dust</h1><p>Your credits, rewards and wallet activity.</p></header>
    {error&&<p className="form-error" role="alert">{error} <button className="inline-link" onClick={reload}>Retry</button></p>}
    <div className="ledger-top"><div className="balance-panel"><div className="section-mark"><Sparkles/></div><p>Available balance</p><strong>{formatNumber(wallet.balance)} <small>Dust</small></strong><span>+{wallet.dailyGrant} each day · next grant {new Date(wallet.nextGrantAt).toLocaleString(undefined,{weekday:'short',hour:'numeric',minute:'2-digit'})}</span></div>
    <div className="paper-panel pack"><Coins/><h2>Test credit pack</h2><p>Add {formatNumber(wallet.testPack||30)} Dust to try purchases in the beta. No payment details required.</p>{wallet.testPurchases&&<button className="button subtle" disabled={busy} onClick={testBuy}>{busy&&<LoaderCircle className="spin"/>}Add test pack</button>}</div></div>
    {notice&&<p className="notice" role="status">{notice}</p>}
    <section className="paper-panel"><div className="panel-heading"><Gem/><h2>Rank {wallet.rank} · {wallet.rankName||titles[wallet.rank]}</h2></div>
    <div className="rank-list">{Object.keys(titles).map(key=>{const rank=Number(key);return <div key={key} className={wallet.rank===rank?'current':''}><b>{rank}</b><span>{titles[key]}</span><small>{rank===1?'Every account':rank===2?'Posted in the past 30 days':rank===3?'First credit purchase':rank===7?'Board appointment':formatNumber(wallet.thresholds[key])+' Dust · '+pc(wallet.rewardRates[key])+' daily bonus'}</small></div>;})}</div></section>
    <details className="paper-panel"><summary>How issuance works</summary><p>Each day, all accounts receive {wallet.dailyGrant} Dust. For every three newly issued public credits, seven are allocated to the board. Rank thresholds adjust with total issuance.</p>
    <div className="metric-grid"><span><b>{formatNumber(wallet.totalIssued)}</b>Total issued</span><span><b>{formatNumber(wallet.boardReserve)}</b>Board reserve</span><span><b>{formatNumber(wallet.publicReserve)}</b>Public reserve</span><span><b>{pc(wallet.growthRate)}</b>Daily grant growth rate</span></div></details>
    <section className="paper-panel"><h2>Wallet activity</h2>{wallet.transactions.length?<ul className="transaction-list">{wallet.transactions.map((t,i)=><li key={t.id||i}><div><b>{t.label||t.kind.replace(/[_-]/g,' ')}</b><small>{shortDate(t.createdAt)}</small></div><strong>{t.amount>0?'+':''}{formatNumber(t.amount)}</strong></li>)}</ul>:<p className="muted">New credits and AI tasks will appear here.</p>}</section>
  </section>;
}
