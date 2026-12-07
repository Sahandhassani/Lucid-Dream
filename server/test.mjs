import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from './index.mjs';

async function fixture(options = {}) {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'astral-test-'));
  const app = createApp({ dataDir, registrationOpen: true, apiKey: '', allowedOrigins: 'http://localhost:5173', ...options });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  async function request(route, { method = 'GET', body, cookie, origin: requestOrigin } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    if (requestOrigin) headers.Origin = requestOrigin;
    const response = await fetch(`${origin}${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json();
    return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0], headers: response.headers };
  }
  async function signup(name, email) {
    return request('/api/auth/signup', { method: 'POST', body: { acceptedTerms:true, name, email, password: 'Dream-safe-password42' } });
  }
  async function close() {
    await new Promise(resolve => app.server.close(resolve));
    rmSync(dataDir, { recursive: true, force: true });
  }
  return { ...app, origin, request, signup, close };
}

test('sessions, private defaults, owner checks, publication and revocation', async () => {
  const f = await fixture();
  try {
    const a = await f.signup('Alice Dreamer', 'alice@example.test');
    const b = await f.signup('Bora Dreamer', 'bora@example.test');
    assert.equal(a.status, 201);
    assert.match(a.headers.get('set-cookie'), /HttpOnly/);
    assert.match(a.headers.get('set-cookie'), /SameSite=Strict/);
    assert.equal(a.data.user.researchConsent, false);
    assert.equal(a.data.user.password_hash, undefined);
    assert.equal((await f.request('/api/auth/me', { cookie: a.cookie })).data.user.name, 'Alice Dreamer');
    const result = await f.request('/api/dreams', { method: 'POST', cookie: a.cookie, body: { title: 'The quiet moon', text: 'I dreamed that I walked among soft silver trees.', tags: ['moon'] } });
    assert.equal(result.status, 201);
    const id = result.data.dream.id;
    assert.equal(result.data.dream.visibility, 'private');
    assert.equal((await f.request('/api/feed', { cookie: b.cookie })).data.posts.length, 0);
    assert.equal((await f.request(`/api/posts/${id}/like`, { method: 'POST', cookie: b.cookie })).status, 404);
    assert.equal((await f.request(`/api/dreams/${id}`, { method: 'PATCH', cookie: b.cookie, body: { title: 'Stolen' } })).status, 404);
    assert.equal((await f.request('/api/dreams')).status, 401);
    const published = await f.request(`/api/dreams/${id}`, { method: 'PATCH', cookie: a.cookie, body: { visibility: 'public' } });
    assert.equal(published.data.dream.text, result.data.dream.text);
    assert.equal((await f.request('/api/feed', { cookie: b.cookie })).data.posts.length, 1);
    assert.equal((await f.request(`/api/posts/${id}/like`, { method: 'POST', cookie: b.cookie })).data.post.likes, 1);
    assert.equal((await f.request(`/api/posts/${id}/save`, { method: 'POST', cookie: b.cookie })).data.post.saved, true);
    assert.equal((await f.request('/api/saved', { cookie: b.cookie })).data.posts.length, 1);
    const comment = await f.request(`/api/posts/${id}/comments`, { method: 'POST', cookie: b.cookie, body: { text: 'The silver trees sound beautiful.' } });
    assert.equal(comment.data.post.comments[0].author.name, 'Bora Dreamer');
    const exportedA = await f.request('/api/export', { cookie: a.cookie });
    assert.equal(exportedA.data.dreams[0].comments.length, 0);
    assert.equal(JSON.stringify(exportedA.data).includes('Bora Dreamer'), false);
    await f.request(`/api/dreams/${id}`, { method: 'PATCH', cookie: a.cookie, body: { visibility: 'private' } });
    assert.equal((await f.request('/api/feed', { cookie: b.cookie })).data.posts.length, 0);
    assert.equal((await f.request('/api/saved', { cookie: b.cookie })).data.posts.length, 0);
    await f.request('/api/auth/logout', { method: 'POST', cookie: a.cookie });
    assert.equal((await f.request('/api/auth/me', { cookie: a.cookie })).data.user, null);
  } finally { await f.close(); }
});

test('built production frontend, SPA routes and assets are served alongside the API', async () => {
  const distDir = mkdtempSync(path.join(os.tmpdir(), 'astral-dist-'));
  mkdirSync(path.join(distDir, 'assets'));
  writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><title>Astral Projection</title><div id="root"></div>');
  writeFileSync(path.join(distDir, 'assets', 'app.js'), 'console.log("Astral");');
  const f = await fixture({ distDir });
  try {
    const home = await fetch(f.origin);
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type'), /text\/html/);
    assert.match(await home.text(), /Astral Projection/);
    assert.equal((await fetch(`${f.origin}/profile`)).status, 200);
    const asset = await fetch(`${f.origin}/assets/app.js`);
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get('content-type'), /javascript/);
    assert.equal((await fetch(`${f.origin}/assets/missing.png`)).status, 404);
    assert.equal((await fetch(`${f.origin}/%E0%A4%A`)).status, 400);
    assert.equal((await f.request('/api/health')).data.ok, true);
  } finally {
    await f.close();
    rmSync(distDir, { recursive: true, force: true });
  }
});

test('research preference is explicit, export excludes secrets, account deletion removes owned data', async () => {
  const f = await fixture();
  try {
    const a = await f.signup('Nora Dreamer', 'nora@example.test');
    const cookie = a.cookie;
    const dream = await f.request('/api/dreams', { method: 'POST', cookie, body: { title: 'Ocean', text: 'A quiet ocean beneath the stars.', visibility: 'public' } });
    assert.equal((await f.request('/api/profile', { method: 'PATCH', cookie, body: { researchConsent: true, bio: 'Dream journal keeper.' } })).data.user.researchConsent, true);
    assert.equal((await f.request('/api/profile', { method: 'PATCH', cookie, body: { researchConsent: false } })).data.user.researchConsent, false);
    const exported = await f.request('/api/export', { cookie });
    assert.equal(exported.data.dreams[0].id, dream.data.dream.id);
    assert.equal(exported.data.researchConsentHistory.length, 2);
    assert.equal(JSON.stringify(exported.data).includes('password_hash'), false);
    assert.equal(JSON.stringify(exported.data).includes('token_hash'), false);
    assert.equal((await f.request('/api/account', { method: 'DELETE', cookie })).status, 200);
    assert.equal((await f.request('/api/feed', { cookie })).status, 401);
    assert.equal((await f.request('/api/auth/me', { cookie })).data.user, null);
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM consent_history').get().n, 0);
  } finally { await f.close(); }
});

test('malformed inputs, cross-site changes and missing AI credentials are rejected', async () => {
  const f = await fixture();
  try {
    const a = await f.signup('Tara Dreamer', 'tara@example.test');
    assert.equal((await f.request('/api/profile', { method: 'PATCH', cookie: a.cookie, origin: 'https://attacker.example', body: { name: 'Changed' } })).status, 403);
    assert.equal((await f.request('/api/profile', { method: 'PATCH', cookie: a.cookie, origin: f.origin.replace('http:', 'https:'), body: { bio: 'Behind a trusted HTTPS proxy.' } })).status, 200);
    assert.equal((await f.request('/api/dreams', { method: 'POST', cookie: a.cookie, body: { title: 'Empty', text: '' } })).status, 400);
    assert.equal((await f.request('/api/dreams', { method: 'POST', cookie: a.cookie, body: { title: 'Remote', text: 'A real story.', imageUrl: 'https://tracking.example/image.jpg' } })).status, 400);
    assert.equal((await f.request('/api/profile', { method: 'PATCH', cookie: a.cookie, body: { researchConsent: 'false' } })).status, 400);
    assert.equal((await f.request('/api/generate', { method: 'POST', cookie: a.cookie, body: { text: 'I dreamed of a castle by the sea.', style: 'Watercolor' } })).status, 503);
    assert.equal((await f.request('/api/health')).data.aiConfigured, false);
    assert.equal((await f.request('/api/auth/login', { method: 'POST', body: { email: 'tara@example.test', password: 'wrong-password' } })).status, 401);
    assert.equal((await f.request('/api/auth/login', { method: 'POST', body: { email: 'tara@example.test', password: 'Dream-safe-password42' } })).status, 200);
  } finally { await f.close(); }
});

test('generated artwork stays owner-only until linked to a public dream', async () => {
  const f = await fixture();
  try {
    const a = await f.signup('Iris Dreamer', 'iris@example.test');
    const b = await f.signup('Leo Dreamer', 'leo@example.test');
    const id = randomUUID();
    const imageUrl = `/api/images/${id}`;
    writeFileSync(path.join(f.dataDir, 'images', `${id}.png`), Buffer.from('89504e470d0a1a0a', 'hex'));
    f.db.prepare('INSERT INTO generated_images VALUES (?,?,?,?)').run(id, a.data.user.id, `${id}.png`, new Date().toISOString());
    assert.equal((await fetch(`${f.origin}${imageUrl}`)).status, 401);
    assert.equal((await fetch(`${f.origin}${imageUrl}`, { headers: { Cookie: a.cookie } })).status, 200);
    assert.equal((await f.request('/api/dreams', { method: 'POST', cookie: b.cookie, body: { title: 'Borrowed', text: 'A different dream.', imageUrl } })).status, 400);
    const created = await f.request('/api/dreams', { method: 'POST', cookie: a.cookie, body: { title: 'Light', text: 'A light behind the moon.', imageUrl, visibility: 'public' } });
    assert.equal((await fetch(`${f.origin}${imageUrl}`)).status, 401);
    assert.equal((await fetch(`${f.origin}${imageUrl}`, { headers: { Cookie: b.cookie } })).status, 200);
    await f.request(`/api/dreams/${created.data.dream.id}`, { method: 'DELETE', cookie: a.cookie });
    assert.equal((await fetch(`${f.origin}${imageUrl}`, { headers: { Cookie: a.cookie } })).status, 404);
  } finally { await f.close(); }
});

test('signup reserves a chosen username case-insensitively while retaining email and legacy signup', async () => {
  const f = await fixture();
  try {
    const password = randomUUID();
    const base = { acceptedTerms:true, name: 'Moon Observer', username: 'Moon.View_7', password };
    const signup = fields => f.request('/api/auth/signup', { method: 'POST', body: { ...base, ...fields } });
    const login = fields => f.request('/api/auth/login', { method: 'POST', body: { ...fields, password } });
    const [one,two] = await Promise.all([
      signup({ email: 'first@example.test' }),
      signup({ email: 'second@example.test', username: 'MOON.VIEW_7' }),
    ]);
    assert.deepEqual([one.status,two.status].sort(), [201,409]);
    const winner = (one.status === 201 ? one : two).data.user;
    assert.equal(winner.handle, 'moon.view_7');
    assert.equal(winner.email, one.status === 201 ? 'first@example.test' : 'second@example.test');
    assert.equal((await login({ username: 'Moon.View_7' })).data.user.id, winner.id);
    assert.equal((await login({ email: winner.email })).data.user.id, winner.id);
    assert.equal((await signup({ email: winner.email, username: 'other' })).status, 409);
    for (const username of ['ab', '.moon', '_moon', 'moon@site', 'this has spaces', 'x'.repeat(25), 'Kay', null]) {
      assert.equal((await signup({ email: 'invalid@example.test', username })).status, 400);
    }
    const old = await f.signup('Legacy Name', 'legacy@example.test');
    assert.equal(old.status, 201);
    assert.match(old.data.user.handle, /^legacyname[a-f0-9]{8}$/);
    assert.equal((await signup({ email: 'taken@example.test', username: old.data.user.handle.toUpperCase() })).status, 409);
  } finally { await f.close(); }
});
