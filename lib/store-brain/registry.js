// The one list of store tools, shared by the MCP endpoint, the dashboard agent and
// the store-brain screen. Scoped to one store database. Read tools never change
// anything; write tools (act, propose_action, undo_action) go through actions.js,
// where the store's autonomy policy decides whether a change runs or waits.
import {
  storeSnapshot, trafficLayer, searchLayer, conciergeLayer, cartLayer, ordersLayer,
  categoriesLayer, catalogLayer, sessionJourney, dataHealthLayer, windowFor, TIME_FIELD,
} from './layers.js';
import { journeyLayer, campaignsLayer, profilesLayer } from './desks-data.js';
import { pagesLayer } from './pages.js';
import { buyerJourneysLayer } from './buyer-journeys.js';
import { customersLayer } from './customers.js';
import { openConnection } from './connections.js';
import { metaInsights } from './connectors/meta.js';
import { messagingReport } from './connectors/flashy.js';
import { act, proposeAction, listActions, undoAction, reviewChanges } from './actions.js';
import { ACTION_KINDS, AREAS, SITE_CONFIG_PATHS, PLATFORM } from './action-kinds.js';
import { infraStatus } from './act/render.js';
import { cdnStatus } from './act/cdn.js';
import { pluginStatus } from './plugins.js';
import { catalogIssues, CATALOG_FIELDS } from './act/catalog.js';
import { getPolicy } from './autonomy.js';
import { listSearchRules } from './act/search.js';
import { readSiteConfig } from './act/site-config.js';
import { listCampaigns, messagingConfigured } from './act/campaigns.js';
import { cached } from './cache.js';

const days = { type: 'number', description: 'Look-back window in days (1-365). Default 30 (7 for store_snapshot).' };
const limit = { type: 'number', description: 'Max rows per list (default 15).' };

async function conciergeConversations(db, { days: d = 7, limit: n = 20, reason, query } = {}) {
  const { from } = windowFor(d);
  const match = { [TIME_FIELD.concierge_conversations]: { $gte: from } };
  if (reason) match.reason = reason;
  if (query) match.query = { $regex: String(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  const rows = await db.collection('concierge_conversations').find(match, {
    sort: { created_at: -1 }, limit: Math.min(50, Number(n) || 20),
    projection: { conversation_id: 1, session_id: 1, query: 1, reason: 1, turns: 1, created_at: 1, estimated_cost_usd: 1,
      'transcript.message': 1, 'transcript.reply': 1, 'transcript.products.name': 1, 'transcript.products.product_id': 1 },
  }).toArray().catch(() => []);
  return {
    conversations: rows.map((c) => ({
      conversation_id: c.conversation_id, session_id: c.session_id, at: c.created_at, opener: c.query, reason: c.reason || 'search', turns: c.turns,
      cost_usd: c.estimated_cost_usd,
      exchange: (c.transcript || []).slice(0, 6).map((t) => ({ shopper: (t.message || '').slice(0, 300) || null, concierge: (t.reply || '').slice(0, 500), products: (t.products || []).map((p) => p?.name).filter(Boolean).slice(0, 5) })),
    })),
    note: 'Use shopper_journey with a session_id to see what the shopper did before and after.',
  };
}

async function productLookup(db, { query, limit: n = 10 } = {}) {
  if (!query) throw new Error('query is required');
  const q = String(query).trim();
  const num = Number(q);
  // Every word must appear, in any form around it ("Forerunner 970" finds "Forerunner® 970").
  const words = q.split(/\s+/).filter(Boolean).slice(0, 6).map((w) => ({ name: { $regex: w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }));
  const or = [{ $and: words }, { sku: q }];
  if (Number.isFinite(num)) or.push({ id: num });
  const rows = await db.collection('products').find({ $or: or }, {
    limit: Math.min(30, Number(n) || 10),
    projection: { id: 1, name: 1, sku: 1, price: 1, regular_price: 1, sale_price: 1, onSale: 1, stockStatus: 1, stock_status: 1, url: 1, category: 1, categories: 1, softCategory: 1, hidden: 1 },
  }).toArray();
  return rows.map((p) => ({
    id: p.id, name: p.name, sku: p.sku, price: p.price, regular_price: p.regular_price, on_sale: !!p.onSale,
    stock: p.stockStatus || p.stock_status, url: p.url, hidden: !!p.hidden,
    store_categories: (p.categories || []).map((c) => (typeof c === 'string' ? c : c?.name)).filter(Boolean),
    semantix_categories: p.category, tags: (p.softCategory || []).slice(0, 12),
  }));
}

const NOT_CONNECTED = {
  meta: 'Meta Ads is not connected for this store. In the brain: חיבורים → Meta Ads (ad account id + System User token with ads_read, ads_management).',
  flashy: 'Flashy is not connected for this store. In the brain: חיבורים → Flashy (API key from Flashy → Settings → API).',
};

async function metaAds(db, { days = 7, level = 'campaign', limit = 25 } = {}, ctx = {}) {
  const conn = await openConnection(ctx.usersDb, ctx.dbName, 'meta');
  if (!conn) return { connected: false, note: NOT_CONNECTED.meta };
  return { connected: true, ...(await cached(`${ctx.dbName}:meta:${days}:${level}:${limit}`, () => metaInsights(conn, { days, level, limit }))) };
}

async function messaging(db, { days = 30 } = {}, ctx = {}) {
  const conn = await openConnection(ctx.usersDb, ctx.dbName, 'flashy');
  const [report, reach] = await Promise.all([
    conn ? cached(`${ctx.dbName}:flashy:${days}`, () => messagingReport(conn, { days })) : null,
    Promise.all([
      db.collection('session_identities').countDocuments({ email: { $nin: [null, ''] } }).catch(() => 0),
      db.collection('session_identities').countDocuments({ phone: { $nin: [null, ''] } }).catch(() => 0),
    ]),
  ]);
  return {
    connected: !!conn, ...(conn ? report : { note: NOT_CONNECTED.flashy }),
    identified_shoppers: { with_email: reach[0], with_phone: reach[1], note: 'Signed-in or ordering shoppers the brain can match to a persona. Marketing consent is held by Flashy, not here.' },
  };
}

export const STORE_TOOLS = {
  store_snapshot: {
    fn: storeSnapshot,
    description: 'Start here. Every layer of the site at once (traffic, search, concierge chatbot, cart, orders, catalog) for the period, with change against the previous period of the same length.',
    properties: { days },
  },
  traffic: {
    fn: trafficLayer,
    description: 'Visitors per day (distinct sessions on any tracked event), where paid orders came from (source / utm), and page views by page type when the store sends them.',
    properties: { days },
  },
  search: {
    fn: searchLayer,
    description: 'Site search: volume, searchers, zero-result rate, speed, AI share, how many searchers clicked / added to cart / ordered, top queries and top zero-result queries.',
    properties: { days, limit },
  },
  concierge: {
    fn: conciergeLayer,
    description: 'The AI concierge (chatbot): conversations, reply rate, turns, model cost, why it opened, top openers, cart and orders by shoppers who used it.',
    properties: { days, limit },
  },
  concierge_conversations: {
    fn: conciergeConversations,
    description: 'Read real concierge conversations (opener, replies, products shown). Filter by open reason (no_results, out_of_stock, non_literal, search) or opener text.',
    properties: { days, limit, reason: { type: 'string' }, query: { type: 'string', description: 'Text the opener contains.' } },
  },
  cart: {
    fn: cartLayer,
    description: 'Add-to-cart: events, cart sessions, share reaching checkout and ordering, abandoned carts and their value, most added and most abandoned products.',
    properties: { days, limit },
  },
  orders: {
    fn: ordersLayer,
    description: 'Paid orders: count, revenue, average order, per day, top products by revenue, and how many came from shoppers who searched or used the concierge.',
    properties: { days, limit },
  },
  categories: {
    fn: categoriesLayer,
    description: 'Category performance: clicks, adds to cart, units sold and revenue per store category, with click-to-cart rate.',
    properties: { days, limit },
  },
  journey: {
    fn: journeyLayer,
    description: 'Customer journey: how many shoppers reached each step (product click, cart, checkout, order), where they enter, time to order, share who searched or used the chatbot before buying, and the most common paths of buyers and of cart abandoners.',
    properties: { days },
  },
  buyer_journeys: {
    fn: buyerJourneysLayer,
    description: 'What buyers did before they paid, from page views joined to verified paid orders: typical visits, pages, minutes and models compared; share who compared models, came back, or bought a different model than the first one they opened; which model they saw first against the one they bought; which models are weighed against each other; and real anonymous buyer stories (visit by visit) with their persona, channel and product. coverage_pct says how many orders have a visible journey.',
    properties: { days, limit },
  },
  pages: {
    fn: pagesLayer,
    description: 'Pages and popular page journeys from the browsing beacon: page views, visitors and visits; per page (product, category, content page, home, search, cart, checkout) views, unique visitors, average active seconds, scroll depth, entries, exits and exit rate; page types; landing and exit pages; the most common journeys between pages inside a visit (first 5 steps, with share that reached checkout and ordered); journeys that ended in an order; and the most common page-to-page moves. tracked false = the store sends no page views.',
    properties: { days, limit },
  },
  campaigns: {
    fn: campaignsLayer,
    description: 'Campaigns and traffic sources of paid orders: by channel (source / medium), campaign, landing page and device, with how many orders carry a source at all, plus the Google Ads click signal (gclid).',
    properties: { days, limit },
  },
  profiles: {
    fn: profilesLayer,
    description: 'Buyer profiles and personas: buyers, repeat buyers, identified customers, and avatars = buyer personas (store categories merged into named audiences, each with who they are and one marketing action, kept a week), each with share of orders and revenue, median order, how fast they decide (same day / over a week), share who searched or used the chatbot, repeat rate, top products, and where known channels, devices and cities. Default 90 days.',
    properties: { days, limit },
    internal: ['generate', 'refresh'],
  },
  customers: {
    fn: customersLayer,
    description: 'New vs returning customers. Every paid order is marked: returning = bought before in any channel (an earlier online order with the same e-mail or phone, or, where the store loaded its CRM, an earlier purchase there, branches included), new = identified with no earlier purchase, unknown = no contact details. Per group: orders, revenue and shares, average and median order, share who searched or used the chatbot, channels, top categories and products; for returning also how they were recognised, median days since the previous purchase, and the share whose first online order this was; plus a daily split. Use it whenever a number should be read separately for new and returning customers.',
    properties: { days, limit },
  },
  data_health: {
    fn: dataHealthLayer,
    description: 'How far the numbers can be trusted: orders linked to journeys, order coverage against the store, one-shopper-one-id range, order source, page views, product matching, duplicates, freshness. Score 0-100 with a fix for each failing check.',
    properties: { days },
  },
  catalog: {
    fn: catalogLayer,
    description: 'Catalog health: products, in stock, on sale, missing AI embedding, without category.',
    properties: {},
  },
  product_lookup: {
    fn: productLookup,
    description: 'Find products by name, SKU or id: price, sale, stock, visibility, store categories and tags.',
    properties: { query: { type: 'string' }, limit },
    required: ['query'],
  },
  meta_ads: {
    fn: metaAds,
    description: 'Meta (Facebook / Instagram) ads, live from the store\'s ad account: spend, impressions, clicks, CTR, CPC, adds to cart, purchases and purchase value as Meta attributes them, ROAS and cost per purchase, per campaign or ad set, with status and daily budget (ids needed for actions). Compare with the store\'s own paid orders before judging.',
    properties: { days: { type: 'number', description: 'Look-back window in days (1-90). Default 7.' }, level: { type: 'string', enum: ['campaign', 'adset'] }, limit },
    context: true,
  },
  messaging: {
    fn: messaging,
    description: 'E-mail and SMS from the store\'s Flashy account: campaigns sent, delivered, opens, clicks, purchases and revenue Flashy attributes, unsubscribes, top campaigns, automation flows (abandoned cart, welcome…) of the last 31 days, and how many identified shoppers the brain can reach.',
    properties: { days },
    context: true,
  },
  actions: {
    fn: async (db, args, ctx) => {
      if (args.platform && ctx?.usersDb && ctx.platformOk) return listActions(ctx.usersDb, args);
      return listActions(db, args);
    },
    description: 'Changes the agents made or proposed and what happened to them: done (live), pending (waiting for approval), undone, failed, rejected; mode auto = an agent did it alone. platform true = the shared ones (Render deploys, Cloudflare workers), with result.watch for deploys. Check before acting so you do not repeat or fight a change.',
    properties: { status: { type: 'string', enum: ['pending', 'done', 'partial', 'failed', 'rejected', 'undone'] }, mode: { type: 'string', enum: ['auto', 'approve'] }, platform: { type: 'boolean' }, limit },
    context: true,
  },
  infra_status: {
    fn: () => infraStatus(),
    platform: true,
    description: 'Render services (dashboard-server = the search API of every store, and the store services): the live deploy and commit, a deploy in progress or failed, how many commits on the branch wait to be deployed, health. Plus the Render jobs you may run.',
    properties: {},
  },
  plugin_status: {
    fn: (db, args, ctx) => pluginStatus(ctx.usersDb, { store: args.target_store || undefined }),
    platform: true,
    description: 'Our WordPress plugins per store on the remote update channel: the version the store is set to (target), the one it runs, when it last checked in, how the last update ended, uploaded versions and which is waiting. Release one with act plugin_release.',
    properties: { target_store: { type: 'string', description: 'store dbName; omit for all' } },
    context: true,
  },
  cdn_status: {
    fn: () => cdnStatus(),
    platform: true,
    description: 'Cloudflare workers of the Semantix CDN: the live version and the recent versions you can roll back to.',
    properties: {},
  },
  catalog_issues: {
    fn: (db, args) => catalogIssues(db, args),
    description: `Catalog problems you can fix with act catalog_field: in-stock products without category, hidden but in stock, without image or price. Fields: ${Object.keys(CATALOG_FIELDS).join(', ')}.`,
    properties: { limit },
  },
  autonomy: {
    fn: async (db, args, ctx) => {
      const policy = await getPolicy(ctx.usersDb, args.platform && ctx.platformOk ? PLATFORM : ctx.dbName);
      return { ...policy, test_email: policy.test_email ? 'set' : null, test_phone: policy.test_phone ? 'set' : null, areas: Object.fromEntries(Object.entries(policy.areas).map(([k, v]) => [k, { mode: v, title: AREAS[k].title, kinds: Object.entries(ACTION_KINDS).filter(([, s]) => s.area === k).map(([n]) => n) }])) };
    },
    description: 'What you may do alone in this store: per area auto (act runs it now), approve (it waits for the user) or off (do not act; say what you would do), the daily cap, and whether the store paused the agents. platform true = the policy for Render and Cloudflare (shared by all stores).',
    properties: { platform: { type: 'boolean' } },
    context: true,
  },
  act: {
    fn: (db, args, ctx) => act(db, ctx, args),
    write: true,
    description: `Change something you are responsible for. The store's autonomy decides: in an auto area it is done now and live (search within 15 s, CDN on the next page load); in an approve area it waits for the user; off is refused. Act only on a clear finding from the numbers, one change per call, smallest change that fixes it; check actions first. Kinds: ${Object.entries(ACTION_KINDS).map(([k, v]) => `${k} = ${v.title} [${v.area}] (needs ${v.needs.join(', ')})`).join('; ')}.
search_*: queries = exact searches as shoppers type them (lowercase); product_ids = ids from product_lookup (store id, SKU or _id); search_hide without queries hides from every search; search_category takes Semantix categories; keep_days (default 30, max 90) then it switches off. You cannot change a search the merchant arranged by hand.
tracking_rule / storefront_setting: path + value in the CDN siteConfig, only paths ${JSON.stringify(SITE_CONFIG_PATHS)}; read site_config first. rollout_split: percent of visitors on Semantix search, raise at most 25 points at a time.
campaign_draft: channel email (subject + blocks: [{type:"heading"|"text",text} | {type:"products",title?,ids:[product id]} | {type:"button",text,url} | {type:"image",src}]) or sms (text with {link}, url); optional persona = audience. campaign_test sends the draft to the store's test recipient only. campaign_schedule sends to customers (send_at ISO or now).
meta_*: object_id from meta_ads, daily_budget at most ±50%. flashy_flow: persona + event_name of a Flashy flow.
catalog_field: product_ids (≤30) + field (${Object.keys(CATALOG_FIELDS).join(', ')}) + value (true/false for hidden, texts for the rest) + mode add|set (lists; default set). cdn_purge: clears the store's config cache (no fields).
render_*: service = a name from infra_status (render_job: a job name). render_deploy deploys commit or the latest of the branch, only when infra_status shows waiting commits and no deploy in progress; it is watched and rolled back by itself if health fails. render_rollback: deploy_id or the previous one. cdn_rollback: worker + version_id or the previous version. plugin_release: target_store + plugin + version from plugin_status (only uploaded versions; one store at a time, wait for healthy before the next store). These touch every store: act on them only with a clear reason (failed health, errors, commits waiting).
Always give reason (the numbers) and expected (what should change).`,
    properties: {
      kind: { type: 'string', enum: Object.keys(ACTION_KINDS) }, reason: { type: 'string' }, expected: { type: 'string' },
      approval: { type: 'boolean', description: 'true = wait for the user even where you may act alone (use when unsure).' },
      queries: { type: 'array', items: { type: 'string' } }, product_ids: { type: 'array', items: { type: 'string' } }, categories: { type: 'array', items: { type: 'string' } }, keep_days: { type: 'number' }, limit: { type: 'number' },
      path: { type: 'string' }, value: { description: 'New value: text, number, true/false, null or list of texts.' }, percent: { type: 'number' },
      name: { type: 'string' }, channel: { type: 'string', enum: ['sms', 'email'] }, subject: { type: 'string' }, preheader: { type: 'string' }, text: { type: 'string' }, url: { type: 'string' },
      blocks: { type: 'array', items: { type: 'object', properties: { type: { type: 'string' }, text: { type: 'string' }, title: { type: 'string' }, url: { type: 'string' }, src: { type: 'string' }, ids: { type: 'array', items: { type: 'string' } } } } },
      utm_campaign: { type: 'string' }, campaign_id: { type: 'string' }, send_at: { type: 'string' },
      object_id: { type: 'string' }, object_name: { type: 'string' }, daily_budget: { type: 'number' },
      persona: { type: 'string' }, audience_name: { type: 'string' }, event_name: { type: 'string' }, offer: { type: 'string' }, coupon: { type: 'string' },
      field: { type: 'string', enum: Object.keys(CATALOG_FIELDS) }, mode: { type: 'string', enum: ['add', 'set'] },
      service: { type: 'string' }, commit: { type: 'string' }, deploy_id: { type: 'string' }, worker: { type: 'string' }, version_id: { type: 'string' },
      target_store: { type: 'string' }, plugin: { type: 'string' }, version: { type: 'string' },
    },
    required: ['kind', 'reason'],
    context: true,
  },
  propose_action: {
    fn: (db, args, ctx) => proposeAction(db, ctx, args),
    write: true,
    description: 'Same as act, but always waits for the user to approve, whatever the autonomy. Takes the same fields as act.',
    properties: {
      kind: { type: 'string', enum: Object.keys(ACTION_KINDS) }, reason: { type: 'string' }, expected: { type: 'string' },
      queries: { type: 'array', items: { type: 'string' } }, product_ids: { type: 'array', items: { type: 'string' } }, categories: { type: 'array', items: { type: 'string' } },
      path: { type: 'string' }, value: {}, percent: { type: 'number' }, campaign_id: { type: 'string' }, send_at: { type: 'string' },
      object_id: { type: 'string' }, object_name: { type: 'string' }, daily_budget: { type: 'number' },
      persona: { type: 'string' }, audience_name: { type: 'string' }, event_name: { type: 'string' }, offer: { type: 'string' }, coupon: { type: 'string' },
      channel: { type: 'string', enum: ['sms', 'email'] }, subject: { type: 'string' }, text: { type: 'string' },
      field: { type: 'string' }, mode: { type: 'string' }, service: { type: 'string' }, commit: { type: 'string' }, deploy_id: { type: 'string' }, worker: { type: 'string' }, version_id: { type: 'string' },
      target_store: { type: 'string' }, plugin: { type: 'string' }, version: { type: 'string' },
    },
    required: ['kind', 'reason'],
    context: true,
  },
  undo_action: {
    fn: (db, { id, why }, ctx) => { if (!id) throw new Error('id is required'); return undoAction(db, ctx.usersDb, ctx.dbName, id, { by: ctx.by || 'agent', why: `agent: ${why || 'no reason given'}` }); },
    write: true,
    description: 'Undo a done change (search rule, CDN setting, catalog fix, scheduled newsletter, Meta pause/resume, Render deploy or rollback, worker rollback) by its action id, with why. Use when review_changes or new numbers show it did harm.',
    properties: { id: { type: 'string' }, why: { type: 'string' } },
    required: ['id', 'why'],
    context: true,
  },
  review_changes: {
    fn: (db, args, ctx) => reviewChanges(db, ctx.usersDb, ctx.dbName, { autoUndo: false }),
    description: 'How the search changes made at least 3 days ago did: searches, click % and add-to-cart % on those searches in the 14 days before against the time since, with a verdict (better, same, worse, too_little_traffic). Undo the worse ones with undo_action.',
    properties: {},
    context: true,
  },
  search_rules: {
    fn: (db, args, ctx) => listSearchRules(db, ctx.dbName),
    description: 'Rules shaping search results right now: the merchant\'s hand arrangements (yours to leave alone), the optimizer\'s, and the agents\' (pins, hidden, demoted, categories, expiry).',
    properties: {},
    context: true,
  },
  site_config: {
    fn: (db, args, ctx) => readSiteConfig(db, ctx.dbName),
    description: 'The store\'s Semantix CDN config as the agents may change it: collection (click and cart tracking), storefront texts, and the Semantix/native split. on_cdn false = the store is not on the CDN loader.',
    properties: {},
    context: true,
  },
  newsletters: {
    fn: async (db, args, ctx) => (messagingConfigured() ? { connected: true, campaigns: await listCampaigns(ctx.dbName).catch((e) => { throw new Error(e.message); }) } : { connected: false, note: 'Semantix messaging is not connected to the brain (SEMANTIX_ADMIN_TOKEN).' }),
    description: 'Semantix newsletters and SMS of this store (drafts, scheduled, sent) with ids for campaign_test and campaign_schedule.',
    properties: {},
    context: true,
  },
  shopper_journey: {
    fn: sessionJourney,
    description: 'One shopper\'s full path by session id: searches, clicks, cart, concierge exchanges, checkout and order. No personal details.',
    properties: { session_id: { type: 'string' } },
    required: ['session_id'],
  },
};

export const TOOL_LIST = Object.entries(STORE_TOOLS).map(([name, t]) => ({
  name,
  description: t.description,
  write: !!t.write,
  // Shared infra (Render, Cloudflare, every store's plugins): admin and patrol only.
  platform: !!t.platform,
  inputSchema: { type: 'object', properties: t.properties, ...(t.required ? { required: t.required } : {}) },
}));

// Defence in depth: whatever a tool returns, personal fields never leave.
const PERSONAL = /^(email|e_mail|phone|mobile|first_name|last_name|full_name|customer|billing|shipping|address|ip|ip_address|user_agent|searchEngine|password|token)$/i;
export function scrub(value, depth = 0) {
  if (depth > 12 || value == null) return value;
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1));
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if (value._bsontype === 'ObjectId' || value._bsontype === 'ObjectID') return String(value);
    const out = {};
    for (const [k, v] of Object.entries(value)) if (!PERSONAL.test(k)) out[k] = scrub(v, depth + 1);
    return out;
  }
  if (typeof value === 'string') return value.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]');
  return value;
}

// ctx = { usersDb, dbName, by }: needed by tools that use the store's connections.
export async function runStoreTool(db, name, args = {}, ctx = {}) {
  const tool = STORE_TOOLS[name];
  if (!tool) throw new Error(`Unknown tool: ${name}`);
  if (tool.platform && !ctx.platformOk) throw new Error(`${name} is for the Semantix admin only`);
  const clean = {};
  // `internal` args are for our own routes only; the agent sees `properties`.
  for (const key of [...Object.keys(tool.properties), ...(tool.internal || [])]) if (args?.[key] !== undefined) clean[key] = args[key];
  return scrub(await tool.fn(db, clean, { dbName: db.databaseName, ...ctx }));
}
