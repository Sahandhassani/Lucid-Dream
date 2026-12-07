const DAY = 86400000;
const GRANT = 3;
const PACK = 30;
const dayOf = date => new Date(date).toISOString().slice(0, 10);
const nextDay = day => dayOf(Date.parse(day) + DAY);
const rankNames = ['','Dreamer','Monthly dreamer','Collector','Lunar dreamer','Stellar dreamer','Cosmic dreamer','Board member'];
const fractionScale = 1_000_000;
const ratios = {4:5000, 5:500, 6:100};
function thresholds(supply) {
  return Object.fromEntries(Object.entries(ratios).map(([rank, divisor]) => [rank, Math.ceil(supply / divisor)]));
}
function holdingRank(balance, levels) {
  for (const rank of [6,5,4]) if (balance >= levels[rank]) return rank;
  return 0;
}
function positiveLimit(raw, fallback) {
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('AI daily limits must be nonnegative whole numbers.');
  return value;
}

export function createWallet({ db, fail, now = Date.now, testPurchases = false, readingLimit, artLimit, memberLimit }) {
  const caps = {reading:positiveLimit(readingLimit, 100), art:positiveLimit(artLimit, 20)};
  const perMember = positiveLimit(memberLimit, 6);
  db.exec(`
    CREATE TABLE IF NOT EXISTS dust_supply (
      id INTEGER PRIMARY KEY CHECK (id=1), total_issued INTEGER NOT NULL, board_reserve INTEGER NOT NULL,
      public_reserve INTEGER NOT NULL, last_day TEXT
    );
    INSERT OR IGNORE INTO dust_supply VALUES (1,1000000,700000,300000,NULL);
    CREATE TABLE IF NOT EXISTS dust_accounts (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0), purchased INTEGER NOT NULL DEFAULT 0,
      is_board INTEGER NOT NULL DEFAULT 0, last_grant TEXT, fractional_reward INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS dust_days (
      day TEXT PRIMARY KEY, opening_supply INTEGER NOT NULL, opening_members INTEGER NOT NULL,
      granted INTEGER NOT NULL DEFAULT 0, rewarded INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS dust_ledger (
      id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, amount INTEGER NOT NULL, reference TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE(user_id,kind,reference)
    );
    CREATE INDEX IF NOT EXISTS dust_ledger_user ON dust_ledger(user_id,id DESC);
    CREATE TABLE IF NOT EXISTS dust_ai_jobs (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, request_id TEXT NOT NULL,
      task TEXT NOT NULL, signature TEXT NOT NULL, state TEXT NOT NULL, created_at TEXT NOT NULL,
      result TEXT, PRIMARY KEY(user_id,request_id)
    );
    CREATE INDEX IF NOT EXISTS dust_ai_holds ON dust_ai_jobs(user_id,state,created_at);
    CREATE TABLE IF NOT EXISTS dust_ai_budget (day TEXT NOT NULL, task TEXT NOT NULL, attempts INTEGER NOT NULL, PRIMARY KEY(day,task));
  `);
  const sql = query => db.prepare(query);
  const supply = () => sql('SELECT * FROM dust_supply WHERE id=1').get();
  const account = id => sql('SELECT * FROM dust_accounts WHERE user_id=?').get(id);
  const stamp = () => new Date(now()).toISOString();
  function atomic(work) {
    db.exec('BEGIN IMMEDIATE');
    try { const value = work(); db.exec('COMMIT'); return value; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function mintTriples(publicAmount) {
    if (!publicAmount) return;
    const lots = publicAmount / 3;
    if (!Number.isSafeInteger(lots) || lots < 0 || !Number.isSafeInteger(supply().total_issued + lots * 10)) throw new Error('Invalid Dream Dust issuance.');
    sql('UPDATE dust_supply SET total_issued=total_issued+?,board_reserve=board_reserve+? WHERE id=1').run(lots * 10, lots * 7);
  }
  function post(id, kind, amount, reference, time) {
    sql('INSERT INTO dust_ledger(user_id,kind,amount,reference,created_at) VALUES(?,?,?,?,?)').run(id,kind,amount,reference,time);
    sql('UPDATE dust_accounts SET balance=balance+? WHERE user_id=?').run(amount,id);
  }
  function applyDay(day, time) {
    // Match balance and rank at day opening, before grants or any reward is posted.
    const dayEnd = nextDay(day) + 'T00:00:00.000Z';
    const due = `FROM dust_accounts a JOIN users u ON u.id=a.user_id
      WHERE u.created_at < ? AND (a.last_grant IS NULL OR a.last_grant < ?)`;
    const count = sql('SELECT COUNT(*) AS n ' + due).get(dayEnd,day).n;
    const before = supply();
    if (!sql('SELECT 1 FROM dust_days WHERE day=?').get(day)) {
      const openingMembers = sql('SELECT COUNT(*) AS n FROM users WHERE created_at<=?').get(day+'T00:00:00.000Z').n;
      sql('INSERT INTO dust_days(day,opening_supply,opening_members) VALUES(?,?,?)').run(day,before.total_issued,openingMembers);
    }
    const snapshot = sql('SELECT * FROM dust_days WHERE day=?').get(day);
    const levels = thresholds(snapshot.opening_supply);
    let rewards = 0;
    const holders = sql('SELECT a.* ' + due + ' AND a.balance>=? AND a.is_board=0 AND a.last_grant IS NOT NULL').all(dayEnd,day,levels[4]);
    for (const member of holders) {
      const rank = !member.is_board && holdingRank(member.balance, levels);
      if (rank && member.last_grant) {
        // Growth = base grant / opening supply. Rank 4, 5, 6 receive 1/3, 2/3, 3/3 of this rate.
        const numerator = BigInt(member.balance) * BigInt(snapshot.opening_members) * BigInt(rank-3) * BigInt(fractionScale);
        const micro = numerator / BigInt(snapshot.opening_supply) + BigInt(member.fractional_reward);
        const whole = Number(micro / BigInt(fractionScale));
        if (!Number.isSafeInteger(whole)) throw new Error('Dream Dust reward is too large.');
        sql('UPDATE dust_accounts SET fractional_reward=? WHERE user_id=?').run(Number(micro % BigInt(fractionScale)), member.user_id);
        if (whole) { post(member.user_id,'rank_reward',whole,day,time); rewards += whole; }
      }
    }
    if (count) {
      sql("INSERT INTO dust_ledger(user_id,kind,amount,reference,created_at) SELECT a.user_id,'daily_grant',?,?,? " + due).run(GRANT,day,time,dayEnd,day);
      sql('UPDATE dust_accounts SET balance=balance+?,last_grant=? WHERE user_id IN (SELECT a.user_id ' + due + ')').run(GRANT,day,dayEnd,day);
    }
    const grants = count * GRANT;
    // Rewards transfer from the public reserve. Refill only when it would run short, in exact 7:3 lots.
    const refill = Math.ceil(Math.max(0, rewards - before.public_reserve) / 3) * 3;
    mintTriples(grants + refill);
    sql('UPDATE dust_supply SET public_reserve=public_reserve+?-?,last_day=? WHERE id=1').run(refill,rewards,day);
    sql('UPDATE dust_days SET granted=granted+?,rewarded=rewarded+? WHERE day=?').run(grants,rewards,day);
  }
  function sync(id) {
    const time = stamp(), today = time.slice(0,10);
    return atomic(() => {
      // Existing installations begin accrual on migration day. Subsequent downtime is backfilled.
      const lastDay = supply().last_day;
      if (id && lastDay === today) {
        sql('INSERT OR IGNORE INTO dust_accounts(user_id) SELECT id FROM users WHERE id=?').run(id);
        if (account(id)?.last_grant !== today) {
          // A mid-day registration earns its first three credits immediately and joins tomorrow's reward snapshot.
          post(id,'daily_grant',GRANT,today,time);
          sql('UPDATE dust_accounts SET last_grant=? WHERE user_id=?').run(today,id);
          sql('UPDATE dust_days SET granted=granted+? WHERE day=?').run(GRANT,today);
          mintTriples(GRANT);
        }
        return;
      }
      sql('INSERT OR IGNORE INTO dust_accounts(user_id) SELECT id FROM users').run();
      if (lastDay && lastDay > today) return;
      let day = lastDay && lastDay < today ? nextDay(lastDay) : today;
      for (; day <= today; day=nextDay(day)) applyDay(day, day === today ? time : day+'T00:00:00.000Z');

    });
  }
  function tick() {
    if (supply().last_day !== dayOf(now())) sync();
    // Even after a crash, an abandoned hold never debits anyone. This exceeds the longest provider timeout.
    sql("UPDATE dust_ai_jobs SET state='failed' WHERE state='pending' AND created_at<?").run(new Date(now()-10*60000).toISOString());
  }
  function ensure(id) {
    const today = dayOf(now());
    if (supply().last_day !== today || account(id)?.last_grant !== today) sync(id);
  }
  function available(id) {
    return sql(`SELECT balance-(SELECT COUNT(*) FROM dust_ai_jobs j WHERE j.user_id=a.user_id AND state='pending') n
      FROM dust_accounts a WHERE user_id=?`).get(id)?.n ?? 0;
  }
  function wallet(id) {
    ensure(id);
    const today = dayOf(now()), current = supply(), member = account(id);
    const snap = sql('SELECT * FROM dust_days WHERE day=?').get(today);
    const levels = thresholds(current.total_issued);
    const activePost = sql("SELECT 1 FROM dreams WHERE user_id=? AND visibility='public' AND created_at>=? LIMIT 1").get(id,new Date(now()-30*DAY).toISOString());
    const rank = member.is_board ? 7 : holdingRank(member.balance,levels) || (member.purchased ? 3 : activePost ? 2 : 1);
    const growth = snap.opening_members * GRANT / snap.opening_supply;
    return {balance:available(id),rank,rankName:rankNames[rank],totalIssued:current.total_issued,boardReserve:current.board_reserve,publicReserve:current.public_reserve,
      dailyGrant:GRANT,nextGrantAt:nextDay(today)+'T00:00:00.000Z',growthRate:growth,grantsToday:snap.granted,publicGrantGrowth:snap.granted / snap.opening_supply,thresholds:levels,rewardRates:{4:snap.opening_members/snap.opening_supply,5:2*snap.opening_members/snap.opening_supply,6:growth},
      transactions:sql('SELECT kind,amount,created_at AS createdAt FROM dust_ledger WHERE user_id=? ORDER BY id DESC LIMIT 50').all(id),
      testPurchases,testPack:PACK};
  }
  function requestKey(id) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{12,96}$/.test(id)) fail(400,'Provide a unique request ID.');
    return id;
  }
  function purchase(id, requestId) {
    if (!testPurchases) fail(403,'Test purchases are disabled.');
    requestKey(requestId); ensure(id);
    atomic(() => {
      if (sql("SELECT 1 FROM dust_ledger WHERE user_id=? AND kind='test_purchase' AND reference=?").get(id,requestId)) return;
      if (sql("SELECT 1 FROM dust_ledger WHERE user_id=? AND kind='test_purchase' AND created_at>=?").get(id,dayOf(now()))) fail(429,'One test pack is available per UTC day.');
      post(id,'test_purchase',PACK,requestId,stamp());
      sql('UPDATE dust_accounts SET purchased=1 WHERE user_id=?').run(id);
      mintTriples(PACK);
    });
    return wallet(id);
  }
  function reserve(id, task, requestId, signature) {
    requestKey(requestId); ensure(id);
    return atomic(() => {
      const existing=sql('SELECT * FROM dust_ai_jobs WHERE user_id=? AND request_id=?').get(id,requestId);
      if (existing) {
        if (existing.signature!==signature) fail(409,'This request ID belongs to a different dream or task.');
        if (existing.state==='done') return JSON.parse(existing.result);
        if (existing.state==='pending') fail(409,'This request is still generating. Retry the same request shortly.','ai_pending');
        fail(409,'This request produced no completed result. No credit was spent. Start a new generation.','ai_failed');
      }
      if (available(id)<1) fail(402,'You need one Dream Dust credit for this task.');
      const today=dayOf(now());
      const used=sql('SELECT attempts FROM dust_ai_budget WHERE day=? AND task=?').get(today,task)?.attempts ?? 0;
      if (used>=caps[task]) fail(429,'The server reached its daily AI allowance for this task. Try again after midnight UTC.');
      if (sql('SELECT count(*) n FROM dust_ai_jobs WHERE user_id=? AND created_at>=?').get(id,today).n>=perMember) fail(429,'You reached your daily AI task limit. Try again tomorrow.');
      sql("INSERT INTO dust_ai_jobs(user_id,request_id,task,signature,state,created_at) VALUES(?,?,?,?,'pending',?)").run(id,requestId,task,signature,stamp());
      sql('INSERT INTO dust_ai_budget VALUES(?,?,1) ON CONFLICT(day,task) DO UPDATE SET attempts=attempts+1').run(today,task);
      return null;
    });
  }
  function complete(id, requestId, result) {
    return atomic(() => {
      const job=sql("UPDATE dust_ai_jobs SET state='done',result=? WHERE user_id=? AND request_id=? AND state='pending' RETURNING task").get(JSON.stringify(result),id,requestId);
      if (!job) fail(409,'The account or reservation is no longer available.');
      post(id,job.task==='reading'?'dream_reading':'dream_art',-1,requestId,stamp());
      return {...result,balance:available(id)};
    });
  }
  function release(id, requestId) {
    sql("UPDATE dust_ai_jobs SET state='failed' WHERE user_id=? AND request_id=? AND state='pending'").run(id,requestId);
  }
  return {sync,tick,wallet,purchase,reserve,complete,release,available};
}
