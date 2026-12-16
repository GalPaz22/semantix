// Meta Marketing API for one store's ad account: read campaign results, and (only
// from an approved action) pause / resume, change a daily budget, or build a
// customer-list audience. Token = a System User token of the store's Business
// Manager with ads_read (reports) and ads_management (changes, audiences).
import crypto from 'node:crypto';

export const META_VERSION = process.env.META_GRAPH_VERSION || 'v26.0';
const BASE = `https://graph.facebook.com/${META_VERSION}`;
// Meta keeps budgets in the currency's minor unit; these have none.
const NO_MINOR = new Set(['CLP', 'COP', 'CRC', 'HUF', 'ISK', 'IDR', 'JPY', 'KRW', 'PYG', 'TWD', 'VND']);
// Website purchases, pixel first; omni_purchase also counts app / offline.
const PURCHASE_TYPES = ['offsite_conversion.fb_pixel_purchase', 'omni_purchase'];
const CART_TYPES = ['offsite_conversion.fb_pixel_add_to_cart', 'omni_add_to_cart'];

export const minorUnits = (currency) => (NO_MINOR.has(String(currency || '').toUpperCase()) ? 1 : 100);
const n = (v) => (v == null || v === '' ? 0 : Number(v) || 0);
const r2 = (v) => Math.round(v * 100) / 100;
const actionOf = (list, types) => { for (const t of types) { const hit = (list || []).find((a) => a.action_type === t); if (hit) return n(hit.value); } return 0; };
const act = (id) => `act_${String(id).replace(/^act_/, '')}`;

export async function graph(token, path, { method = 'GET', params = {}, timeoutMs = 20000, fetchImpl = fetch } = {}) {
  const url = new URL(`${BASE}/${path.replace(/^\//, '')}`);
  const body = new URLSearchParams();
  const target = method === 'GET' ? url.searchParams : body;
  for (const [k, v] of Object.entries(params)) if (v !== undefined) target.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  target.set('access_token', token);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method, signal: ctrl.signal, ...(method === 'GET' ? {} : { body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.error) {
      const e = json.error || {};
      const err = new Error(`Meta: ${e.message || res.status}${e.error_subcode === 1870090 ? ' (accept the Custom Audience terms in Ads Manager first)' : ''}`);
      err.code = e.code; err.subcode = e.error_subcode;
      throw err;
    }
    return json;
  } finally { clearTimeout(timer); }
}

// Follows paging.next up to `max` rows.
async function all(token, path, params, max = 500, opts = {}) {
  const rows = [];
  let page = await graph(token, path, { params: { limit: 100, ...params }, ...opts });
  for (;;) {
    rows.push(...(page.data || []));
    const next = page.paging?.next;
    if (!next || rows.length >= max) break;
    const after = page.paging?.cursors?.after;
    if (!after) break;
    page = await graph(token, path, { params: { limit: 100, ...params, after }, ...opts });
  }
  return rows.slice(0, max);
}

export async function accountInfo(conn, opts) {
  const a = await graph(conn.secret, act(conn.config.ad_account_id), { params: { fields: 'name,currency,timezone_name,account_status,amount_spent' }, ...opts });
  return { id: a.id, name: a.name, currency: a.currency, timezone: a.timezone_name, status: a.account_status };
}

const day = (d) => d.toISOString().slice(0, 10);

// Campaign (or ad set) results for the last `days` days, with status and budget.
export async function metaInsights(conn, { days = 7, level = 'campaign', limit = 25, now = new Date() } = {}, opts = {}) {
  const lvl = level === 'adset' ? 'adset' : 'campaign';
  const until = new Date(now); const since = new Date(now.getTime() - (Math.max(1, Math.min(90, days)) - 1) * 86400000);
  const account = conn.account?.currency ? conn.account : await accountInfo(conn, opts);
  const unit = minorUnits(account.currency);
  const [insights, objects] = await Promise.all([
    all(conn.secret, `${act(conn.config.ad_account_id)}/insights`, {
      level: lvl, time_range: { since: day(since), until: day(until) },
      fields: `${lvl}_id,${lvl}_name,${lvl === 'adset' ? 'campaign_name,' : ''}spend,impressions,clicks,ctr,cpc,cpm,actions,action_values`,
    }, 500, opts),
    all(conn.secret, `${act(conn.config.ad_account_id)}/${lvl === 'adset' ? 'adsets' : 'campaigns'}`, {
      fields: 'id,name,status,effective_status,daily_budget,lifetime_budget,objective', effective_status: ['ACTIVE', 'PAUSED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED', 'IN_PROCESS', 'WITH_ISSUES'],
    }, 500, opts),
  ]);
  const byId = new Map(objects.map((o) => [o.id, o]));
  const rows = insights.map((i) => {
    const id = i[`${lvl}_id`]; const o = byId.get(id) || {};
    const spend = n(i.spend); const purchases = actionOf(i.actions, PURCHASE_TYPES); const revenue = actionOf(i.action_values, PURCHASE_TYPES);
    return {
      id, name: i[`${lvl}_name`] || o.name, ...(lvl === 'adset' ? { campaign: i.campaign_name } : {}),
      status: o.effective_status || o.status || null, objective: o.objective || null,
      daily_budget: o.daily_budget ? r2(n(o.daily_budget) / unit) : null, lifetime_budget: o.lifetime_budget ? r2(n(o.lifetime_budget) / unit) : null,
      spend: r2(spend), impressions: n(i.impressions), clicks: n(i.clicks), ctr_pct: r2(n(i.ctr)), cpc: r2(n(i.cpc)),
      adds_to_cart: actionOf(i.actions, CART_TYPES), purchases, purchase_value: r2(revenue),
      roas: spend ? r2(revenue / spend) : null, cost_per_purchase: purchases ? r2(spend / purchases) : null,
    };
  }).sort((a, b) => b.spend - a.spend);
  // Active objects that spent nothing in the window still matter (budget set, no delivery).
  const idle = objects.filter((o) => !rows.some((r) => r.id === o.id) && (o.effective_status || o.status) === 'ACTIVE')
    .map((o) => ({ id: o.id, name: o.name, status: o.effective_status, daily_budget: o.daily_budget ? r2(n(o.daily_budget) / unit) : null, spend: 0 }));
  const total = rows.reduce((t, r) => ({ spend: t.spend + r.spend, purchases: t.purchases + r.purchases, value: t.value + r.purchase_value, clicks: t.clicks + r.clicks, impressions: t.impressions + r.impressions }), { spend: 0, purchases: 0, value: 0, clicks: 0, impressions: 0 });
  return {
    account: { name: account.name, currency: account.currency, timezone: account.timezone },
    period: { since: day(since), until: day(until), days: Math.round((until - since) / 86400000) + 1 },
    level: lvl,
    totals: { spend: r2(total.spend), impressions: total.impressions, clicks: total.clicks, purchases: total.purchases, purchase_value: r2(total.value), roas: total.spend ? r2(total.value / total.spend) : null, cost_per_purchase: total.purchases ? r2(total.spend / total.purchases) : null },
    rows: rows.slice(0, Math.min(100, limit)),
    active_without_spend: idle.slice(0, 10),
    note: `Purchases and purchase value are what Meta attributes (pixel, Meta's default attribution window: 7-day click / 1-day view), not the store's own count; compare with the store's paid orders before acting. Budgets are in ${account.currency}.`,
  };
}

async function objectBudget(conn, id, opts) {
  return graph(conn.secret, id, { params: { fields: 'id,name,status,effective_status,daily_budget,lifetime_budget' }, ...opts });
}

export async function setStatus(conn, id, status, opts = {}) {
  if (!['ACTIVE', 'PAUSED'].includes(status)) throw new Error('status must be ACTIVE or PAUSED');
  const before = await objectBudget(conn, id, opts);
  await graph(conn.secret, id, { method: 'POST', params: { status }, ...opts });
  return { id, name: before.name, from: before.status, to: status };
}

// Daily budget in major units (₪). Guard: at most ±50% of the current budget in one step.
export async function setDailyBudget(conn, id, amount, opts = {}) {
  const value = Number(amount);
  if (!(value > 0)) throw new Error('daily_budget must be a positive amount');
  const account = conn.account?.currency ? conn.account : await accountInfo(conn, opts);
  const unit = minorUnits(account.currency);
  const before = await objectBudget(conn, id, opts);
  if (!before.daily_budget) throw new Error(`${before.name || id} has no daily budget at this level (lifetime budget or budget set on the campaign / ad sets)`);
  const current = n(before.daily_budget) / unit;
  if (value > current * 1.5 || value < current * 0.5) throw new Error(`Change too large: current ${current} ${account.currency}, allowed ${r2(current * 0.5)}–${r2(current * 1.5)} in one step`);
  await graph(conn.secret, id, { method: 'POST', params: { daily_budget: Math.round(value * unit) }, ...opts });
  return { id, name: before.name, from: r2(current), to: r2(value), currency: account.currency };
}

// ── Customer-list audiences ───────────────────────────────────────────────────
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const normEmail = (e) => { const v = String(e || '').trim().toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null; };
// Israeli numbers by default: 05x… → 9725x…; digits only, country code, no leading zeros.
export function normPhone(p, country = '972') {
  let d = String(p || '').replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0')) d = country + d.slice(1);
  else if (d.length <= 9) d = country + d;
  return d.length >= 10 && d.length <= 15 ? d : null;
}
export function hashedRows(contacts) {
  const seen = new Set(); const rows = [];
  for (const c of contacts) {
    const em = normEmail(c.email); const ph = normPhone(c.phone);
    if (!em && !ph) continue;
    const row = [em ? sha(em) : '', ph ? sha(ph) : ''];
    const k = row.join('|'); if (seen.has(k)) continue; seen.add(k); rows.push(row);
  }
  return rows;
}

export async function createCustomerAudience(conn, { name, description, contacts }, opts = {}) {
  const rows = hashedRows(contacts);
  if (rows.length < 20) throw new Error(`Only ${rows.length} contacts with e-mail or phone; Meta needs more to match (100+ recommended)`);
  const created = await graph(conn.secret, `${act(conn.config.ad_account_id)}/customaudiences`, {
    method: 'POST', params: { name: name.slice(0, 200), subtype: 'CUSTOM', description: (description || '').slice(0, 500), customer_file_source: 'USER_PROVIDED_ONLY' }, ...opts,
  });
  const session = Math.floor(Math.random() * 2 ** 48);
  let received = 0; let invalid = 0;
  for (let i = 0, seq = 1; i < rows.length; i += 10000, seq++) {
    const batch = rows.slice(i, i + 10000);
    const res = await graph(conn.secret, `${created.id}/users`, {
      method: 'POST', ...opts,
      params: { payload: { schema: ['EMAIL', 'PHONE'], data: batch }, session: { session_id: session, batch_seq: seq, last_batch_flag: i + 10000 >= rows.length, estimated_num_total: rows.length } },
    });
    received += n(res.num_received); invalid += n(res.num_invalid_entries);
  }
  return { audience_id: created.id, name, uploaded: rows.length, received, invalid, note: 'Meta matches the list within up to 24 hours; the audience size appears in Ads Manager.' };
}
