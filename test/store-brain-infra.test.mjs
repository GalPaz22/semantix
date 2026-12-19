import test from 'node:test';
import assert from 'node:assert/strict';

const { decide, defaultPolicy } = await import('../lib/store-brain/autonomy.js');
const { ACTION_KINDS, AREAS, PLATFORM } = await import('../lib/store-brain/action-kinds.js');
const { act } = await import('../lib/store-brain/actions.js');
const { nextWatch, planRender, applyRender, watchDeploys } = await import('../lib/store-brain/act/render.js');
const { cleanCatalogValue } = await import('../lib/store-brain/act/catalog.js');
const { workerAllowed, purgeStoreConfig } = await import('../lib/store-brain/act/cdn.js');
const { desksFor } = await import('../lib/store-brain/patrol.js');
const { DESKS } = await import('../lib/store-brain/desks.js');
const { STORE_TOOLS } = await import('../lib/store-brain/registry.js');

test('infra, catalog and cache areas act alone by default; platform kinds are marked', () => {
  const p = defaultPolicy();
  for (const k of ['render_deploy', 'render_restart', 'render_rollback', 'render_job', 'cdn_rollback', 'catalog_field', 'cdn_purge']) assert.equal(decide(p, k).mode, 'auto', k);
  for (const k of ['render_deploy', 'render_restart', 'render_rollback', 'render_job', 'cdn_rollback']) assert.ok(ACTION_KINDS[k].platform && AREAS[ACTION_KINDS[k].area].platform, k);
  assert.ok(!ACTION_KINDS.catalog_field.platform);
});

test('a store context never runs a platform kind; only admin or patrol may', async () => {
  const db = { databaseName: 's', collection: () => ({ findOne: async () => null, insertOne: async () => { throw new Error('must not write'); }, countDocuments: async () => 0 }) };
  await assert.rejects(() => act(db, { usersDb: db, dbName: 's', by: 'mcp' }, { kind: 'render_restart', service: 'dashboard-server', reason: 'r' }), /only the Semantix admin or the patrol/);
});

test('platform kinds go to the platform ledger and policy', async () => {
  const inserted = [];
  const users = { databaseName: 'users', collection: (name) => ({
    findOne: async (q) => (name === 'store_brain_autonomy' ? { _id: q._id, areas: { infra: 'approve' } } : null),
    insertOne: async (doc) => { inserted.push({ name, doc }); return { insertedId: 'x1' }; },
    countDocuments: async () => 0,
  }) };
  const store = { databaseName: 's', collection: () => { throw new Error('store ledger must not be used'); } };
  const res = await act(store, { usersDb: users, dbName: 's', by: 'ops', platformOk: true }, { kind: 'render_restart', service: 'dashboard-server', reason: 'health failing' });
  assert.equal(res.status, 'pending');
  assert.equal(inserted[0].name, 'store_brain_actions');
  assert.equal(inserted[0].doc.store, 's');
  assert.ok(PLATFORM);
});

test('render: only listed services, sha commits, dep- ids', () => {
  assert.deepEqual(planRender('render_deploy', { service: 'dashboard-server' }), { service: 'dashboard-server' });
  assert.throws(() => planRender('render_deploy', { service: 'rm -rf' }), /Unknown service/);
  assert.throws(() => planRender('render_deploy', { service: 'dashboard-server', commit: 'main; ls' }), /git sha/);
  assert.throws(() => planRender('render_rollback', { service: 'dashboard-server', deploy_id: 'x' }), /dep-/);
  assert.throws(() => planRender('render_job', { service: 'nope' }), /Unknown job/);
});

test('deploy watch: failed keeps old, two health failures after live roll back, healthy after 10 min', () => {
  const t0 = Date.parse('2026-12-19T10:00:00Z');
  const w = { state: 'deploying', since: new Date(t0).toISOString(), failures: 0 };
  assert.equal(nextWatch(w, { status: 'build_failed', now: t0 + 60000 }).state, 'failed_old_kept');
  assert.equal(nextWatch(w, { status: 'build_in_progress', now: t0 + 60000 }).state, 'deploying');
  assert.equal(nextWatch(w, { status: 'build_in_progress', now: t0 + 46 * 60000 }).state, 'timeout');
  const one = nextWatch(w, { status: 'live', healthy: false, baseline: true, now: t0 + 5 * 60000 });
  assert.equal(one.state, 'checking');
  assert.equal(nextWatch(one, { status: 'live', healthy: false, baseline: true, now: t0 + 10 * 60000 }).state, 'rollback');
  // No baseline health (service had no health before) → never rolled back on health.
  assert.equal(nextWatch(one, { status: 'live', healthy: false, baseline: null, now: t0 + 20 * 60000 }).state, 'healthy');
  const ok = nextWatch(w, { status: 'live', healthy: true, baseline: true, now: t0 + 2 * 60000 });
  assert.equal(ok.state, 'checking');
  assert.equal(nextWatch(ok, { status: 'live', healthy: true, baseline: true, now: t0 + 13 * 60000 }).state, 'healthy');
});

test('render deploy records the previous deploy, and the watch rolls back a bad one', async () => {
  process.env.RENDER_API_KEY = 'k';
  const calls = [];
  const request = async (url, opts = {}) => {
    calls.push(`${opts.method || 'GET'} ${url}`);
    const body = (j, ok = true) => ({ ok, status: ok ? 200 : 500, text: async () => JSON.stringify(j), json: async () => j });
    if (url.endsWith('/health')) return body({}, !calls.some((c) => c.startsWith('GET') && c.includes('/deploys/dep-new')));
    if (url.includes('/deploys?limit')) return body([{ deploy: { id: 'dep-old', status: 'live', commit: { id: 'aaaaaaaa11' } } }]);
    if (url.endsWith('/deploys') && opts.method === 'POST') return body({ id: 'dep-new' });
    if (url.includes('/deploys/dep-new')) return body({ id: 'dep-new', status: 'live', finishedAt: new Date().toISOString() });
    if (url.endsWith('/rollback')) return body({ id: 'dep-back' });
    throw new Error(`unexpected ${url}`);
  };
  const r = await applyRender('render_deploy', { service: 'dashboard-server' }, { request });
  assert.equal(r.previous_deploy_id, 'dep-old');
  assert.equal(r.baseline_health, true);
  let row = { _id: 1, kind: 'render_deploy', status: 'done', result: r };
  const col = { find: () => ({ limit: () => ({ toArray: async () => [row] }) }), updateOne: async (q, u) => { for (const [k, v] of Object.entries(u.$set)) { if (k.startsWith('result.')) row.result = { ...row.result, [k.slice(7)]: v }; else row[k] = v; } } };
  await watchDeploys(col, { request });
  assert.equal(row.result.watch.state, 'checking');
  await watchDeploys(col, { request });
  assert.equal(row.status, 'undone');
  assert.equal(row.result.watch.state, 'rolled_back');
  assert.ok(calls.some((c) => c.startsWith('POST') && c.endsWith('/rollback')));
  delete process.env.RENDER_API_KEY;
});

test('catalog values: bool for hidden, short texts for lists, unknown fields refused', () => {
  assert.equal(cleanCatalogValue('hidden', false), false);
  assert.throws(() => cleanCatalogValue('hidden', 'no'), /true or false/);
  assert.deepEqual(cleanCatalogValue('category', ['שעונים', 'שעונים', ' ']), ['שעונים']);
  assert.throws(() => cleanCatalogValue('category', ['<script>']), /short texts/);
  assert.throws(() => cleanCatalogValue('price', 1), /field must be/);
});

test('cdn: worker names checked, store cache cleared with the store own key', async () => {
  assert.equal(workerAllowed('rough-lab-9118'), 'rough-lab-9118');
  assert.throws(() => workerAllowed('../x'), /worker name/);
  const seen = [];
  const db = { client: { db: () => ({ collection: () => ({ find: () => ({ toArray: async () => [{ apiKey: 'abcd1234' }, { apiKey: 'zzzz9999', credentials: { dbName: 'other' } }] }) }) }) } };
  const out = await purgeStoreConfig(db, 'store', { request: async (url, o) => { seen.push([url, o.headers['X-API-Key']]); return { ok: true, status: 200 }; } });
  assert.equal(out.cleared, 1);
  assert.match(seen[0][0], /cache\/key\/store-config%3Aabcd1234$/);
  assert.equal(seen[0][1], 'abcd1234');
});

test('patrol: the platform runs only the ops desk, stores never do', () => {
  const p = defaultPolicy();
  assert.deepEqual(desksFor(p, PLATFORM), ['ops']);
  assert.ok(!desksFor(p, 'garmin').includes('ops'));
  assert.deepEqual(desksFor({ ...p, areas: { ...p.areas, infra: 'off' } }, PLATFORM), []);
  const ops = DESKS.find((d) => d.id === 'ops');
  for (const t of ops.tools) assert.ok(STORE_TOOLS[t], t);
  for (const t of DESKS.find((d) => d.id === 'data').tools) assert.ok(STORE_TOOLS[t], t);
});
