import { createHash, randomUUID } from 'node:crypto';

const GAP = 30 * 60 * 1000;
const MAX_ROWS = 20000;
const sources = ['concierge_conversations', 'queries', 'product_clicks', 'cart', 'checkout_events'];
const stages = { click: 'product_clicks', cart: 'cart', purchase: 'checkout_events' };
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const text = value => typeof value === 'string' ? value : '';
export function eventTime(value) {
  if (value instanceof Date) return Number.isFinite(+value) ? +value : null;
  if (typeof value === 'number') return Number.isFinite(value) ? (value < 1e12 ? value * 1000 : value) : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  if (/^\d{9,13}$/.test(value.trim())) return eventTime(Number(value));
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}
const at = row => eventTime(row.timestamp) ?? eventTime(row.created_at) ?? eventTime(row.received_at) ?? row._id?.getTimestamp?.().getTime();
const session = row => text(row.session_id || row.sessionId || row.orderData?.session_id).trim();
const iso = value => value == null ? null : new Date(value).toISOString();
const emptyCounts = value => ({ click: value, cart: value, purchase: value });
const productId = value => {
  const id = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  return id && id !== '0' ? id : null;
};
const unavailable = reason => ({ status: 'unavailable', reason, counts: emptyCounts(null), recommendedCounts: emptyCounts(null), directClicks: null, events: [] });

// A product match is not evidence that the action originated in the chat UI.
// Recommendations need both an exact product ID and a presentation timestamp.
function presentationOf(row) {
  const products = new Map();
  let complete = Array.isArray(row.transcript);
  for (const turn of row.transcript || []) {
    const time = eventTime(turn.finished_at) ?? eventTime(turn.at);
    for (const product of turn.products || []) {
      const id = productId(product.product_id ?? product.id);
      if (!id || time == null) { complete = false; continue; }
      if (!products.has(id) || time < products.get(id)) products.set(id, time);
    }
  }
  return { products, complete };
}

// Each action belongs to the most recently active conversation in the same visit.
// A browser ID is persistent: a gap over 30 minutes ends attribution, even if it
// is followed by another order from the same browser. No direct/causal claim.
export function conversationOutcomes(rows, ids, { woo = false, now = Date.now(), available = sources } = {}) {
  const results = new Map(ids.map(id => [id, unavailable('missing_identity')]));
  const presentations = new Map();
  const bySession = new Map();
  const add = (row, kind, time = at(row), conversationId = null) => {
    const key = session(row);
    if (!key || !Number.isFinite(time) || time > now) return;
    if (!bySession.has(key)) bySession.set(key, []);
    bySession.get(key).push({ row, kind, time, conversationId });
  };
  for (const row of rows.concierge_conversations || []) {
    const start = eventTime(row.created_at) ?? at(row);
    const presentation = presentationOf(row);
    presentations.set(row.conversation_id, presentation);
    if (results.has(row.conversation_id) && session(row) && start != null) {
      const counts = Object.fromEntries(Object.entries(stages).map(([kind, name]) => [kind, available.includes(name) ? 0 : null]));
      // This endpoint records explicit chat-card interactions on the conversation.
      // Absence of feedback is unknown, not a measured zero for direct clicks.
      const directClicks = new Set((row.feedback || []).filter(f => f?.event === 'product_click' && eventTime(f.at) != null && eventTime(f.at) >= start && eventTime(f.at) <= now)
        .map(f => JSON.stringify([f.at, productId(f.product_id)]))).size;
      results.set(row.conversation_id, { status: 'ok', counts, recommendedCounts: presentation.complete ? { ...counts } : emptyCounts(null), directClicks: directClicks || null, events: [], startedAt: iso(start), inactivityMinutes: 30 });
    }
    add(row, 'conversation', start, row.conversation_id);
    for (const turn of row.transcript || []) {
      for (const value of [turn.at, turn.finished_at]) {
        const time = eventTime(value);
        if (time != null && time >= start) add(row, 'conversation', time, row.conversation_id);
      }
    }
  }
  for (const row of rows.queries || []) add(row, 'search');
  for (const row of rows.product_clicks || []) add(row, 'click');
  for (const row of rows.cart || []) {
    if ((!row.event_type || row.event_type === 'add_to_cart') && (!woo || row.source === 'woocommerce_add_to_cart')) add(row, 'cart');
  }
  const orders = new Map();
  for (const row of [...(rows.checkout_events || [])].sort((a, b) => at(a) - at(b))) {
    if (row.event_type === 'checkout_initiated') add(row, 'checkout');
    if (row.event_type !== 'checkout_completed' || !row.order_id || (woo && row.source !== 'woocommerce_order_completed') || at(row) == null || at(row) > now) continue;
    const key = String(row.order_id), previous = orders.get(key);
    if (!previous || (!session(previous) && session(row))) orders.set(key, row);
  }
  for (const row of orders.values()) add(row, 'purchase');
  for (const events of bySession.values()) {
    events.sort((a, b) => a.time - b.time || Number(b.kind === 'conversation') - Number(a.kind === 'conversation') || String(a.conversationId || '').localeCompare(String(b.conversationId || '')));
    let active = null, last = null;
    const seen = new Set();
    for (const event of events) {
      if (last != null && event.time - last > GAP) active = null;
      last = event.time;
      if (event.kind === 'conversation') { active = event.conversationId; continue; }
      const result = results.get(active);
      if (!result || result.status !== 'ok' || !stages[event.kind]) continue;
      const eventId = event.row.event_id || event.row.click_id || event.row._id;
      const key = eventId ? `${event.kind}:${eventId}` : null;
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      result.counts[event.kind]++;
      const presentation = presentations.get(active);
      const itemIds = event.kind === 'purchase'
        ? (Array.isArray(event.row.cart_items) ? event.row.cart_items : []).map(item => productId(item?.product_id ?? item?.id))
        : [productId(event.row.product_id)];
      const productIds = itemIds.filter(Boolean);
      const matched = productIds.some(id => presentation?.products.has(id) && presentation.products.get(id) <= event.time);
      // Missing product evidence must not silently become an unmatched zero.
      const missingIdentity = !productIds.length || !matched && itemIds.some(id => !id);
      if (missingIdentity) result.recommendedCounts[event.kind] = null;
      else if (matched && result.recommendedCounts[event.kind] != null) result.recommendedCounts[event.kind]++;
      const relation = matched ? 'shown_product' : missingIdentity || !presentation?.complete ? 'unknown_product' : 'other_product';
      // Only a bounded public timeline; no session IDs, customer or raw payloads.
      if (result.events.length < 100) result.events.push({ kind: event.kind, relation, at: iso(event.time), product: text(event.row.product_name || event.row.product_title), orderId: event.kind === 'purchase' ? String(event.row.order_id) : null });
    }
  }
  return results;
}

const publicCorrection = correction => correction ? { note: correction.note, turnIndex: correction.turnIndex, revision: correction.revision, updatedAt: correction.updatedAt } : null;

// Both reads and writes receive the authenticated store name from the proxy.
export async function enrichConversationReviews(client, dbName, data, ids) {
  const db = client.db(dbName);
  let targets = [], outcomes;
  try {
    targets = await db.collection('concierge_conversations').find({ conversation_id: { $in: ids } }, { projection: { conversation_id: 1, session_id: 1, sessionId: 1, 'dashboard_correction.note': 1, 'dashboard_correction.turnIndex': 1, 'dashboard_correction.revision': 1, 'dashboard_correction.updatedAt': 1 }, maxTimeMS: 10000 }).limit(26).toArray();
    const sessions = [...new Set(targets.map(session).filter(Boolean))];
    const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name);
    if (!names.includes('queries')) throw Error('Visit activity unavailable');
    const loaded = await Promise.all(sources.map(async name => {
      if (!sessions.length || !names.includes(name)) return [name, []];
      const projection = name === 'concierge_conversations'
        ? { conversation_id: 1, session_id: 1, sessionId: 1, created_at: 1, 'transcript.at': 1, 'transcript.finished_at': 1, 'transcript.products.product_id': 1, 'transcript.products.id': 1, 'feedback.event': 1, 'feedback.at': 1, 'feedback.product_id': 1 }
        : { timestamp: 1, created_at: 1, received_at: 1, session_id: 1, sessionId: 1, 'orderData.session_id': 1, source: 1, event_type: 1, event_id: 1, click_id: 1, product_id: 1, product_name: 1, product_title: 1, order_id: 1, ...(name === 'checkout_events' ? { 'cart_items.product_id': 1, 'cart_items.id': 1 } : {}) };
      const rows = await db.collection(name).find({ $or: [{ session_id: { $in: sessions } }, { sessionId: { $in: sessions } }, ...(name === 'checkout_events' ? [{ 'orderData.session_id': { $in: sessions } }] : [])] }, { projection, maxTimeMS: 10000 }).limit(MAX_ROWS + 1).toArray();
      if (rows.length > MAX_ROWS) throw Error('Conversation activity truncated');
      return [name, rows];
    }));
    outcomes = conversationOutcomes(Object.fromEntries(loaded), ids, { woo: dbName.startsWith('woo-'), available: names });
  } catch {
    outcomes = new Map(ids.map(id => [id, unavailable('source_unavailable')]));
  }
  const decorate = item => ({ ...item, outcome: outcomes.get(item.id) || unavailable('source_unavailable'), correction: publicCorrection(targets.find(row => row.conversation_id === item.id)?.dashboard_correction) });
  if (Array.isArray(data.conversations)) return { ...data, conversations: data.conversations.map(decorate) };
  // Hash the context actually displayed by Studio, rather than a later DB read.
  // If a new reply arrives between those reads, the save must reject stale UI.
  return { ...decorate(data), contextRevision: contextRevision({ query: data.query, reason: data.reason, transcript: data.transcript, messages: data.legacy }) };
}

const contextProjection = { conversation_id: 1, query: 1, reason: 1, created_at: 1, updated_at: 1, transcript: 1, messages: 1, 'dashboard_correction.revision': 1 };
function reviewContext(row) {
  const transcript = (Array.isArray(row.transcript) ? row.transcript : []).filter(t => t && typeof t === 'object').map(t => ({ message: text(t.message), reply: text(t.reply), query: text(t.query), at: t.at || null, opening: t.opening === true,
    products: (Array.isArray(t.products) ? t.products : []).filter(p => p && typeof p === 'object').map(p => ({ id: String(p.product_id ?? p.id ?? ''), name: text(p.name || p.title) })) }));
  return {
    query: text(row.query), reason: text(row.reason),
    transcript,
    legacy: transcript.length ? [] : (Array.isArray(row.messages) ? row.messages : []).filter(m => ['user', 'assistant'].includes(m?.role)).map(m => ({ role: m.role, text: text(m.text || m.content) })),
  };
}
const contextRevision = row => createHash('sha256').update(JSON.stringify(reviewContext(row))).digest('hex');

export async function saveConversationCorrection(client, dbName, id, body, actor) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id)) throw fail('מזהה שיחה אינו תקין');
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['note', 'turnIndex', 'revision', 'contextRevision'].includes(key)) || typeof body.note !== 'string' || !body.note.trim() || body.note.length > 4000 || (body.revision !== null && typeof body.revision !== 'string')) throw fail('יש לכתוב תיקון באורך של עד 4,000 תווים');
  const collection = client.db(dbName).collection('concierge_conversations');
  const row = await collection.findOne({ conversation_id: id }, { projection: contextProjection, maxTimeMS: 10000 });
  if (!row) throw fail('השיחה לא נמצאה בחנות שלך', 404);
  if (body.contextRevision !== contextRevision(row) || body.revision !== (row.dashboard_correction?.revision || null)) throw fail('השיחה או התיקון עודכנו מאז פתיחת החלונית. יש לרענן את השיחה לפני שמירה.', 409);
  const context = reviewContext(row);
  if (body.turnIndex !== null && (!Number.isInteger(body.turnIndex) || body.turnIndex < 0 || body.turnIndex >= context.transcript.length)) throw fail('יש לבחור הודעה קיימת או את כל השיחה');
  if (Buffer.byteLength(JSON.stringify(context)) > 1000000) throw fail('השיחה ארוכה מדי לשמירת תיקון', 413);
  const correction = { note: body.note.trim(), turnIndex: body.turnIndex, revision: randomUUID(), updatedAt: new Date().toISOString(), by: actor || null, context };
  const filter = { _id: row._id, updated_at: row.updated_at ?? { $exists: false }, 'dashboard_correction.revision': row.dashboard_correction?.revision || { $exists: false } };
  const result = await collection.updateOne(filter, { $set: { dashboard_correction: correction } });
  if (!result.matchedCount) throw fail('השיחה או התיקון השתנו. יש לרענן לפני שמירה.', 409);
  return { saved: true, correction: publicCorrection(correction) };
}
