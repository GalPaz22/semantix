import test from 'node:test';
import assert from 'node:assert/strict';

const { decide, defaultPolicy, setPolicy, getPolicy } = await import('../lib/store-brain/autonomy.js');
const { allowedPath, cleanValue } = await import('../lib/store-brain/act/site-config.js');
const { cleanQueries } = await import('../lib/store-brain/act/search.js');
const { verdictOf, act } = await import('../lib/store-brain/actions.js');
const { ACTION_KINDS, AREAS } = await import('../lib/store-brain/action-kinds.js');
const { desksFor } = await import('../lib/store-brain/patrol.js');
const { DESKS } = await import('../lib/store-brain/desks.js');

function fakeUsersDb() {
  const rows = new Map();
  return { collection: () => ({
    findOne: async (q) => rows.get(q._id) || null,
    updateOne: async (q, u) => { rows.set(q._id, { _id: q._id, ...(rows.get(q._id) || {}), ...u.$set }); return { modifiedCount: 1 }; },
  }) };
}

test('every kind belongs to an area, and search, collection and drafts default to acting alone', () => {
  for (const [k, spec] of Object.entries(ACTION_KINDS)) assert.ok(AREAS[spec.area], k);
  const p = defaultPolicy();
  assert.equal(decide(p, 'search_pin').mode, 'auto');
  assert.equal(decide(p, 'tracking_rule').mode, 'auto');
  assert.equal(decide(p, 'campaign_draft').mode, 'auto');
  assert.equal(decide(p, 'campaign_schedule').mode, 'approve');
  assert.equal(decide(p, 'meta_budget').mode, 'approve');
  assert.equal(decide(p, 'rollout_split').mode, 'approve');
});

test('pause, daily cap and forced approval send auto work to approval; off refuses', () => {
  const p = defaultPolicy();
  assert.equal(decide({ ...p, paused: true }, 'search_pin').mode, 'approve');
  assert.equal(decide(p, 'search_pin', { doneToday: p.daily_limit }).mode, 'approve');
  assert.equal(decide(p, 'search_pin', { forceApproval: true }).mode, 'approve');
  assert.equal(decide({ ...p, areas: { ...p.areas, search: 'off' } }, 'search_hide').mode, 'off');
  assert.equal(decide(p, 'wire_money').mode, 'off');
});

test('policy saves per store, rejects unknown areas and bad recipients', async () => {
  const users = fakeUsersDb();
  const next = await setPolicy(users, 's', { areas: { ads: 'auto' }, patrol: true, daily_limit: 500, test_email: 'Me@Store.co.il' });
  assert.equal(next.areas.ads, 'auto');
  assert.equal(next.areas.search, 'auto');
  assert.equal(next.patrol, true);
  assert.equal(next.daily_limit, 100);
  assert.equal(next.test_email, 'me@store.co.il');
  await assert.rejects(() => setPolicy(users, 's', { areas: { wallet: 'auto' } }), /Unknown area/);
  await assert.rejects(() => setPolicy(users, 's', { areas: { search: 'yolo' } }), /Mode/);
  await assert.rejects(() => setPolicy(users, 's', { test_email: 'nope' }), /not valid/);
  assert.equal((await getPolicy(users, 'other')).patrol, false);
});

test('only listed CDN paths are writable, and values carry no markup', () => {
  assert.equal(allowedPath('collection', 'clickTracking.trackNativeClicks'), 'clickTracking.trackNativeClicks');
  assert.equal(allowedPath('collection', 'selectors.input'), null);
  assert.equal(allowedPath('collection', 'texts.placeholder'), null);
  assert.equal(allowedPath('storefront', 'texts.placeholder'), 'texts.placeholder');
  assert.equal(allowedPath('storefront', 'texts.__proto__'), null);
  assert.equal(allowedPath('storefront', 'removeSelectors'), null);
  assert.deepEqual(cleanValue(['.add_to_cart_button', 'button[name=add-to-cart]']), ['.add_to_cart_button', 'button[name=add-to-cart]']);
  assert.throws(() => cleanValue('<script>x</script>'), /markup/);
  assert.throws(() => cleanValue({ a: 1 }), /value must be/);
});

test('queries are normalised the way the engine matches them', () => {
  assert.deepEqual(cleanQueries(['  Garmin  Fenix ', 'garmin fenix', 'שעון']), ['garmin fenix', 'שעון']);
  assert.throws(() => cleanQueries(Array.from({ length: 21 }, (_, i) => `q${i}`)), /20 queries/);
});

test('a change is worse only with enough searches and both adds and clicks down', () => {
  const before = { searches: 100, add_pct: 10, click_pct: 40 };
  assert.equal(verdictOf(before, { searches: 50, add_pct: 5, click_pct: 20 }), 'worse');
  assert.equal(verdictOf(before, { searches: 50, add_pct: 5, click_pct: 39 }), 'same');
  assert.equal(verdictOf(before, { searches: 50, add_pct: 12, click_pct: 40 }), 'better');
  assert.equal(verdictOf(before, { searches: 10, add_pct: 0, click_pct: 0 }), 'too_little_traffic');
  assert.equal(verdictOf(null, { searches: 50 }), 'waiting');
});

test('act refuses an area the store switched off, before writing anything', async () => {
  const users = fakeUsersDb();
  await setPolicy(users, 's', { areas: { messaging_draft: 'off' } });
  const db = { databaseName: 's', collection: () => ({ findOne: async () => null, insertOne: async () => { throw new Error('must not write'); }, countDocuments: async () => 0 }) };
  await assert.rejects(() => act(db, { usersDb: users, dbName: 's', by: 'messaging' }, { kind: 'campaign_draft', channel: 'sms', name: 'x', text: 'hi {link}', reason: 'r' }), /turned off/);
});

test('patrol runs only desks with an area that is not off, none when paused', () => {
  const p = defaultPolicy();
  assert.deepEqual(desksFor(p), ['search', 'merch', 'cart', 'data', 'campaigns', 'messaging']);
  const off = { ...p, areas: Object.fromEntries(Object.keys(p.areas).map((k) => [k, k === 'collection' ? 'auto' : 'off'])) };
  assert.deepEqual(desksFor(off), ['data']);
  assert.deepEqual(desksFor({ ...p, paused: true }), []);
  for (const id of ['search', 'merch', 'cart', 'data', 'campaigns', 'messaging']) assert.ok(DESKS.find((d) => d.id === id).tools.includes('act'), id);
});
