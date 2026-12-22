// Garmin ran two Semantix plugins at once: ours reports under the browser id (sess-…), the older one, from the server,
// under its own id (sess_…). session_link events in tracking_events say which old id belongs to which browser id: sent
// by the Garmin plugin 1.5.1, and backfilled for the time before it (tenant-studio scripts/garmin-link-sessions.mjs).
// The profiles page reads the old id's product clicks, cart adds and checkout visits through these links. Orders are
// not taken from it: the old plugin reports an order before it is paid.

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

// The old plugin reports clicks with other product ids (page slug, catalog id), so clicks are compared by name.
export const clickKey = (row) => row.product_name;
export const cartKey = (row) => row.product_id;
