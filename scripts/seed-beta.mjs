import { randomBytes } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, passwordHash } from '../server/index.mjs';

const seedId = 'dreamspace-beta-v1';
const seedFolder = fileURLToPath(new URL('../seed/', import.meta.url));
const { profiles, dreams } = JSON.parse(readFileSync(path.join(seedFolder, 'beta-profiles.json'), 'utf8'));

const secondBatch = 'lucid-dream-art-2026-12';
const edition = JSON.parse(readFileSync(path.join(seedFolder, 'dreams-v2.json'), 'utf8'));
const handleById = new Map(profiles.map(profile => [profile.id, profile.handle]));
const artwork = id => '/assets/dreams/' + handleById.get(id) + '.webp';

function enrichDemoProfiles(db) {
  if (db.prepare('SELECT 1 FROM seed_batches WHERE id=?').get(secondBatch)) return;
  // Only untouched invitation accounts receive new demo content. A claimed or
  // deleted account is a member's private space, even if its original ID survives.
  const eligible = db.prepare('SELECT 1 FROM users WHERE id=? AND handle=? AND must_change_password=1');
  for (const entry of dreams) {
    const owner = 'beta-' + entry.author;
    if (!eligible.get(owner,handleById.get(entry.author))) continue;
    db.prepare(`UPDATE dreams SET image_url=?,interpretation=? WHERE id=? AND user_id=? AND image_url=?
      AND text=? AND interpretation=? AND title=? AND kind=? AND mood=? AND tags=? AND visibility='public'
      AND updated_at=?`).run(artwork(entry.author),edition.readings[entry.id], 'beta-'+entry.id,owner,
        entry.imageUrl,entry.text,entry.interpretation,entry.title,entry.kind,entry.mood,JSON.stringify(entry.tags),entry.createdAt);
  }
  const insert = db.prepare(`INSERT INTO dreams
    (id,user_id,title,text,interpretation,image_url,kind,mood,tags,visibility,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,'public',?,?) ON CONFLICT(id) DO NOTHING`);
  for (const entry of edition.dreams) {
    const owner = 'beta-' + entry.author;
    if (eligible.get(owner,handleById.get(entry.author))) {
      insert.run('beta-' + entry.id,owner,entry.title,entry.text,entry.interpretation,entry.textOnly ? '' : artwork(entry.author),
        entry.kind,entry.mood,JSON.stringify(entry.tags),entry.createdAt,entry.createdAt);
    }
  }
  db.prepare('INSERT INTO seed_batches(id,applied_at) VALUES (?,?)').run(secondBatch,new Date().toISOString());
}

function provision(db, manifestPath) {
  db.exec('PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE;');
  try {
    // A durable marker means members can edit or delete their accounts and posts.
    // Running this installer on another boot will respect all those changes.
    db.exec('CREATE TABLE IF NOT EXISTS seed_batches (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    if (db.prepare('SELECT 1 FROM seed_batches WHERE id=?').get(seedId)) {
      enrichDemoProfiles(db);
      db.exec('COMMIT');
      return 'Beta account history and Lucid Dream starter posts are up to date.';
    }

    const invitation = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (invitation.id !== seedId || !Array.isArray(invitation.accounts) || invitation.accounts.length !== profiles.length) {
      throw new Error('The invitation manifest does not match this beta edition.');
    }
    const hashes = new Map(invitation.accounts.map(({ id, hash }) => [id, hash]));
    const now = new Date().toISOString();
    const saveUser = db.prepare(`INSERT INTO users
      (id, email, name, handle, bio, avatar, color, password_hash, avatar_url, must_change_password, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`);
    const checkUser = db.prepare('SELECT 1 FROM users WHERE id=? OR lower(email)=lower(?) OR lower(handle)=lower(?) LIMIT 1');
    for (const person of profiles) {
      const id = 'beta-' + person.id;
      const email = person.handle + '@dreamspace.test';
      const hash = hashes.get(person.id);
      if (typeof hash !== 'string' || !/^scrypt-v2:[0-9a-f]{32}:[0-9a-f]{128}$/.test(hash)) {
        throw new Error('An invitation is missing or its hash is invalid.');
      }
      if (checkUser.get(id, email, person.handle)) throw new Error('An existing account would conflict with ' + person.handle + '. The seed was rolled back.');
      const initials = person.name.split(' ').map(word => word[0]).join('');
      saveUser.run(id, email, person.name, person.handle, person.bio, initials, person.color, hash, '/assets/avatars/' + person.id + '.webp', now);
    }

    const saveDream = db.prepare(`INSERT INTO dreams
      (id, user_id, title, text, interpretation, image_url, kind, mood, tags, visibility, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'public', ?, ?)`);
    for (const entry of dreams) {
      saveDream.run('beta-' + entry.id, 'beta-' + entry.author, entry.title, entry.text, entry.interpretation, entry.imageUrl,
        entry.kind, entry.mood, JSON.stringify(entry.tags), entry.createdAt, entry.createdAt);
    }
    db.prepare('INSERT INTO seed_batches (id, applied_at) VALUES (?,?)').run(seedId, now);
    enrichDemoProfiles(db);
    db.exec('COMMIT');
    return 'Installed ' + profiles.length + ' fictional members and ' + (dreams.length + edition.dreams.length) + ' starter dreams.';
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

async function generateInvitations(manifestPath, credentialsPath) {
  // This administrative command never serves the plaintext list or writes passwords to stdout.
  const accounts = [];
  const rows = [['Display name','Username','Email','Temporary password']];
  for (const person of profiles) {
    const password = 'Dream-' + randomBytes(18).toString('base64url');
    accounts.push({ id: person.id, hash: await passwordHash(password) });
    rows.push([person.name, person.handle, person.handle + '@dreamspace.test', password]);
  }
  const csv = rows.map(row => row.map(s => '"' + s.replaceAll('"','""') + '"').join(',')).join('\r\n') + '\r\n';
  const opened = [];
  const descriptors = [];
  try {
    for (const destination of [manifestPath, credentialsPath]) {
      mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
      descriptors.push(openSync(destination, 'wx', 0o600));
      opened.push(destination);
    }
    writeFileSync(descriptors[0], JSON.stringify({ id: seedId, accounts }, null, 2) + '\n');
    writeFileSync(descriptors[1], csv);
  } catch (error) {
    // The exclusive opens protect any previously provisioned credentials.
    for (const destination of opened) unlinkSync(destination);
    throw error;
  } finally {
    for (const fd of descriptors) closeSync(fd);
  }
  console.log('Created the invitation hashes and separate private account sheet.');
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--generate' && args.length === 3) return generateInvitations(path.resolve(args[1]), path.resolve(args[2]));
  if (args.length) throw new Error('Use no arguments to provision, or --generate HASH_MANIFEST PRIVATE_CSV to create a fresh beta.');
  const manifestPath = process.env.BETA_SEED_MANIFEST || path.join(seedFolder, 'beta-invitations.json');
  const { db } = createApp();
  try { console.log(provision(db, manifestPath)); }
  finally { db.close(); }
}

main().catch(error => {
  if (error.code === 'ENOENT') console.error('Missing beta invitation manifest. Use the copy in your release ZIP or generate a new one.');
  else console.error('Beta provisioning failed.', error.message);
  process.exitCode = 1;
});
