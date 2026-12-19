import test from 'node:test';
import assert from 'node:assert/strict';
import { pagesFromProfiles } from '../lib/store-brain/pages.js';
import { STORE_TOOLS } from '../lib/store-brain/registry.js';
import { deskById } from '../lib/store-brain/desks.js';

const at = (min) => new Date(Date.UTC(2026, 11, 18, 10, 0) + min * 60000);
const from = new Date(Date.UTC(2026, 11, 11)), to = new Date(Date.UTC(2026, 11, 19));

test('pages, visits and journeys from trails', () => {
  const rows = [
    { _id: 'vis-a', trail: [
      { at: at(0), t: 'home', p: '/', n: 'שיפי', ms: 4000, s: 30 },
      { at: at(1), t: 'category', p: '/product-category/%D7%9B%D7%99%D7%A1%D7%95%D7%99%D7%99%D7%9D/', n: 'כיסויים', ms: 20000, s: 80 },
      { at: at(2), t: 'product', p: '/product/a', n: 'כיסוי א', id: '1', ms: 30000, s: 90 },
      { at: at(3), t: 'product', p: '/product/b', n: 'כיסוי ב', id: '2', ms: 10000, s: 50 },
      { at: at(5), t: 'cart', p: '/cart', ms: 5000 },
      { at: at(6), t: 'checkout', p: '/checkout', ms: 60000 },
      { at: at(9), t: 'thankyou', p: '/checkout/order-received/1', ms: 3000 },
      // a second visit, 2 hours later
      { at: at(130), t: 'product', p: '/product/a', n: 'כיסוי א', id: '1', ms: 8000 },
    ] },
    { _id: 'vis-b', trail: [
      { at: at(0), t: 'home', p: '/', n: 'שיפי', ms: 2000 },
      { at: at(1), t: 'category', p: '/product-category/כיסויים', n: 'כיסויים', ms: 6000 },
      { at: at(2), t: 'product', p: '/product/a', n: 'כיסוי א', id: '1', ms: 9000 },
      { at: new Date(Date.UTC(2026, 10, 1)), t: 'home', p: '/', ms: 1000 }, // outside the window
    ] },
  ];
  const r = pagesFromProfiles(rows, from, to);
  assert.equal(r.visitors, 2);
  assert.equal(r.visits, 3);
  assert.equal(r.page_views, 11);
  assert.equal(r.bounce_pct, 33.3);
  assert.equal(r.visits_ordered_pct, 33.3);
  const a = r.top_pages.find((p) => p.product_id === '1');
  assert.equal(a.views, 3); assert.equal(a.visitors, 2); assert.equal(a.entries, 1); assert.equal(a.exits, 2); assert.equal(a.visits_that_ordered, 1);
  // Encoded and decoded category paths are one page.
  assert.equal(r.top_categories.length, 1); assert.equal(r.top_categories[0].views, 2); assert.equal(r.top_categories[0].page, 'כיסויים');
  assert.deepEqual(r.top_journeys.find((j) => j.path === 'דף הבית ← קטגוריה ← מוצר'), { path: 'דף הבית ← קטגוריה ← מוצר', visits: 1, share_pct: 33.3, reached_checkout_pct: 0, ordered_pct: 0, avg_minutes: 0.3 });
  assert.ok(r.top_journeys.some((j) => j.path === 'דף הבית ← קטגוריה ← מוצר ×2 ← עגלה ← קופה ← …' && j.ordered_pct === 100));
  assert.equal(r.ordering_journeys.length, 1);
  assert.deepEqual(r.top_moves[0], { from: 'דף הבית', from_type: 'דף הבית', to: 'כיסויים', to_type: 'קטגוריה', moves: 2 });
  assert.equal(r.landing_pages[0].page, 'דף הבית');
  assert.equal(r.top_named_journeys.length, 2);
  assert.ok(r.top_named_journeys.every((j) => j.path.includes('קטגוריה: כיסויים')));
});

test('thank-you pages sent as another type, and the store name at the end of titles', () => {
  const rows = [1, 2, 3, 4].map((i) => ({ _id: `vis_${i}`, trail: [
    { at: at(0), t: 'category', p: '/shop/sale', n: 'מבצעים - מנו וינו', ms: 1000 },
    { at: at(1), t: 'category', p: `/shop/c${i}`, n: `קטגוריה ${i} - מנו וינו`, ms: 1000 },
    { at: at(2), t: 'checkout', p: '/0/Checkout', ms: 1000 },
    { at: at(3), t: 'category', p: '/0/Thanks', n: 'תודה על הזמנתך!', ms: 1000 },
  ] }));
  const r = pagesFromProfiles(rows, from, to);
  assert.equal(r.visits_ordered_pct, 100);
  assert.ok(r.top_pages.some((p) => p.type === 'thankyou' && p.views === 4));
  assert.ok(r.top_categories.some((p) => p.page === 'מבצעים'));
  assert.equal(r.top_named_journeys[0].path.startsWith('קטגוריה: מבצעים ← קטגוריה: קטגוריה'), true);
});

test('pages tool is registered and the journey desk has a pages screen', () => {
  assert.ok(STORE_TOOLS.pages || STORE_TOOLS.find?.((t) => t.name === 'pages'));
  assert.deepEqual(deskById('journey').screens.pages, ['pages']);
  assert.ok(deskById('journey').tools.includes('pages'));
});

test('client dashboard: pages route allowed, pages on for beacon stores only', async () => {
  const { optimizerRouteAllowed } = await import('../lib/optimizer-access.js');
  const { pagesEnabled } = await import('../lib/store-brain/pages.js');
  assert.equal(optimizerRouteAllowed('GET', 'dashboard/pages'), true);
  assert.equal(optimizerRouteAllowed('POST', 'dashboard/pages'), false);
  assert.ok(pagesEnabled('shipi') && pagesEnabled('garmin') && !pagesEnabled('steimatzky'));
});
