// One card per agent for the home screen: two or three figures and one insight
// sentence, computed by rules from the same data the agents read (fast, free,
// and the same every time). The agent behind the card goes deeper on request.

const nf = new Intl.NumberFormat('he-IL');
const num = (n) => (n == null ? '–' : nf.format(Math.round(n)));
const money = (n) => (n == null ? '–' : `₪${nf.format(Math.round(n))}`);
const cut = (s, n = 42) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const share = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : 0);
const REASON = { non_literal: 'שאלה חופשית', no_results: 'חיפוש בלי תוצאות', search: 'מתוך החיפוש', out_of_stock: 'מוצר שאזל', advice: 'בקשת ייעוץ', unclear: 'חיפוש לא ברור' };

const card = (id, tone, insight, metrics) => ({ id, tone, insight, metrics: metrics.filter((m) => m.value != null && m.value !== '–') });

function journeyCard(j, k) {
  if (!j?.shoppers) return card('journey', 'neutral', 'אין מספיק אירועים כדי לבנות מסע.', []);
  const f = Object.fromEntries(j.funnel.map((s) => [s.step, s.shoppers]));
  const cart = f['הוספה לעגלה'] || 0; const checkout = f['קופה'] || 0; const order = f['הזמנה'] || 0;
  const toCheckout = share(checkout, cart); const toOrder = share(order, checkout);
  const b = j.buyers || {};
  const insight = toCheckout && toCheckout < toOrder
    ? `אחרי ההוספה לעגלה, הנפילה הגדולה היא בדרך לקופה: רק ${toCheckout}% ממי שהוסיף מוצר הגיע לקופה. מי שמגיע לקופה כבר קונה ב-${toOrder}% מהמקרים.`
    : `אחרי ההוספה לעגלה, הנפילה הגדולה היא בקופה: ${toOrder}% ממי שהגיע לקופה סיים הזמנה.`;
  const time = b.median_hours_to_order < 1 ? `${Math.round(b.median_hours_to_order * 60)} דק׳` : `${b.median_hours_to_order} שעות`;
  return card('journey', toCheckout < 40 || toOrder < 40 ? 'warn' : 'good', insight, [
    { label: 'מבקרים ביום', value: k.avg_daily_visitors_range ? `⁦${num(k.avg_daily_visitors_range.low)}–${num(k.avg_daily_visitors_range.high)}⁩` : num(k.avg_daily_visitors) },
    { label: 'קנו', value: `${share(b.count, j.shoppers)}%` },
    { label: 'זמן עד הזמנה', value: time },
  ]);
}

function cartCard(c) {
  if (!c?.cart_sessions) return card('cart', 'neutral', 'לא נרשמו הוספות לעגלה בתקופה.', []);
  const worst = (c.top_abandoned || []).filter((p) => p.adds >= 10).sort((a, b) => b.abandoned_adds / b.adds - a.abandoned_adds / a.adds || b.adds - a.adds)[0];
  const insight = worst && worst.abandoned_adds / worst.adds >= 0.8
    ? `"${cut(worst.product_name || worst.product_id)}" נוסף לעגלה ${num(worst.adds)} פעמים ${worst.adds === worst.abandoned_adds ? 'ולא נקנה אף פעם' : `ונקנה רק ${num(worst.adds - worst.abandoned_adds)}`}. כדאי לבדוק מחיר, משלוח ומלאי.`
    : `${c.reached_checkout_pct}% מהעגלות מגיעות לקופה ו-${c.ordered_pct}% מסתיימות בהזמנה.`;
  const g = c.ghost_carts;
  const ghostNote = g && g.pct_of_cart_sessions >= 20 ? ` (${g.pct_of_cart_sessions}% מהעגלות היו בוטים והוצאו מהחישוב.)` : '';
  return card('cart', c.ordered_pct < 20 ? 'warn' : 'good', insight + ghostNote, [
    { label: 'נשאר בעגלות', value: c.abandoned_value == null ? null : money(c.abandoned_value) },
    { label: 'הגיעו לקופה', value: `${c.reached_checkout_pct}%` },
    { label: 'הזמינו', value: `${c.ordered_pct}%` },
  ]);
}

function searchCard(s, k) {
  if (!s?.searches) return card('search', 'neutral', 'לא היו חיפושים בתקופה.', []);
  const top = (s.top_zero_result_queries || [])[0];
  const prev = k.zero_result_rate_pct?.previous;
  const rising = prev != null && s.zero_result_rate_pct > prev + 1;
  const insight = top
    ? `"${cut(top.query, 30)}" חופש ${num(top.searches)} פעמים בלי אף תוצאה.${rising ? ` חיפושים בלי תוצאות עלו ל-${s.zero_result_rate_pct}% (היה ${prev}%).` : ''}`
    : `כל החיפושים החזירו תוצאות. ${s.searchers_who_clicked_pct}% מהמחפשים לחצו על מוצר.`;
  return card('search', s.zero_result_rate_pct > 5 || rising ? 'warn' : 'good', insight, [
    { label: 'חיפושים', value: num(s.searches) },
    { label: 'בלי תוצאות', value: `${s.zero_result_rate_pct}%` },
    { label: 'מחפשים שהזמינו', value: `${s.searchers_who_ordered_pct}%` },
  ]);
}

function conciergeCard(c) {
  if (!c?.available) return card('concierge', 'neutral', 'אין צ\'אטבוט בחנות הזו.', []);
  const reason = (c.open_reasons || [])[0];
  const insight = c.shoppers_who_replied_pct < 25
    ? `רק ${c.shoppers_who_replied_pct}% מהקונים עונים לצ'אט אחרי שהוא נפתח.${reason ? ` רוב הפתיחות: ${REASON[reason.reason] || reason.reason}.` : ''}`
    : `${c.shoppers_who_replied_pct}% מהקונים משוחחים עם הצ'אט, ו-${c.shoppers_who_added_to_cart_pct}% מהם מוסיפים לעגלה.`;
  return card('concierge', c.shoppers_who_replied_pct < 25 ? 'warn' : 'good', insight, [
    { label: 'שיחות', value: num(c.conversations) },
    { label: 'ענו לצ\'אט', value: `${c.shoppers_who_replied_pct}%` },
    { label: 'הכנסה ממשוחחים', value: money(c.revenue_from_chat_shoppers) },
  ]);
}

function metaCard(m, orders) {
  const t = m.totals || {};
  const burner = (m.rows || []).filter((r) => r.spend >= 300 && !r.purchases)[0];
  const best = (m.rows || []).filter((r) => r.spend >= 300 && r.roas != null).sort((a, b) => b.roas - a.roas)[0];
  const seen = orders?.revenue ? Math.round((100 * (t.purchase_value || 0)) / orders.revenue) : null;
  const insight = burner
    ? `"${cut(burner.name)}" הוציא ${money(burner.spend)} בלי אף רכישה ש-Meta מייחסת.`
    : best ? `"${cut(best.name)}" מחזיר ${best.roas} על כל שקל (לפי Meta), מתוך הוצאה של ${money(t.spend)}.`
      : `הוצאה של ${money(t.spend)} במטא, ${num(t.purchases)} רכישות לפי Meta.`;
  return card('campaigns', burner ? 'warn' : t.roas >= 2 ? 'good' : 'warn', insight + (seen != null && seen > 0 ? ` Meta מייחסת לעצמה ${seen}% מההכנסה של החנות בתקופה.` : ''), [
    { label: 'הוצאה במטא', value: money(t.spend) },
    { label: 'ROAS לפי Meta', value: t.roas == null ? null : String(t.roas) },
    { label: 'עלות לרכישה', value: t.cost_per_purchase == null ? null : money(t.cost_per_purchase) },
  ]);
}

function messagingCard(msg) {
  if (!msg) return card('messaging', 'neutral', 'אין נתוני דיוור.', []);
  if (!msg.connected) return card('messaging', 'neutral', 'Flashy עוד לא מחובר. אחרי החיבור הסוכן יראה קמפיינים, אוטומציות והכנסה מדיוור, ויוכל להציע שליחה לפרסונה.', [
    { label: 'מזוהים עם מייל', value: num(msg.identified_shoppers?.with_email) },
    { label: 'מזוהים עם טלפון', value: num(msg.identified_shoppers?.with_phone) },
  ]);
  const e = msg.email || {}; const sm = msg.sms || {};
  const flows = msg.automations?.flows || [];
  const topFlow = flows[0];
  const revenue = (e.revenue || 0) + (sm.revenue || 0);
  const insight = topFlow && topFlow.revenue > 0
    ? `האוטומציה "${cut(topFlow.name, 30)}" הכניסה ${money(topFlow.revenue)} לפי Flashy. קמפיינים: ${money(revenue)}.`
    : `${num(e.campaigns || 0)} קמפייני מייל ו-${num(sm.campaigns || 0)} SMS הכניסו ${money(revenue)} לפי Flashy.`;
  return card('messaging', e.unsubscribe_rate_pct > 1 ? 'warn' : 'good', insight, [
    { label: 'פתיחה במייל', value: e.open_rate_pct == null ? null : `${e.open_rate_pct}%` },
    { label: 'קליקים ב-SMS', value: sm.click_rate_pct == null ? null : `${sm.click_rate_pct}%` },
    { label: 'הכנסה מדיוור', value: money(revenue) },
  ]);
}

function campaignsCard(c, meta, orders) {
  if (meta?.connected && meta.totals) return metaCard(meta, orders);
  if (!c?.paid_orders) return card('campaigns', 'neutral', 'אין הזמנות בתקופה.', []);
  const g = c.google_ads_signal || {};
  const top = (c.by_channel || [])[0];
  const insight = c.source_coverage_pct < 50
    ? `רק ${c.source_coverage_pct}% מההזמנות מגיעות עם מקור, אז אי אפשר עדיין לשפוט קמפיינים. צריך לשלוח את מקור ההזמנה מהחנות.`
    : `${top.key} מוביל עם ${money(top.revenue)} מ-${num(top.orders)} הזמנות.`;
  return card('campaigns', c.source_coverage_pct < 50 ? 'bad' : 'good', insight, [
    { label: 'עם מקור ידוע', value: `${c.source_coverage_pct}%` },
    { label: 'הזמנות מ-Google Ads', value: g.shoppers ? num(g.their_paid_orders) : null },
    { label: 'הזמנות', value: num(c.paid_orders) },
  ]);
}

function merchCard(cats, catalog) {
  const list = cats?.categories || [];
  const sold = (c) => c.units_sold + (c.units_in_plans || 0);
  const cold = list.filter((c) => c.clicks >= 40 && c.category !== 'מוצר לא מזוהה').sort((a, b) => sold(a) / a.clicks - sold(b) / b.clicks)[0];
  const best = list.filter((c) => c.category !== 'מוצר לא מזוהה')[0];
  const total = list.reduce((s, c) => s + (c.revenue || 0), 0);
  const insight = cold && sold(cold) / cold.clicks < 0.02
    ? `"${cut(cold.category, 30)}" קיבלה ${num(cold.clicks)} קליקים ${sold(cold) ? sold(cold) === 1 ? 'ונמכרה בה יחידה אחת בלבד' : `ונמכרו בה רק ${num(sold(cold))} יחידות` : 'ולא נמכרה בה אף יחידה'}.`
    : best ? `"${cut(best.category, 30)}" מביאה ${share(best.revenue, total)}% מההכנסה.` : 'אין מספיק אירועי מוצרים.';
  return card('merch', cold && sold(cold) / cold.clicks < 0.02 ? 'warn' : 'good', insight, [
    { label: 'במלאי', value: catalog ? `${catalog.in_stock_pct}%` : null },
    { label: 'מוצרים', value: num(catalog?.products) },
    { label: 'לא בחיפוש החכם', value: catalog?.missing_embedding ? num(catalog.missing_embedding) : null },
  ]);
}

function profilesCard(p, cs) {
  if (!p?.avatars?.length) return card('profiles', 'neutral', 'אין מספיק הזמנות כדי לבנות קהלים.', []);
  const [top] = p.avatars;
  const slow = [...p.avatars].filter((a) => a.orders >= 20).sort((a, b) => b.over_week_pct - a.over_week_pct)[0];
  const insight = `הקהל הגדול: "${cut(top.name, 28)}", ${top.share_pct}% מההזמנות ו-${top.revenue_share_pct}% מההכנסה.`
    + (slow && slow.name !== top.name && slow.over_week_pct >= 10 ? ` המתלבטים: "${cut(slow.name, 24)}", ${slow.over_week_pct}% קונים אחרי יותר משבוע.` : '');
  return card('profiles', 'good', insight, [
    { label: 'אווטארים', value: num(p.avatars.length) },
    { label: 'קונים (90 יום)', value: num(p.buyers) },
    cs && (cs.new.orders + cs.returning.orders) > 0
      ? { label: 'הזמנות מלקוחות חוזרים', value: `${cs.returning_share_of_known_pct}%` }
      : { label: 'קונים חוזרים', value: `${p.repeat_buyers_pct}%` },
  ]);
}

function dataCard(h) {
  if (!h) return card('data', 'neutral', 'אין בדיקות.', []);
  const worst = h.checks.find((c) => c.status === 'bad') || h.checks.find((c) => c.status === 'warn');
  const insight = worst ? `החולשה העיקרית: ${worst.title} (${worst.value}). מספרים שתלויים בה הם הערכה.` : 'כל הבדיקות תקינות. אפשר לסמוך על המספרים.';
  const open = h.checks.filter((c) => c.status === 'bad' || c.status === 'warn').length;
  return card('data', h.score >= 85 ? 'good' : h.score >= 60 ? 'warn' : 'bad', insight, [
    { label: 'ציון', value: `${h.score}/100` },
    { label: 'דורשות טיפול', value: num(open) },
  ]);
}

export function agentCards({ snapshot, journey, campaigns, categories, profiles, meta, messaging }) {
  const L = snapshot?.layers || {}; const k = snapshot?.kpis || {};
  return [
    journeyCard(journey, k), profilesCard(profiles, k.customers), cartCard(L.cart), searchCard(L.search, k), conciergeCard(L.concierge),
    campaignsCard(campaigns, meta, L.orders), messagingCard(messaging), merchCard(categories, L.catalog), dataCard(snapshot?.data_health),
  ];
}
