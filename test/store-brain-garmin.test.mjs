import test from 'node:test';
import assert from 'node:assert/strict';
import { readStatuses, isPaid } from '../lib/store-brain/order-truth.js';
import { modelOf, planOf, orderGroup, productLabel, channelLabel, watchCategory } from '../lib/store-brain/garmin-models.js';
import { journeyOf, journeyStats, switches, storyOf, pickStories } from '../lib/store-brain/buyer-journeys.js';
import { worldsOf, emailKind } from '../lib/store-brain/buyer-worlds.js';
import { GARMIN_PERSONAS, FAMILIES } from '../lib/store-brain/garmin-personas.js';
import { personaPlan } from '../lib/store-brain/personas.js';

const PLAN_970 = 'תוכנית טיפולים מתקדמת של חברת NeuroBrave, הכוללת סנסור חכם מסובסד - Forerunner® 970 | 47mm';
const T = Date.parse('2026-12-20T10:00:00Z'); const MIN = 60000; const DAY = 86400000;

test('paid orders: the store status decides; created-only and reopened orders are not sales', () => {
  const st = readStatuses([
    { order_id: 1, payment_state: 'pending', order_created: new Date(T), created_at: new Date(T) },
    { order_id: 1, payment_state: 'paid', created_at: new Date(T + MIN), attribution: { utm_source: 'google' } },
    { order_id: 2, order_status: 'cancelled', order_created: new Date(T), created_at: new Date(T) },
  ]);
  const order = (id, extra) => ({ _id: id, at: new Date(T + DAY), ...extra });
  assert.equal(isPaid(order('1'), st), true, 'the last status wins');
  assert.equal(isPaid(order('2'), st), false);
  assert.equal(isPaid(order('3'), st), false, 'no status and no confirmation');
  assert.equal(isPaid(order('4', { confirmed_paid: true, confirmed_created: new Date(T + DAY) }), st), true);
  assert.equal(isPaid(order('5', { confirmed_paid: true, confirmed_created: new Date(T - 60 * DAY) }), st), false, 'an old thank-you page opened again');
  assert.equal(isPaid({ _id: '6', at: new Date(T - DAY) }, st), true, 'before statuses exist');
  assert.equal(isPaid(order('7'), null), true, 'stores without statuses are unchanged');
});

test('garmin names: model, plan and buyer group', () => {
  assert.equal(modelOf(PLAN_970), 'Forerunner 970'); assert.equal(planOf(PLAN_970), 'מתקדמת');
  assert.equal(orderGroup('garmin', PLAN_970, 'Neurobrave'), 'NeuroBrave עם Forerunner');
  assert.equal(modelOf('שעון ספורט - vívoactive® 6 זהב עם רצועת סיליקון שנהב'), 'vívoactive 6', 'a watch with a band is a watch');
  assert.equal(modelOf('רצועה 22 מ"מ לסדרת Fenix 5/6/7'), null, 'a band is not a watch');
  assert.equal(modelOf('מגן סיליקון למחשבון רכיבה Garmin Edge1040'), null);
  const noSensor = 'חבילה ללא סנסור, מיועד למי שכבר יש לו סנסור לטיפול - תוכנית טיפולים מתקדמת + קליניקה + סדנה הכוללת 10 טיפולים מפגש וסדנה';
  assert.equal(productLabel(noSensor), 'חבילה ללא סנסור (10 טיפולים)'); assert.equal(orderGroup('garmin', noSensor, 'x'), 'NeuroBrave ללא סנסור');
  assert.equal(orderGroup('garmin', 'Venu® 4 (41mm)', 'Vibey'), 'GARMIN Venu'); assert.equal(watchCategory('fēnix® 8 Pro'), 'GARMIN Fenix');
  assert.equal(orderGroup('shipi', PLAN_970, 'כיסויים'), 'כיסויים');
  assert.equal(channelLabel('google', 'cpc'), 'גוגל ממומן'); assert.equal(channelLabel('(direct)'), 'ישיר'); assert.equal(channelLabel(null, null, 'typein'), 'ישיר'); assert.equal(channelLabel('gateway21.pelecard.biz'), null);
});

const order = { _id: '9', at: new Date(T + 2 * DAY), total: 3500, items: [{ product_name: PLAN_970, price: 3500 }], utm: 'google', medium: 'organic' };
const events = [
  { t: T, type: 'category', name: 'NeuroBrave', sec: 60 }, { t: T + MIN, type: 'product', name: 'fēnix® 8 | 47mm', sec: 120 },
  { t: T + 2 * DAY - 10 * MIN, type: 'product', name: PLAN_970, sec: 60 }, { t: T + 2 * DAY - MIN, type: 'checkout', sec: 30 },
  { t: T + 3 * DAY, type: 'product', name: 'Lily 2', sec: 60 }, // after the order
];

test('buyer journeys: visits, models compared and the switch, nothing after the order', () => {
  const j = journeyOf(order, events);
  assert.equal(j.visits.length, 2); assert.equal(j.days, 2); assert.deepEqual(j.models, ['fēnix 8', 'Forerunner 970']); assert.equal(j.channel, 'גוגל אורגני');
  assert.equal(journeyOf(order, [events[0]]), null, 'no product page, no story');
  const st = journeyStats([j]); assert.equal(st.compared_pct, 100); assert.equal(st.changed_mind_pct, 100); assert.equal(st.other_day_pct, 100);
  assert.deepEqual(switches([j, j]).first_seen_vs_bought, [{ first_seen: 'fēnix 8', bought: 'Forerunner 970', orders: 2 }]);
});

test('stories: long visits keep their start and end; no ids; accessories and service prices are left out', () => {
  const long = Array.from({ length: 12 }, (_, i) => ({ t: T + i * MIN, type: i % 2 ? 'category' : 'product', name: i % 2 ? `c${i}` : `fēnix® ${i % 9}`, sec: 10 }));
  const j = journeyOf({ ...order, at: new Date(T + 13 * MIN) }, [...long, { t: T + 12 * MIN, type: 'checkout', sec: 5 }]);
  const s = storyOf(j, 'x');
  assert.equal(s.timeline[0].steps.length, 7); assert.equal(s.timeline[0].hidden_steps, 6); assert.equal(s.timeline[0].steps.at(-1).type, 'checkout');
  assert.ok(!JSON.stringify(s).includes('order_id'));
  assert.equal(pickStories([{ ...j, total: 150 }]).length, 0); assert.equal(pickStories([j]).length, 1);
});

test('worlds: only the words shoppers wrote; e-mail kinds, never a profession', () => {
  assert.deepEqual(worldsOf('שעון טקטי לצבא'), ['military']); assert.deepEqual(worldsOf('forerunner 265'), []);
  assert.equal(emailKind('a@gmail.com'), 'personal'); assert.equal(emailKind('a@mail.tau.ac.il'), 'academic'); assert.equal(emailKind('a@acme.co.il'), 'work'); assert.equal(emailKind(''), null);
});

test('garmin avatars are fixed, need no database, and put every group in one avatar', async () => {
  const plan = await personaPlan(null, 'garmin', []);
  assert.equal(plan.fixed, true); assert.equal(plan.stale, false);
  const groups = GARMIN_PERSONAS.flatMap((p) => p.groups);
  assert.equal(new Set(groups).size, groups.length);
  for (const p of GARMIN_PERSONAS) { assert.ok(FAMILIES[p.family]); assert.ok(p.who && p.action); }
  for (const s of ['Forerunner', 'fēnix', 'Venu', 'vívoactive', 'Lily', 'tactix', 'Instinct']) assert.ok(groups.includes(`NeuroBrave עם ${s}`), s);
});
