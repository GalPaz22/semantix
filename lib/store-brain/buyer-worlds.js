// What we really know about what shoppers do in life. The checkout does not ask for an occupation, so nothing here
// is a guess about one: it counts shoppers who used the word themselves, in a site search or in the chatbot, and
// buyers who ordered with an organisation's e-mail. Counts only; no term is tied to a person.
import { hasCollection, rate } from './layers.js';

export const WORLDS = [
  ['running', 'ריצה ומרתון', /ריצה|ריצות|מרתון|לרוץ|(^|\s)רצים?(\s|$)|\brunning\b/i],
  ['military', 'צבא וביטחון', /צבא|חייל|לוחמ?(\s|$)|מילואים|צה["״׳']?ל|טקטי|tactical/i],
  ['diving', 'צלילה', /צליל|לצלול|\bdiv(e|ing)\b|descent/i],
  ['cycling', 'רכיבה', /אופני|רכיבה|רוכב|\bcycling\b|\bbike\b/i],
  ['swimming', 'שחייה', /שחי[יה]|לשחות|\bswim/i],
  ['marine', 'ים ודיג', /(^|\s)(דיג|שיט|סירה|ימי)(\s|$)|\bmarine\b|quatix/i],
  ['aviation', 'תעופה', /טייס|תעופה|\baviat|\bpilot\b/i],
  ['golf', 'גולף', /גולף|\bgolf\b/i],
  ['triathlon', 'טריאתלון', /טריאתלון|איש ברזל|\btriathlon\b|ironman/i],
  ['hiking', 'טיולים ושטח', /טיולים|לטייל|טרקים?(\s|$)|הליכה|\bhik/i],
];
export const worldsOf = (text) => WORLDS.filter(([, , re]) => re.test(String(text || ''))).map(([key]) => key);

const FREE = /^(gmail|googlemail|gmai|gmial|gamil|gnail|hotmail|outlook|live|msn|yahoo|ymail|icloud|me|mac|aol|walla|walla\.co|zahav|bezeqint|netvision|012|013|013net|014|015|017|019|proton|protonmail|pm|gmx|mail|nana|nana10|barak|smile|actcom|inter)\./;
export function emailKind(email) {
  const d = String(email || '').toLowerCase().split('@')[1];
  if (!d || !d.includes('.')) return null;
  if (/(^|\.)ac\.il$|\.edu$/.test(d)) return 'academic';
  if (/(^|\.)(gov|muni|idf)\.il$/.test(d)) return 'public';
  return FREE.test(`${d}.`) || /^g.{0,3}a?i?l\.con?m?$/.test(d) ? 'personal' : 'work';
}

export async function buyerWorlds(db, { from, to, orders, id }) {
  const read = async (col, field, projection) => ((await hasCollection(db, col)) ? db.collection(col).find({ [field]: { $gte: from, $lt: to } }, { projection: { _id: 0, session_id: 1, ...projection } }).toArray().catch(() => []) : []);
  const [searches, chats, contacts] = await Promise.all([
    read('queries', 'timestamp', { query: 1 }),
    read('concierge_conversations', 'created_at', { query: 1, 'transcript.message': 1 }),
    db.collection('checkout_events').find({ event_type: 'checkout_completed', order_id: { $in: orders.map((o) => o._id) }, 'customer.email': { $type: 'string' } }, { projection: { _id: 0, order_id: 1, 'customer.email': 1 } }).toArray().catch(() => []),
  ]);
  const buyers = new Set(orders.flatMap((o) => (o.sessions || []).filter(Boolean).map(id.canon)));
  const shoppers = new Map(WORLDS.map(([key]) => [key, new Set()]));
  const talking = new Set();
  for (const r of [...searches.map((q) => [q.session_id, q.query]), ...chats.map((c) => [c.session_id, [c.query, ...(c.transcript || []).map((t) => t.message)].filter(Boolean).join(' ')])]) {
    if (!r[0] || !r[1]) continue;
    const k = id.canon(r[0]); talking.add(k);
    for (const w of worldsOf(r[1])) shoppers.get(w).add(k);
  }
  const kinds = { personal: 0, work: 0, academic: 0, public: 0 };
  const byOrder = new Map(contacts.map((c) => [String(c.order_id), emailKind(c.customer.email)]));
  for (const k of byOrder.values()) if (k) kinds[k]++;
  const withEmail = Object.values(kinds).reduce((a, b) => a + b, 0);
  return {
    shoppers_who_wrote: talking.size,
    worlds: WORLDS.map(([key, label]) => { const s = shoppers.get(key); return { key, label, shoppers: s.size, pct: rate(s.size, talking.size), bought: [...s].filter((x) => buyers.has(x)).length }; }).filter((w) => w.shoppers >= 5).sort((a, b) => b.shoppers - a.shoppers),
    order_email: { orders: withEmail, ...kinds, organisation_pct: rate(kinds.work + kinds.academic + kinds.public, withEmail) },
    note: 'The checkout does not ask for an occupation. These are words shoppers wrote themselves in search or the chatbot, and orders placed with an organisation e-mail address. They show interest, not a confirmed profession.',
  };
}
