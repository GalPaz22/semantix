// Garmin ran two Semantix plugins at once: ours reports under the browser id (sess-…), the older one, from the server,
// under its own id (sess_…). session_link events in tracking_events say which old id belongs to which browser id: sent
// by the Garmin plugin 1.5.1, and backfilled for the time before it (tenant-studio scripts/garmin-link-sessions.mjs).
// The profiles page reads the old id's product clicks, cart adds and checkout visits through these links. Orders are
// not taken from it: the old plugin reports an order before it is paid. The store brain joins the two ids (identity.js).

const LINK_STORES = new Set(['garmin']);
const OLD_ID = /^sess_[A-Za-z0-9]{8,64}$/;
// Both plugins report one action within seconds of each other.
const TWIN_MS = 10000;

const text = (value) => (value == null ? '' : String(value).trim());
const timeOf = (row) => {
  for (const value of [row.created_at, row.received_at, row.timestamp]) {
    const time = value instanceof Date ? +value : typeof value === 'string' ? Date.parse(value) : NaN;
    if (Number.isFinite(time)) return time;
  }
  return null;
};

/** Browser id → its old ids. An old id linked to browsers of two customers (`ownerOf`) belongs to neither. */
export async function linkedSessions(db, dbName, sessions, ownerOf = () => '') {
  const links = new Map();
  if (!LINK_STORES.has(dbName) || !sessions.length) return links;
  // The profiles still work without the links.
  const rows = await db.collection('tracking_events').find({ session_id: { $in: sessions }, event_type: 'session_link' },
    { projection: { _id: 0, session_id: 1, linked_session_id: 1 }, maxTimeMS: 20000 }).toArray()
    .catch((error) => { console.error('[profiles] session links unavailable:', error?.message); return []; });
  const owners = new Map(), browser = new Map();
  for (const { session_id, linked_session_id: old } of rows) {
    if (!OLD_ID.test(text(old))) continue;
    owners.set(old, (owners.get(old) || new Set()).add(ownerOf(session_id)));
    if (!browser.has(old)) browser.set(old, session_id);
  }
  for (const [old, session] of browser) if (owners.get(old).size === 1) links.set(session, [...(links.get(session) || []), old]);
  return links;
}

/** Every [old id, browser id] link of the store since `from`. */
export async function sessionLinkPairs(db, from) {
  if (!LINK_STORES.has(db.databaseName)) return [];
  const rows = await db.collection('tracking_events').find({ event_type: 'session_link', created_at: { $gte: from } },
    { projection: { _id: 0, session_id: 1, linked_session_id: 1 }, maxTimeMS: 20000 }).toArray();
  return rows.filter((row) => OLD_ID.test(text(row.linked_session_id))).map((row) => [row.linked_session_id, row.session_id]);
}

/**
 * Rows of browser ids and their old ids → rows under the browser ids only, without the old plugin's copy of an action
 * the browser reported too. `keyOf` names the product in a way both plugins share.
 */
export function mergeLinkedRows(rows, links, keyOf) {
  const browserOf = new Map([...links].flatMap(([session, olds]) => olds.map((old) => [old, session])));
  if (!browserOf.size) return rows;
  const reported = new Map();
  for (const row of rows) {
    if (browserOf.has(row.session_id)) continue;
    const key = text(keyOf(row)), time = timeOf(row);
    if (key && time != null) reported.set(key, [...(reported.get(key) || []), time]);
  }
  return rows.flatMap((row) => {
    const session = browserOf.get(row.session_id);
    if (!session) return [row];
    const time = timeOf(row);
    if (time != null && (reported.get(text(keyOf(row))) || []).some((t) => Math.abs(t - time) <= TWIN_MS)) return [];
    // Its user agent is the WordPress server, not the shopper's device.
    const { user_agent, ...rest } = row;
    return [{ ...rest, session_id: session, fromOldId: true }];
  });
}

/**
 * Rows of joined shoppers (`canon`: any id → the shopper) without the old plugin's copy of an action the browser
 * reported too. For the store brain, which counts by shopper and not by browser id. `merge` may correct the kept row
 * from the dropped one.
 */
export function withoutTwins(rows, dbName, canon, keyOf, merge = (row) => row) {
  if (!LINK_STORES.has(dbName)) return rows;
  const sessionOf = (row) => text(row.session_id ?? row.sessionId);
  const actionOf = (row) => `${canon(sessionOf(row))}|${text(keyOf(row))}`;
  const reported = new Map();
  for (const row of rows) {
    const time = timeOf(row);
    if (OLD_ID.test(sessionOf(row)) || !text(keyOf(row)) || time == null) continue;
    const key = actionOf(row);
    if (!reported.has(key)) reported.set(key, []);
    reported.get(key).push({ time, row });
  }
  const merged = new Map();
  const kept = rows.filter((row) => {
    const time = timeOf(row);
    if (!OLD_ID.test(sessionOf(row)) || time == null) return true;
    const twins = (reported.get(actionOf(row)) || []).filter((r) => Math.abs(r.time - time) <= TWIN_MS);
    for (const twin of twins) merged.set(twin.row, merge(twin.row, row));
    return !twins.length;
  });
  return kept.map((row) => merged.get(row) || row);
}

// Until plugin 1.5.1 the browser read an add's price from the page, and on some pages took another product's (December
// 2026: 1,699 on hundreds of unrelated adds). The old plugin takes it from WooCommerce.
const withPrice = (field) => (row, old) => (Number(old[field]) > 0 ? { ...row, [field]: old[field] } : row);
export const cartPrice = withPrice('price');
export const cartValue = withPrice('value');

// The old plugin reports clicks with other product ids (page slug, catalog id), so clicks are compared by name.
export const clickKey = (row) => row.product_name;
export const cartKey = (row) => row.product_id;
