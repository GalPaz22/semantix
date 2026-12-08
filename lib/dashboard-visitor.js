// What happened around one concierge conversation: the shopper's device and what their browser session did before and
// after it (searches, product clicks, cart, checkout, order). Everything is read from the authenticated store's own
// database, by the session id the search plugin put on the conversation.

const DAY = 86400000;
const BEFORE_MS = 30 * 60 * 1000;
const AFTER_MS = 7 * DAY;
const MAX_ROWS = 400;
const MAX_STEPS = 60;
// The Garmin plugin fetches this search by itself, half a second to three seconds after the shopper's own.
const PLUGIN_SEARCHES = new Set(['שעון ספורט']);

const str = (value) => (typeof value === 'string' ? value.trim() : '');
const timeOf = (row) => {
  for (const value of [row.timestamp, row.created_at, row.received_at]) {
    const time = value instanceof Date ? +value : Date.parse(value);
    if (Number.isFinite(time)) return time;
  }
  return null;
};
const webLink = (value) => (/^https?:\/\//i.test(str(value)) ? str(value) : null);

/** Phone, tablet or computer, from a browser's own user agent. Server agents (WordPress) say nothing about the shopper. */
export function describeDevice(userAgent) {
  const ua = str(userAgent);
  if (!ua || !/^Mozilla\//.test(ua)) return null;
  const tablet = /iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua));
  const type = tablet ? 'טאבלט' : /iPhone|iPod|Mobile/.test(ua) ? 'מובייל' : 'מחשב';
  const system = /iPhone|iPod/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows'
    : /Macintosh/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : null;
  const browser = /FBAN|FBAV/.test(ua) ? 'אפליקציית פייסבוק' : /Instagram/.test(ua) ? 'אפליקציית אינסטגרם' : /EdgA?\/|EdgiOS/.test(ua) ? 'Edge'
    : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /GSA\//.test(ua) ? 'אפליקציית Google'
      : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : null;
  return { type, system, browser };
}

const orderTotal = (row) => {
  const value = Number(String(row.order_total ?? row.total_price ?? row.cart_total ?? '').replace(/,/g, ''));
  return Number.isFinite(value) && value > 0 ? value : null;
};

/**
 * The searches the shopper typed, oldest first: without the ones the plugin ran by itself (nobody submits two searches
 * within a second and a half) and without the same search repeated within a minute.
 */
export function shopperSearches(queries) {
  const out = [];
  let lastAt = -Infinity;
  for (const row of [...queries].filter((r) => timeOf(r) != null).sort((a, b) => timeOf(a) - timeOf(b))) {
    const time = timeOf(row), query = str(row.query || row.search_query);
    const automatic = time - lastAt < (PLUGIN_SEARCHES.has(query) ? 5000 : 1500);
    if (!automatic) lastAt = time;
    if (!query || automatic) continue;
    const previous = out.at(-1);
    if (previous && previous.query === query && time - previous.time < 60000) continue;
    out.push({ row, time, query, empty: row.zero_results === true });
  }
  return out;
}

/**
 * Pure part: the stored rows of one session → the journey. `shown` holds the ids of the products the conversation
 * showed, so a click or an order of one of them is marked.
 */
export function summarizeVisitor({ conversation, queries = [], clicks = [], cart = [], checkout = [] }) {
  const started = timeOf(conversation) ?? Date.parse(conversation.transcript?.[0]?.at);
  const shown = new Set((conversation.transcript || []).flatMap((turn) => (turn.products || []).map((p) => String(p.product_id ?? p.id ?? ''))).filter(Boolean));
  const inWindow = (row) => { const t = timeOf(row); return t != null && (!Number.isFinite(started) || (t >= started - BEFORE_MS && t <= started + AFTER_MS)); };
  const device = [conversation, ...clicks, ...cart, ...checkout, ...queries].map((row) => describeDevice(row.user_agent)).find(Boolean) || null;
  const steps = [];
  const add = (row, step) => steps.push({ time: timeOf(row), ...step });

  for (const { row, query, empty } of shopperSearches(queries.filter(inWindow))) add(row, { kind: 'search', query, empty });
  const seenClicks = new Map();
  for (const row of [...clicks].filter(inWindow).sort((a, b) => timeOf(a) - timeOf(b))) {
    const id = String(row.product_id ?? ''), time = timeOf(row);
    if (!id || time - (seenClicks.get(id) ?? -Infinity) < 10000) continue;
    seenClicks.set(id, time);
    add(row, { kind: 'click', productId: id, product: str(row.product_name) || null, url: webLink(row.product_url), fromConversation: shown.has(id) });
  }
  const seenCart = new Map();
  for (const row of [...cart].filter(inWindow).sort((a, b) => timeOf(a) - timeOf(b))) {
    if (row.event_type && row.event_type !== 'add_to_cart') continue;
    const id = String(row.product_id ?? ''), time = timeOf(row);
    if (!id || time - (seenCart.get(id) ?? -Infinity) < 120000) continue;
    seenCart.set(id, time);
    add(row, { kind: 'cart', productId: id, product: str(row.product_name) || null, fromConversation: shown.has(id) });
  }
  const orders = new Set();
  let lastCheckout = -Infinity;
  for (const row of [...checkout].filter(inWindow).sort((a, b) => timeOf(a) - timeOf(b))) {
    if (row.event_type === 'checkout_initiated') {
      const time = timeOf(row);
      if (time - lastCheckout > 10 * 60 * 1000) add(row, { kind: 'checkout' });
      lastCheckout = time;
    } else if (row.event_type === 'checkout_completed' && row.order_id && !orders.has(String(row.order_id))) {
      orders.add(String(row.order_id));
      const bought = Array.isArray(row.cart_items) ? row.cart_items : [];
      const items = bought.map((item) => ({ name: str(item.product_name), quantity: Number(item.quantity) || 1, fromConversation: shown.has(String(item.product_id ?? '')) })).filter((item) => item.name);
      // A product that was in the cart before the chat opened was not put there by it.
      const mine = bought.map((item) => String(item.product_id ?? '')).filter((id) => shown.has(id));
      const inCartBefore = mine.length > 0 && mine.every((id) => cart.some((c) => String(c.product_id ?? '') === id && timeOf(c) < started));
      add(row, { kind: 'order', orderId: String(row.order_id), total: orderTotal(row), items, fromConversation: mine.length > 0, inCartBefore });
    }
  }
  steps.sort((a, b) => a.time - b.time);
  const after = steps.filter((step) => !Number.isFinite(started) || step.time >= started);
  const bought = after.filter((step) => step.kind === 'order');
  return {
    device,
    outcome: {
      clicked: after.some((s) => s.kind === 'click'),
      clickedShown: after.some((s) => s.kind === 'click' && s.fromConversation),
      addedToCart: after.some((s) => s.kind === 'cart'),
      checkout: after.some((s) => s.kind === 'checkout') || bought.length > 0,
      orders: bought.map(({ orderId, total, fromConversation, inCartBefore }) => ({ orderId, total, fromConversation, inCartBefore })),
    },
    steps: steps.slice(0, MAX_STEPS).map(({ time, ...step }) => ({ ...step, at: new Date(time).toISOString(), beforeConversation: Number.isFinite(started) && time < started })),
    truncated: steps.length > MAX_STEPS,
  };
}

/**
 * The visitor of one conversation, or what is known without a session id. `interrupted` marks the turns the shopper
 * really cut off: every finished answer carries a stop reason too ("STOP"), which the list must not read as a fault.
 */
export async function getConversationVisitor(client, dbName, conversationId) {
  const db = client.db(dbName);
  const conversation = await db.collection('concierge_conversations').findOne(
    { conversation_id: String(conversationId) },
    { projection: { _id: 0, session_id: 1, created_at: 1, user_agent: 1, 'transcript.at': 1, 'transcript.stopped': 1, 'transcript.products.product_id': 1 }, maxTimeMS: 10000 },
  );
  if (!conversation) return null;
  const interrupted = (conversation.transcript || []).map((turn) => turn?.stopped === 'aborted');
  const session = str(conversation.session_id);
  if (!session) return { interrupted, visitor: null };
  const read = (name, projection) => db.collection(name).find({ session_id: session }, { projection: { _id: 0, timestamp: 1, created_at: 1, received_at: 1, user_agent: 1, ...projection }, maxTimeMS: 15000 })
    .sort({ _id: -1 }).limit(MAX_ROWS).toArray();
  const [queries, clicks, cart, checkout] = await Promise.all([
    read('queries', { query: 1, search_query: 1, zero_results: 1 }),
    read('product_clicks', { product_id: 1, product_name: 1, product_url: 1 }),
    read('cart', { event_type: 1, product_id: 1, product_name: 1 }),
    read('checkout_events', { event_type: 1, order_id: 1, order_total: 1, total_price: 1, cart_total: 1, cart_items: 1 }),
  ]);
  return { interrupted, visitor: summarizeVisitor({ conversation, queries, clicks, cart, checkout }) };
}

/** The conversation as the dashboard shows it: the studio's record plus the visitor. */
export function withVisitor(detail, found) {
  if (!found || !Array.isArray(detail?.transcript)) return detail;
  return { ...detail, visitor: found.visitor, transcript: detail.transcript.map((turn, i) => ({ ...turn, interrupted: found.interrupted[i] === true })) };
}
