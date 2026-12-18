import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpRequest, SUPPORTED_VERSIONS } from '../lib/store-brain/mcp.js';
import { scrub, TOOL_LIST, STORE_TOOLS } from '../lib/store-brain/registry.js';
import { createToken, resolveToken, hashToken, revokeToken, listTokens } from '../lib/store-brain/tokens.js';
import { SKILLS } from '../lib/store-brain/skills.js';
import { windowFor } from '../lib/store-brain/layers.js';

// A tiny in-memory stand-in for the Mongo calls the tokens and catalog tool make.
function fakeDb(seed = {}) {
  const data = Object.fromEntries(Object.entries(seed).map(([k, v]) => [k, [...v]]));
  const matches = (doc, q) => Object.entries(q).every(([k, v]) => {
    if (k === '$or') return v.some((sub) => matches(doc, sub));
    if (k === '$and') return v.every((sub) => matches(doc, sub));
    if (v && typeof v === 'object' && !(v instanceof Date) && !v._bsontype) {
      if ('$exists' in v) return (doc[k] !== undefined) === v.$exists;
      if ('$size' in v) return Array.isArray(doc[k]) && doc[k].length === v.$size;
      if ('$in' in v) return v.$in.includes(doc[k]);
      return false;
    }
    if (v === null) return doc[k] == null;
    if (Array.isArray(doc[k])) return doc[k].map(String).includes(String(v));
    return String(doc[k]) === String(v);
  });
  return {
    data,
    listCollections: () => ({ toArray: async () => [] }),
    collection: (name) => {
      data[name] ||= [];
      const rows = data[name];
      return {
        insertOne: async (doc) => { const _id = `id${rows.length + 1}`; rows.push({ _id, ...doc }); return { insertedId: _id }; },
        findOne: async (q) => rows.find((r) => matches(r, q)) || null,
        find: (q) => ({ toArray: async () => rows.filter((r) => matches(r, q)) }),
        updateOne: async (q, u) => { const r = rows.find((x) => matches(x, q)); if (r) Object.assign(r, u.$set); return { modifiedCount: r ? 1 : 0 }; },
        estimatedDocumentCount: async () => rows.length,
        countDocuments: async (q) => rows.filter((r) => matches(r, q)).length,
      };
    },
  };
}

const call = (method, params = {}, id = 1) => ({ jsonrpc: '2.0', id, method, params });

test('initialize answers with a supported protocol version, tools and prompts', async () => {
  const { status, body } = await handleMcpRequest(call('initialize', { protocolVersion: '2025-03-26' }), { dbName: 'garmin' });
  assert.equal(status, 200);
  assert.equal(body.result.protocolVersion, '2025-03-26');
  assert.ok(body.result.capabilities.tools && body.result.capabilities.prompts);
  assert.match(body.result.serverInfo.title, /garmin/);
  const unknown = await handleMcpRequest(call('initialize', { protocolVersion: '1999-01-01' }), { dbName: 'x' });
  assert.equal(unknown.body.result.protocolVersion, SUPPORTED_VERSIONS[0]);
});

test('notifications get 202 with no body; batches answer only the requests', async () => {
  const note = await handleMcpRequest({ jsonrpc: '2.0', method: 'notifications/initialized' }, {});
  assert.deepEqual(note, { status: 202, body: null });
  const batch = await handleMcpRequest([{ jsonrpc: '2.0', method: 'notifications/initialized' }, call('ping', {}, 7)], {});
  assert.equal(batch.body.length, 1);
  assert.equal(batch.body[0].id, 7);
});

test('tools/list shows every layer as a read-only tool with a schema (only act, propose_action, undo_action and ask_agent with actions write)', async () => {
  const { body } = await handleMcpRequest(call('tools/list'), {});
  const names = body.result.tools.map((t) => t.name);
  for (const layer of ['store_snapshot', 'traffic', 'search', 'concierge', 'cart', 'orders', 'categories', 'catalog', 'shopper_journey']) assert.ok(names.includes(layer), layer);
  for (const t of body.result.tools) {
    assert.equal(t.inputSchema.type, 'object');
    assert.equal(t.annotations.readOnlyHint, !['act', 'propose_action', 'undo_action', 'ask_agent'].includes(t.name));
  }
});

test('tools/call runs against the token store only and reports tool errors in the result', async () => {
  const db = fakeDb({ products: [{ id: 1, stockStatus: 'instock', onSale: true, category: ['שעונים'], embedding: [1] }, { id: 2, stockStatus: 'outofstock', category: [], categories: [] }] });
  let calls = 0;
  const { body } = await handleMcpRequest(call('tools/call', { name: 'catalog', arguments: { dbName: 'someone-else' } }), { db, dbName: 'garmin', onCall: () => calls++ });
  const data = JSON.parse(body.result.content[0].text);
  assert.equal(data.products, 2);
  assert.equal(data.in_stock, 1);
  assert.equal(data.without_category, 1);
  assert.equal(calls, 1);
  const bad = await handleMcpRequest(call('tools/call', { name: 'shopper_journey', arguments: {} }), { db, dbName: 'garmin' });
  assert.equal(bad.body.result.isError, true);
  const unknown = await handleMcpRequest(call('tools/call', { name: 'drop_database' }), { db });
  assert.equal(unknown.body.error.code, -32602);
});

test('prompts are the built-in skills and carry the agent guide', async () => {
  const list = await handleMcpRequest(call('prompts/list'), {});
  assert.deepEqual(list.body.result.prompts.map((p) => p.name), SKILLS.map((s) => s.name));
  const got = await handleMcpRequest(call('prompts/get', { name: 'weekly_report', arguments: { days: 14 } }), {});
  const text = got.body.result.messages[0].content.text;
  assert.match(text, /store_snapshot/);
  assert.match(text, /14/);
  assert.match(text, /אל תמציא מספרים/);
});

test('scrub removes personal fields and e-mails anywhere in a result', () => {
  const out = scrub({ a: 1, email: 'x@y.com', nested: [{ phone: '050', first_name: 'דנה', note: 'כתבה מ dana@shop.co.il', ip_address: '1.2.3.4', ok: true }], user_agent: 'Mozilla', searchEngine: 'me@x.com', at: new Date('2026-12-15T00:00:00Z') });
  assert.deepEqual(out, { a: 1, nested: [{ note: 'כתבה מ [email]', ok: true }], at: '2026-12-15T00:00:00.000Z' });
});

test('every tool schema only advertises arguments the tool reads', () => {
  for (const t of TOOL_LIST) assert.deepEqual(Object.keys(t.inputSchema.properties), Object.keys(STORE_TOOLS[t.name].properties));
});

test('tokens are shown once, stored hashed, scoped to one store and revocable', async () => {
  const db = fakeDb();
  const made = await createToken(db, { dbName: 'garmin', label: 'Claude', createdBy: 'a@b.c' });
  assert.match(made.token, /^smx_mcp_[\w-]{32}$/);
  const stored = db.data.mcp_tokens[0];
  assert.equal(stored.hash, hashToken(made.token));
  assert.ok(!JSON.stringify(stored).includes(made.token));
  assert.equal((await resolveToken(db, made.token)).dbName, 'garmin');
  assert.equal(await resolveToken(db, made.token + 'x'), null);
  assert.equal(await resolveToken(db, 'not-a-token'), null);
  assert.equal((await listTokens(db, 'garmin')).length, 1);
  stored.revoked_at = new Date();
  assert.equal(await resolveToken(db, made.token), null);
});

test('windows are clamped and the previous period ends where this one starts', () => {
  const now = Date.parse('2026-12-15T12:00:00Z');
  const w = windowFor(7, now);
  assert.equal(w.to.getTime() - w.from.getTime(), 7 * 86400000);
  assert.equal(w.from.getTime() - w.prevFrom.getTime(), 7 * 86400000);
  assert.equal(windowFor(9999, now).days, 365);
  assert.equal(windowFor('x', now).days, 30);
});

import { buildIdentity, idFamily } from '../lib/store-brain/identity.js';

test('ids reported on one order become one shopper, named by the browser id', () => {
  const id = buildIdentity([['sess_server1', 'sess-browser1'], ['sess-browser1', 'sess-browser2'], ['sess_lonely']]);
  assert.equal(id.canon('sess_server1'), id.canon('sess-browser2'));
  assert.equal(idFamily(id.canon('sess_server1')), 'browser');
  assert.equal(id.canon('sess_lonely'), 'sess_lonely');
  assert.equal(id.canon('never-seen'), 'never-seen');
  assert.equal(id.joined, 2);
});

test('a shared id does not swallow everyone: groups stop growing past the cap', () => {
  const pairs = Array.from({ length: 40 }, (_, i) => ['sess_shared', `sess-b${i}`]);
  const id = buildIdentity(pairs);
  const groups = new Set(Array.from({ length: 40 }, (_, i) => id.canon(`sess-b${i}`)));
  assert.ok(groups.size > 1);
  assert.ok(id.joined <= 24);
});

test('data_health is a read-only MCP tool', async () => {
  const { body } = await handleMcpRequest(call('tools/list'), {});
  assert.ok(body.result.tools.some((t) => t.name === 'data_health' && t.annotations.readOnlyHint));
});

import { DESKS } from '../lib/store-brain/desks.js';

test('every desk uses only real tools, and the home desk is the one orchestrator', () => {
  const names = new Set(TOOL_LIST.map((t) => t.name));
  for (const d of DESKS) {
    for (const t of [...d.tools, ...d.screen]) assert.ok(names.has(t), `${d.id}: ${t}`);
    assert.ok(d.asks.length >= 2 && d.name && d.agent, d.id);
  }
  assert.deepEqual(DESKS.filter((d) => d.orchestrator).map((d) => d.id), ['home']);
});

import { ghostCartsFor } from '../lib/store-brain/ghosts.js';

test('ghost carts: a lone server-side product add with no other activity is a ghost; shoppers are not', async () => {
  const now = new Date();
  const rows = {
    cart: [
      { session_id: 'sess_bot1', product_id: 1, price: 100, created_at: now },
      { session_id: 'sess_bot1', product_id: 9, price: 0, created_at: now }, // gift rides along
      { session_id: 'sess_real', product_id: 2, price: 50, created_at: now },
      { session_id: 'sess_two', product_id: 3, price: 10, created_at: now },
      { session_id: 'sess_two', product_id: 4, price: 10, created_at: now },
      { session_id: 'sess-browser', product_id: 5, price: 10, created_at: now },
    ],
    product_clicks: [{ session_id: 'sess_real', timestamp: now }], queries: [], checkout_events: [],
  };
  const db = { databaseName: `t${Math.random()}`, collection: (name) => ({
    find: () => ({ toArray: async () => rows[name] || [] }),
    distinct: async (f) => [...new Set((rows[name] || []).map((r) => r[f]))],
  }) };
  const { ghosts, cartSessions } = await ghostCartsFor(db, new Date(now - 86400000), new Date(+now + 1000), { canon: (x) => x });
  assert.equal(cartSessions, 4);
  assert.deepEqual([...ghosts], ['sess_bot1']);
});

test('page views from the browsing beacon become journey steps inside the window', async () => {
  const { pageViewsOf } = await import('../lib/store-brain/desks-data.js');
  const now = Date.now(); const ago = (h) => new Date(now - h * 3600000);
  const rows = [{ _id: 'vis_1791097501952_abc', trail: [
    { at: ago(400), t: 'home' }, { at: ago(5), t: 'home' }, { at: ago(4), t: 'category' }, { at: ago(3), t: 'product' }, { at: ago(2), t: 'cart' }, { at: ago(1), t: 'page' },
  ] }];
  const db = { listCollections: () => ({ toArray: async () => [{ name: 'visitor_profiles' }] }), collection: () => ({ find: () => ({ toArray: async () => rows }) }) };
  const evs = await pageViewsOf(db, ago(48), new Date(now));
  assert.deepEqual(evs.map((e) => e.type), ['home', 'category', 'product_view', 'page']);
  assert.ok(evs.every((e) => e.s === 'vis_1791097501952_abc'));
});
