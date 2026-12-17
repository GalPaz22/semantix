// CDN changes the agents make themselves: users.credentials.siteConfig, which the
// loader fetches from /site-config on page load (browsers keep it up to 5 minutes).
// Only paths listed in SITE_CONFIG_PATHS can be written; every write keeps the value
// it replaced, and undo puts it back only if nobody changed it since.
import { SITE_CONFIG_PATHS } from '../action-kinds.js';

const SEG = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;
const MAX_RAISE = 25;

export function allowedPath(area, path) {
  const p = String(path || '').trim();
  const parts = p.split('.');
  if (parts.length < 2 || parts.length > 4 || !parts.every((s) => SEG.test(s))) return null;
  const ok = (SITE_CONFIG_PATHS[area] || []).some((rule) => (rule.endsWith('.*') ? p.startsWith(rule.slice(0, -1)) : p === rule));
  return ok ? p : null;
}

export function cleanValue(value) {
  const bad = (s) => typeof s === 'string' && (s.length > 500 || /[<>{}]|javascript:/i.test(s));
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') { if (!Number.isFinite(value) || Math.abs(value) > 1e6) throw new Error('Number out of range'); return value; }
  if (typeof value === 'string') { if (bad(value)) throw new Error('Text too long or contains markup'); return value; }
  if (Array.isArray(value) && value.length <= 20 && value.every((v) => typeof v === 'string' && !bad(v))) return value;
  throw new Error('value must be text, a number, true/false, null or a list of up to 20 texts');
}

const getAt = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// The store's own accounts that carry a siteConfig (shared old accounts that point
// at another store's dbName are left alone, as in dashboard-merchandising.js).
async function accountsOf(db, dbName) {
  const rows = await db.client.db('users').collection('users').find({ dbName, 'credentials.siteConfig': { $type: 'object' } }, { projection: { _id: 1, 'credentials.dbName': 1, 'credentials.siteConfig': 1 } }).toArray();
  const own = rows.filter((r) => !r.credentials?.dbName || r.credentials.dbName === dbName);
  if (!own.length) throw new Error('This store has no CDN site config (not on the Semantix CDN loader).');
  return own;
}

export async function readSiteConfig(db, dbName) {
  const [acc] = await accountsOf(db, dbName).catch(() => []);
  if (!acc) return { on_cdn: false, note: 'This store is not on the Semantix CDN loader, so there is no CDN config to change.' };
  const c = acc.credentials.siteConfig;
  const t = c.abTests?.semantix_takeover;
  return {
    on_cdn: true,
    collection: { clickTracking: c.clickTracking || {}, cartInterceptor: c.clickTracking?.cartInterceptor || c.cartInterceptor || null },
    storefront: { texts: c.texts || null, placeholderRotate: c.placeholderRotate || null, zero: c.zero || null, autocompleteFooter: c.autocompleteFooter || null, aiBadge: c.aiBadge || null },
    rollout: t ? { semantix_percent: t.variants?.find((v) => v.id === 'semantix')?.weight ?? null, pinned_visitors: Object.keys(t.pins || {}).length } : null,
    writable_paths: SITE_CONFIG_PATHS,
  };
}

// Plan without writing: what each account has now at the path and what it gets.
export async function planSiteConfig(db, dbName, kind, p) {
  const accounts = await accountsOf(db, dbName);
  if (kind === 'rollout_split') {
    const percent = Math.round(Number(p.percent));
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error('percent must be 0-100');
    const t = accounts[0].credentials.siteConfig.abTests?.semantix_takeover;
    if (!t?.variants?.some((v) => v.id === 'semantix')) throw new Error('This store has no Semantix/native split to change (set up in the Studio rollout card first).');
    const now = t.variants.find((v) => v.id === 'semantix').weight;
    if (percent > now + MAX_RAISE) throw new Error(`Raise the split at most ${MAX_RAISE} points at a time (now ${now}%).`);
    const variants = t.variants.map((v) => ({ ...v, weight: v.id === 'semantix' ? percent : v.id === 'native' ? 100 - percent : v.weight }));
    return { path: 'abTests.semantix_takeover.variants', value: variants, accounts: accounts.map((a) => ({ _id: a._id, before: getAt(a.credentials.siteConfig, 'abTests.semantix_takeover.variants') })), summary: { from: now, to: percent } };
  }
  const area = kind === 'tracking_rule' ? 'collection' : 'storefront';
  const path = allowedPath(area, p.path);
  if (!path) throw new Error(`Path not writable for ${kind}. Allowed: ${SITE_CONFIG_PATHS[area].join(', ')}`);
  const value = cleanValue(p.value);
  const list = accounts.map((a) => ({ _id: a._id, before: getAt(a.credentials.siteConfig, path) }));
  if (list.every((a) => same(a.before, value))) throw new Error(`${path} is already ${JSON.stringify(value)}`);
  return { path, value, accounts: list };
}

export async function applySiteConfig(db, dbName, kind, p) {
  const plan = await planSiteConfig(db, dbName, kind, p);
  const users = db.client.db('users').collection('users');
  for (const a of plan.accounts) await users.updateOne({ _id: a._id, dbName }, { $set: { [`credentials.siteConfig.${plan.path}`]: plan.value, updatedAt: new Date() } });
  return { path: plan.path, value: plan.value, before: plan.accounts.map((a) => ({ account: String(a._id), value: a.before ?? null })), ...(plan.summary ? { split: plan.summary } : {}), live: 'on the next page load (browsers keep the config up to 5 minutes)' };
}

export async function undoSiteConfig(db, dbName, result) {
  const { ObjectId } = await import('mongodb');
  const users = db.client.db('users').collection('users');
  const out = [];
  for (const b of result.before || []) {
    const _id = new ObjectId(b.account);
    const row = await users.findOne({ _id, dbName }, { projection: { 'credentials.siteConfig': 1 } });
    const now = getAt(row?.credentials?.siteConfig, result.path);
    if (!same(now, result.value)) { out.push({ account: b.account, restored: false, why: 'changed since by someone else' }); continue; }
    const op = b.value === null || b.value === undefined ? { $unset: { [`credentials.siteConfig.${result.path}`]: '' } } : { $set: { [`credentials.siteConfig.${result.path}`]: b.value } };
    await users.updateOne({ _id, dbName }, op);
    out.push({ account: b.account, restored: true });
  }
  if (!out.some((o) => o.restored)) throw new Error('Nothing restored: the setting was changed since the agent set it.');
  return { path: result.path, accounts: out };
}
