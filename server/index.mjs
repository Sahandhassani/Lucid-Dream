import http from 'node:http';
import {createWallet} from './wallet.mjs';
import {createDreamAI} from './dream-ai.mjs';
import { createMessaging } from './messaging.mjs';
import { createSocial, TERMS_VERSION } from './social.mjs';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync, createReadStream, existsSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scrypt = promisify(scryptCallback);
const here = path.dirname(fileURLToPath(import.meta.url));
const DAY = 86400000;
const COOKIE = 'astral_session';

class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
const fail = (status, message, code) => { throw new HttpError(status, message, code); };
const hash = value => createHash('sha256').update(value).digest('hex');
const iso = () => new Date().toISOString();
const initials = name => name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
const text = (value, label, max, min = 0) => {
  if (typeof value !== 'string') fail(400, `${label} must be text.`);
  const result = value.trim();
  if (result.length < min || result.length > max) fail(400, `${label} must be between ${min} and ${max} characters.`);
  return result;
};

const passwordCost = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const dummyHash = `scrypt-v2:00000000000000000000000000000000:${'00'.repeat(64)}`;

export async function passwordHash(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 64, passwordCost);
  return `scrypt-v2:${salt}:${key.toString('hex')}`;
}
async function passwordMatches(password, stored) {
  const fields = stored.split(':');
  const current = fields[0] === 'scrypt-v2';
  const [salt, encoded] = current ? fields.slice(1) : fields;
  if (!/^[0-9a-f]{32}$/.test(salt) || !/^[0-9a-f]{128}$/.test(encoded)) return false;
  const key = await scrypt(password, salt, 64, current ? passwordCost : {});
  return timingSafeEqual(key, Buffer.from(encoded, 'hex'));
}

function sessionHash(req) {
  const pair = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(`${COOKIE}=`));
  const token = pair?.slice(COOKIE.length + 1);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? hash(token) : null;
}

// Stream large gallery assets with backpressure on the small beta server.
// Single byte ranges let mobile video players seek without redownloading the film.
function serveFile(req, res, filename, mime) {
  const size = statSync(filename).size;
  const headers = { 'Content-Type': mime, 'Content-Length': size };
  let segment;
  if (mime === 'video/mp4') {
    headers['Accept-Ranges'] = 'bytes';
    const range = req.method === 'GET' && req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      const start = match?.[1] ? Number(match[1]) : Math.max(0, size - Number(match?.[2]));
      const end = match?.[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
      if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || start > end || start >= size) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + size });
        return res.end();
      }
      segment = { start, end };
      headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
      headers['Content-Length'] = end - start + 1;
    }
  }
  res.writeHead(segment ? 206 : 200, headers);
  if (req.method === 'HEAD' || !size) return res.end();
  const stream = createReadStream(filename, segment);
  res.on('close', () => stream.destroy());
  stream.on('error', err => res.destroy(err));
  stream.pipe(res);
}

export function createApp(options = {}) {
  const dataDir = options.dataDir || process.env.ASTRAL_DATA_DIR || path.join(here, 'data');
  const imageDir = path.join(dataDir, 'images');
  const distDir = options.distDir || path.join(here, '..', 'dist');
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  mkdirSync(imageDir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(dataDir, 'astral.sqlite'));
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      handle TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', avatar TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#b39df5', password_hash TEXT NOT NULL,
      research_consent INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS dreams (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL, text TEXT NOT NULL, interpretation TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'Dream',
      mood TEXT NOT NULL DEFAULT 'Wonder', tags TEXT NOT NULL DEFAULT '[]',
      visibility TEXT NOT NULL DEFAULT 'private' CHECK(visibility IN ('private','public')),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS likes (
      post_id TEXT NOT NULL REFERENCES dreams(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY(post_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS saves (
      post_id TEXT NOT NULL REFERENCES dreams(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY(post_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES dreams(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS generated_images (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      filename TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS consent_history (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      granted INTEGER NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS users_handle_nocase ON users(handle COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS dreams_visibility_date ON dreams(visibility, created_at);
    CREATE INDEX IF NOT EXISTS dreams_user ON dreams(user_id);
    CREATE INDEX IF NOT EXISTS comments_post ON comments(post_id);
  `);
  // Both an existing beta database and a newly initialized one take this migration.
  db.exec('BEGIN IMMEDIATE');
  try {
    const columns = db.prepare('PRAGMA table_info(users)').all().map(column => column.name);
    if (!columns.includes('avatar_url')) db.exec("ALTER TABLE users ADD COLUMN avatar_url TEXT NOT NULL DEFAULT ''");
    if (!columns.includes('must_change_password')) db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }
  const registrationOpen = options.registrationOpen ?? process.env.REGISTRATION_OPEN === 'true';
  const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY ?? '';
  const textModel = options.textModel || process.env.OPENAI_TEXT_MODEL || 'gpt-5.4-mini';
  const imageModel = options.imageModel || process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.6-flare';
  const reasoningEffort = options.reasoningEffort || process.env.OPENAI_REASONING_EFFORT || 'none';
  if (!['none', 'low', 'medium', 'high', 'xhigh', 'max'].includes(reasoningEffort)) throw new Error('OPENAI_REASONING_EFFORT is not supported.');
  const requestedOutputTokens = Number(options.maxOutputTokens ?? process.env.OPENAI_MAX_OUTPUT_TOKENS ?? 400);
  const maxOutputTokens = Number.isInteger(requestedOutputTokens) && requestedOutputTokens >= 128 && requestedOutputTokens <= 4096 ? requestedOutputTokens : 400;
  const allowedOrigins = new Set((options.allowedOrigins || process.env.ALLOWED_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://127.0.0.1:3000').split(',').map(s => s.trim()).filter(Boolean));
  const secureCookies = options.secureCookies ?? process.env.COOKIE_SECURE === 'true';
  const buckets = new Map();

  function limit(key, max, period) {
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.until < now) bucket = { count: 0, until: now + period };
    bucket.count += 1;
    buckets.set(key, bucket);
    if (buckets.size > 5000) for (const [id, item] of buckets) if (item.until < now) buckets.delete(id);
    if (bucket.count > max) fail(429, 'Too many requests. Please wait and try again.');
  }
  function publicUser(row) {
    if (!row) return null;
    return { id: row.id, name: row.name, email: row.email, handle: row.handle, bio: row.bio, avatar: row.avatar, avatarUrl: row.avatar_url, color: row.color, mustChangePassword: Boolean(row.must_change_password), termsVersion: row.terms_version || '', researchConsent: Boolean(row.research_consent), createdAt: row.created_at };
  }
  function author(row) {
    return { id: row.id, name: row.name, handle: row.handle, avatar: row.avatar, avatarUrl: row.avatar_url, color: row.color };
  }
  function currentUser(req) {
    const tokenHash = sessionHash(req);
    if (!tokenHash) return null;
    return db.prepare('SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=? AND s.expires_at>?').get(tokenHash, Date.now()) || null;
  }
  function requireUser(req, allowTemporary = false, allowPendingTerms = false) {
    const user = currentUser(req);
    if (!user) fail(401, 'Please sign in to continue.');
    if (user.must_change_password && !allowTemporary) fail(403, 'Choose a personal password to continue.', 'password_change_required');
    if (!allowTemporary && !allowPendingTerms && user.terms_version !== TERMS_VERSION) fail(403, 'Please review the updated terms and privacy notice.', 'agreement_required');
    return user;
  }
  function cookie(value, maxAge) {
    return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookies ? '; Secure' : ''}`;
  }
  function createSession(res, userId) {
    const token = randomBytes(32).toString('base64url');
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(hash(token), userId, Date.now() + 7 * DAY);
    res.setHeader('Set-Cookie', cookie(token, 7 * 86400));
  }
  function clearSession(req, res) {
    const tokenHash = sessionHash(req);
    if (tokenHash) {
      const session = db.prepare('DELETE FROM sessions WHERE token_hash=? RETURNING user_id').get(tokenHash);
      if (session) messaging.disconnect(session.user_id, tokenHash);
    }
    res.setHeader('Set-Cookie', cookie('', 0));
  }
  function json(res, status, value) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(value));
  }
  async function body(req) {
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, 'Use application/json for this request.');
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 65536) fail(413, 'This request is too large.');
      chunks.push(chunk);
    }
    let value;
    try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { fail(400, 'The request is not valid JSON.'); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, 'The request must be a JSON object.');
    return value;
  }
  function accessDream(id, user, ownerOnly = false) {
    const row = db.prepare('SELECT * FROM dreams WHERE id=?').get(id);
    if (!row || social.isBlocked(user?.id, row.user_id) || (ownerOnly ? row.user_id !== user?.id : row.visibility !== 'public' && row.user_id !== user?.id)) fail(404, 'Dream not found.');
    return row;
  }
  function dreamObject(row, userId) {
    const owner = db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id);
    const comments = db.prepare('SELECT c.*,u.name,u.handle,u.avatar,u.avatar_url,u.color FROM comments c JOIN users u ON u.id=c.user_id WHERE c.post_id=? ORDER BY c.created_at').all(row.id).filter(c => !social.isBlocked(userId, c.user_id)).map(c => ({ id: c.id, author: { id: c.user_id, name: c.name, handle: c.handle, avatar: c.avatar, avatarUrl: c.avatar_url, color: c.color }, text: c.text, createdAt: c.created_at }));
    return { id: row.id, author: author(owner), title: row.title, text: row.text, interpretation: row.interpretation, imageUrl: row.image_url, kind: row.kind, mood: row.mood, tags: JSON.parse(row.tags), visibility: row.visibility, createdAt: row.created_at, updatedAt: row.updated_at, likes: db.prepare('SELECT COUNT(*) AS n FROM likes WHERE post_id=?').get(row.id).n, liked: Boolean(userId && db.prepare('SELECT 1 FROM likes WHERE post_id=? AND user_id=?').get(row.id, userId)), saved: Boolean(userId && db.prepare('SELECT 1 FROM saves WHERE post_id=? AND user_id=?').get(row.id, userId)), comments, researchShare: userId === row.user_id && Boolean(row.research_share), isSample: row.id.startsWith('beta-dream-') };
  }
  function validateDream(input, userId, existing) {
    const pick = (key, fallback) => input[key] !== undefined ? input[key] : existing ? existing[key] : fallback;
    const titleValue = text(pick('title', 'Untitled dream'), 'Title', 160, 1);
    const story = text(pick('text', ''), 'Dream', 12000, 1);
    const interpretation = text(pick('interpretation', ''), 'Reflection', 6000);
    const kind = text(pick('kind', 'Dream'), 'Dream type', 40, 1);
    const mood = text(pick('mood', 'Wonder'), 'Mood', 40, 1);
    const visibility = pick('visibility', 'private');
    if (!['private', 'public'].includes(visibility)) fail(400, 'Choose private or public visibility.');
    const rawTags = pick('tags', []);
    if (!Array.isArray(rawTags) || rawTags.length > 10) fail(400, 'Use no more than 10 tags.');
    const tags = [...new Set(rawTags.map(t => text(t, 'Tag', 32, 1).replace(/^#/, '')))];
    const imageUrl = text(pick('imageUrl', ''), 'Image', 300);
    if (imageUrl) {
      if (/^\/api\/images\/[a-f0-9-]+$/.test(imageUrl)) {
        const image = db.prepare('SELECT * FROM generated_images WHERE id=? AND user_id=?').get(imageUrl.split('/').pop(), userId);
        if (!image) fail(400, 'Choose an image generated for your account.');
      } else if (!/^\/assets\/[A-Za-z0-9_./-]+$/.test(imageUrl) || imageUrl.includes('..')) {
        fail(400, 'Use an image from this app.');
      }
    }
    return { title: titleValue, text: story, interpretation, kind, mood, tags, visibility, imageUrl };
  }
  function maybeDeleteUnusedImage(imageUrl, userId) {
    if (!imageUrl.startsWith('/api/images/')) return;
    if (db.prepare('SELECT 1 FROM dreams WHERE image_url=?').get(imageUrl)) return;
    const image = db.prepare('SELECT * FROM generated_images WHERE id=? AND user_id=?').get(imageUrl.split('/').pop(), userId);
    if (image) {
      db.prepare('DELETE FROM generated_images WHERE id=?').run(image.id);
      try { unlinkSync(path.join(imageDir, image.filename)); } catch {}
    }
  }
  async function openai(endpoint, payload, timeoutMs) {
    let response;
    try {
      response = await (options.providerFetch || fetch)(`https://api.openai.com/v1/${endpoint}`, { method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(timeoutMs) });
    } catch { fail(502, 'The AI service could not be reached. Please try again.'); }
    if (!response.ok) {
      if (response.status === 429) fail(429, 'The AI account is rate-limited or out of quota. Check its billing and try again.');
      if (response.status === 401 || response.status === 403) fail(503, 'The AI key or model access needs attention in your server settings.');
      fail(502, 'The AI service could not complete this request. Try again or check the configured model.');
    }
    return response.json();
  }

  const social = createSocial({ db, author, fail, json, body, text, requireUser, publicUser, dreamObject, accessDream, limit });
  const wallet = createWallet({db,fail,now:options.now,
    testPurchases:options.testPurchases ?? process.env.DUST_TEST_PURCHASES !== 'false',
    readingLimit:options.readingLimit ?? process.env.AI_DAILY_READING_LIMIT,
    artLimit:options.artLimit ?? process.env.AI_DAILY_ART_LIMIT,
    memberLimit:options.memberLimit ?? process.env.AI_DAILY_MEMBER_LIMIT});
  const dreamAI = createDreamAI({db,openai,fail,imageDir,textModel,imageModel,reasoningEffort,maxOutputTokens});
  wallet.sync();
  wallet.tick();
  let walletTimer;
  const messaging = createMessaging({ db, author, fail, json, body, text, requireUser, sessionHash, limit, isBlocked: social.isBlocked });
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Cache-Control', 'no-store');
    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = url.pathname;
      const method = req.method;
      if (pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(method)) {
        const origin = req.headers.origin;
        // Vite and HTTPS reverse proxies preserve Host while the local API uses HTTP.
        // Cookie security controls cookie transport, not the browser-facing origin.
        const ownOrigins = [`http://${req.headers.host}`, `https://${req.headers.host}`];
        if (origin && !ownOrigins.includes(origin) && !allowedOrigins.has(origin)) fail(403, 'This request came from an untrusted origin.');
      }
      if (method === 'OPTIONS') fail(405, 'Cross-origin requests are not supported.');

      if (pathname === '/api/health' && method === 'GET') return json(res, 200, { ok: true, aiConfigured: Boolean(apiKey), storage: 'sqlite', registrationOpen });
      if (pathname === '/api/auth/me' && method === 'GET') return json(res, 200, { user: publicUser(currentUser(req)) });

      if (['/api/auth/signup', '/api/auth/login'].includes(pathname) && method === 'POST') {
        const signingUp = pathname.endsWith('signup');
        if (signingUp && !registrationOpen) fail(403, 'Registration is closed. Use your beta invitation to sign in.');
        limit(`auth-ip:${req.socket.remoteAddress}`, 180, 60000);
        const input = await body(req);
        const loginField = signingUp ? input.email : input.username ?? input.email;
        const identity = text(loginField, signingUp ? 'Email' : 'Email or username', 254, 1).toLowerCase();
        // A reverse proxy may represent every friend with the same socket address.
        limit(`auth-account:${hash(identity)}`, 15, 15 * 60000);
        const password = input.password;
        const minimumPasswordLength = pathname.endsWith('signup') ? 10 : 1;
        if (typeof password !== 'string' || password.length < minimumPasswordLength || password.length > 128) fail(400, `Password must be between ${minimumPasswordLength} and 128 characters.`);
        if (signingUp) {
          social.checkAgreement(input);
          const email = identity;
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Enter a valid email address.');
          const name = text(input.name, 'Name', 60, 2);
          if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) fail(409, 'An account with this email already exists.');
          let chosen;
          if (input.username !== undefined) {
            const entered = text(input.username, 'Username', 24, 3);
            if (!/^[a-zA-Z0-9][a-zA-Z0-9._]{2,23}$/.test(entered)) {
              fail(400, 'Start your username with a letter or number. Use only letters, numbers, periods and underscores.');
            }
            chosen = entered.toLowerCase();
          }
          const id = randomUUID();
          const prefix = name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16) || 'dreamer';
          const passwordValue = await passwordHash(password);
          // A single SQLite write reserves the handle across concurrent signups. Old
          // databases can keep any historic spelling or duplicate and still open.
          const insertUser = db.prepare(`INSERT INTO users (id,email,name,handle,avatar,password_hash,created_at)
            SELECT ?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM users WHERE handle=? COLLATE NOCASE)
            ON CONFLICT(email) DO NOTHING`);
          db.exec('BEGIN IMMEDIATE');
          try {
            let handle = chosen ?? prefix + id.slice(0, 8);
            while (!insertUser.run(id, email, name, handle, initials(name), passwordValue, iso(), handle).changes) {
              if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) fail(409, 'An account with this email already exists.');
              if (chosen) fail(409, 'That username is already taken.');
              handle = prefix + randomBytes(4).toString('hex');
            }
            social.acceptAgreement(id);
            db.exec('COMMIT');
          } catch (error) { db.exec('ROLLBACK'); throw error; }
          wallet.sync(id);
          clearSession(req, res);
          createSession(res, id);
          return json(res, 201, { user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(id)) });
        }
        const matches = identity.includes('@') && !identity.startsWith('@')
          ? db.prepare('SELECT * FROM users WHERE email=? LIMIT 2').all(identity)
          : db.prepare('SELECT * FROM users WHERE handle=? COLLATE NOCASE LIMIT 2').all(identity.replace(/^@/, ''));
        const user = matches.length === 1 ? matches[0] : null;
        const valid = await passwordMatches(password, user?.password_hash ?? dummyHash);
        const fresh = valid && user && db.prepare('SELECT * FROM users WHERE id=? AND password_hash=?').get(user.id, user.password_hash);
        if (!fresh) fail(401, 'Username or password is incorrect.');
        clearSession(req, res);
        createSession(res, fresh.id);
        return json(res, 200, { user: publicUser(fresh) });
      }
      if (pathname === '/api/auth/logout' && method === 'POST') {
        clearSession(req, res);
        return json(res, 200, { ok: true });
      }
      if (pathname === '/api/auth/password' && method === 'POST') {
        const user = requireUser(req, true);
        limit(`password:${user.id}`, 12, 15 * 60000);
        const input = await body(req);
        if (typeof input.currentPassword !== 'string' || input.currentPassword.length > 128 || !(await passwordMatches(input.currentPassword, user.password_hash))) {
          fail(400, 'The current password is incorrect.');
        }
        const next = input.newPassword;
        if (typeof next !== 'string' || next.length < 10 || next.length > 128) fail(400, 'Choose a password between 10 and 128 characters.');
        if (next === input.currentPassword) fail(400, 'Choose a different password.');
        const encoded = await passwordHash(next);
        requireUser(req, true);
        db.exec('BEGIN IMMEDIATE');
        try {
          const updated = db.prepare('UPDATE users SET password_hash=?,must_change_password=0 WHERE id=? AND password_hash=?').run(encoded, user.id, user.password_hash);
          if (!updated.changes) fail(409, 'Your password changed during this request. Sign in again.');
          db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
          createSession(res, user.id);
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          res.removeHeader('Set-Cookie');
          throw error;
        }
        messaging.disconnect(user.id);
        return json(res, 200, { user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(user.id)) });
      }
      if (await social.route(req, res, url)) return;
      if (await messaging.route(req, res, url)) return;
      if (pathname === '/api/profile' && method === 'PATCH') {
        const input = await body(req);
        const user = requireUser(req);
        const name = input.name !== undefined ? text(input.name, 'Name', 60, 2) : user.name;
        const bio = input.bio !== undefined ? text(input.bio, 'Bio', 400) : user.bio;
        if (input.researchConsent !== undefined && typeof input.researchConsent !== 'boolean') fail(400, 'Research consent must be true or false.');
        const consent = input.researchConsent !== undefined ? Number(input.researchConsent) : user.research_consent;
        db.exec('BEGIN IMMEDIATE');
        try {
          db.prepare('UPDATE users SET name=?,bio=?,avatar=?,research_consent=? WHERE id=?').run(name, bio, initials(name), consent, user.id);
          if (consent !== user.research_consent) db.prepare('INSERT INTO consent_history VALUES (?,?,?,?)').run(randomUUID(), user.id, consent, iso());
          if (!consent && user.research_consent) social.revokeResearch.run(user.id);
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
        return json(res, 200, { user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(user.id)) });
      }
      if (pathname === '/api/dreams' && method === 'GET') {
        const user = requireUser(req);
        return json(res, 200, { dreams: db.prepare('SELECT * FROM dreams WHERE user_id=? ORDER BY created_at DESC').all(user.id).map(row => dreamObject(row, user.id)) });
      }
      if (pathname === '/api/dreams' && method === 'POST') {
        const input = await body(req);
        const user = requireUser(req);
        limit(`write:${user.id}`, 120, 60000);
        const value = validateDream(input, user.id);
        const id = randomUUID(), now = iso();
        social.checkResearchShare(user, input.researchShare);
        db.prepare(`INSERT INTO dreams (id,user_id,title,text,interpretation,image_url,kind,mood,tags,visibility,created_at,updated_at,research_share)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, user.id, value.title, value.text, value.interpretation, value.imageUrl, value.kind, value.mood, JSON.stringify(value.tags), value.visibility, now, now, Number(input.researchShare === true));
        if (value.visibility === 'public') messaging.notifyFeed();
        return json(res, 201, { dream: dreamObject(db.prepare('SELECT * FROM dreams WHERE id=?').get(id), user.id) });
      }
      const dreamMatch = pathname.match(/^\/api\/dreams\/([a-zA-Z0-9-]+)$/);
      if (dreamMatch && ['PATCH', 'DELETE'].includes(method)) {
        const input = method === 'PATCH' ? await body(req) : null;
        const user = requireUser(req);
        const row = accessDream(dreamMatch[1], user, true);
        if (method === 'DELETE') {
          db.prepare('DELETE FROM dreams WHERE id=?').run(row.id);
          maybeDeleteUnusedImage(row.image_url, user.id);
          if (row.visibility === 'public') messaging.notifyFeed();
          return json(res, 200, { ok: true });
        }
        const value = validateDream(input, user.id, dreamObject(row, user.id));
        social.checkResearchShare(user, input.researchShare);
        const researchShare = input.researchShare === undefined ? row.research_share : Number(input.researchShare);
        db.prepare('UPDATE dreams SET title=?,text=?,interpretation=?,image_url=?,kind=?,mood=?,tags=?,visibility=?,updated_at=?,research_share=? WHERE id=?').run(value.title, value.text, value.interpretation, value.imageUrl, value.kind, value.mood, JSON.stringify(value.tags), value.visibility, iso(), researchShare, row.id);
        if (row.image_url !== value.imageUrl) maybeDeleteUnusedImage(row.image_url, user.id);
        if (row.visibility === 'public' || value.visibility === 'public') messaging.notifyFeed();
        return json(res, 200, { dream: dreamObject(db.prepare('SELECT * FROM dreams WHERE id=?').get(row.id), user.id) });
      }
      const actionMatch = pathname.match(/^\/api\/posts\/([a-zA-Z0-9-]+)\/(like|save|comments)$/);
      if (actionMatch && method === 'POST') {
        const action = actionMatch[2];
        const input = action === 'comments' ? await body(req) : null;
        const user = requireUser(req);
        limit(`write:${user.id}`, 120, 60000);
        const row = accessDream(actionMatch[1], user);
        if (action === 'comments') {
          db.prepare('INSERT INTO comments VALUES (?,?,?,?,?)').run(randomUUID(), row.id, user.id, text(input.text, 'Comment', 1000, 1), iso());
        } else {
          const table = action === 'like' ? 'likes' : 'saves';
          const found = db.prepare(`SELECT 1 FROM ${table} WHERE post_id=? AND user_id=?`).get(row.id, user.id);
          if (found) db.prepare(`DELETE FROM ${table} WHERE post_id=? AND user_id=?`).run(row.id, user.id);
          else db.prepare(`INSERT INTO ${table} VALUES (?,?)`).run(row.id, user.id);
        }
        if (action !== 'save' && row.visibility === 'public') messaging.notifyFeed();
        return json(res, 200, { post: dreamObject(row, user.id) });
      }
      if (pathname === '/api/export' && method === 'GET') {
        const user = requireUser(req, false, true);
        res.setHeader('Content-Disposition', 'attachment; filename="astral-projection-data.json"');
        const ownDreams = db.prepare('SELECT * FROM dreams WHERE user_id=? ORDER BY created_at').all(user.id).map(row => {
          const dream = dreamObject(row, user.id);
          return { ...dream, comments: dream.comments.filter(comment => comment.author.id === user.id) };
        });
        return json(res, 200, { schemaVersion: 3, walletHistory: db.prepare('SELECT kind,amount,created_at AS createdAt FROM dust_ledger WHERE user_id=? ORDER BY id').all(user.id), agreements: db.prepare('SELECT version,accepted_at AS acceptedAt FROM legal_acceptances WHERE user_id=? ORDER BY accepted_at').all(user.id), following: db.prepare('SELECT peer_id AS userId FROM follows WHERE actor_id=?').all(user.id), blocks: db.prepare('SELECT peer_id AS userId FROM blocks WHERE actor_id=?').all(user.id), exportedAt: iso(), user: publicUser(user), sentMessages: db.prepare('SELECT id,recipient_id AS recipientId,text,created_at AS createdAt FROM messages WHERE sender_id=? ORDER BY id').all(user.id), dreams: ownDreams, likes: db.prepare('SELECT post_id AS postId FROM likes WHERE user_id=?').all(user.id), saved: db.prepare('SELECT post_id AS postId FROM saves WHERE user_id=?').all(user.id), comments: db.prepare('SELECT id,post_id AS postId,text,created_at AS createdAt FROM comments WHERE user_id=?').all(user.id), researchConsentHistory: db.prepare('SELECT granted,created_at AS createdAt FROM consent_history WHERE user_id=? ORDER BY created_at').all(user.id) });
      }
      if (pathname === '/api/account' && method === 'DELETE') {
        const user = requireUser(req, false, true);
        const images = db.prepare('SELECT filename FROM generated_images WHERE user_id=?').all(user.id);
        db.prepare('DELETE FROM users WHERE id=?').run(user.id);
        messaging.disconnect(user.id);
        messaging.notifyFeed();
        for (const item of images) try { unlinkSync(path.join(imageDir, item.filename)); } catch {}
        clearSession(req, res);
        return json(res, 200, { ok: true });
      }
      if (pathname === '/api/wallet' && method === 'GET') return json(res,200,wallet.wallet(requireUser(req).id));
      if (pathname === '/api/wallet/test-purchase' && method === 'POST') {
        const user=requireUser(req), input=await body(req);
        return json(res,200,wallet.purchase(user.id,input.requestId));
      }
      if (pathname === '/api/generate' && method === 'POST') {
        const user=requireUser(req);
        if (!apiKey) fail(503,'AI generation is not configured on this server. You can still write and share dreams.');
        const input=await body(req);
        if (input.aiConsent !== true) fail(400,'Confirm you want to send this dream to OpenAI for this task.');
        if (!['reading','art'].includes(input.task)) fail(400,'Choose either a dream reading or dream art.');
        const dream=text(input.text,'Dream',8000,3);
        const style=input.task==='art' ? text(input.style ?? 'Dreamlike watercolor','Art style',80,1) : '';
        const signature=hash(JSON.stringify([input.task,dream,style]));
        const cached=wallet.reserve(user.id,input.task,input.requestId,signature);
        if (cached) {
          if (cached.imageUrl && !db.prepare('SELECT 1 FROM generated_images WHERE id=? AND user_id=?').get(cached.imageUrl.split('/').at(-1),user.id)) {
            fail(410,'This generated artwork was deleted.');
          }
          return json(res,200,{...cached,balance:wallet.available(user.id)});
        }
        try {
          const result=input.task==='reading' ? await dreamAI.read(dream) : await dreamAI.art(user.id,dream,style);
          return json(res,200,wallet.complete(user.id,input.requestId,result));
        } catch(error) { wallet.release(user.id,input.requestId); throw error; }
      }
      const imageMatch = pathname.match(/^\/api\/images\/([a-f0-9-]+)$/);
      if (imageMatch && method === 'GET') {
        const user = requireUser(req);
        const item = db.prepare('SELECT * FROM generated_images WHERE id=?').get(imageMatch[1]);
        if (!item || social.isBlocked(user.id,item.user_id) || (item.user_id !== user?.id && !db.prepare("SELECT 1 FROM dreams WHERE image_url=? AND visibility='public'").get(pathname))) fail(404, 'Image not found.');
        const filename = path.join(imageDir, item.filename);
        if (!existsSync(filename)) fail(404, 'Image not found.');
        return serveFile(req, res, filename, 'image/png');
      }
      if (pathname.startsWith('/api/')) fail(404, 'API route not found.');
      if (!['GET', 'HEAD'].includes(method)) fail(405, 'Method not allowed.');
      if (!existsSync(path.join(distDir, 'index.html'))) fail(404, 'Frontend build not found. Run npm run dev for development, or npm run build before npm start.');
      let decoded;
      try { decoded = decodeURIComponent(pathname); } catch { fail(400, 'The requested path is not valid.'); }
      let filename = path.resolve(distDir, `.${decoded}`);
      if (filename !== path.resolve(distDir) && !filename.startsWith(`${path.resolve(distDir)}${path.sep}`)) fail(404, 'Page not found.');
      if (!existsSync(filename) || !statSync(filename).isFile()) {
        if (path.extname(decoded)) fail(404, 'File not found.');
        filename = path.join(distDir, 'index.html');
      }
      const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.mp4': 'video/mp4', '.glb': 'model/gltf-binary', '.json': 'application/json' }[path.extname(filename)] || 'application/octet-stream';
      return serveFile(req, res, filename, mime);
    } catch (error) {
      if (res.headersSent) return res.end();
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 429) res.setHeader('Retry-After', '60');
      json(res, status, { error: status === 500 ? 'The server could not complete this request.' : error.message, ...(error instanceof HttpError && error.code ? { code: error.code } : {}) });
    }
  });
  server.requestTimeout = 240000;
  server.headersTimeout = 30000;
  server.once('listening', () => {
    walletTimer=setInterval(() => {
      try { wallet.tick(); } catch (error) { console.error('Could not post daily Dream Dust grants.', error.message); }
    },60000);
    walletTimer.unref();
  });
  server.on('close', () => { clearInterval(walletTimer); db.close(); });
  return { server, db, dataDir, close(callback) { messaging.shutdown(); server.close(callback); } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { server, close } = createApp();
  const port = Number(process.env.API_PORT || 3001);
  const host = process.env.API_HOST || '127.0.0.1';
  server.listen(port, host, () => console.log(`Lucid Dream beta server: http://${host}:${port}`));
  server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Change API_PORT in .env.` : 'The local server could not start.'); process.exitCode = 1; });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => close(() => process.exit(0)));
}
