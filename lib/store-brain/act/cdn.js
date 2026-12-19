// The CDN side the agents control.
//  • Store config cache: dashboard-server keeps each store's site config in Redis
//    (store-config:<apiKey>). After the brain writes siteConfig it clears that key
//    with the store's own API key (the route lets a store clear its own key), so a
//    change is live on the next page load instead of after the cache expires.
//  • Cloudflare Workers: roll a worker back to an earlier version, or forward again.
//    Needs CLOUDFLARE_API_TOKEN (Workers Scripts: Edit) + CLOUDFLARE_ACCOUNT_ID.
//    Only workers in CDN_WORKERS (comma list) when it is set.
const BASE = () => process.env.SEARCH_SERVICE_URL || 'https://api.semantix-ai.com';
const CF = 'https://api.cloudflare.com/client/v4';

async function ownKeys(db, dbName) {
  const rows = await db.client.db('users').collection('users').find({ dbName, apiKey: { $type: 'string' } }, { projection: { apiKey: 1, 'credentials.dbName': 1 } }).toArray();
  return rows.filter((r) => !r.credentials?.dbName || r.credentials.dbName === dbName).map((r) => r.apiKey);
}

export async function purgeStoreConfig(db, dbName, { request = fetch } = {}) {
  const keys = await ownKeys(db, dbName);
  if (!keys.length) throw new Error('This store has no API key to clear its config cache with');
  const out = [];
  for (const key of keys) {
    const res = await request(`${BASE()}/cache/key/${encodeURIComponent(`store-config:${key}`)}`, { method: 'DELETE', headers: { 'X-API-Key': key, accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(10000) }).catch((e) => ({ ok: false, status: e.message }));
    out.push({ key: `…${key.slice(-4)}`, cleared: !!res.ok, status: res.status });
  }
  return { cleared: out.filter((o) => o.cleared).length, accounts: out };
}

export const cloudflareConfigured = () => !!(process.env.CLOUDFLARE_API_TOKEN && process.env.CLOUDFLARE_ACCOUNT_ID);

async function cf(path, { method = 'GET', body, request = fetch } = {}) {
  if (!cloudflareConfigured()) throw new Error('Cloudflare is not connected to the brain (CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID not set on the dashboard).');
  const res = await request(`${CF}/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}${path}`, {
    method, headers: { Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, cache: 'no-store', signal: AbortSignal.timeout(15000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) throw new Error(`Cloudflare ${res.status}: ${json.errors?.[0]?.message || 'error'}`);
  return json.result;
}

export function workerAllowed(name) {
  const n = String(name || '').trim();
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(n)) throw new Error('worker must be a Cloudflare worker name');
  const list = (process.env.CDN_WORKERS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (list.length && !list.includes(n)) throw new Error(`Worker "${n}" is not one the agents may change. Allowed: ${list.join(', ')}`);
  return n;
}

async function workerState(name, opts) {
  const [deps, versions] = await Promise.all([
    cf(`/workers/scripts/${name}/deployments`, opts),
    cf(`/workers/scripts/${name}/versions`, opts),
  ]);
  const current = (deps?.deployments || [])[0] || null;
  const live = current?.versions?.find((v) => v.percentage === 100)?.version_id || current?.versions?.[0]?.version_id || null;
  const list = (versions?.items || []).map((v) => ({ id: v.id, number: v.number, at: v.metadata?.created_on || null, source: v.metadata?.source || null, message: v.annotations?.['workers/message'] || null }));
  return { live, versions: list };
}

export async function cdnStatus({ request = fetch } = {}) {
  if (!cloudflareConfigured()) return { connected: false, note: 'CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID are not set on the dashboard.' };
  let names = (process.env.CDN_WORKERS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!names.length) names = ((await cf('/workers/scripts', { request })) || []).map((s) => s.id).slice(0, 20);
  const out = [];
  for (const name of names) {
    try { const s = await workerState(name, { request }); out.push({ worker: name, live_version: s.live, recent: s.versions.slice(0, 5) }); } catch (err) { out.push({ worker: name, error: err.message }); }
  }
  return { connected: true, workers: out };
}

export function planCdn(p) { return { worker: workerAllowed(p.worker) }; }

// Roll to version_id, or to the version before the live one when none is given.
export async function applyCdnRollback(p, opts = {}) {
  const name = workerAllowed(p.worker);
  const s = await workerState(name, opts);
  let target = p.version_id;
  if (!target) {
    const i = s.versions.findIndex((v) => v.id === s.live);
    target = s.versions[i + 1]?.id;
  }
  if (!target) throw new Error('No earlier version of this worker to roll back to');
  if (!s.versions.some((v) => v.id === target)) throw new Error(`Version ${target} is not one of the worker's recent versions`);
  if (target === s.live) throw new Error('That version is already live');
  await cf(`/workers/scripts/${name}/deployments`, { method: 'POST', body: { strategy: 'percentage', versions: [{ version_id: target, percentage: 100 }], annotations: { 'workers/message': 'Semantix store brain rollback' } }, ...opts });
  return { worker: name, live_version: target, previous_version: s.live };
}

export async function undoCdnRollback(result, opts = {}) {
  if (!result.previous_version) throw new Error('No earlier version recorded');
  return applyCdnRollback({ worker: result.worker, version_id: result.previous_version }, opts);
}
