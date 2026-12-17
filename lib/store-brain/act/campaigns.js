// Newsletters and SMS through Semantix messaging (dashboard-server messaging/
// campaigns.mjs). The brain calls its admin API; consent, suppression, quiet hours
// and the send rate are enforced there, not here. A store is reachable only when it
// is in the server's MESSAGING_STORES (otherwise the API answers 404).
const BASE = () => process.env.MESSAGING_API_URL || process.env.SEARCH_SERVICE_URL || 'https://api.semantix-ai.com';

export function messagingConfigured() { return !!process.env.SEMANTIX_ADMIN_TOKEN; }

async function call(dbName, path, { method = 'GET', body, request = fetch } = {}) {
  if (!process.env.SEMANTIX_ADMIN_TOKEN) throw new Error('Semantix messaging is not connected to the brain (SEMANTIX_ADMIN_TOKEN is not set on the dashboard).');
  const url = new URL(`/m/admin/${encodeURIComponent(dbName)}/campaigns${path}`, BASE());
  const res = await request(url, {
    method, headers: { 'X-Semantix-Admin': process.env.SEMANTIX_ADMIN_TOKEN, 'Content-Type': 'application/json', accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000),
  });
  const json = await res.json().catch(() => ({}));
  if (res.status === 404 && !json.error) throw new Error('This store is not on Semantix messaging (not in MESSAGING_STORES).');
  if (!res.ok) throw new Error(json.error || json.message || `Messaging API ${res.status}`);
  return json;
}

const pick = (c) => c && ({ id: String(c._id), name: c.name, channel: c.channel, status: c.status, subject: c.subject || null, send_at: c.send_at || null, audience: c.audience?.label || c.audience?.type || null });

export async function listCampaigns(dbName, opts) {
  const { campaigns = [] } = await call(dbName, '', opts);
  return campaigns.slice(0, 30).map(pick);
}

export function campaignFields(p, audience) {
  const fields = { name: p.name, channel: p.channel, utm_campaign: p.utm_campaign || undefined, audience };
  if (p.channel === 'email') Object.assign(fields, { subject: p.subject, preheader: p.preheader || undefined, blocks: p.blocks });
  else Object.assign(fields, { sms_text: p.text, sms_url: p.url || undefined });
  return fields;
}

export function checkDraft(p) {
  if (!['email', 'sms'].includes(p.channel)) throw new Error('channel must be email or sms');
  if (p.channel === 'email') {
    if (!p.subject) throw new Error('An e-mail needs a subject');
    if (!Array.isArray(p.blocks) || !p.blocks.length) throw new Error('An e-mail needs blocks: [{type:"heading"|"text", text} | {type:"products", ids:[product id]} | {type:"button", text, url} | {type:"image", src}]');
  } else if (!p.text || !p.text.includes('{link}')) throw new Error('An SMS needs text with {link} where the link goes');
}

export async function createDraft(dbName, p, audience, opts) {
  checkDraft(p);
  const { campaign, unmatched } = await call(dbName, '', { ...opts, method: 'POST', body: campaignFields(p, audience) });
  const preview = await call(dbName, `/${campaign._id}/preview`, opts).catch(() => null);
  return { campaign: pick(campaign), unmatched: unmatched?.length || 0, would_reach: preview?.counts || null, missing: preview?.missing || [] };
}

export async function sendCampaignTest(dbName, id, to, opts) {
  if (!to) throw new Error('No test recipient for this store. Set one under "עצמאות הסוכנים" → נמען בדיקה.');
  return call(dbName, `/${encodeURIComponent(id)}/test`, { ...opts, method: 'POST', body: { to } });
}

export async function scheduleCampaign(dbName, id, sendAt, opts) {
  const { campaign } = await call(dbName, `/${encodeURIComponent(id)}`, opts);
  if (campaign?.status !== 'draft') throw new Error(`Campaign is ${campaign?.status}, only a draft can be scheduled`);
  const out = await call(dbName, `/${encodeURIComponent(id)}/schedule`, { ...opts, method: 'POST', body: sendAt ? { send_at: sendAt } : {} });
  return { campaign: pick(out.campaign), live: out.live, missing: out.missing || [] };
}

export async function stopCampaign(dbName, id, opts) {
  const { campaign } = await call(dbName, `/${encodeURIComponent(id)}`, opts);
  if (campaign?.status === 'scheduled') return { campaign: pick((await call(dbName, `/${id}/unschedule`, { ...opts, method: 'POST' })).campaign) };
  if (campaign?.status === 'sending') return { campaign: pick((await call(dbName, `/${id}/cancel`, { ...opts, method: 'POST' })).campaign) };
  throw new Error(`Campaign is ${campaign?.status}; nothing to stop`);
}
