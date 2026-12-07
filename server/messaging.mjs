const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MESSAGE_FIELDS = 'id, sender_id AS senderId, recipient_id AS recipientId, text, created_at AS createdAt';
const HISTORY_SIZE = 50;

// SQLite stores the history. The stream only tells an authenticated client
// which view to fetch again, so reconnecting never depends on an event backlog.
export function createMessaging({ db, author, fail, json, body, text, requireUser, sessionHash, limit, isBlocked }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL,
      seen INTEGER NOT NULL DEFAULT 0,
      UNIQUE(sender_id, client_id), CHECK(sender_id <> recipient_id)
    );
    CREATE INDEX IF NOT EXISTS message_pair ON messages(sender_id,recipient_id,id DESC);
    CREATE INDEX IF NOT EXISTS message_recipient ON messages(recipient_id,id DESC);
  `);
  const connections = new Map();
  const sessionValid = db.prepare('SELECT 1 FROM sessions WHERE token_hash=? AND expires_at>?');

  function unregister(connection) {
    const set = connections.get(connection.userId);
    set?.delete(connection);
    if (set?.size === 0) connections.delete(connection.userId);
    clearInterval(connection.heartbeat);
  }

  function end(connection) {
    unregister(connection);
    connection.res.end();
  }

  function write(connection, payload) {
    if (!sessionValid.get(connection.hash, Date.now()) || connection.res.destroyed || connection.res.writableEnded) {
      end(connection);
    } else if (!connection.res.write(payload)) {
      // Reconnect causes a full view refresh instead of buffering events for a slow tab.
      end(connection);
    }
  }

  function notify(userId, event, data = {}) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const connection of connections.get(userId) || []) write(connection, payload);
  }

  function notifyFeed() {
    for (const userId of connections.keys()) notify(userId, 'feed');
  }

  function disconnect(userId, hash) {
    for (const connection of connections.get(userId) || []) {
      if (!hash || connection.hash === hash) end(connection);
    }
  }

  function shutdown() {
    for (const userId of connections.keys()) disconnect(userId);
  }

  function subscribe(req, res, user) {
    let set = connections.get(user.id);
    if (!set) connections.set(user.id, set = new Set());
    if (set.size >= 12) fail(429, 'Close another Dreamspace tab and reconnect.');
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'private, no-store, no-transform', 'X-Accel-Buffering': 'no' });
    const connection = { userId: user.id, hash: sessionHash(req), res };
    set.add(connection);
    connection.heartbeat = setInterval(() => write(connection, ': heartbeat\n\n'), 20000);
    connection.heartbeat.unref();
    res.on('close', () => unregister(connection));
    write(connection, 'retry: 2500\nevent: ready\ndata: {}\n\n');
  }

  const selectPeer = db.prepare('SELECT id,name,handle,bio,avatar,avatar_url,color FROM users WHERE id=? AND id<>?');
  const history = db.prepare(`SELECT ${MESSAGE_FIELDS} FROM messages
    WHERE ((sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?)) AND id<?
    ORDER BY id DESC LIMIT ?`);
  const inbox = db.prepare(`WITH members AS (
      SELECT id, recipient_id AS peer_id, 0 AS unread FROM messages WHERE sender_id=?
      UNION ALL
      SELECT id, sender_id AS peer_id, 1-seen AS unread FROM messages WHERE recipient_id=?
    ), threads AS (
      SELECT peer_id, MAX(id) AS latest, SUM(unread) AS unread FROM members GROUP BY peer_id
    ) SELECT peer_id, latest, unread FROM threads ORDER BY latest DESC`);
  const lookupMessage = db.prepare(`SELECT ${MESSAGE_FIELDS} FROM messages WHERE id=?`);
  const byClientId = db.prepare(`SELECT ${MESSAGE_FIELDS} FROM messages WHERE sender_id=? AND client_id=?`);
  const markRead = db.prepare('UPDATE messages SET seen=1 WHERE recipient_id=? AND sender_id=? AND seen=0 AND id<=?');
  const insert = db.prepare('INSERT INTO messages(sender_id,recipient_id,client_id,text,created_at) VALUES(?,?,?,?,?) ON CONFLICT(sender_id,client_id) DO NOTHING');
  const person = row => ({ ...author(row), bio: row.bio });

  function cursor(value) {
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 1) fail(400, 'Choose a valid message number.');
    return number;
  }

  async function route(req, res, url) {
    const path = url.pathname;
    if (path === '/api/events' && req.method === 'GET') {
      subscribe(req, res, requireUser(req));
      return true;
    }
    if (path === '/api/inbox' && req.method === 'GET') {
      const user = requireUser(req);
      const threads = inbox.all(user.id, user.id).filter(row => !isBlocked(user.id, row.peer_id)).map(({peer_id,latest,unread}) => ({
        peer: person(selectPeer.get(peer_id, user.id)), lastMessage: lookupMessage.get(latest), unread,
      }));
      json(res, 200, { threads });
      return true;
    }
    const match = /^\/api\/messages\/([a-zA-Z0-9-]+)(\/read)?$/.exec(path);
    if (!match || !['GET', 'POST'].includes(req.method)) return false;
    const peer = match[1];
    let user = requireUser(req);
    if (isBlocked(user.id, peer) || !selectPeer.get(peer, user.id)) fail(404, 'That dreamer is unavailable.');
    if (req.method === 'GET') {
      if (match[2]) fail(405, 'Use POST to mark a conversation as read.');
      const before = url.searchParams.has('before') ? cursor(url.searchParams.get('before')) : Number.MAX_SAFE_INTEGER;
      const messages = history.all(user.id, peer, peer, user.id, before, HISTORY_SIZE + 1);
      const hasMore = messages.length > HISTORY_SIZE;
      json(res, 200, { messages: messages.slice(0, HISTORY_SIZE).reverse(), hasMore });
      return true;
    }
    if (match[2]) {
      const hasBody = Number(req.headers['content-length']) > 0 || Boolean(req.headers['transfer-encoding']);
      const input = hasBody ? await body(req) : {};
      user = requireUser(req);
      const through = input.throughId === undefined ? Number.MAX_SAFE_INTEGER : cursor(input.throughId);
      if (isBlocked(user.id, peer)) fail(404, 'That dreamer is unavailable.');
      if (markRead.run(user.id, peer, through).changes) notify(user.id, 'read', { peerId: peer });
      json(res, 200, { ok: true });
      return true;
    }
    const input = await body(req);
    user = requireUser(req);
    if (isBlocked(user.id, peer) || !selectPeer.get(peer, user.id)) fail(404, 'That dreamer is unavailable.');
    const messageText = text(input.text, 'Message', 2000, 1);
    if (typeof input.clientId !== 'string' || !UUID.test(input.clientId)) fail(400, 'A valid message request ID is required.');
    const key = input.clientId.toLowerCase();
    limit(`messages:${user.id}`, 90, 60000);
    const inserted = insert.run(user.id, peer, key, messageText, new Date().toISOString()).changes;
    const message = byClientId.get(user.id, key);
    if (!inserted) {
      if (message.recipientId !== peer || message.text !== messageText) fail(409, 'That message request ID was already used.');
      json(res, 200, { message });
      return true;
    }
    notify(user.id, 'message', { peerId: peer });
    notify(peer, 'message', { peerId: user.id });
    json(res, 201, { message });
    return true;
  }

  return { route, notifyFeed, disconnect, shutdown };
}
