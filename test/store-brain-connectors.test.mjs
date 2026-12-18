import test from 'node:test';
import assert from 'node:assert/strict';

process.env.BRAIN_CONNECTIONS_KEY = 'a'.repeat(64);
const { seal, unseal, saveConnection, openConnection, listConnections } = await import('../lib/store-brain/connections.js');
const { metaInsights, normPhone, hashedRows, minorUnits, setDailyBudget } = await import('../lib/store-brain/connectors/meta.js');
const { parseNum, messagingReport, sendEvents, sendTest } = await import('../lib/store-brain/connectors/flashy.js');
const { proposeAction } = await import('../lib/store-brain/actions.js');
const { TOOL_LIST } = await import('../lib/store-brain/registry.js');
const { handleMcpRequest } = await import('../lib/store-brain/mcp.js');
const { DESKS } = await import('../lib/store-brain/desks.js');

// Minimal Mongo stand-in: _id lookups, $set / $setOnInsert upserts, deleteOne.
function fakeUsersDb() {
  const rows = [];
  const match = (r, q) => Object.entries(q).every(([k, v]) => r[k] === v);
  return {
    rows,
    collection: () => ({
      findOne: async (q) => rows.find((r) => match(r, q)) || null,
      find: (q) => ({ toArray: async () => rows.filter((r) => match(r, q)) }),
      updateOne: async (q, u, o = {}) => {
        let r = rows.find((x) => match(x, q));
        if (!r && o.upsert) { r = { ...q, ...(u.$setOnInsert || {}) }; rows.push(r); }
        if (r) Object.assign(r, u.$set);
        return { modifiedCount: r ? 1 : 0 };
      },
      deleteOne: async (q) => { const i = rows.findIndex((x) => match(x, q)); if (i >= 0) rows.splice(i, 1); },
    }),
  };
}

const fakeFetch = (routes) => async (url, init = {}) => {
  const u = new URL(url);
  for (const [pattern, handler] of routes) {
    if (u.pathname.includes(pattern)) {
      const body = await handler(u, init);
      return { ok: true, status: 200, json: async () => body };
    }
  }
  return { ok: false, status: 404, json: async () => ({ error: { message: `no route ${u.pathname}` } }) };
};

test('secrets are sealed with AES-GCM and never stored in the clear', async () => {
  const s = seal('EAAG-secret-token');
  assert.ok(s.startsWith('v1.') && !s.includes('EAAG'));
  assert.equal(unseal(s), 'EAAG-secret-token');
  const users = fakeUsersDb();
  const view = await saveConnection(users, 'woo-beautics-shop-co-il', 'meta', { secret: 'EAAG-secret-token', config: { ad_account_id: 'act_123456' } }, 'me');
  assert.equal(view.secret_hint, 'oken');
  assert.equal(view.config.ad_account_id, '123456');
  assert.ok(!JSON.stringify(users.rows).includes('EAAG-secret-token'));
  const list = await listConnections(users, 'woo-beautics-shop-co-il');
  assert.ok(!JSON.stringify(list).includes('secret-token'));
  assert.deepEqual(list.map((c) => [c.kind, c.connected]), [['meta', true], ['flashy', false]]);
  // Saving again without a secret keeps the old one.
  await saveConnection(users, 'woo-beautics-shop-co-il', 'meta', { config: { ad_account_id: '123456', pixel_id: '99' } });
  assert.equal((await openConnection(users, 'woo-beautics-shop-co-il', 'meta')).secret, 'EAAG-secret-token');
  await assert.rejects(() => saveConnection(users, 'x', 'meta', { secret: 't', config: {} }), /ad_account_id/);
  await assert.rejects(() => saveConnection(users, 'x', 'flashy', { config: {} }), /API key is required/);
});

test('Meta insights: purchases, ROAS and budgets in major units', async () => {
  const fetchImpl = fakeFetch([
    ['/insights', () => ({ data: [
      { campaign_id: '1', campaign_name: 'Retargeting', spend: '500.00', impressions: '20000', clicks: '400', ctr: '2.0', cpc: '1.25', actions: [{ action_type: 'offsite_conversion.fb_pixel_purchase', value: '10' }, { action_type: 'omni_purchase', value: '12' }], action_values: [{ action_type: 'offsite_conversion.fb_pixel_purchase', value: '2500' }] },
      { campaign_id: '2', campaign_name: 'Prospecting', spend: '800', impressions: '50000', clicks: '300', ctr: '0.6', cpc: '2.66', actions: [] },
    ] })],
    ['/campaigns', () => ({ data: [
      { id: '1', name: 'Retargeting', effective_status: 'ACTIVE', daily_budget: '10000' },
      { id: '2', name: 'Prospecting', effective_status: 'ACTIVE', daily_budget: '20000' },
      { id: '3', name: 'Idle', effective_status: 'ACTIVE', daily_budget: '5000' },
    ] })],
  ]);
  const conn = { secret: 't', config: { ad_account_id: '123' }, account: { name: 'Beautics', currency: 'ILS' } };
  const r = await metaInsights(conn, { days: 7, now: new Date('2026-12-16T10:00:00Z') }, { fetchImpl });
  assert.equal(r.period.since, '2026-12-10');
  assert.equal(r.rows[0].name, 'Prospecting');
  const rt = r.rows.find((x) => x.id === '1');
  assert.equal(rt.purchases, 10); // pixel purchases first, not omni
  assert.equal(rt.purchase_value, 2500);
  assert.equal(rt.roas, 5);
  assert.equal(rt.daily_budget, 100);
  assert.equal(r.rows.find((x) => x.id === '2').roas, 0);
  assert.equal(r.totals.spend, 1300);
  assert.deepEqual(r.active_without_spend.map((x) => x.name), ['Idle']);
  assert.equal(minorUnits('JPY'), 1);
});

test('Meta budget change is capped at ±50% per step', async () => {
  const posted = [];
  const fetchImpl = fakeFetch([['/555', (u, init) => { if (init.method === 'POST') { posted.push(String(init.body)); return { success: true }; } return { id: '555', name: 'Retargeting', daily_budget: '10000' }; }]]);
  const conn = { secret: 't', config: { ad_account_id: '1' }, account: { currency: 'ILS' } };
  await assert.rejects(() => setDailyBudget(conn, '555', 200, { fetchImpl }), /Change too large/);
  const res = await setDailyBudget(conn, '555', 140, { fetchImpl });
  assert.deepEqual([res.from, res.to], [100, 140]);
  assert.match(posted[0], /daily_budget=14000/);
});

test('audience rows: normalized, SHA-256, deduplicated', () => {
  assert.equal(normPhone('054-123 4567'), '972541234567');
  assert.equal(normPhone('+972541234567'), '972541234567');
  assert.equal(normPhone('12'), null);
  const rows = hashedRows([{ email: ' Mary@Example.com ' }, { email: 'mary@example.com' }, { phone: '0541234567' }, { email: 'bad' }]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0][0], 'f1904cf1a9d73a55fa5de0ac823c4403ded71afd4c3248d00bdcd0866552bb79');
  assert.equal(rows[1][0], '');
});

test('Flashy reports: formatted values summed per channel', async () => {
  assert.equal(parseNum('$1,234.50'), 1234.5);
  assert.equal(parseNum('12.5%'), 12.5);
  const fetchImpl = fakeFetch([
    ['/reports/emails', () => ({ success: true, data: [
      { campaign_name: 'Black Friday', subject_line: 'עד 50%', total_recipients: '1,000', total_delivered: '980', total_opens: '300', unique_clicks: '49', purchases: '7', revenue_generated: '$2,100.00', unsubscribed: '3' },
      { campaign_name: 'Weekly', total_recipients: '500', total_delivered: '500', total_opens: '100', unique_clicks: '10', purchases: '1', revenue_generated: '$150.00', unsubscribed: '1' },
    ] })],
    ['/reports/sms', () => ({ success: true, data: [{ campaign_name: 'SMS sale', total_recipients: '400', total_delivered: '390', total_clicks: '39', revenue_generated: '$800', unsubscribed: '2' }] })],
    ['/reports/automations', () => ({ success: true, data: [
      { automation_name: 'Abandoned cart', total_delivered: '120', unique_clicks: '30', purchases: '9', revenue_generated: '$1,900' },
      { automation_name: 'Abandoned cart', total_delivered: '80', unique_clicks: '10', purchases: '2', revenue_generated: '$400' },
    ] })],
  ]);
  const r = await messagingReport({ secret: 'k' }, { days: 30, now: new Date('2026-12-16T00:00:00Z') }, { fetchImpl });
  assert.equal(r.email.campaigns, 2);
  assert.equal(r.email.delivered, 1480);
  assert.equal(r.email.revenue, 2250);
  assert.equal(r.email.open_rate_pct, 27);
  assert.equal(r.email.top[0].name, 'Black Friday');
  assert.equal(r.sms.click_rate_pct, 10);
  assert.deepEqual(r.automations.flows[0], { name: 'Abandoned cart', sent: 200, clicks: 40, purchases: 11, revenue: 2300 });
});

test('Flashy events go one per contact and resume where they stopped', async () => {
  const seen = [];
  const fetchImpl = fakeFetch([['/event', (u, init) => { seen.push(JSON.parse(init.body)); return { success: true, data: null }; }]]);
  const emails = Array.from({ length: 20 }, (_, i) => `c${i}@x.co`);
  const first = await sendEvents({ secret: 'k' }, { eventName: 'semantix_persona', context: { offer: '10%' }, emails, budgetMs: 0, concurrency: 8 }, { fetchImpl });
  assert.equal(first.sent, 8); assert.equal(first.done, false);
  const rest = await sendEvents({ secret: 'k' }, { eventName: 'semantix_persona', emails, startAt: first.next }, { fetchImpl });
  assert.equal(rest.done, true); assert.equal(seen.length, 20);
  assert.deepEqual(seen[0], { event: 'CustomEvent', body: { email: 'c0@x.co', event_name: 'semantix_persona', context: { offer: '10%' } } });
});

test('Flashy test messages only go to the saved test recipient', async () => {
  let sent = null;
  const fetchImpl = fakeFetch([['/messages/sms', (u, init) => { sent = JSON.parse(init.body); return { success: true, data: null }; }]]);
  await assert.rejects(() => sendTest({ secret: 'k', config: {} }, { channel: 'sms', text: 'hi' }, { fetchImpl }), /test_phone/);
  await sendTest({ secret: 'k', config: { test_phone: '0541234567', sms_from: 'Beautics' } }, { channel: 'sms', text: 'שלום' }, { fetchImpl });
  assert.deepEqual(sent.message, { from: 'Beautics', to: '972541234567', message: 'שלום', transactional: false });
});

test('propose_action: needs a connection, a reason and the fields of its kind', async () => {
  const usersDb = fakeUsersDb();
  const inserted = [];
  const db = { databaseName: 's', collection: () => ({ findOne: async () => null, insertOne: async (d) => { inserted.push(d); return { insertedId: 'a1' }; } }) };
  const ctx = { usersDb, dbName: 's', by: 'campaigns' };
  await assert.rejects(() => proposeAction(db, ctx, { kind: 'meta_pause', object_id: '1', reason: 'x' }), /not connected/);
  await saveConnection(usersDb, 's', 'meta', { secret: 't', config: { ad_account_id: '1' } });
  await assert.rejects(() => proposeAction(db, ctx, { kind: 'meta_pause', reason: 'x' }), /needs object_id/);
  await assert.rejects(() => proposeAction(db, ctx, { kind: 'meta_pause', object_id: '1' }), /reason is required/);
  await assert.rejects(() => proposeAction(db, ctx, { kind: 'wire_money' }), /Unknown action kind/);
  const r = await proposeAction(db, ctx, { kind: 'meta_pause', object_id: '120210', object_name: 'Prospecting', reason: '₪800 in 7 days, 0 purchases', expected: 'save ₪115/day' });
  assert.equal(r.status, 'pending');
  assert.equal(inserted[0].status, 'pending');
  assert.equal(inserted[0].proposed_by, 'campaigns');
  assert.match(inserted[0].summary, /Prospecting/);
});

test('MCP marks act, propose_action, undo_action and (on a write connection) ask_agent as the writing tools; desks know the new tools', async () => {
  const { body } = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { dbName: 's' });
  const writing = body.result.tools.filter((t) => t.annotations.readOnlyHint === false).map((t) => t.name);
  assert.deepEqual(writing, ['act', 'propose_action', 'undo_action', 'ask_agent']);
  assert.ok(body.result.tools.every((t) => !('write' in t)));
  const names = new Set(TOOL_LIST.map((t) => t.name));
  for (const d of DESKS) for (const t of d.tools) assert.ok(names.has(t), `${d.id} uses unknown tool ${t}`);
  assert.ok(DESKS.find((d) => d.id === 'messaging').tools.includes('messaging'));
  assert.ok(DESKS.find((d) => d.id === 'campaigns').tools.includes('meta_ads'));
});

test('approve runs an action once; a second approve or a reject is refused', async () => {
  const { approveAction, rejectAction } = await import('../lib/store-brain/actions.js');
  const usersDb = fakeUsersDb();
  await saveConnection(usersDb, 's', 'flashy', { secret: 'k', config: { test_phone: '0541234567', sms_from: 'Beautics' } });
  const row = { _id: 'a1', kind: 'flashy_test', params: { channel: 'sms', text: 'בדיקה' }, status: 'pending', expires_at: new Date(Date.now() + 60000), created_at: new Date() };
  const ok = (r, q) => (!q.status || q.status.$in.includes(r.status)) && (!q.expires_at || r.expires_at > q.expires_at.$gt) && r._id === q._id;
  const col = {
    findOneAndUpdate: async (q, u) => (ok(row, q) ? { value: Object.assign(row, u.$set), lastErrorObject: {}, ok: 1 } : { value: null, lastErrorObject: {}, ok: 1 }),
    updateOne: async (q, u) => { if (ok(row, q)) { Object.assign(row, u.$set); return { modifiedCount: 1 }; } return { modifiedCount: 0 }; },
  };
  const db = { collection: () => col };
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push([String(url), JSON.parse(init.body)]); return { ok: true, status: 200, json: async () => ({ success: true, data: null }) }; };
  try {
    const done = await approveAction(db, usersDb, 's', 'a1', 'me');
    assert.equal(done.status, 'done');
    assert.equal(sent.length, 1);
    assert.match(sent[0][0], /messages\/sms$/);
    await assert.rejects(() => approveAction(db, usersDb, 's', 'a1', 'me'), /already handled/);
    await assert.rejects(() => rejectAction(db, 'a1', 'me'), /already handled/);
    assert.equal(sent.length, 1);
  } finally { globalThis.fetch = realFetch; }
});
