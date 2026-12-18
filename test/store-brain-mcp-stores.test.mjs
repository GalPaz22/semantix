// One MCP connection for several stores, read-only tokens, and the agents behind ask_agent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpRequest } from '../lib/store-brain/mcp.js';
import { createToken, resolveToken, listTokens, revokeToken, cleanStores } from '../lib/store-brain/tokens.js';
import { TOOL_LIST } from '../lib/store-brain/registry.js';
import { writeTools } from '../lib/store-brain/agent.js';

function fakeDb(name, seed = {}) {
  const data = Object.fromEntries(Object.entries(seed).map(([k, v]) => [k, [...v]]));
  const matches = (doc, q) => Object.entries(q).every(([k, v]) => {
    if (k === '$or') return v.some((sub) => matches(doc, sub));
    if (v === null) return doc[k] == null;
    if (Array.isArray(doc[k])) return doc[k].map(String).includes(String(v));
    return String(doc[k]) === String(v);
  });
  return {
    databaseName: name,
    data,
    listCollections: () => ({ toArray: async () => [] }),
    collection: (c) => {
      data[c] ||= [];
      const rows = data[c];
      return {
        insertOne: async (doc) => { const _id = `id${rows.length + 1}`; rows.push({ _id, ...doc }); return { insertedId: _id }; },
        findOne: async (q) => rows.find((r) => matches(r, q)) || null,
        find: (q) => ({ toArray: async () => rows.filter((r) => matches(r, q)) }),
        updateOne: async (q, u) => { const r = rows.find((x) => matches(x, q)); if (r) Object.assign(r, u.$set); return { modifiedCount: r ? 1 : 0 }; },
        estimatedDocumentCount: async () => rows.length,
        countDocuments: async (q = {}) => rows.filter((r) => matches(r, q)).length,
      };
    },
  };
}

const call = (method, params = {}, id = 1) => ({ jsonrpc: '2.0', id, method, params });
const STORES = ['manoVino', 'garmin', 'woo-beautics-shop-co-il', 'yashas-wood', 'shipi'];
const dbs = Object.fromEntries(STORES.map((n, i) => [n, fakeDb(n, { products: Array.from({ length: i + 1 }, (_, j) => ({ id: j + 1, stockStatus: 'instock', category: ['x'] })) })]));
const multi = (extra = {}) => ({ stores: STORES, scope: 'read', dbFor: (n) => dbs[n], ...extra });
const parse = (body) => JSON.parse(body.result.content[0].text);

test('a multi-store token lists its stores and every tool requires one of them', async () => {
  const init = await handleMcpRequest(call('initialize', { protocolVersion: '2025-06-18' }), multi());
  assert.match(init.body.result.serverInfo.title, /5 stores/);
  assert.match(init.body.result.instructions, /yashas-wood/);
  const { body } = await handleMcpRequest(call('tools/list'), multi());
  const tools = body.result.tools;
  assert.equal(tools[0].name, 'list_stores');
  for (const t of tools.filter((x) => x.name !== 'list_stores')) {
    assert.deepEqual(t.inputSchema.properties.store.enum, STORES, t.name);
    assert.ok(t.inputSchema.required.includes('store'), t.name);
  }
  const listed = await handleMcpRequest(call('tools/call', { name: 'list_stores' }), multi());
  assert.deepEqual(parse(listed.body).stores, STORES);
});

test('a call reaches only the store it names, and only stores of the token', async () => {
  const garmin = await handleMcpRequest(call('tools/call', { name: 'catalog', arguments: { store: 'garmin' } }), multi());
  assert.equal(parse(garmin.body).products, 2);
  const shipi = await handleMcpRequest(call('tools/call', { name: 'catalog', arguments: { store: 'shipi' } }), multi());
  assert.equal(parse(shipi.body).products, 5);
  const missing = await handleMcpRequest(call('tools/call', { name: 'catalog', arguments: {} }), multi());
  assert.equal(missing.body.result.isError, true);
  assert.match(missing.body.result.content[0].text, /store is required/);
  const outside = await handleMcpRequest(call('tools/call', { name: 'catalog', arguments: { store: 'carmella' } }), multi({ dbFor: (n) => { throw new Error(`opened ${n}`); } }));
  assert.equal(outside.body.result.isError, true);
  assert.match(outside.body.result.content[0].text, /no store "carmella"/);
});

test('a read-only connection hides and refuses every tool that changes a store', async () => {
  const { body } = await handleMcpRequest(call('tools/list'), multi());
  const names = body.result.tools.map((t) => t.name);
  for (const w of ['act', 'propose_action', 'undo_action']) assert.ok(!names.includes(w), w);
  assert.ok(body.result.tools.every((t) => t.annotations.readOnlyHint), 'every listed tool is read-only');
  const refused = await handleMcpRequest(call('tools/call', { name: 'act', arguments: { store: 'garmin', kind: 'search_hide', reason: 'x' } }), multi());
  assert.equal(refused.body.error.code, -32602);
  assert.match(refused.body.error.message, /read-only/);
  const ask = body.result.tools.find((t) => t.name === 'ask_agent');
  assert.ok(!('allow_actions' in ask.inputSchema.properties));
  const write = await handleMcpRequest(call('tools/list'), multi({ scope: 'write' }));
  const wnames = write.body.result.tools.map((t) => t.name);
  for (const w of ['act', 'propose_action', 'undo_action']) assert.ok(wnames.includes(w), w);
});

test('ask_agent runs the chosen desk on the named store, read-only unless a write token asks to act', async () => {
  const runs = [];
  const runDesk = async function* (opts) {
    runs.push({ deskId: opts.deskId, dbName: opts.dbName, readOnly: opts.readOnly, question: opts.messages[0].content, db: opts.db.databaseName });
    yield { type: 'tool', name: 'search' };
    yield { type: 'desk_done', desk: 'search', tools: ['search'], answer: 'חיפוש תקין' };
    yield { type: 'text', text: 'הכול ' };
    yield { type: 'text', text: 'בסדר' };
  };
  const res = await handleMcpRequest(call('tools/call', { name: 'ask_agent', arguments: { store: 'garmin', desk: 'search', question: 'מה לא נמצא?', allow_actions: true } }), multi({ runDesk }));
  const data = parse(res.body);
  assert.equal(data.answer, 'הכול בסדר');
  assert.equal(data.store, 'garmin');
  assert.equal(data.read_only, true);
  assert.deepEqual(data.tools_used, ['search']);
  assert.equal(data.consulted[0].answer, 'חיפוש תקין');
  assert.deepEqual(runs[0], { deskId: 'search', dbName: 'garmin', readOnly: true, question: 'מה לא נמצא?', db: 'garmin' });

  await handleMcpRequest(call('tools/call', { name: 'ask_agent', arguments: { store: 'shipi', question: 'סכם', allow_actions: true } }), multi({ runDesk, scope: 'write' }));
  assert.deepEqual([runs[1].deskId, runs[1].dbName, runs[1].readOnly], ['home', 'shipi', false]);
  await handleMcpRequest(call('tools/call', { name: 'ask_agent', arguments: { store: 'shipi', question: 'סכם' } }), multi({ runDesk, scope: 'write' }));
  assert.equal(runs[2].readOnly, true);

  const empty = await handleMcpRequest(call('tools/call', { name: 'ask_agent', arguments: { store: 'shipi' } }), multi({ runDesk }));
  assert.equal(empty.body.result.isError, true);
});

test('a one-store connection keeps the old shape: no store argument, no list_stores', async () => {
  const one = { stores: ['garmin'], scope: 'read', dbFor: () => dbs.garmin };
  const { body } = await handleMcpRequest(call('tools/list'), one);
  assert.ok(!body.result.tools.some((t) => t.name === 'list_stores'));
  assert.ok(body.result.tools.every((t) => !('store' in t.inputSchema.properties)));
  const res = await handleMcpRequest(call('tools/call', { name: 'catalog', arguments: { store: 'shipi' } }), one);
  assert.equal(parse(res.body).products, 2);
});

test('multi-store prompts take a store and name it', async () => {
  const list = await handleMcpRequest(call('prompts/list'), multi());
  assert.equal(list.body.result.prompts[0].arguments[0].name, 'store');
  const got = await handleMcpRequest(call('prompts/get', { name: 'weekly_report', arguments: { store: 'garmin', days: 7 } }), multi());
  assert.match(got.body.result.messages[0].content.text, /^Store: garmin/);
});

test('tokens: several stores, read scope by default, old tokens keep write, revocable from any of their stores', async () => {
  const users = fakeDb('users');
  const made = await createToken(users, { dbNames: STORES, label: 'Claude' });
  assert.equal(made.scope, 'read');
  const access = await resolveToken(users, made.token);
  assert.deepEqual(access.dbNames, STORES);
  assert.equal(access.scope, 'read');
  assert.equal((await listTokens(users, 'shipi'))[0].stores.length, 5);
  users.data.mcp_tokens.push({ _id: 'old', hash: 'h', dbName: 'garmin', revoked_at: null });
  const { hashToken } = await import('../lib/store-brain/tokens.js');
  users.data.mcp_tokens.at(-1).hash = hashToken('smx_mcp_old_token_from_before_scopes_xx');
  const old = await resolveToken(users, 'smx_mcp_old_token_from_before_scopes_xx');
  assert.deepEqual([old.dbNames, old.scope], [['garmin'], 'write']);
  assert.equal(await revokeToken(users, { id: made.id, dbName: 'yashas-wood' }), true);
  assert.equal(await resolveToken(users, made.token), null);
  await assert.rejects(() => createToken(users, { dbNames: ['ok', 'bad name'] }), /Bad store name/);
  await assert.rejects(() => createToken(users, { dbName: 'garmin', scope: 'admin' }), /scope/);
  assert.deepEqual(cleanStores([' garmin ', 'garmin', '', 'shipi']), ['garmin', 'shipi']);
});

test('the read-only agent loses exactly the tools that write', () => {
  assert.deepEqual(writeTools().sort(), TOOL_LIST.filter((t) => t.write).map((t) => t.name).sort());
});
