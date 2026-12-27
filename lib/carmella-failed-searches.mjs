// Searches that end with no product in the search Carmella's shoppers use today, and what Semantix answers for the same
// words. The list comes from the site's own zero-result reports (one record per shopper and query); both answers are
// read live, one query at a time, so the panel never shows a stored or prepared "fix".
import { searchCarmella } from './carmella-search-demo.mjs';

const STORE_SEARCH = 'https://www.carmella.co.il/ajax.php';
const LISTED = 120;
// Checked by hand on 27.12.2026: the site returned nothing and Semantix returned the product the shopper meant. Only
// those that shoppers really searched in the period are shown, always with today's live answers.
const EXAMPLES = ['סטרצטלה', "באקצ'וי", 'סלק בוואקום', 'צוקיני', 'מלח הימלייה', 'פרסימון', 'מוצרלה מגוררת', 'שמן סית',
  'טפוח אדמה', 'שועית שף', 'כדורי מוצרלה', 'עשבי טיבול', 'צלי כתף', 'אבקת קקאו נדירה'];
const clean = v => String(v || '').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/\?imp=true$/i, '').trim().replace(/\s+/g, ' ').toLowerCase();

export function summarizeFailed(records, searches) {
  const terms = new Map(), visitors = new Set();
  let total = 0;
  for (const row of records) {
    const query = clean(row.query);
    if (!query) continue;
    const hits = Number(row.hits) > 0 ? Number(row.hits) : 1;
    const term = terms.get(query) || { query, count: 0, people: new Set(), last: 0 };
    total += hits;
    term.count += hits;
    term.people.add(row.session_id);
    visitors.add(row.session_id);
    term.last = Math.max(term.last, +new Date(row.last_seen) || 0);
    terms.set(query, term);
  }
  const rows = [...terms.values()].map(({ people, ...term }) => ({ ...term, visitors: people.size }))
    .sort((a, b) => b.visitors - a.visitors || b.count - a.count || b.last - a.last || a.query.localeCompare(b.query));
  return { total, unique: terms.size, visitors: visitors.size, searches,
    last: rows.length ? Math.max(...rows.map(r => r.last)) : null, rows: rows.slice(0, LISTED),
    examples: EXAMPLES.flatMap(q => rows.filter(r => r.query === q)) };
}

// How many products the store's own search returns right now; null when the store does not answer.
export async function storeResults(query, { request = fetch } = {}) {
  try {
    const url = new URL(STORE_SEARCH);
    url.searchParams.set('search', query);
    const response = await request(url.href, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000) });
    const data = response.ok ? await response.json() : null;
    return Array.isArray(data?.suggestions) ? data.suggestions.length : null;
  } catch { return null; }
}

export async function compareFailedSearch(client, value, { request = fetch } = {}) {
  // The search validates the text first, so the store is never asked for an invalid one.
  const ours = searchCarmella(client, value, { request });
  const text = typeof value === 'string' ? value.trim() : '';
  const [result, current] = await Promise.all([ours, text && text.length <= 200 ? storeResults(text, { request }) : null]);
  const direct = result.products.filter(p => !p.alternative), similar = result.products.filter(p => p.alternative);
  return { query: result.query, current, direct: direct.length, similar: similar.length, products: (direct.length ? direct : similar).slice(0, 4) };
}
