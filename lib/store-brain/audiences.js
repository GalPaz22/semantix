// Turns a segment the agents talk about ("persona X") into contacts, on the server
// only, at the moment an approved action runs. Agents and MCP clients only ever
// see counts. Contacts come from the store's own order documents (customer on
// checkout_completed) and from signed-in shoppers (session_identities).
import { profilesLayer } from './desks-data.js';
import { normEmail, normPhone } from './connectors/meta.js';

async function contactsFor(db, orderIds, sessions) {
  const [orders, identities] = await Promise.all([
    orderIds.length ? db.collection('checkout_events').find(
      { event_type: 'checkout_completed', order_id: { $in: orderIds.flatMap((id) => [id, Number(id)].filter((x) => x === x)) } },
      { projection: { _id: 0, order_id: 1, 'customer.email': 1, 'customer.phone': 1 } },
    ).toArray().catch(() => []) : [],
    sessions.length ? db.collection('session_identities').find(
      { session_id: { $in: sessions } }, { projection: { _id: 0, email: 1, phone: 1 } },
    ).toArray().catch(() => []) : [],
  ]);
  const byKey = new Map();
  for (const c of [...orders.map((o) => o.customer || {}), ...identities]) {
    const email = normEmail(c.email); const phone = normPhone(c.phone);
    if (!email && !phone) continue;
    const k = email || phone;
    const prev = byKey.get(k) || {};
    byKey.set(k, { email: prev.email || email, phone: prev.phone || phone });
  }
  return [...byKey.values()];
}

// { name, buyers, contacts: [{email, phone}] } for a persona of the saved plan.
export async function personaContacts(db, personaName, { days = 90 } = {}) {
  const p = await profilesLayer(db, { days, members: true });
  const wanted = String(personaName || '').trim();
  const a = (p.avatars || []).find((x) => x.name === wanted) || (p.avatars || []).find((x) => x.name.includes(wanted) || wanted.includes(x.name));
  if (!a) throw new Error(`No persona named "${wanted}". Known: ${(p.avatars || []).map((x) => x.name).join(', ')}`);
  const orderIds = a.member_orders.map((o) => o.order_id);
  const sessions = [...new Set(a.member_orders.flatMap((o) => o.sessions))];
  const contacts = await contactsFor(db, orderIds, sessions);
  return { name: a.name, buyers: a.buyers, orders: a.orders, contacts };
}

// Counts only: what an agent may know before proposing.
export async function personaReach(db, personaName) {
  const r = await personaContacts(db, personaName);
  return { persona: r.name, buyers: r.buyers, with_email: r.contacts.filter((c) => c.email).length, with_phone: r.contacts.filter((c) => c.phone).length };
}
