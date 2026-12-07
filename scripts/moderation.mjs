import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dbPath = path.join(process.env.ASTRAL_DATA_DIR || fileURLToPath(new URL('../server/data/',import.meta.url)), 'astral.sqlite');
const [action = 'list', id] = process.argv.slice(2);
if (!['list','resolve','unpublish'].includes(action) || (action !== 'list' && !/^[1-9][0-9]*$/.test(id || ''))) {
  console.error('Use list, resolve REPORT_ID, or unpublish REPORT_ID.');
  process.exit(1);
}
const db = new DatabaseSync(dbPath);
db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
try {
  if (action === 'list') {
    // Deliberately omit email addresses and private journals from the moderation queue.
    const reports = db.prepare(`SELECT r.id,r.subject_type AS type,r.subject_id AS subject, r.reason,r.created_at AS reported,
      CASE WHEN r.subject_type='post' AND d.visibility='public' THEN d.title ELSE u.handle END AS reportedItem
      FROM moderation_reports r LEFT JOIN dreams d ON r.subject_type='post' AND d.id=r.subject_id
      LEFT JOIN users u ON r.subject_type='person' AND u.id=r.subject_id
      WHERE r.status='open' ORDER BY r.id`).all();
    console.log(JSON.stringify(reports,null,2));
  } else {
    db.exec('BEGIN IMMEDIATE');
    const report=db.prepare("SELECT * FROM moderation_reports WHERE id=? AND status='open'").get(id);
    if (!report) throw new Error('Open report not found.');
    if (action === 'unpublish') {
      if (report.subject_type !== 'post') throw new Error('Only a posted dream can be unpublished.');
      db.prepare("UPDATE dreams SET visibility='private',updated_at=? WHERE id=? AND visibility='public'").run(new Date().toISOString(),report.subject_id);
    }
    db.prepare("UPDATE moderation_reports SET status='resolved' WHERE id=?").run(id);
    db.exec('COMMIT');
    console.log('Resolved report '+id+'.');
  }
} catch (error) {
  if (db.isTransaction) db.exec('ROLLBACK');
  console.error(error.message);
  process.exitCode=1;
} finally { db.close(); }
