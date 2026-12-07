import { createApp } from './index.mjs';

const [action, handle] = process.argv.slice(2);
if (!['grant','revoke'].includes(action) || !handle) {
  console.error('Usage: node server/board-member.mjs grant|revoke USERNAME');
  process.exitCode = 2;
} else {
  const {db} = createApp();
  try {
    const matches = db.prepare('SELECT id FROM users WHERE handle=? COLLATE NOCASE').all(handle);
    if (matches.length !== 1) throw new Error('Enter a unique existing username.');
    db.prepare('UPDATE dust_accounts SET is_board=? WHERE user_id=?').run(Number(action==='grant'),matches[0].id);
    console.log('Updated board membership for @'+handle+'. The shared reserve stays in the treasury.');
  } catch (error) { console.error(error.message); process.exitCode=1; }
  finally { db.close(); }
}
