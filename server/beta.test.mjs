import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from './index.mjs';

const tempFolder = () => mkdtempSync(join(tmpdir(), 'dreamspace-beta-test-'));
const password = () => randomUUID();

async function instance(dataDir, registrationOpen = true) {
  const app = createApp({ dataDir, apiKey: '', registrationOpen });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  async function request(method, path, cookie, body) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(origin + '/api' + path, {method, headers, body: JSON.stringify(body)});
    return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  async function signup(name) {
    const secret = password();
    const result = await request('POST', '/auth/signup', null, { acceptedTerms:true, name, email: name.toLowerCase()+'@example.test', password: secret });
    assert.equal(result.status, 201);
    return { ...result.data.user, cookie: result.cookie, secret };
  }
  async function close() {
    await new Promise(resolve => app.server.close(resolve));
  }
  return { ...app, request, signup, origin, close };
}

test('private two-way messages, live delivery, idempotent retries, unread count and restart persistence', {timeout:30000}, async () => {
  const dir = tempFolder();
  let f = await instance(dir);
  const controller = new AbortController();
  try {
    const a = await f.signup('Aurora'), b = await f.signup('Orbit'), c = await f.signup('Nova');
    assert.equal((await f.request('GET', '/people')).status, 401);
    assert.equal((await f.request('GET', '/events')).status, 401);
    const people = (await f.request('GET', '/people', a.cookie)).data.people;
    assert.ok(people.some(p => p.id === b.id));
    assert.ok(people.every(p => p.email === undefined && p.password_hash === undefined));
    const stream = await fetch(f.origin+'/api/events', {headers:{Cookie:b.cookie}, signal:controller.signal});
    assert.equal(stream.status, 200);
    assert.match(stream.headers.get('content-type'), /text\/event-stream/);
    const reader = stream.body.getReader(), decoder = new TextDecoder();
    const delivered = (async () => {
      let text = '';
      while (!text.includes('event: message') || !text.includes(a.id)) {
        const {done, value} = await reader.read();
        if (done) throw new Error('Stream closed before the recipient received the event');
        text += decoder.decode(value, {stream:true});
      }
    })();
    const first = {text:'Meet me by the moonlit library.',clientId:randomUUID()};
    const sent = await f.request('POST', '/messages/'+b.id, a.cookie, first);
    assert.ok([200,201].includes(sent.status));
    await delivered;
    controller.abort();
    const retry = await f.request('POST', '/messages/'+b.id, a.cookie, first);
    assert.equal(retry.data.message.id, sent.data.message.id);
    assert.equal((await f.request('GET','/inbox',b.cookie)).data.threads[0].unread, 1);
    assert.deepEqual((await f.request('GET','/messages/'+a.id,c.cookie)).data.messages, []);
    const reply = await f.request('POST','/messages/'+a.id,b.cookie,{text:'See you there.',clientId:randomUUID()});
    assert.ok([200,201].includes(reply.status));
    const history = (await f.request('GET','/messages/'+b.id,a.cookie)).data.messages;
    assert.deepEqual(history.map(row=>row.text),[first.text,'See you there.']);
    await f.request('POST','/messages/'+a.id+'/read',b.cookie,{});
    assert.equal((await f.request('GET','/inbox',b.cookie)).data.threads[0].unread, 0);
    await f.close(); f = await instance(dir, false);
    assert.equal((await f.request('GET','/messages/'+a.id,b.cookie)).data.messages.length, 2);
    assert.equal((await f.request('GET','/inbox',c.cookie)).data.threads.length, 0);
    assert.equal((await f.request('POST','/auth/signup',null,{name:'Other',email:'other@example.test',password:password()})).status,403);
  } finally { controller.abort(); await f.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('a first-use login is restricted until a password change, which rotates and revokes sessions', async () => {
  const dir=tempFolder(), f=await instance(dir);
  try {
    const member=await f.signup('Lumen');
    f.db.prepare('UPDATE users SET must_change_password=1 WHERE id=?').run(member.id);
    const res=await f.request('POST','/auth/login',null,{username:member.handle,password:member.secret});
    assert.equal(res.status,200);
    assert.equal(res.data.user.mustChangePassword,true);
    const blocked=await f.request('GET','/feed',res.cookie);
    assert.equal(blocked.status,403);
    assert.equal(blocked.data.code,'password_change_required');
    const next = password();
    const changed=await f.request('POST','/auth/password',res.cookie,{currentPassword:member.secret,newPassword:next});
    assert.equal(changed.status,200);
    assert.notEqual(changed.cookie,res.cookie);
    assert.equal(changed.data.user.mustChangePassword,false);
    assert.equal((await f.request('GET','/inbox',changed.cookie)).status,200);
    assert.equal((await f.request('GET','/inbox',member.cookie)).status,401);
    assert.equal((await f.request('GET','/inbox',res.cookie)).status,401);
    assert.equal((await f.request('POST','/auth/login',null,{username:member.handle,password:member.secret})).status,401);
    assert.equal((await f.request('POST','/auth/login',null,{username:member.handle,password:next})).status,200);
    assert.equal((await f.request('POST','/auth/logout',changed.cookie)).status,200);
    assert.equal((await f.request('GET','/people',changed.cookie)).status,401);
  } finally { await f.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('following, public discovery, profile privacy, reporting and reciprocal blocks', async () => {
  const dir = tempFolder(), f = await instance(dir);
  try {
    const a = await f.signup('Harbor'), b = await f.signup('Rain'), c = await f.signup('Star');
    const write = (who,fields) => f.request('POST','/dreams',who.cookie,{title:'A late ferry',text:'The ferry passed between two moons.',...fields});
    const personal = await write(a,{});
    const visible = await write(a,{visibility:'public',kind:'Recurring dream'});
    const other = await write(c,{visibility:'public'});
    const following = () => f.request('GET','/feed?scope=following',b.cookie);
    assert.equal(personal.data.dream.imageUrl,'');
    assert.deepEqual((await following()).data.posts,[]);
    assert.equal((await f.request('POST','/people/'+a.id+'/follow',b.cookie)).data.following,true);
    assert.equal((await f.request('POST','/people/'+a.id+'/follow',b.cookie)).status,200);
    assert.deepEqual((await following()).data.posts.map(p=>p.id),[visible.data.dream.id]);
    assert.deepEqual((await f.request('GET','/feed?scope=explore&recurring=1',b.cookie)).data.posts.map(p=>p.id),[visible.data.dream.id]);
    const profile=(await f.request('GET','/people/'+a.id+'/profile',b.cookie)).data;
    assert.equal(profile.person.following,true);
    assert.deepEqual(profile.posts.map(p=>p.id),[visible.data.dream.id]);
    assert.equal((await f.request('POST','/posts/'+personal.data.dream.id+'/report',b.cookie,{reason:'Report'})).status,404);
    for (let i=0;i<2;i++) assert.equal((await f.request('POST','/posts/'+visible.data.dream.id+'/report',b.cookie,{reason:'Misleading post'})).status,200);
    assert.equal(f.db.prepare("SELECT count(*) n FROM moderation_reports WHERE status='open'").get().n,1);
    await f.request('POST','/posts/'+visible.data.dream.id+'/save',b.cookie);
    await f.request('POST','/posts/'+other.data.dream.id+'/comments',a.cookie,{text:'I remembered a similar sky.'});
    await f.request('POST','/messages/'+a.id,b.cookie,{clientId:randomUUID(),text:'Hello there'});
    assert.equal((await f.request('PUT','/people/'+b.id+'/block',a.cookie)).data.blocked,true);
    assert.equal((await following()).data.posts.length,0);
    assert.deepEqual((await f.request('GET','/feed',b.cookie)).data.posts[0].comments,[]);
    assert.equal((await f.request('GET','/saved',b.cookie)).data.posts.length,0);
    assert.equal((await f.request('GET','/inbox',b.cookie)).data.threads.length,0);
    assert.equal((await f.request('GET','/people',b.cookie)).data.people.some(p=>p.id===a.id),false);
    assert.equal((await f.request('GET','/blocks',a.cookie)).data.people[0].id,b.id);
    assert.equal((await f.request('POST','/people/'+a.id+'/follow',b.cookie)).status,404);
    assert.equal((await f.request('POST','/posts/'+visible.data.dream.id+'/like',b.cookie)).status,404);
    assert.equal((await f.request('GET','/messages/'+b.id,a.cookie)).status,404);
    assert.equal((await f.request('POST','/messages/'+a.id,b.cookie,{clientId:randomUUID(),text:'Blocked'})).status,404);
    await f.request('DELETE','/people/'+b.id+'/block',a.cookie);
    assert.equal((await following()).data.posts.length,0);
  } finally { await f.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('versioned terms for existing and new accounts and separately revocable research sharing', async () => {
  const dir = tempFolder(), f = await instance(dir);
  try {
    assert.equal((await f.request('POST','/auth/signup',null,{name:'Terms missing',email:'no@example.test',password:password()})).status,400);
    const a=await f.signup('Willow');
    assert.equal(a.termsVersion,'2026-12-07');
    f.db.prepare("UPDATE users SET terms_version='' WHERE id=?").run(a.id);
    assert.equal((await f.request('GET','/feed',a.cookie)).data.code,'agreement_required');
    assert.equal((await f.request('POST','/agreements',a.cookie,{acceptedTerms:true})).data.user.termsVersion,'2026-12-07');
    const draft={title:'Blue garden',text:'A whale rang like a silver bell.',researchShare:true};
    assert.equal((await f.request('POST','/dreams',a.cookie,draft)).status,400);
    await f.request('PATCH','/profile',a.cookie,{researchConsent:true});
    const created=(await f.request('POST','/dreams',a.cookie,draft)).data.dream;
    assert.equal(created.researchShare,true);
    assert.equal(created.visibility,'private');
    await f.request('PATCH','/profile',a.cookie,{researchConsent:false});
    assert.equal((await f.request('GET','/dreams',a.cookie)).data.dreams[0].researchShare,false);
    assert.equal((await f.request('GET','/export',a.cookie)).data.agreements.length,1);
    await f.request('DELETE','/account',a.cookie);
    assert.equal(f.db.prepare('SELECT count(*) n FROM legal_acceptances').get().n,0);
  } finally { await f.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('older public dreams remain reachable when multiple posts share the same timestamp', async () => {
  const dir = tempFolder(), f = await instance(dir);
  try {
    const a = await f.signup('Tide');
    const insert = f.db.prepare(`INSERT INTO dreams(id,user_id,title,text,visibility,created_at,updated_at)
      VALUES (?,?,'Moon','I drew the same moon again.','public','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')`);
    for (let index=0;index<202;index++) insert.run(randomUUID(),a.id);
    const first=(await f.request('GET','/feed',a.cookie)).data;
    const second=(await f.request('GET','/feed?cursor='+first.nextCursor,a.cookie)).data;
    assert.equal(first.posts.length,200);
    assert.equal(second.posts.length,2);
    assert.equal(second.nextCursor,null);
    assert.equal(new Set([...first.posts,...second.posts].map(post=>post.id)).size,202);
    assert.equal((await f.request('GET','/feed?cursor=bad!',a.cookie)).status,400);
  } finally { await f.close(); rmSync(dir,{recursive:true,force:true}); }
});
