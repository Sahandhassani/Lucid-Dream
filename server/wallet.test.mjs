import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync, rmSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createWallet} from './wallet.mjs';
import {createApp} from './index.mjs';

function setupWallet() {
  let clock=Date.parse('2026-12-07T12:00:00Z');
  const db=new DatabaseSync(':memory:');
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY,created_at TEXT); CREATE TABLE dreams(user_id TEXT,visibility TEXT,created_at TEXT)");
  const wallet=createWallet({db,fail:(status,message)=>{throw Object.assign(new Error(message),{status});},now:()=>clock,testPurchases:true});
  return {db,wallet,advance:(days)=>{clock+=days*86400000;}};
}
test('strict 70:30 issuance for 100,000 accounts, floating ranks, reserve rewards and opening snapshot',()=>{
  const {db,wallet,advance}=setupWallet();
  try {
    db.exec(`WITH RECURSIVE nums(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM nums WHERE i<100000)
      INSERT INTO users SELECT CAST(i AS TEXT),'2026-12-06T00:00:00.000Z' FROM nums;
      INSERT INTO dust_accounts(user_id,last_grant) SELECT id,'2026-12-06' FROM users;
      UPDATE dust_supply SET last_day='2026-12-06',public_reserve=287800;
      UPDATE dust_accounts SET balance=200 WHERE user_id='1';
      UPDATE dust_accounts SET balance=2000 WHERE user_id='2';
      UPDATE dust_accounts SET balance=10000 WHERE user_id='3'`);
    wallet.sync();
    const first=wallet.wallet('1'),second=wallet.wallet('2'),third=wallet.wallet('3');
    assert.deepEqual([first.balance,second.balance,third.balance],[223,2403,13003]);
    assert.equal(first.growthRate,0.30);
    assert.equal(first.rewardRates[5],0.20);
    assert.equal(first.publicReserve,287800-3420);
    assert.equal(first.totalIssued,2000000);
    assert.equal(first.boardReserve,1400000);
    assert.deepEqual(first.thresholds,{4:400,5:4000,6:20000});
    wallet.sync();
    assert.equal(wallet.wallet('1').balance,223);
    advance(1);wallet.tick();
    assert.equal(wallet.wallet('1').growthRate,0.15);
    assert.equal(wallet.wallet('1').totalIssued,3000000);
    assert.equal(wallet.wallet('100000').balance,6);
  } finally {db.close();}
});
test('inactive wallets, one test purchase per day, restart backfill and creation-day boundaries',()=>{
  const {db,wallet,advance}=setupWallet();
  try {
    const user=db.prepare('INSERT INTO users VALUES (?,?)');
    user.run('one','2020-01-01T00:00:00Z');
    wallet.sync();
    assert.equal(wallet.wallet('one').balance,3);
    const key=randomUUID();
    assert.equal(wallet.purchase('one',key).balance,33);
    assert.equal(wallet.purchase('one',key).rank,3);
    assert.throws(()=>wallet.purchase('one',randomUUID()),/One test pack/);
    const after=wallet.wallet('one');
    assert.equal(after.totalIssued,1000110);assert.equal(after.boardReserve,700077);
    advance(3);
    user.run('two','2026-12-09T20:00:00Z');
    wallet.sync();
    assert.equal(wallet.wallet('one').balance,42);
    assert.equal(wallet.wallet('two').balance,6);
    assert.equal(wallet.wallet('one').boardReserve*10,wallet.wallet('one').totalIssued*7);
    db.prepare('UPDATE dust_accounts SET is_board=1 WHERE user_id=?').run('one');
    assert.equal(wallet.wallet('one').rank,7);
  } finally {db.close();}
});

test('concurrent AI holds, result replay, text in same language, art without text requests, failure release and daily API caps', async()=>{
  const dataDir=mkdtempSync(join(tmpdir(),'lucid-ai-'));
  let entered, resume, nextError=false;
  const waiting=new Promise(resolve=>{entered=resolve});
  const pause=new Promise(resolve=>{resume=resolve});
  const calls=[];
  const providerFetch=async(url,options)=>{
    const payload=JSON.parse(options.body);
    calls.push({url,payload});
    if (calls.length===1) {entered();await pause;}
    if (nextError) {nextError=false;return Response.json({error:'unavailable'},{status:503});}
    if (url.endsWith('images/generations')) return Response.json({data:[{b64_json:Buffer.from('89504e470d0a1a0a','hex').toString('base64')}]});
    return Response.json({output_text:JSON.stringify({title:'Gökte',interpretation:'Belki bulut eski bir anıyı taşıyordur.',tags:['bulut']})});
  };
  const app=createApp({dataDir,apiKey:'unit-test-only',registrationOpen:true,providerFetch,artLimit:2,readingLimit:8,memberLimit:10});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+app.server.address().port;
  let cookie='';
  async function call(route,body) {
    const res=await fetch(origin+'/api/'+route,{method:body?'POST':'GET',headers:{Cookie:cookie,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
    if (res.headers.has('Set-Cookie')) cookie=res.headers.get('Set-Cookie').split(';')[0];
    return {status:res.status,data:await res.json()};
  }
  try {
    assert.equal((await call('auth/signup',{name:'Melis Han',email:'melis@example.test',password:randomUUID(),acceptedTerms:true})).status,201);
    assert.equal((await call('wallet')).data.balance,3);
    const request={task:'reading',aiConsent:true,requestId:randomUUID(),text:'Rüyamda bulutlarda bir yılan gördüm.'};
    assert.equal((await call('generate',{...request,aiConsent:false})).status,400);
    const first=call('generate',request);
    await waiting;
    assert.equal((await call('generate',request)).status,409);
    assert.equal((await call('wallet')).data.balance,2);
    resume();
    assert.equal((await first).data.balance,2);
    assert.equal((await call('generate',request)).data.interpretation,'Belki bulut eski bir anıyı taşıyordur.');
    assert.equal((await call('generate',{...request,text:'Changed dream'})).status,409);
    assert.equal(calls.length,1);
    assert.match(calls[0].payload.instructions,/same language/);
    const art={...request,task:'art',requestId:randomUUID()};
    nextError=true;
    assert.equal((await call('generate',art)).status,502);
    assert.equal((await call('wallet')).data.balance,2);
    assert.equal((await call('generate',art)).status,409);
    const success=await call('generate',{...art,requestId:randomUUID()});
    assert.equal(success.status,200);
    assert.match(success.data.imageUrl,/^\/api\/images\//);
    assert.equal(success.data.balance,1);
    assert.equal((await call('generate',{...art,requestId:randomUUID()})).status,429);
    assert.equal(calls.length,3);
    assert.equal(calls[2].payload.quality,'low');
    await call('generate',{...request,requestId:randomUUID()});
    assert.equal((await call('generate',{...request,requestId:randomUUID()})).status,402);
    assert.equal((await call('wallet')).data.balance,0);
  } finally {resume();await new Promise(resolve=>app.server.close(resolve));rmSync(dataDir,{recursive:true,force:true});}
});

test('a depleted public reserve refills in whole 7:3 lots and abandoned AI holds release without spending',()=>{
  const {db,wallet,advance}=setupWallet();
  try {
    db.exec(`INSERT INTO users VALUES('holder','2026-12-06'),('dreamer','2026-12-06');
      INSERT INTO dust_accounts(user_id,last_grant,balance) VALUES('holder','2026-12-06',200000),('dreamer','2026-12-06',0);
      UPDATE dust_supply SET last_day='2026-12-06',public_reserve=0`);
    wallet.sync();
    const holder=wallet.wallet('holder');
    assert.equal(holder.balance,200004);
    assert.equal(holder.publicReserve,2);
    assert.equal(holder.totalIssued,1000030);
    assert.equal(holder.boardReserve,700021);
    assert.equal(db.prepare("SELECT fractional_reward FROM dust_accounts WHERE user_id='holder'").get().fractional_reward,200000);
    const id=randomUUID();
    assert.equal(wallet.reserve('dreamer','reading',id,'same-story'),null);
    assert.equal(wallet.wallet('dreamer').balance,2);
    advance(1);wallet.tick();
    assert.equal(wallet.wallet('dreamer').balance,6);
    assert.throws(()=>wallet.reserve('dreamer','reading',id,'same-story'), /No credit was spent/);
    const tomorrow=wallet.wallet('holder');
    assert.equal(tomorrow.boardReserve*10,tomorrow.totalIssued*7);
  } finally {db.close();}
});
