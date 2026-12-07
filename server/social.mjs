export const TERMS_VERSION = '2026-12-07';

// The same two-way relationship governs discovery, direct messaging and all post interactions.
export const hiddenPeer = (candidate) => `EXISTS (
  SELECT 1 FROM blocks b WHERE (b.actor_id=$viewer AND b.peer_id=${candidate})
    OR (b.actor_id=${candidate} AND b.peer_id=$viewer)
)`;

export function createSocial({ db, author, fail, json, body, text, requireUser, publicUser, dreamObject, accessDream, limit }) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const columns = name => db.prepare(`PRAGMA table_info(${name})`).all().map(row => row.name);
    if (!columns('users').includes('terms_version')) db.exec("ALTER TABLE users ADD COLUMN terms_version TEXT NOT NULL DEFAULT ''");
    if (!columns('users').includes('terms_accepted_at')) db.exec("ALTER TABLE users ADD COLUMN terms_accepted_at TEXT NOT NULL DEFAULT ''");
    if (!columns('dreams').includes('research_share')) db.exec('ALTER TABLE dreams ADD COLUMN research_share INTEGER NOT NULL DEFAULT 0');
    db.exec(`
      CREATE TABLE IF NOT EXISTS follows (
        actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        peer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY(actor_id, peer_id), CHECK(actor_id <> peer_id)
      );
      CREATE INDEX IF NOT EXISTS followers_of_user ON follows(peer_id);
      CREATE TABLE IF NOT EXISTS blocks (
        actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        peer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY(actor_id, peer_id), CHECK(actor_id <> peer_id)
      );
      CREATE INDEX IF NOT EXISTS blocked_by_user ON blocks(peer_id);
      CREATE TABLE IF NOT EXISTS moderation_reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reporter_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        subject_type TEXT NOT NULL CHECK(subject_type IN ('post','person')), subject_id TEXT NOT NULL,
        reason TEXT NOT NULL, created_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
        UNIQUE(reporter_id,subject_type,subject_id)
      );
      CREATE TABLE IF NOT EXISTS legal_acceptances (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        version TEXT NOT NULL, accepted_at TEXT NOT NULL, PRIMARY KEY (user_id, version)
      );
    `);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }

  const block = db.prepare('SELECT 1 FROM blocks WHERE (actor_id=? AND peer_id=?) OR (actor_id=? AND peer_id=?)');
  const follow = db.prepare('SELECT 1 FROM follows WHERE actor_id=? AND peer_id=?');
  const getUser = db.prepare('SELECT * FROM users WHERE id=?');
  const isBlocked = (userId, peerId) => Boolean(userId && peerId && block.get(userId, peerId, peerId, userId));
  const following = (userId, peerId) => Boolean(follow.get(userId, peerId));
  const person = (row, viewer) => ({
    ...author(row), bio: row.bio,
    following: row.is_following === undefined ? following(viewer, row.id) : Boolean(row.is_following)
  });
  const pageSize = 200;
  function feedCursor(raw) {
    if (!raw) return { before: null, lastId: '' };
    if (raw.length <= 400 && /^[A-Za-z0-9_-]+$/.test(raw)) {
      try {
        const [before,lastId] = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
        if (typeof before === 'string' && before.length <= 40 && Number.isFinite(Date.parse(before)) &&
            typeof lastId === 'string' && /^[A-Za-z0-9-]{1,100}$/.test(lastId)) return {before,lastId};
      } catch {}
    }
    fail(400, 'Choose a valid feed cursor.');
  }
  const publicFeed = db.prepare(`SELECT d.* FROM dreams d WHERE d.visibility='public'
    AND NOT ${hiddenPeer('d.user_id')}
    AND ($following=0 OR EXISTS(SELECT 1 FROM follows WHERE actor_id=$viewer AND peer_id=d.user_id))
    AND ($recurring=0 OR lower(d.kind) LIKE 'recurring%' OR EXISTS (SELECT 1 FROM json_each(d.tags) WHERE lower(value)='recurring'))
    AND ($before IS NULL OR (d.created_at,d.id) < ($before,$lastId))
    ORDER BY d.created_at DESC, d.id DESC LIMIT $limit`);
  const listSaved = db.prepare(`SELECT d.* FROM dreams d JOIN saves s ON s.post_id=d.id
    WHERE s.user_id=$viewer AND (d.visibility='public' OR d.user_id=$viewer) AND NOT ${hiddenPeer('d.user_id')}
    ORDER BY d.created_at DESC,d.id DESC`);
  const listPeople = db.prepare(`SELECT u.id,u.name,u.handle,u.bio,u.avatar,u.avatar_url,u.color,
    (f.peer_id IS NOT NULL) AS is_following FROM users u
    LEFT JOIN follows f ON f.actor_id=$viewer AND f.peer_id=u.id
    WHERE u.id<>$viewer AND NOT ${hiddenPeer('u.id')}
    ORDER BY u.name COLLATE NOCASE, u.handle, u.id`);
  const revokeResearch = db.prepare('UPDATE dreams SET research_share=0 WHERE user_id=? AND research_share=1');

  function checkAgreement(input) {
    if (input.acceptedTerms !== true) fail(400, 'Please read and accept the Terms of Use and Privacy Notice.');
  }
  function acceptAgreement(id) {
    const now = new Date().toISOString();
    db.prepare('UPDATE users SET terms_version=?,terms_accepted_at=? WHERE id=?').run(TERMS_VERSION, now, id);
    db.prepare('INSERT OR IGNORE INTO legal_acceptances VALUES (?,?,?)').run(id, TERMS_VERSION, now);
  }
  function checkResearchShare(user, value) {
    if (value !== undefined && typeof value !== 'boolean') fail(400, 'Research sharing must be true or false.');
    if (value && !user.research_consent) fail(400, 'Enable research participation in Settings before including this entry.');
  }
  function setBlock(viewer, peer, blocked) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (blocked) {
        db.prepare('INSERT OR IGNORE INTO blocks VALUES (?,?)').run(viewer, peer);
        db.prepare('DELETE FROM follows WHERE (actor_id=? AND peer_id=?) OR (actor_id=? AND peer_id=?)').run(viewer, peer, peer, viewer);
      } else {
        db.prepare('DELETE FROM blocks WHERE actor_id=? AND peer_id=?').run(viewer, peer);
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  async function route(req, res, url) {
    const path = url.pathname, method = req.method;
    if (path === '/api/agreements' && method === 'POST') {
      const input = await body(req), user = requireUser(req, false, true);
      checkAgreement(input);
      db.exec('BEGIN IMMEDIATE');
      try { acceptAgreement(user.id); db.exec('COMMIT'); }
      catch (e) { db.exec('ROLLBACK'); throw e; }
      json(res, 200, {user: publicUser(getUser.get(user.id))});
      return true;
    }
    if (path === '/api/feed' && method === 'GET') {
      const user = requireUser(req);
      const scope = url.searchParams.get('scope') || 'explore';
      if (!['explore', 'following'].includes(scope)) fail(400, 'Choose Explore or Following.');
      const rows = publicFeed.all({
        viewer: user.id, following: Number(scope === 'following'), recurring: Number(url.searchParams.get('recurring') === '1'),
        ...feedCursor(url.searchParams.get('cursor')), limit: pageSize + 1
      });
      const page = rows.slice(0, pageSize);
      const last = page.at(-1);
      const nextCursor = rows.length > pageSize ? Buffer.from(JSON.stringify([last.created_at,last.id])).toString('base64url') : null;
      json(res, 200, {posts: page.map(row => dreamObject(row,user.id)),nextCursor});
      return true;
    }
    if (path === '/api/saved' && method === 'GET') {
      const user = requireUser(req);
      json(res, 200, {posts: listSaved.all({viewer: user.id}).map(row => dreamObject(row,user.id))});
      return true;
    }
    if (path === '/api/people' && method === 'GET') {
      const user = requireUser(req);
      json(res, 200, {people: listPeople.all({viewer:user.id}).map(row => person(row,user.id))});
      return true;
    }
    if (path === '/api/blocks' && method === 'GET') {
      const user = requireUser(req);
      const rows = db.prepare('SELECT u.* FROM users u JOIN blocks b ON u.id=b.peer_id WHERE b.actor_id=? ORDER BY u.name').all(user.id);
      json(res, 200, {people:rows.map(row=>author(row))}); return true;
    }

    const match = /^\/api\/(people|posts)\/([a-zA-Z0-9-]+)\/(follow|block|profile|report)$/.exec(path);
    if (!match) return false;
    const [, collection, id, action] = match;
    if (collection === 'posts' && action !== 'report') return false;
    const input = action === 'report' && method === 'POST' ? await body(req) : {};
    const user = requireUser(req);
    const peer = collection === 'people' ? getUser.get(id) : null;
    if (collection === 'people' && (!peer || (action !== 'block' && isBlocked(user.id,id)))) fail(404,'That dreamer is unavailable.');
    if (action === 'profile' && method === 'GET') {
      const rows = db.prepare("SELECT * FROM dreams WHERE user_id=? AND (visibility='public' OR user_id=?) ORDER BY created_at DESC, id DESC LIMIT 200").all(id,user.id);
      json(res,200,{person:person(peer,user.id),posts:rows.map(row=>dreamObject(row,user.id))}); return true;
    }
    if (collection === 'people' && user.id === id) fail(400, 'Choose another dreamer.');
    if (action === 'follow' && ['POST','DELETE'].includes(method)) {
      if (method === 'POST') db.prepare('INSERT OR IGNORE INTO follows VALUES (?,?)').run(user.id,id);
      else db.prepare('DELETE FROM follows WHERE actor_id=? AND peer_id=?').run(user.id,id);
      json(res, 200, {following: method === 'POST'}); return true;
    }
    if (action === 'block' && ['PUT','DELETE'].includes(method)) {
      setBlock(user.id,id,method==='PUT');
      json(res, 200, {blocked: method === 'PUT'}); return true;
    }
    if (action === 'report' && method === 'POST') {
      limit(`reports:${user.id}`, 15, 3600000);
      if (collection === 'posts') accessDream(id,user);
      const reason = text(input.reason, 'Report reason', 800, 2);
      db.prepare('INSERT OR IGNORE INTO moderation_reports(reporter_id,subject_type,subject_id,reason,created_at) VALUES (?,?,?,?,?)')
        .run(user.id,collection === 'posts' ? 'post' : 'person',id,reason,new Date().toISOString());
      json(res, 200, {ok:true}); return true;
    }
    fail(405,'Method not allowed.');
  }
  return { isBlocked, acceptAgreement, checkAgreement, checkResearchShare, revokeResearch, route };
}
