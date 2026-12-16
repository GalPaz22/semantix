// Flashy (the store's own e-mail + SMS platform) for one store. The brain reads
// campaign / SMS / automation reports, and an approved action sends a CustomEvent
// per contact so a flow the store built in Flashy sends the message. Flashy keeps
// consent, unsubscribe, templates and the sender; the brain decides who and when.
// Docs: https://flashy.app/docs (base https://api.flashy.app, header x-api-key).

const BASE = 'https://api.flashy.app';

export async function flashy(key, path, { method = 'GET', query = {}, body, timeoutMs = 15000, fetchImpl = fetch } = {}) {
  const url = new URL(`${BASE}/${path.replace(/^\//, '')}`);
  for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method, signal: ctrl.signal,
      headers: { 'x-api-key': key, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.success === false) throw new Error(`Flashy: ${json.message || json.error || json.errors?.[0] || res.status}`);
    return json.data ?? null;
  } finally { clearTimeout(timer); }
}

// Report values arrive formatted ("$1,234.00", "12.5%", "1,024").
export const parseNum = (v) => {
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return v;
  const x = Number(String(v).replace(/[^\d.-]/g, ''));
  return Number.isFinite(x) ? x : 0;
};
const unix = (d) => Math.floor(d.getTime() / 1000);
const r1 = (v) => Math.round(v * 10) / 10;
const rate = (a, b) => (b ? r1((100 * a) / b) : null);
const asList = (data) => (Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : data && typeof data === 'object' ? Object.values(data).filter((x) => x && typeof x === 'object') : []);

export async function account(conn, opts) {
  const a = await flashy(conn.secret, 'account', opts);
  return { id: a?.id ?? a?.account_id ?? null, name: a?.name || a?.company || a?.title || null };
}

export async function lists(conn, opts) {
  return asList(await flashy(conn.secret, 'lists', opts)).map((l) => ({ id: l.id, title: l.title }));
}

function sumCampaigns(rows, kind) {
  const c = rows.map((r) => ({
    name: r.campaign_name || r.name || r.subject_line || null,
    subject: kind === 'email' ? r.subject_line || null : undefined,
    sent_at: r.sent_date || r.date || null,
    recipients: parseNum(r.total_recipients), delivered: parseNum(r.total_delivered),
    opens: kind === 'email' ? parseNum(r.unique_opens ?? r.total_opens) : undefined,
    clicks: parseNum(r.unique_clicks ?? r.total_clicks), purchases: parseNum(r.purchases), revenue: parseNum(r.revenue_generated),
    unsubscribed: parseNum(r.unsubscribed),
  }));
  const t = c.reduce((s, x) => ({ recipients: s.recipients + x.recipients, delivered: s.delivered + x.delivered, opens: s.opens + (x.opens || 0), clicks: s.clicks + x.clicks, purchases: s.purchases + x.purchases, revenue: s.revenue + x.revenue, unsubscribed: s.unsubscribed + x.unsubscribed }), { recipients: 0, delivered: 0, opens: 0, clicks: 0, purchases: 0, revenue: 0, unsubscribed: 0 });
  return {
    campaigns: c.length,
    ...t,
    ...(kind === 'email' ? { open_rate_pct: rate(t.opens, t.delivered) } : {}),
    click_rate_pct: rate(t.clicks, t.delivered), unsubscribe_rate_pct: rate(t.unsubscribed, t.delivered),
    revenue_per_message: t.delivered ? Math.round((100 * t.revenue) / t.delivered) / 100 : null,
    top: [...c].sort((a, b) => b.revenue - a.revenue || b.clicks - a.clicks).slice(0, 8),
  };
}

// E-mail campaigns, SMS campaigns and automations for the last `days` days.
export async function messagingReport(conn, { days = 30, now = new Date() } = {}, opts = {}) {
  const to = now; const from = new Date(now.getTime() - Math.max(1, Math.min(365, days)) * 86400000);
  const autoFrom = new Date(Math.max(from.getTime(), now.getTime() - 31 * 86400000));
  const q = { from: unix(from), to: unix(to) };
  const [email, sms, auto] = await Promise.all([
    flashy(conn.secret, 'reports/emails', { query: q, ...opts }).then(asList).catch((e) => ({ error: e.message })),
    flashy(conn.secret, 'reports/sms', { query: q, ...opts }).then(asList).catch((e) => ({ error: e.message })),
    flashy(conn.secret, 'reports/automations', { query: { from: unix(autoFrom), to: unix(to) }, ...opts }).then(asList).catch((e) => ({ error: e.message })),
  ]);
  const automations = Array.isArray(auto) ? (() => {
    const byName = new Map();
    for (const r of auto) {
      const k = r.automation_name || r.name || r.flow_name || String(r.automation_id ?? r.id ?? '?');
      const s = byName.get(k) || { name: k, sent: 0, clicks: 0, purchases: 0, revenue: 0 };
      s.sent += parseNum(r.total_delivered ?? r.total_recipients ?? r.sent); s.clicks += parseNum(r.unique_clicks ?? r.total_clicks ?? r.clicks);
      s.purchases += parseNum(r.purchases); s.revenue += parseNum(r.revenue_generated ?? r.revenue);
      byName.set(k, s);
    }
    return { period_days: Math.round((to - autoFrom) / 86400000), flows: [...byName.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 12) };
  })() : auto;
  return {
    period: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), days },
    email: Array.isArray(email) ? sumCampaigns(email, 'email') : email,
    sms: Array.isArray(sms) ? sumCampaigns(sms, 'sms') : sms,
    automations,
    note: 'Purchases and revenue are what Flashy attributes to its messages (its own click window), not proven causation. Automations cover at most the last 31 days.',
  };
}

// One CustomEvent per contact (by e-mail). Flashy flows listening to event_name send
// the message under the store's consent rules. Stops at the time budget; returns
// how far it got so the action can continue from there.
export async function sendEvents(conn, { eventName, context = {}, emails, startAt = 0, budgetMs = 40000, concurrency = 8 }, opts = {}) {
  const started = Date.now();
  let i = startAt; let sent = 0; const failed = [];
  // At least one batch per call, so a continue always makes progress.
  while (i < emails.length && (i === startAt || Date.now() - started < budgetMs)) {
    const batch = emails.slice(i, i + concurrency);
    const res = await Promise.allSettled(batch.map((email) => flashy(conn.secret, 'event', { method: 'POST', body: { event: 'CustomEvent', body: { email, event_name: eventName, context } }, ...opts })));
    res.forEach((r) => { if (r.status === 'fulfilled') sent++; else failed.push(r.reason?.message || 'failed'); });
    i += batch.length;
  }
  return { sent, failed: failed.length, failure_sample: failed.slice(0, 3), next: i, done: i >= emails.length };
}

// A test message goes only to the test recipients saved on the connection.
export async function sendTest(conn, { channel, text, subject, html }, opts = {}) {
  const c = conn.config || {};
  if (channel === 'sms') {
    if (!c.test_phone || !c.sms_from) throw new Error('Set test_phone and sms_from on the Flashy connection first');
    await flashy(conn.secret, 'messages/sms', { method: 'POST', body: { message: { from: c.sms_from, to: String(c.test_phone).replace(/\D/g, '').replace(/^0/, '972'), message: String(text || '').slice(0, 670), transactional: false } }, ...opts });
    return { channel, to: `…${String(c.test_phone).slice(-3)}` };
  }
  if (channel === 'email') {
    if (!c.test_email || !c.email_from) throw new Error('Set test_email and email_from on the Flashy connection first');
    await flashy(conn.secret, 'messages/email', { method: 'POST', body: { message: { subject: String(subject || 'בדיקה').slice(0, 200), from: { name: c.email_from_name || c.email_from, email: c.email_from }, to: { name: 'בדיקה', email: c.test_email }, html: String(html || text || '').slice(0, 100000) } }, ...opts });
    return { channel, to: c.test_email.replace(/^(.).*@/, '$1…@') };
  }
  throw new Error('channel must be sms or email');
}
