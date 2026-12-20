// Pages and popular page journeys, from the browsing beacon (visitor_profiles.trail).
// Read-only, per store database, no personal details: a page is its path or product,
// a journey is the order of pages inside one visit (a new visit after 30 quiet minutes).
import { windowFor, inWindow, hasCollection, round, rate } from './layers.js';

// Stores whose plugin or tracker sends the browsing beacon: their client dashboard gets the pages screen.
export const PAGE_VIEW_STORES = new Set(['garmin', 'manoVino', 'woo-beautics-shop-co-il', 'shipi', 'yashas-wood']);
export const pagesEnabled = (dbName) => PAGE_VIEW_STORES.has(dbName);

const VISIT_GAP_MS = 30 * 60 * 1000;
const MAX_STEPS = 5;
export const PAGE_TYPE_LABEL = { home: 'דף הבית', category: 'קטגוריה', product: 'מוצר', search: 'חיפוש', cart: 'עגלה', checkout: 'קופה', thankyou: 'תודה (הזמנה)', account: 'החשבון שלי', page: 'דף תוכן', other: 'אחר' };
const typeLabel = (t) => PAGE_TYPE_LABEL[t] || PAGE_TYPE_LABEL.other;

function decodePath(p) {
  let s = String(p || '/');
  try { s = decodeURIComponent(s); } catch { /* keep as sent */ }
  s = s.replace(/\/+$/, '');
  return s || '/';
}

// Order confirmation pages some trackers send as another type (Mano Vino: /0/Thanks as a category).
const THANKS = /order-received|\/thanks?\b|thank-?you|\/0\/thanks/i;
const THANKS_NAME = /^תודה/;

// One page = one product (by id), the cart/checkout/thank-you step, the home page, a search, or one path.
function pageOf(t) {
  let type = t.t || 'other';
  if (type !== 'thankyou' && (THANKS.test(String(t.p || '')) || THANKS_NAME.test(String(t.n || '').trim()))) type = 'thankyou';
  if (type === 'product' && t.id) return { key: `product:${t.id}`, type, name: t.n || '' };
  if (type === 'home' || type === 'cart' || type === 'checkout' || type === 'thankyou') return { key: type, type, name: typeLabel(type) };
  if (type === 'search') return { key: 'search', type, name: 'דף תוצאות חיפוש' };
  const path = decodePath(t.p);
  if (/\/checkout\b/.test(path)) return { key: 'checkout', type: 'checkout', name: typeLabel('checkout') };
  return { key: `path:${path}`, type, name: t.n || '', path };
}

// For journeys: the shape of a visit, by page type; several products in a row become "מוצר ×3".
// The named variant keeps the category's name (what the visit was about).
const stepOf = (page) => typeLabel(page.type);
const namedStepOf = (page, clean) => (page.type === 'category' && page.name ? `${typeLabel('category')}: ${clean(page.name)}` : typeLabel(page.type));

// The store's name at the end of page titles ("מבצעים - מנו וינו", "… | ביוטיקס שופ"): the ending most titles share.
function titleCleaner(rows) {
  const counts = new Map();
  const seen = new Set();
  for (const r of rows) for (const t of r.trail || []) {
    // Product names are left alone: their endings ("| יין אדום") are part of the name.
    if (t.t === 'product') continue;
    const n = String(t.n || '');
    if (!n || seen.has(n)) continue;
    seen.add(n);
    const m = n.match(/\s+[|\-–—]\s+([^|\-–—]{2,40})$/);
    if (m) counts.set(m[1].trim(), (counts.get(m[1].trim()) || 0) + 1);
  }
  const suffixes = [...counts.entries()].filter(([, c]) => c >= 3 && c >= seen.size * 0.15).map(([k]) => k);
  if (!suffixes.length) return (n) => n;
  const re = new RegExp(`\\s+[|\\-–—]\\s+(${suffixes.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);
  return (n) => String(n || '').replace(re, '').trim() || n;
}

function collapse(steps) {
  const out = [];
  for (const s of steps) {
    const last = out[out.length - 1];
    if (last && last.s === s) last.n += 1; else out.push({ s, n: 1 });
  }
  return out.map((x) => (x.n > 1 ? `${x.s} ×${x.n}` : x.s));
}

const mostCommon = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';

/**
 * rows: visitor_profiles documents ({ _id, trail: [{ at, t, p, n, id, ms, s }] }).
 * Returns pages (views, visitors, time, scroll, entries, exits), page types, landing and exit pages,
 * the most common journeys (with how many reached checkout and an order) and page-to-page moves.
 */
export function pagesFromProfiles(rows, from, to, { limit = 25 } = {}) {
  const fromT = from.getTime(), toT = to ? to.getTime() : Infinity;
  const pages = new Map();
  const types = new Map();
  const journeys = new Map();
  const named = new Map();
  const clean = titleCleaner(rows);
  const moves = new Map();
  let views = 0, visits = 0, visitors = 0, bounces = 0, ordered = 0, checkout = 0;
  const visitPages = [];

  const pageRow = (pg) => {
    if (!pages.has(pg.key)) pages.set(pg.key, { key: pg.key, type: pg.type, path: pg.path || null, names: new Map(), views: 0, visitors: new Set(), ms: 0, scroll: 0, scrollN: 0, entries: 0, exits: 0, bounces: 0, ordered_after: 0 });
    return pages.get(pg.key);
  };

  for (const r of rows) {
    const trail = (r.trail || []).map((t) => ({ ...t, time: new Date(t.at).getTime() }))
      .filter((t) => Number.isFinite(t.time) && t.time >= fromT && t.time < toT).sort((a, b) => a.time - b.time);
    if (!trail.length) continue;
    visitors += 1;
    // Split into visits.
    const split = [];
    for (const t of trail) {
      const cur = split[split.length - 1];
      if (!cur || t.time - cur[cur.length - 1].time > VISIT_GAP_MS) split.push([t]); else cur.push(t);
    }
    for (const visit of split) {
      visits += 1;
      const pgs = visit.map((t) => ({ t, pg: pageOf(t) }));
      const didOrder = pgs.some((x) => x.pg.type === 'thankyou');
      const didCheckout = didOrder || pgs.some((x) => x.pg.type === 'checkout');
      if (didOrder) ordered += 1;
      if (didCheckout) checkout += 1;
      if (pgs.length === 1) bounces += 1;
      const seen = new Set();
      pgs.forEach(({ t, pg }, i) => {
        views += 1;
        const row = pageRow(pg);
        row.views += 1;
        row.visitors.add(r._id);
        if (pg.name) row.names.set(pg.name, (row.names.get(pg.name) || 0) + 1);
        row.ms += Number(t.ms) || 0;
        if (Number.isFinite(t.s)) { row.scroll += t.s; row.scrollN += 1; }
        if (i === 0) { row.entries += 1; if (pgs.length === 1) row.bounces += 1; }
        if (i === pgs.length - 1) row.exits += 1;
        if (didOrder && !seen.has(pg.key)) row.ordered_after += 1;
        seen.add(pg.key);
        const ty = types.get(pg.type) || { views: 0, visitors: new Set(), ms: 0 };
        ty.views += 1; ty.visitors.add(r._id); ty.ms += Number(t.ms) || 0;
        types.set(pg.type, ty);
        if (i > 0) {
          const prev = pgs[i - 1].pg;
          if (prev.key !== pg.key) { const k = `${prev.key}\u0000${pg.key}`; moves.set(k, (moves.get(k) || 0) + 1); }
        }
      });
      // Journey = the visit's first steps, repeats in a row collapsed.
      const steps = collapse(pgs.map(({ pg }) => stepOf(pg)));
      if (pgs.length > 1) {
        const ns = collapse(pgs.map(({ pg }) => namedStepOf(pg, clean)));
        const np = ns.slice(0, MAX_STEPS).join(' ← ') + (ns.length > MAX_STEPS ? ' ← …' : '');
        const nj = named.get(np) || { path: np, visits: 0, ordered: 0 };
        nj.visits += 1; if (didOrder) nj.ordered += 1;
        named.set(np, nj);
      }
      const path = steps.slice(0, MAX_STEPS).join(' ← ') + (steps.length > MAX_STEPS ? ' ← …' : '');
      const j = journeys.get(path) || { path, steps: Math.min(steps.length, MAX_STEPS + 1), visits: 0, reached_checkout: 0, ordered: 0, ms: 0 };
      j.visits += 1; if (didCheckout) j.reached_checkout += 1; if (didOrder) j.ordered += 1;
      j.ms += visit.reduce((s, t) => s + (Number(t.ms) || 0), 0);
      journeys.set(path, j);
      visitPages.push(pgs.length);
    }
  }

  const labelOf = (row) => {
    const name = row.type === 'product' ? mostCommon(row.names) : clean(mostCommon(row.names));
    if (row.type === 'product') return name || row.key.replace('product:', 'מוצר ');
    if (row.key.startsWith('path:')) return name || row.path;
    return name || typeLabel(row.type);
  };
  const pageList = [...pages.values()].map((row) => ({
    page: labelOf(row), type: row.type, type_label: typeLabel(row.type), path: row.path, product_id: row.type === 'product' ? row.key.replace('product:', '') : null,
    views: row.views, visitors: row.visitors.size, avg_seconds: round(row.ms / row.views / 1000), avg_scroll_pct: row.scrollN ? Math.round(row.scroll / row.scrollN) : null,
    entries: row.entries, exits: row.exits, exit_pct: rate(row.exits, row.views), bounce_pct: rate(row.bounces, row.entries),
    visits_that_ordered: row.ordered_after,
  }));
  const label = new Map([...pages.values()].map((row) => [row.key, labelOf(row)]));
  const typeOfKey = new Map([...pages.values()].map((row) => [row.key, row.type]));
  const sortedVisitPages = visitPages.sort((a, b) => a - b);

  return {
    tracked: true,
    visitors, visits, page_views: views,
    pages_per_visit: visits ? round(views / visits) : 0,
    median_pages_per_visit: sortedVisitPages.length ? sortedVisitPages[Math.floor(sortedVisitPages.length / 2)] : 0,
    bounce_pct: rate(bounces, visits),
    visits_reached_checkout_pct: rate(checkout, visits),
    visits_ordered_pct: rate(ordered, visits),
    by_type: [...types.entries()].map(([type, t]) => ({ type, type_label: typeLabel(type), views: t.views, visitors: t.visitors.size, share_pct: rate(t.views, views), avg_seconds: round(t.ms / t.views / 1000) })).sort((a, b) => b.views - a.views),
    top_pages: [...pageList].sort((a, b) => b.views - a.views).slice(0, limit),
    top_products: pageList.filter((p) => p.type === 'product').sort((a, b) => b.views - a.views).slice(0, limit),
    top_categories: pageList.filter((p) => p.type === 'category').sort((a, b) => b.views - a.views).slice(0, limit),
    landing_pages: pageList.filter((p) => p.entries).sort((a, b) => b.entries - a.entries).slice(0, 12).map((p) => ({ page: p.page, type_label: p.type_label, entries: p.entries, bounce_pct: p.bounce_pct })),
    exit_pages: pageList.filter((p) => p.exits && p.views >= 5 && p.type !== 'thankyou').sort((a, b) => b.exits - a.exits).slice(0, 12).map((p) => ({ page: p.page, type_label: p.type_label, exits: p.exits, views: p.views, exit_pct: p.exit_pct })),
    top_journeys: [...journeys.values()].filter((j) => j.steps > 1).sort((a, b) => b.visits - a.visits).slice(0, 15)
      .map((j) => ({ path: j.path, visits: j.visits, share_pct: rate(j.visits, visits), reached_checkout_pct: rate(j.reached_checkout, j.visits), ordered_pct: rate(j.ordered, j.visits), avg_minutes: round(j.ms / j.visits / 60000) })),
    top_named_journeys: [...named.values()].filter((j) => j.path.includes(':')).sort((a, b) => b.visits - a.visits).slice(0, 10)
      .map((j) => ({ path: j.path, visits: j.visits, ordered: j.ordered })),
    ordering_journeys: [...journeys.values()].filter((j) => j.ordered && j.steps > 1).sort((a, b) => b.ordered - a.ordered).slice(0, 10)
      .map((j) => ({ path: j.path, orders: j.ordered, visits: j.visits })),
    top_moves: [...moves.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, n]) => {
      const [a, b] = k.split('\u0000');
      return { from: label.get(a), from_type: typeLabel(typeOfKey.get(a)), to: label.get(b), to_type: typeLabel(typeOfKey.get(b)), moves: n };
    }),
  };
}

const NOTE = 'From the browsing beacon: one entry per page a visitor opened (bots skipped). A visit ends after 30 quiet minutes. Each id keeps its last 40 pages, so a very long browser history is cut at its oldest pages. Journeys show the first 5 steps of a visit by page type, repeats in a row collapsed (מוצר ×3); top_named_journeys keep the category name. Single-page visits are counted in bounce_pct, not in journeys. "Ordered" = the visit reached the thank-you page; it is a path that ended in an order, not proof the page caused it.';

export async function pagesLayer(db, { days = 7, limit = 25, now } = {}) {
  const { from, to } = windowFor(days, now);
  if (!(await hasCollection(db, 'visitor_profiles'))) {
    return { tracked: false, note: 'Page views need the browsing beacon (visitor_profiles); this store does not send it yet.' };
  }
  const rows = await db.collection('visitor_profiles').find(inWindow('visitor_profiles', from, to), { projection: { trail: 1 }, limit: 60000 }).toArray().catch(() => []);
  const out = pagesFromProfiles(rows, from, to, { limit });
  if (!out.page_views) return { tracked: false, note: 'The browsing beacon has sent no page views in this period.' };
  return { days, ...out, note: NOTE };
}
