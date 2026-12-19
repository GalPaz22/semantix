// What the agents change, and the ledger of it (store_brain_actions in the store DB).
//
// One entry point, act(): the agent says what to change and why; the store's
// autonomy policy (autonomy.js) decides what happens:
//   auto    → it runs now; the row keeps what was there before, so a person or the
//             agent can undo it, and search changes are measured afterwards.
//   approve → it waits as 'pending' until a signed-in user of the store approves
//             (then it runs once) or rejects it; pending rows expire after 7 days.
//   off     → refused, with the reason, so the agent says it instead of acting.
import { openConnection } from './connections.js';
import { ACTION_KINDS, AREAS, PLATFORM } from './action-kinds.js';
import { getPolicy, decide } from './autonomy.js';
import { setStatus, setDailyBudget, createCustomerAudience } from './connectors/meta.js';
import { sendEvents, sendTest } from './connectors/flashy.js';
import { personaContacts, personaReach } from './audiences.js';
import { planSearchRule, applySearchRule, disableSearchRule, queryOutcome, cleanQueries } from './act/search.js';
import { planSiteConfig, applySiteConfig, undoSiteConfig } from './act/site-config.js';
import { checkDraft, createDraft, listCampaigns, sendCampaignTest, scheduleCampaign, stopCampaign } from './act/campaigns.js';
import { planCatalog, applyCatalog, undoCatalog } from './act/catalog.js';
import { purgeStoreConfig, planCdn, applyCdnRollback, undoCdnRollback } from './act/cdn.js';
import { planRender, applyRender, undoRender } from './act/render.js';
import { planRelease, applyRelease, undoRelease } from './plugins.js';

const COLLECTION = 'store_brain_actions';
const EXPIRES_MS = 7 * 86400000;
const UNDO_MS = 30 * 86400000;
const MAX_FLOW_RECIPIENTS = 5000;
const DAY_MS = 86400000;

export { ACTION_KINDS, AREAS };

const str = (v, n = 300) => (v == null ? undefined : String(v).trim().slice(0, n) || undefined);
const list = (v, n = 30) => (v == null ? undefined : (Array.isArray(v) ? v : String(v).split(',')).map((x) => String(x).trim()).filter(Boolean).slice(0, n));
export const SEARCH_KINDS = new Set(['search_pin', 'search_hide', 'search_demote', 'search_category']);
const SITE = new Set(['tracking_rule', 'storefront_setting', 'rollout_split']);
export const RENDER_KINDS = new Set(['render_deploy', 'render_restart', 'render_rollback', 'render_job']);
// Platform kinds (Render, Cloudflare workers) touch every store: one policy and one
// ledger for them, in the users DB under the '__platform__' name.
const platformCtx = (ctx) => ({ ...ctx, dbName: PLATFORM, store: ctx.dbName });
// After a siteConfig write, clear the store's config cache so the change is live on
// the next page load. Best effort: the cache expires by itself anyway.
const purgeQuietly = (db, dbName) => purgeStoreConfig(db, dbName).catch((e) => ({ error: e.message }));

function paramsOf(input) {
  const p = {
    object_id: str(input.object_id, 40)?.replace(/\D/g, ''), object_name: str(input.object_name, 200),
    daily_budget: input.daily_budget != null ? Number(input.daily_budget) : undefined,
    persona: str(input.persona, 120), audience_name: str(input.audience_name, 200),
    event_name: str(input.event_name, 60)?.replace(/[^\w-]/g, '_'), offer: str(input.offer, 300), coupon: str(input.coupon, 40),
    channel: str(input.channel, 10), subject: str(input.subject, 200), text: str(input.text, 2000),
    queries: list(input.queries, 20), product_ids: list(input.product_ids), categories: list(input.categories, 5), limit: input.limit != null ? Number(input.limit) : undefined,
    keep_days: input.keep_days != null ? Number(input.keep_days) : undefined,
    path: str(input.path, 120), value: input.value, percent: input.percent != null ? Number(input.percent) : undefined,
    name: str(input.name, 120), preheader: str(input.preheader, 200), blocks: Array.isArray(input.blocks) ? input.blocks.slice(0, 30) : undefined,
    url: str(input.url, 500), utm_campaign: str(input.utm_campaign, 60), campaign_id: str(input.campaign_id, 24)?.replace(/[^a-f\d]/gi, ''),
    send_at: str(input.send_at, 40),
    service: str(input.service, 60), commit: str(input.commit, 40), deploy_id: str(input.deploy_id, 40),
    worker: str(input.worker, 63), version_id: str(input.version_id, 60), field: str(input.field, 30), mode: str(input.mode, 5),
    target_store: str(input.target_store, 60), plugin: str(input.plugin, 60), version: str(input.version, 20),
  };
  return Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && !(typeof v === 'number' && !Number.isFinite(v))));
}

const q3 = (p) => (p.queries?.length ? `"${p.queries.slice(0, 3).join('", "')}"${p.queries.length > 3 ? ` ועוד ${p.queries.length - 3}` : ''}` : 'כל החיפושים');
function summaryOf(kind, p) {
  switch (kind) {
    case 'search_pin': return `נעיצת ${p.product_ids.length} מוצרים בראש ${q3(p)}`;
    case 'search_hide': return `הסתרת ${p.product_ids.length} מוצרים מ${q3(p)}`;
    case 'search_demote': return `הורדת ${p.product_ids.length} מוצרים לסוף ${q3(p)}`;
    case 'search_category': return `הצגת ${p.categories.join(', ')} ב${q3(p)}`;
    case 'tracking_rule': return `כלל איסוף ${p.path} = ${JSON.stringify(p.value)}`;
    case 'storefront_setting': return `תצוגה ${p.path} = ${JSON.stringify(p.value).slice(0, 80)}`;
    case 'rollout_split': return `חיפוש Semantix ל-${p.percent}% מהגולשים`;
    case 'campaign_draft': return `טיוטת ${p.channel === 'sms' ? 'SMS' : 'ניוזלטר'} "${p.name}"${p.persona ? ` לפרסונה "${p.persona}"` : ''}`;
    case 'campaign_test': return `בדיקה של דיוור ${p.campaign_id} לנמען הבדיקה`;
    case 'campaign_schedule': return `שליחת דיוור ${p.campaign_id} ללקוחות${p.send_at ? ` ב-${p.send_at}` : ' עכשיו'}`;
    case 'meta_pause': return `השהיה של "${p.object_name || p.object_id}"`;
    case 'meta_resume': return `הפעלה של "${p.object_name || p.object_id}"`;
    case 'meta_budget': return `תקציב יומי של "${p.object_name || p.object_id}" ל-${p.daily_budget}`;
    case 'meta_audience': return `קהל מותאם "${p.audience_name || `Semantix · ${p.persona}`}" מהפרסונה "${p.persona}"`;
    case 'flashy_flow': return `אירוע "${p.event_name}" ב-Flashy לכל אנשי הקשר של "${p.persona}"${p.offer ? `: ${p.offer}` : ''}`;
    case 'flashy_test': return `הודעת בדיקה ב-${p.channel === 'email' ? 'אימייל' : 'SMS'} לנמען הבדיקה`;
    case 'catalog_field': return `${p.field} ${p.mode === 'add' ? '+=' : '='} ${JSON.stringify(p.value).slice(0, 80)} ב-${p.product_ids.length} מוצרים`;
    case 'cdn_purge': return 'ניקוי מטמון ההגדרות של החנות';
    case 'render_deploy': return `פריסה של ${p.service}${p.commit ? ` (${p.commit.slice(0, 8)})` : ' מהקומיט האחרון'}`;
    case 'render_restart': return `הפעלה מחדש של ${p.service}`;
    case 'render_rollback': return `חזרה לאחור של ${p.service}${p.deploy_id ? ` ל-${p.deploy_id}` : ' לפריסה הקודמת'}`;
    case 'render_job': return `הרצת המשימה ${p.service}`;
    case 'plugin_release': return `${p.plugin} ${p.version} ב-${p.target_store}`;
    case 'cdn_rollback': return `worker ${p.worker} ${p.version_id ? `לגרסה ${p.version_id.slice(0, 8)}` : 'לגרסה הקודמת'}`;
    default: return kind;
  }
}

// Checks that need the store's data, run before anything is saved, so the agent
// hears what is wrong right away (unknown product, merchant's query, bad path…).
async function precheck(db, ctx, kind, p) {
  if (SEARCH_KINDS.has(kind)) return planSearchRule(db, ctx.dbName, kind, p);
  if (SITE.has(kind)) return planSiteConfig(db, ctx.dbName, kind, p);
  if (kind === 'campaign_draft') return checkDraft(p);
  if (kind === 'catalog_field') return planCatalog(db, p);
  if (RENDER_KINDS.has(kind)) return planRender(kind, p);
  if (kind === 'cdn_rollback') return planCdn(p);
  if (kind === 'plugin_release') return planRelease(db, p);
  if (kind === 'flashy_test' && !['sms', 'email'].includes(p.channel)) throw new Error('channel must be sms or email');
  return null;
}

const view = (a) => ({
  id: String(a._id), kind: a.kind, area: ACTION_KINDS[a.kind]?.area || null, title: a.title, summary: a.summary, params: a.params, reason: a.reason, expected: a.expected, reach: a.reach,
  mode: a.mode || 'approve',
  status: a.status === 'pending' && a.expires_at && new Date(a.expires_at) < new Date() ? 'expired' : a.status,
  proposed_by: a.proposed_by, created_at: a.created_at, decided_at: a.decided_at || null, decided_by: a.decided_by ? (a.mode === 'auto' ? 'agent' : 'user') : null,
  result: a.result || null, error: a.error || null, progress: a.progress || null, policy_note: a.policy_note || null,
  can_undo: a.status === 'done' && !!ACTION_KINDS[a.kind]?.undo && (!a.finished_at || Date.now() - new Date(a.finished_at) < UNDO_MS),
  store: a.store || null, undone_at: a.undone_at || null, undone_why: a.undone_why || null, undo_error: a.undo_error || null, outcome: a.outcome || null,
});

export async function listActions(db, { status, mode, limit = 30 } = {}) {
  const q = { ...(status ? { status } : {}), ...(mode ? { mode } : {}) };
  const rows = await db.collection(COLLECTION).find(q, { sort: { created_at: -1 }, limit: Math.min(100, Number(limit) || 30) }).toArray().catch(() => []);
  return rows.map(view);
}

async function run(db, usersDb, dbName, a) {
  const p = a.params;
  const spec = ACTION_KINDS[a.kind];
  if (SEARCH_KINDS.has(a.kind)) return { done: true, result: await applySearchRule(db, dbName, a.kind, p, { actionId: String(a._id), keepDays: p.keep_days }) };
  if (SITE.has(a.kind)) {
    const result = await applySiteConfig(db, dbName, a.kind, p);
    return { done: true, result: { ...result, cache: await purgeQuietly(db, dbName) } };
  }
  if (a.kind === 'catalog_field') return { done: true, result: await applyCatalog(db, p) };
  if (a.kind === 'cdn_purge') return { done: true, result: await purgeStoreConfig(db, dbName) };
  if (RENDER_KINDS.has(a.kind)) return { done: true, result: await applyRender(a.kind, p) };
  if (a.kind === 'cdn_rollback') return { done: true, result: await applyCdnRollback(p) };
  if (a.kind === 'plugin_release') return { done: true, result: await applyRelease(db, p) };
  if (a.kind === 'campaign_draft') {
    let audience = { type: 'all' };
    if (p.persona) {
      const seg = await personaContacts(db, p.persona);
      audience = { type: 'contacts', label: `פרסונה: ${seg.name}`, emails: seg.contacts.map((c) => c.email).filter(Boolean), phones: seg.contacts.map((c) => c.phone).filter(Boolean) };
    }
    return { done: true, result: await createDraft(dbName, p, audience) };
  }
  if (a.kind === 'campaign_test') {
    const [policy, campaigns] = await Promise.all([getPolicy(usersDb, dbName), listCampaigns(dbName)]);
    const campaign = campaigns.find((c) => c.id === p.campaign_id);
    if (!campaign) throw new Error(`No campaign ${p.campaign_id} in this store`);
    return { done: true, result: await sendCampaignTest(dbName, p.campaign_id, campaign.channel === 'sms' ? policy.test_phone : policy.test_email) };
  }
  if (a.kind === 'campaign_schedule') return { done: true, result: await scheduleCampaign(dbName, p.campaign_id, p.send_at) };

  const conn = await openConnection(usersDb, dbName, spec.connection);
  if (!conn) throw new Error('The connection was removed');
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

// Runs a claimed row and records how it ended. Search rules also get the
// "before" numbers now, so the review can compare later.
async function execute(db, usersDb, dbName, a) {
  const col = db.collection(COLLECTION);
  try {
    const out = await run(db, usersDb, dbName, a);
    const set = { status: out.done ? 'done' : 'partial', result: out.result, error: null, ...(out.progress ? { progress: out.progress } : {}), finished_at: new Date() };
    if (SEARCH_KINDS.has(a.kind) && a.params.queries?.length) {
      const now = new Date();
      set.outcome = { before: await queryOutcome(db, a.params.queries, new Date(+now - 14 * DAY_MS), now).catch(() => null), after: null, verdict: 'waiting', checked_at: null };
    }
    await col.updateOne({ _id: a._id }, { $set: set });
    return view({ ...a, ...set });
  } catch (err) {
    await col.updateOne({ _id: a._id }, { $set: { status: 'failed', error: err.message, finished_at: new Date() } });
    return view({ ...a, status: 'failed', error: err.message });
  }
}

// ctx: { usersDb, dbName, by } — by = desk id, 'patrol:<desk>', 'mcp' or a user.
// input.approval = true sends it for approval even where the area is auto.
export async function act(db, ctx, input = {}) {
  const kind = input.kind;
  const spec = ACTION_KINDS[kind];
  if (!spec) throw new Error(`Unknown action kind: ${kind}. Kinds: ${Object.keys(ACTION_KINDS).join(', ')}`);
  if (spec.platform && ctx.dbName !== PLATFORM) {
    // Shared by every store: only Semantix admins and the patrol, never a store user or MCP.
    if (!ctx.platformOk) throw new Error(`${kind} touches every store; only the Semantix admin or the patrol may run it. Describe it instead.`);
    if (!ctx.usersDb) throw new Error('Platform actions need the users database');
    return act(ctx.usersDb, platformCtx(ctx), input);
  }
  const params = paramsOf(input);
  for (const f of spec.needs) if (params[f] == null || (Array.isArray(params[f]) && !params[f].length)) throw new Error(`${kind} needs ${f}`);
  if (params.queries) params.queries = cleanQueries(params.queries);
  if (spec.connection && !(await openConnection(ctx.usersDb, ctx.dbName, spec.connection).catch(() => null))) {
    throw new Error(`${spec.connection === 'meta' ? 'Meta Ads' : 'Flashy'} is not connected for this store; ask the user to connect it under חיבורים`);
  }
  const reason = str(input.reason, 600); const expected = str(input.expected, 400);
  if (!reason) throw new Error('reason is required: the numbers behind the change');
  await precheck(db, ctx, kind, params);

  const col = db.collection(COLLECTION);
  const same = await col.findOne({ kind, status: { $in: ['pending', 'running'] }, params });
  if (same) return { id: String(same._id), status: same.status, duplicate: true, note: 'The same change is already waiting or running.' };

  const policy = await getPolicy(ctx.usersDb, ctx.dbName);
  const doneToday = await Promise.resolve().then(() => col.countDocuments({ mode: 'auto', created_at: { $gte: new Date(Date.now() - DAY_MS) } })).catch(() => 0);
  const decision = decide(policy, kind, { doneToday, forceApproval: input.approval === true });
  if (decision.mode === 'off') throw new Error(`${decision.why} Tell the user what you would change instead.`);

  let reach = null;
  if (params.persona) reach = await personaReach(db, params.persona);
  if (reach) params.persona = reach.persona;
  const now = new Date();
  const doc = {
    kind, title: spec.title, summary: summaryOf(kind, params), params, reason, expected: expected || null, reach,
    mode: decision.mode, policy_note: decision.why, proposed_by: ctx.by || 'agent', created_at: now, ...(ctx.store ? { store: ctx.store } : {}),
    ...(decision.mode === 'auto' ? { status: 'running', decided_at: now, decided_by: `agent:${ctx.by || 'agent'}` } : { status: 'pending', expires_at: new Date(+now + EXPIRES_MS) }),
  };
  const { insertedId } = await col.insertOne(doc);
  doc._id = insertedId;
  if (decision.mode === 'approve') {
    return { id: String(insertedId), status: 'pending', summary: doc.summary, reach, note: `Waiting for approval in the brain (פעולות). ${decision.why || ''} Nothing changed yet.`.trim() };
  }
  const done = await execute(db, ctx.usersDb, ctx.dbName, doc);
  return {
    id: done.id, status: done.status, summary: done.summary, result: done.result, error: done.error,
    note: done.status === 'done'
      ? `Done by you, live now. The user sees it under פעולות and can undo it${spec.undo ? '; you can undo it with undo_action' : ''}.${SEARCH_KINDS.has(kind) ? ' Its effect is measured after 3 days (review_changes).' : ''}${kind === 'plugin_release' ? ' The site installs it on its next check (≤10 min), keeps a copy and restores it if its home page fails; if the store breaks after it, the channel goes back by itself. See plugin_status.' : ''}${kind === 'render_deploy' ? ' The deploy is watched: if it fails, the old deploy stays; if health fails twice after it is live, it is rolled back by itself. Check infra_status for the state.' : ''}`
      : `It failed: ${done.error}`,
  };
}

// Kept for MCP clients and older prompts: same as act with approval forced.
export const proposeAction = (db, ctx, input = {}) => act(db, ctx, { ...input, approval: true });

// An id that is not in this store's ledger may be a platform action (Render,
// Cloudflare) started from this store; those live in the users DB.
const isPlatformRow = async (db, usersDb, dbName, _id) => !!(usersDb && db !== usersDb && dbName !== PLATFORM
  && await usersDb.collection(COLLECTION).findOne({ _id, store: { $exists: true } }).catch(() => null));
const unwrap = (r) => (r?.value !== undefined && r?.lastErrorObject ? r.value : r);
const idOf = async (id) => { const { ObjectId } = await import('mongodb'); return ObjectId.isValid(id) ? new ObjectId(id) : id; };

// Approve = run now. A long Flashy send that hits the time budget stays 'partial'
// and the next approve continues from where it stopped.
export async function approveAction(db, usersDb, dbName, id, by) {
  const _id = await idOf(id);
  const a = unwrap(await db.collection(COLLECTION).findOneAndUpdate(
    { _id, status: { $in: ['pending', 'partial'] }, $or: [{ expires_at: { $gt: new Date() } }, { expires_at: null }] },
    { $set: { status: 'running', decided_at: new Date(), decided_by: by || null } },
    { returnDocument: 'after' },
  ));
  if (!a && await isPlatformRow(db, usersDb, dbName, _id)) return approveAction(usersDb, usersDb, PLATFORM, id, by);
  if (!a) throw new Error('Action not found, already handled, or expired');
  return execute(db, usersDb, dbName, a);
}

export async function rejectAction(db, id, by, usersDb = null) {
  const _id = await idOf(id);
  const res = await db.collection(COLLECTION).updateOne({ _id, status: { $in: ['pending', 'partial'] } }, { $set: { status: 'rejected', decided_at: new Date(), decided_by: by || null } });
  if (!res.modifiedCount && await isPlatformRow(db, usersDb, null, _id)) return rejectAction(usersDb, id, by);
  if (!res.modifiedCount) throw new Error('Action not found or already handled');
  return { id: String(id), status: 'rejected' };
}

// Put back what a done action changed. why: 'user', 'agent: …' or 'worse after N days'.
export async function undoAction(db, usersDb, dbName, id, { by = null, why = 'user' } = {}) {
  const _id = await idOf(id);
  const col = db.collection(COLLECTION);
  const row = unwrap(await col.findOneAndUpdate({ _id, status: 'done' }, { $set: { status: 'undoing' } }, { returnDocument: 'after' }));
  // Not in this store's ledger: maybe a platform action (Render, Cloudflare).
  if (!row && await isPlatformRow(db, usersDb, dbName, _id)) return undoAction(usersDb, usersDb, PLATFORM, id, { by, why });
  if (!row) throw new Error('Action not found or not in a state that can be undone');
  try {
    if (!ACTION_KINDS[row.kind]?.undo) throw new Error(`${row.kind} cannot be undone here`);
    let undo;
    if (SEARCH_KINDS.has(row.kind)) undo = await disableSearchRule(db, dbName, row.result.rule_id, why);
    else if (SITE.has(row.kind)) { undo = await undoSiteConfig(db, dbName, row.result); undo.cache = await purgeQuietly(db, dbName); }
    else if (row.kind === 'catalog_field') undo = await undoCatalog(db, row.result);
    else if (RENDER_KINDS.has(row.kind)) undo = await undoRender(row.kind, row.result);
    else if (row.kind === 'cdn_rollback') undo = await undoCdnRollback(row.result);
    else if (row.kind === 'plugin_release') undo = await undoRelease(db, row.result);
    else if (row.kind === 'campaign_schedule') undo = await stopCampaign(dbName, row.params.campaign_id);
    else {
      const conn = await openConnection(usersDb, dbName, 'meta');
      if (!conn) throw new Error('Meta is not connected any more');
      undo = await setStatus(conn, row.params.object_id, row.kind === 'meta_pause' ? 'ACTIVE' : 'PAUSED');
    }
    const set = { status: 'undone', undone_at: new Date(), undone_by: by, undone_why: why, undo_result: undo };
    await col.updateOne({ _id }, { $set: set });
    return view({ ...row, ...set });
  } catch (err) {
    await col.updateOne({ _id }, { $set: { status: 'done', undo_error: err.message } });
    throw err;
  }
}

// After 3 days, compare each search change with the 14 days before it. A change
// that clearly made a search worse (enough searches, adds and clicks both down)
// is undone by itself; the rest are marked better / same / too little traffic.
export function verdictOf(before, after) {
  if (!before || !after) return 'waiting';
  if (after.searches < 20 || before.searches < 20) return 'too_little_traffic';
  if (after.add_pct < before.add_pct * 0.7 && after.click_pct < before.click_pct * 0.8) return 'worse';
  if (after.add_pct > before.add_pct * 1.15 || after.click_pct > before.click_pct * 1.15) return 'better';
  return 'same';
}

export async function reviewChanges(db, usersDb, dbName, { minDays = 3, autoUndo = true, now = new Date() } = {}) {
  const col = db.collection(COLLECTION);
  const rows = await col.find({ status: 'done', kind: { $in: [...SEARCH_KINDS] }, 'params.queries.0': { $exists: true }, finished_at: { $lte: new Date(+now - minDays * DAY_MS) } }, { sort: { finished_at: -1 }, limit: 40 }).toArray();
  const out = [];
  for (const a of rows) {
    const after = await queryOutcome(db, a.params.queries, new Date(a.finished_at), now);
    const verdict = verdictOf(a.outcome?.before, after);
    await col.updateOne({ _id: a._id }, { $set: { outcome: { ...(a.outcome || {}), after, verdict, checked_at: now } } });
    let undone = false;
    if (verdict === 'worse' && autoUndo) {
      const why = `worse after ${after.days} days: adds ${a.outcome.before.add_pct}% → ${after.add_pct}%, clicks ${a.outcome.before.click_pct}% → ${after.click_pct}%`;
      undone = await undoAction(db, usersDb, dbName, String(a._id), { by: 'review', why }).then(() => true, () => false);
    }
    out.push({ id: String(a._id), summary: a.summary, by: a.proposed_by, before: a.outcome?.before || null, after, verdict, undone });
  }
  return { reviewed: out.length, changes: out };
}
