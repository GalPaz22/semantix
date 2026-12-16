// The one list of store tools, shared by the MCP endpoint, the dashboard agent and
// the store-brain screen. Every tool is read-only and scoped to one store database.
import {
  storeSnapshot, trafficLayer, searchLayer, conciergeLayer, cartLayer, ordersLayer,
  categoriesLayer, catalogLayer, sessionJourney, dataHealthLayer, windowFor, TIME_FIELD,
} from './layers.js';
import { journeyLayer, campaignsLayer, profilesLayer } from './desks-data.js';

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

export async function runStoreTool(db, name, args = {}) {
  const tool = STORE_TOOLS[name];
  if (!tool) throw new Error(`Unknown tool: ${name}`);
  const clean = {};
  // `internal` args are for our own routes only; the agent sees `properties`.
  for (const key of [...Object.keys(tool.properties), ...(tool.internal || [])]) if (args?.[key] !== undefined) clean[key] = args[key];
  return scrub(await tool.fn(db, clean));
}
