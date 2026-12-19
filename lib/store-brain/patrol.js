// The agents' own rounds. Once a day per store and desk, a desk looks at its area
// without being asked and fixes what the numbers clearly show, through act (so the
// store's autonomy still decides what runs and what waits). Before the desks, the
// store's housekeeping: agent search rules past their days switch off, and search
// changes older than 3 days are measured; one that made a search worse is undone.
//
// One call = one job (Vercel allows 60 s): the stalest due (store, desk). A
// scheduler calls /api/store-brain/patrol every ~30 minutes; "run now" in the UI
// runs one store's desks the same way.
import { runDesk } from './agent.js';
import { deskById } from './desks.js';
import { getPolicy } from './autonomy.js';
import { expireSearchRules } from './act/search.js';
import { reviewChanges, listActions } from './actions.js';
import { PLATFORM } from './action-kinds.js';
import { watchDeploys } from './act/render.js';
import { watchReleases } from './plugins.js';

const STATE = 'store_brain_patrol';
const REPORTS = 'store_brain_patrols';
export const PATROL_DESKS = ['search', 'merch', 'cart', 'data', 'campaigns', 'messaging', 'ops'];
const EVERY_MS = 20 * 3600000;
const OPS_EVERY_MS = 6 * 3600000;
const LOCK_MS = 3 * 60000;

const PROMPT = `סיור יזום (אף אחד לא שאל): בדוק את התחום שלך ב-7 הימים האחרונים.
1. בדוק ב-actions מה כבר שינית או הצעת, כדי לא לחזור על זה.
2. מצא את הבעיה האחת עם ההשפעה הגדולה ביותר על הכנסה שאפשר לתקן בכלים שלך.
3. אם המספרים ברורים (לא מדגם קטן) תקן אותה עם act, עם reason ו-expected. לכל היותר שני שינויים בסיור.
4. אם אין מה לתקן או שאין לך כלי לזה, אל תשנה כלום.
בסוף כתוב עד 4 שורות: מה ראית, מה שינית (והסטטוס ש-act החזיר: בוצע או ממתין לאישור), ומה נשאר למשתמש.`;

// Which autonomy areas each patrolling desk acts in; a desk whose areas are all
// off in this store has nothing to do on its rounds.
export const DESK_AREAS = {
  search: ['search'], merch: ['search'], cart: ['search', 'messaging_draft'], data: ['collection', 'data_quality', 'cdn'], ops: ['infra'],
  campaigns: ['ads', 'rollout'], messaging: ['messaging_draft', 'messaging_send'],
};

export function desksFor(policy, dbName = null) {
  if (policy.paused) return [];
  // The platform (Render, Cloudflare) has one desk; stores never run it.
  if (dbName === PLATFORM) return policy.areas.infra !== 'off' ? ['ops'] : [];
  return PATROL_DESKS.filter((id) => id !== 'ops').filter((id) => deskById(id)?.tools.includes('act') && DESK_AREAS[id].some((a) => policy.areas[a] !== 'off'));
}

export async function housekeeping(db, usersDb, dbName) {
  const expired = await expireSearchRules(db, dbName).catch(() => 0);
  const review = await reviewChanges(db, usersDb, dbName, { autoUndo: true }).catch((e) => ({ error: e.message }));
  return { expired_rules: expired, reviewed: review.reviewed || 0, undone: (review.changes || []).filter((c) => c.undone).map((c) => c.summary) };
}

// The platform's ledger and reports live in the users DB.
const dbOf = (client, dbName) => client.db(dbName === PLATFORM ? 'users' : dbName);

export async function runPatrolDesk({ client, dbName, deskId, by = 'patrol' }) {
  const db = dbOf(client, dbName);
  const usersDb = client.db('users');
  const desk = deskById(deskId);
  const started = new Date();
  const before = new Set((await listActions(db, { limit: 50 })).map((a) => a.id));
  let text = '';
  const tools = [];
  try {
    for await (const ev of runDesk({ db, deskId, dbName, usersDb, by: `${by}:${deskId}`, platformOk: dbName === PLATFORM, messages: [{ role: 'user', content: PROMPT }] })) {
      if (ev.type === 'text') text += ev.text; else if (ev.type === 'tool') tools.push(ev.name);
    }
  } catch (err) { text = `${text}\n(הסיור נעצר: ${err.message})`.trim(); }
  const actions = (await listActions(db, { limit: 50 })).filter((a) => !before.has(a.id)).map((a) => ({ id: a.id, summary: a.summary, status: a.status, mode: a.mode }));
  const report = { desk: deskId, desk_name: desk?.name, at: started, ms: Date.now() - started, text: text.trim(), tools, actions, by };
  await db.collection(REPORTS).insertOne(report).catch(() => {});
  return report;
}

// The stores whose agents patrol: those whose policy has patrol on.
async function patrolStores(usersDb) {
  const rows = await usersDb.collection('store_brain_autonomy').find({ patrol: true, paused: { $ne: true } }, { projection: { _id: 1 } }).toArray();
  return rows.map((r) => r._id);
}

// Claim the stalest due job; null when everyone patrolled within EVERY_MS.
async function claimNext(usersDb, now = new Date()) {
  const stores = await patrolStores(usersDb);
  const jobs = [];
  for (const dbName of stores) {
    const policy = await getPolicy(usersDb, dbName);
    for (const desk of [...(dbName === PLATFORM ? [] : ['_housekeeping']), ...desksFor(policy, dbName)]) jobs.push(`${dbName}::${desk}`);
  }
  if (!jobs.length) return null;
  const state = await usersDb.collection(STATE).find({ _id: { $in: jobs } }).toArray();
  const last = new Map(state.map((s) => [s._id, s]));
  const due = jobs
    .filter((j) => { const s = last.get(j); return (!s?.last_run || now - s.last_run > (j.endsWith('::ops') ? OPS_EVERY_MS : EVERY_MS)) && (!s?.lock_until || s.lock_until < now); })
    .sort((a, b) => (last.get(a)?.last_run || 0) - (last.get(b)?.last_run || 0));
  for (const job of due) {
    const res = await usersDb.collection(STATE).updateOne(
      { _id: job, $or: [{ lock_until: { $exists: false } }, { lock_until: { $lt: now } }] },
      { $set: { lock_until: new Date(+now + LOCK_MS) } },
      { upsert: false },
    ).catch(() => null);
    if (res?.modifiedCount) return job;
    if (!last.has(job)) {
      const ins = await usersDb.collection(STATE).insertOne({ _id: job, lock_until: new Date(+now + LOCK_MS) }).catch(() => null);
      if (ins) return job;
    }
  }
  return null;
}

export async function patrolTick(client) {
  const usersDb = client.db('users');
  // Every tick, before any round: watch Render deploys in flight (cheap, no model),
  // and roll back one that went live with a failing health check.
  const watch = {
    deploys: await watchDeploys(usersDb.collection('store_brain_actions')).catch((e) => ({ error: e.message })),
    plugins: await watchReleases(usersDb).catch((e) => ({ error: e.message })),
  };
  const job = await claimNext(usersDb);
  if (!job) return { ran: null, watch, note: 'Nothing due.' };
  const [dbName, deskId] = job.split('::');
  let out;
  try {
    out = deskId === '_housekeeping'
      ? { housekeeping: await housekeeping(client.db(dbName), usersDb, dbName) }
      : { report: await runPatrolDesk({ client, dbName, deskId }) };
  } finally {
    await usersDb.collection(STATE).updateOne({ _id: job }, { $set: { last_run: new Date() }, $unset: { lock_until: '' } });
  }
  return { ran: job, watch, ...out };
}

export async function listPatrols(db, { limit = 20 } = {}) {
  const rows = await db.collection(REPORTS).find({}, { sort: { at: -1 }, limit: Math.min(50, limit) }).toArray().catch(() => []);
  return rows.map(({ _id, ...r }) => ({ id: String(_id), ...r }));
}
