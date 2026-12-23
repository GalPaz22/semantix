// Garmin product names → the model a shopper means ("Forerunner 970"), the watch series, and the NeuroBrave plan level.
// Names are free text with sizes, colours and marketing words, so 340 products collapse to a few dozen models.
const flat = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[®™]/g, ' ').replace(/\s+/g, ' ').trim();

const up = (s) => String(s || '').toUpperCase();
const MODELS = [
  [/forerunner\s*(\d{2,4})/i, (m) => `Forerunner ${m[1]}`],
  [/f[e]nix\s*(\d)\s*([xs])?\b\s*(pro)?/i, (m) => `fēnix ${m[1]}${up(m[2])}${m[3] ? ' Pro' : ''}`],
  [/f[e]nix\s*e\b/i, () => 'fēnix E'],
  [/venu\s*(x1|sq\s*2?|\d\s?s?)\b/i, (m) => `Venu ${up(m[1]).replace(/\s+/g, '')}`],
  [/vivoactive\s*(\d)/i, (m) => `vívoactive ${m[1]}`],
  [/instinct\s*(crossover|e\b|\d\s?[xs]?\b)/i, (m) => `Instinct ${/cross/i.test(m[1]) ? 'Crossover' : up(m[1]).replace(/\s+/g, '')}`],
  [/tactix\s*(\d)/i, (m) => `tactix ${m[1]}`],
  [/lily\s*(\d)?/i, (m) => `Lily${m[1] ? ` ${m[1]}` : ''}`],
  [/enduro\s*(\d)?/i, (m) => `Enduro${m[1] ? ` ${m[1]}` : ''}`],
  [/epix\s*(pro)?/i, (m) => `epix${m[1] ? ' Pro' : ''}`],
  [/descent\s*([a-z]+\d*\w*)/i, (m) => `Descent ${m[1]}`],
  [/quatix\s*(\d)/i, (m) => `quatix ${m[1]}`],
  [/edge\s*(\d{3,4}|mtb|explore)/i, (m) => `Edge ${/^\d/.test(m[1]) ? m[1] : up(m[1])}`],
  [/approach\s*([a-z]\d+)/i, (m) => `Approach ${up(m[1])}`],
  [/\bhrm\W*(\d{3}|pro|dual|fit)/i, (m) => `HRM ${/^\d/.test(m[1]) ? m[1] : m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()}`],
  [/cirqa/i, () => 'Cirqa'],
  [/\bmarq\b/i, () => 'MARQ'],
];
// An accessory that names the watches it fits is not that watch.
const ACCESSORY = /^(רצוע|מטען|כבל|מגן|כיסוי|שירות)|quick\s?(fit|release)|watch bands?/i;

export const isPlan = (name) => /n[eo]+u?ro\s?brave|תוכנית טיפולים|מפגש וסדנה/i.test(flat(name));

export function modelOf(name) {
  const s = flat(name);
  if (!s) return null;
  if (ACCESSORY.test(s) && !/hrm/i.test(s)) return null;
  for (const [re, label] of MODELS) { const m = s.match(re); if (m) return label(m); }
  return null;
}

// A short name for screens: the model, or the product's own name without its marketing tail.
export function productLabel(name) {
  const m = modelOf(name);
  if (m) return m;
  const s = String(name || '').replace(/\s+/g, ' ').trim();
  if (isPlan(s) && /ללא סנסור/.test(s)) { const n = (s.match(/(\d+)\s+טיפולים/) || [])[1]; return `חבילה ללא סנסור${n ? ` (${n} טיפולים)` : ''}`; }
  return s.length > 46 ? `${s.slice(0, 45)}…` : s;
}

const SERIES = [[/tactix/i, 'tactix'], [/instinct/i, 'Instinct'], [/enduro/i, 'fēnix'], [/fenix|epix/i, 'fēnix'], [/forerunner/i, 'Forerunner'], [/venu/i, 'Venu'], [/vivoactive/i, 'vívoactive'], [/lily/i, 'Lily']];
export function seriesOf(name) { const s = flat(name); const hit = SERIES.find(([re]) => re.test(s)); return hit ? hit[1] : null; }

// The plan a NeuroBrave bundle carries, as the store names it: basic, basic + clinic, advanced…
export function planOf(name) {
  const s = flat(name);
  if (!isPlan(s)) return null;
  if (/ללא סנסור/.test(s)) return 'חבילה ללא סנסור';
  const level = (s.match(/תוכנית טיפולים\s+(בסיסית|מתקדמת|מורחבת|מלאה)/) || [])[1];
  if (!level) return 'תוכנית';
  return `${level}${/קליניקה/.test(s) ? ' + קליניקה' : ''}${/סדנה/.test(s) ? ' + סדנה' : ''}`;
}

const SERIES_CATEGORY = { Forerunner: 'GARMIN Forerunner', 'fēnix': 'GARMIN Fenix', Instinct: 'GARMIN Instinct', Venu: 'GARMIN Venu', 'vívoactive': 'GARMIN Vivoactive', Lily: 'GARMIN Lily', tactix: 'GARMIN Tactix' };
export const watchCategory = (name) => SERIES_CATEGORY[seriesOf(name)] || null;
// The buyer group of an order's main product. NeuroBrave plans are two thirds of Garmin's orders and one store
// category, which hides who the buyers are: split them by the watch that comes with the plan.
export function orderGroup(dbName, name, category) {
  if (dbName !== 'garmin') return category;
  // "Vibey" is a collection of regular watches, not a kind of buyer.
  if (!isPlan(name)) return category === 'Vibey' ? SERIES_CATEGORY[seriesOf(name)] || category : category;
  if (/ללא סנסור/.test(name)) return 'NeuroBrave ללא סנסור';
  const series = seriesOf(name);
  return series ? `NeuroBrave עם ${series}` : 'NeuroBrave אחר';
}

// A shopper who came back from the card company's page is not a channel.
export const isPaymentReturn = (source) => /pelecard/i.test(String(source || ''));
const TYPE = { typein: 'ישיר', organic: 'חיפוש אורגני אחר', referral: 'הפניה', utm: 'קמפיין', admin: 'מנהל', mobile_app: 'אפליקציה' };
export function channelLabel(utm, medium, type) {
  const s = String(utm || '').toLowerCase(); const m = String(medium || '').toLowerCase();
  if (isPaymentReturn(s)) return null;
  if (!s) return type ? TYPE[type] || type : null;
  if (s === '(direct)') return 'ישיר';
  if (s.includes('chatgpt')) return 'ChatGPT';
  if (/^(ig|instagram|fb|facebook|meta)\b|instagram_|facebook_/.test(s)) return /cpc|paid|\|/.test(m) || /_/.test(s) ? 'מטא ממומן' : 'פייסבוק ואינסטגרם';
  if (s.includes('google') || s === 'adwords') return /cpc|pmax|ppc|paid|rmk/.test(m) ? 'גוגל ממומן' : s.includes('android.gm') ? 'Gmail' : s === 'google' && m && m !== 'organic' ? 'גוגל ממומן' : 'גוגל אורגני';
  if (s.includes('bing')) return 'Bing';
  return utm;
}
