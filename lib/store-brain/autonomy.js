// How free the agents of one store are: per area auto / approve / off, a daily cap
// on what they do alone, and one switch that stops them all. Kept in
// users.store_brain_autonomy, one document per store (_id = dbName).
import { AREAS, ACTION_KINDS } from './action-kinds.js';

const COLLECTION = 'store_brain_autonomy';
export const MODES = ['auto', 'approve', 'off'];
export const DEFAULT_DAILY_LIMIT = 15;

export function defaultPolicy() {
  return { paused: false, patrol: false, daily_limit: DEFAULT_DAILY_LIMIT, test_email: null, test_phone: null, areas: Object.fromEntries(Object.entries(AREAS).map(([k, a]) => [k, a.default])) };
}

export async function getPolicy(usersDb, dbName) {
  const row = usersDb ? await usersDb.collection(COLLECTION).findOne({ _id: dbName }).catch(() => null) : null;
  const base = defaultPolicy();
  if (!row) return base;
  const areas = { ...base.areas };
  for (const [k, v] of Object.entries(row.areas || {})) if (AREAS[k] && MODES.includes(v)) areas[k] = v;
  const limit = Number(row.daily_limit);
  return {
    paused: row.paused === true, patrol: row.patrol === true, daily_limit: Number.isFinite(limit) ? Math.max(0, Math.min(100, limit)) : base.daily_limit, areas,
    test_email: row.test_email || null, test_phone: row.test_phone || null, updated_at: row.updated_at || null,
  };
}

export async function setPolicy(usersDb, dbName, input = {}, by = null) {
  const current = await getPolicy(usersDb, dbName);
  const areas = { ...current.areas };
  for (const [k, v] of Object.entries(input.areas || {})) {
    if (!AREAS[k]) throw new Error(`Unknown area: ${k}`);
    if (!MODES.includes(v)) throw new Error(`Mode must be one of ${MODES.join(', ')}`);
    areas[k] = v;
  }
  const next = {
    areas,
    paused: typeof input.paused === 'boolean' ? input.paused : current.paused,
    patrol: typeof input.patrol === 'boolean' ? input.patrol : current.patrol,
    daily_limit: input.daily_limit != null ? Math.max(0, Math.min(100, Math.round(Number(input.daily_limit) || 0))) : current.daily_limit,
    test_email: current.test_email, test_phone: current.test_phone,
  };
  // The only addresses a draft's test send may reach: the store's own.
  if (input.test_email !== undefined) {
    const e = String(input.test_email || '').trim().toLowerCase();
    if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error('Test e-mail is not valid');
    next.test_email = e || null;
  }
  if (input.test_phone !== undefined) {
    const t = String(input.test_phone || '').replace(/[^\d+]/g, '');
    if (t && t.replace(/\D/g, '').length < 9) throw new Error('Test phone is not valid');
    next.test_phone = t || null;
  }
  await usersDb.collection(COLLECTION).updateOne({ _id: dbName }, { $set: { ...next, updated_at: new Date(), updated_by: by } }, { upsert: true });
  return getPolicy(usersDb, dbName);
}

// What happens to one action: 'auto' runs now, 'approve' waits, 'off' is refused.
// `doneToday` = actions the agents already ran alone today; past the cap they wait.
export function decide(policy, kind, { doneToday = 0, forceApproval = false } = {}) {
  const spec = ACTION_KINDS[kind];
  if (!spec) return { mode: 'off', why: `unknown kind ${kind}` };
  const mode = policy.areas[spec.area] || AREAS[spec.area]?.default || 'approve';
  if (mode === 'off') return { mode: 'off', why: `The store turned off agent actions in "${AREAS[spec.area].title}".` };
  if (mode === 'approve' || forceApproval) return { mode: 'approve', why: forceApproval ? 'Sent for approval as asked.' : `"${AREAS[spec.area].title}" needs approval in this store.` };
  if (policy.paused) return { mode: 'approve', why: 'The store paused the agents; it waits for approval.' };
  if (doneToday >= policy.daily_limit) return { mode: 'approve', why: `Daily cap of ${policy.daily_limit} actions the agents run alone is reached; it waits for approval.` };
  return { mode: 'auto', why: null };
}
