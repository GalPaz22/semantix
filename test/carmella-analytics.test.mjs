import test from 'node:test';
import assert from 'node:assert/strict';
import { carmellaReport, summarize } from '../lib/carmella-analytics.mjs';

test('normalizes repeated queries and excludes blanks', () => {
  const report = summarize([
    { query: 'Milk  3% ', count: 3, complex: 1 },
    { query: ' milk 3%', count: 2, complex: 0 },
    { query: ' ', count: 7, complex: 1 }
  ]);
  assert.deepEqual(report.top, [{ query: 'milk 3%', count: 5, complex: 1 }]);
  assert.equal(report.total, 5);
});

test('only direct arm tags enter their respective group', async () => {
  const rows = ['native','semantix',undefined,'other'].map((arm,i) =>
    ({ query: 'חלב', count: i+1, complex: 0, arm }));
  const client = { db(name) {
    assert.equal(name,'carmella');
    return { collection: key => key === 'queries'
      ? { find: () => ({ toArray: async () => [] }), aggregate: () => ({ toArray: async () => rows }) }
      : { find: () => ({ toArray: async () => [], sort: () => ({ limit: () => ({ toArray: async () => [] }) }) }) } };
  } };
  const report = await carmellaReport(client, 30);
  assert.equal(report.total, 10);
  assert.deepEqual(report.arms.map(a => a.total), [1,2]);
});

import { conversions } from '../lib/carmella-analytics.mjs';
const search = {session_id:'s',visit_id:'v',search_id:'x',query:'חלב',timestamp:100,ab_tests:{semantix_takeover:'native'}};
const other = {...search,search_id:'y',ab_tests:{semantix_takeover:'semantix'}};
test('deduplicates per search and excludes unlinked, conflicting and early actions', () => {
  const click = {...search,interaction_type:'click'};
  const cart = {...other,event_type:'add_to_cart'};
  const [a,b] = conversions([search,search,other], [click,click,{...other,interaction_type:'click',visit_id:'bad'}],
    [cart,cart,{...cart,...search,timestamp:99},{...cart,...search,search_link:'none'},{...cart,ab_tests:search.ab_tests}], []);
  assert.deepEqual([a.total,a.click,a.cart,a.purchase,b.click,b.cart,b.purchase],[1,1,0,null,0,1,null]);
  assert.equal(b.converted[0].cart,1);
});
test('only completed linked orders count and conflicting order retries are excluded', () => {
  const order = {...other,order_id:'1',event_type:'checkout_completed'};
  const [a,b] = conversions([search,other],[],[],[order,order,{...order,...search,order_id:'2',event_type:'checkout_started'}]);
  assert.equal(b.purchase,1);
  assert.equal(a.purchase,null);
  assert.equal(conversions([search,other],[],[],[order,{...order,...search}])[1].purchase,null);
});

import { topProduct } from '../lib/carmella-analytics.mjs';
test('the most clicked product counts once per search and stays inside its query and group', () => {
  const at = (id, query = 'חלב', armName = 'native') => ({ ...search, search_id: id, query, ab_tests: { semantix_takeover: armName } });
  const click = (row, product, extra = {}) => ({ ...row, interaction_type: 'click', product_id: product, product_name: 'מוצר ' + product, product_url: 'https://x.test/p?utm=1', timestamp: 200, ...extra });
  const [a, b, c, d] = [at('1'), at('2', ' חלב '), at('3'), at('4', 'חלב', 'semantix')];
  const [native, semantix] = conversions([a, b, c, d], [click(a, '7'), click(a, '7'), click(a, '7'), click(b, 9), click(c, 'woo:9'),
    click(d, '5'), click(c, '7', { search_link: 'none' }), click(c, '7', { timestamp: 50 })], [], []);
  assert.deepEqual(native.converted[0].product, { id: '9', name: 'מוצר woo:9', url: 'https://x.test/p', clicks: 2 });
  assert.equal(semantix.converted[0].product.id, '5');
  assert.equal(topProduct([]), null);
});
