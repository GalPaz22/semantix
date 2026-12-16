// Actions the agents propose and a person approves. No agent changes anything
// outside the brain by itself: propose_action writes a pending row in the store's
// store_brain_actions; the dashboard shows it with the reason and the expected
// effect; only an approve from a signed-in user of that store runs it, once.
import { openConnection } from './connections.js';
import { ACTION_KINDS } from './action-kinds.js';
import { setStatus, setDailyBudget, createCustomerAudience } from './connectors/meta.js';
import { sendEvents, sendTest } from './connectors/flashy.js';
import { personaContacts, personaReach } from './audiences.js';

const COLLECTION = 'store_brain_actions';
const EXPIRES_MS = 7 * 86400000;
const MAX_FLOW_RECIPIENTS = 5000;

export { ACTION_KINDS };

const str = (v, n = 300) => (v == null ? undefined : String(v).trim().slice(0, n) || undefined);

function paramsOf(kind, input) {
  const p = {
    object_id: str(input.object_id, 40)?.replace(/\D/g, ''), object_name: str(input.object_name, 200),
    daily_budget: input.daily_budget != null ? Number(input.daily_budget) : undefined,
    persona: str(input.persona, 120), audience_name: str(input.audience_name, 200),
    event_name: str(input.event_name, 60)?.replace(/[^\w-]/g, '_'), offer: str(input.offer, 300), coupon: str(input.coupon, 40),
    channel: str(input.channel, 10), subject: str(input.subject, 200), text: str(input.text, 2000),
  };
  return Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && !(typeof v === 'number' && !Number.isFinite(v))));
}

function summaryOf(kind, p) {
  switch (kind) {
    case 'meta_pause': return `השהיה של "${p.object_name || p.object_id}"`;
    case 'meta_resume': return `הפעלה של "${p.object_name || p.object_id}"`;
    case 'meta_budget': return `תקציב יומי של "${p.object_name || p.object_id}" ל-${p.daily_budget}`;
    case 'meta_audience': return `קהל מותאם "${p.audience_name || `Semantix · ${p.persona}`}" מהפרסונה "${p.persona}"`;
    case 'flashy_flow': return `אירוע "${p.event_name}" ב-Flashy לכל אנשי הקשר של "${p.persona}"${p.offer ? `: ${p.offer}` : ''}`;
    case 'flashy_test': return `הודעת בדיקה ב-${p.channel === 'email' ? 'אימייל' : 'SMS'} לנמען הבדיקה`;
    default: return kind;
  }
}

// ctx: { usersDb, dbName, by } — by = desk id, 'mcp' or a user.
export async function proposeAction(db, ctx, input = {}) {
  const kind = input.kind;
  const spec = ACTION_KINDS[kind];
  if (!spec) throw new Error(`Unknown action kind: ${kind}. Kinds: ${Object.keys(ACTION_KINDS).join(', ')}`);
  const params = paramsOf(kind, input);
  for (const f of spec.needs) if (params[f] == null) throw new Error(`${kind} needs ${f}`);
  if (kind === 'flashy_test' && !['sms', 'email'].includes(params.channel)) throw new Error('channel must be sms or email');
  if (!(await openConnection(ctx.usersDb, ctx.dbName, spec.connection).catch(() => null))) {
    throw new Error(`${spec.connection === 'meta' ? 'Meta Ads' : 'Flashy'} is not connected for this store; ask the user to connect it under חיבורים`);
  }
  const reason = str(input.reason, 600); const expected = str(input.expected, 400);
  if (!reason) throw new Error('reason is required: the numbers behind the proposal');
  let reach = null;
  if (params.persona) reach = await personaReach(db, params.persona);
  if (reach) params.persona = reach.persona;
  const col = db.collection(COLLECTION);
  const same = await col.findOne({ kind, status: 'pending', 'params.object_id': params.object_id ?? null, 'params.persona': params.persona ?? null, 'params.event_name': params.event_name ?? null });
  if (same) return { id: String(same._id), status: 'pending', duplicate: true, note: 'An identical proposal is already waiting for approval.' };
  const doc = {
    kind, title: spec.title, summary: summaryOf(kind, params), params, reason, expected: expected || null, reach,
    status: 'pending', proposed_by: ctx.by || 'agent', created_at: new Date(), expires_at: new Date(Date.now() + EXPIRES_MS),
  };
  const { insertedId } = await col.insertOne(doc);
  return { id: String(insertedId), status: 'pending', summary: doc.summary, reach, note: 'Waiting for the user to approve it in the brain (פעולות לאישור). Nothing was changed yet.' };
}

const view = (a) => ({
  id: String(a._id), kind: a.kind, title: a.title, summary: a.summary, params: a.params, reason: a.reason, expected: a.expected, reach: a.reach,
  status: a.status === 'pending' && a.expires_at && new Date(a.expires_at) < new Date() ? 'expired' : a.status,
  proposed_by: a.proposed_by, created_at: a.created_at, decided_at: a.decided_at || null, decided_by: a.decided_by ? 'user' : null,
  result: a.result || null, error: a.error || null, progress: a.progress || null,
});

export async function listActions(db, { status, limit = 30 } = {}) {
  const q = status ? { status } : {};
  const rows = await db.collection(COLLECTION).find(q, { sort: { created_at: -1 }, limit: Math.min(100, Number(limit) || 30) }).toArray().catch(() => []);
  return rows.map(view);
}

async function run(db, usersDb, dbName, a) {
  const conn = await openConnection(usersDb, dbName, ACTION_KINDS[a.kind].connection);
  if (!conn) throw new Error('The connection was removed');
  const p = a.params;
  switch (a.kind) {
    case 'meta_pause': return { done: true, result: await setStatus(conn, p.object_id, 'PAUSED') };
    case 'meta_resume': return { done: true, result: await setStatus(conn, p.object_id, 'ACTIVE') };
    case 'meta_budget': return { done: true, result: await setDailyBudget(conn, p.object_id, p.daily_budget) };
    case 'meta_audience': {
      const seg = await personaContacts(db, p.persona);
      const res = await createCustomerAudience(conn, { name: p.audience_name || `Semantix · ${seg.name}`, description: `${dbName}: buyers of persona "${seg.name}" (90 days), built by the Semantix store brain`, contacts: seg.contacts });
      return { done: true, result: res };
    }
    case 'flashy_flow': {
      const seg = await personaContacts(db, p.persona);
      const emails = seg.contacts.map((c) => c.email).filter(Boolean).slice(0, MAX_FLOW_RECIPIENTS);
      const start = a.progress?.next || 0;
      const res = await sendEvents(conn, { eventName: p.event_name, context: { persona: seg.name, ...(p.offer ? { offer: p.offer } : {}), ...(p.coupon ? { coupon: p.coupon } : {}) }, emails, startAt: start });
      const prev = a.progress || { sent: 0, failed: 0 };
      const progress = { total: emails.length, next: res.next, sent: prev.sent + res.sent, failed: prev.failed + res.failed };
      return { done: res.done, progress, result: { event_name: p.event_name, recipients: emails.length, sent: progress.sent, failed: progress.failed, failure_sample: res.failure_sample } };
    }
    case 'flashy_test': return { done: true, result: await sendTest(conn, { channel: p.channel, text: p.text, subject: p.subject, html: p.text?.replace(/\n/g, '<br>') }) };
    default: throw new Error(`Unknown action kind: ${a.kind}`);
  }
}

// Approve = run now. A long Flashy send that hits the time budget stays 'partial'
// and the next approve continues from where it stopped.
export async function approveAction(db, usersDb, dbName, id, by) {
  const { ObjectId } = await import('mongodb');
  const _id = ObjectId.isValid(id) ? new ObjectId(id) : id;
  const col = db.collection(COLLECTION);
  const claimed = await col.findOneAndUpdate(
    { _id, status: { $in: ['pending', 'partial'] }, expires_at: { $gt: new Date() } },
    { $set: { status: 'running', decided_at: new Date(), decided_by: by || null } },
    { returnDocument: 'after' },
  );
  const a = claimed?.value !== undefined && claimed?.lastErrorObject ? claimed.value : claimed;
  if (!a) throw new Error('Action not found, already handled, or expired');
  try {
    const out = await run(db, usersDb, dbName, a);
    const set = { status: out.done ? 'done' : 'partial', result: out.result, error: null, ...(out.progress ? { progress: out.progress } : {}), finished_at: new Date() };
    await col.updateOne({ _id }, { $set: set });
    return view({ ...a, ...set });
  } catch (err) {
    await col.updateOne({ _id }, { $set: { status: 'failed', error: err.message, finished_at: new Date() } });
    return view({ ...a, status: 'failed', error: err.message });
  }
}

export async function rejectAction(db, id, by) {
  const { ObjectId } = await import('mongodb');
  const _id = ObjectId.isValid(id) ? new ObjectId(id) : id;
  const res = await db.collection(COLLECTION).updateOne({ _id, status: { $in: ['pending', 'partial'] } }, { $set: { status: 'rejected', decided_at: new Date(), decided_by: by || null } });
  if (!res.modifiedCount) throw new Error('Action not found or already handled');
  return { id: String(id), status: 'rejected' };
}
