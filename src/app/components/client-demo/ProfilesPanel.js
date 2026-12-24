'use client'
import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronLeft, Mail, Phone, Search, ShoppingBag, MessageSquare, MousePointerClick, ShoppingCart, PackageCheck, Clock, Timer, Route, CreditCard, FileText } from 'lucide-react';
import { useOptimizer, useOptimizerResource, ResourceState } from './OptimizerContext';
import { Card, CardHeader, fmt } from './ui';
import { emphasized } from './ConciergeTranscript';

// The store's customers tied to their search sessions: who they are (from an order or a signed-in account) and
// what they did. Details only exist from the plugin version that sends them; older sessions stay anonymous.
const dateTime = (value) => value ? new Date(value).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
const shekel = (n) => `₪${fmt(Math.round(n))}`;
const SOURCE = { order: 'הזמנה', account: 'חשבון רשום' };
// The sold-out products a customer searched for: back on sale, or still waited for.
const STOCK_FILTERS = [
  { id: 'back', label: 'מוצר שחיפשו חזר למלאי', icon: PackageCheck,
    on: 'border-emerald-600 bg-emerald-600 text-white', off: 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:border-emerald-300' },
  { id: 'waiting', label: 'מחכים למלאי', icon: Clock,
    on: 'border-amber-600 bg-amber-600 text-white', off: 'border-amber-200 bg-amber-50 text-amber-800 hover:border-amber-300' },
];

// Browsing (plugin 1.4.6, visitors who accepted analytics cookies): time, products, pages and the clicks that matter.
const duration = (ms) => {
  const s = Math.round((ms || 0) / 1000);
  if (s < 60) return `${s} שנ׳`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} דק׳` : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} שע׳`;
};
const PAGE_TYPE = { home: 'דף הבית', product: 'מוצר', category: 'קטגוריה', search: 'חיפוש', cart: 'סל', checkout: 'קופה', thankyou: 'תודה', account: 'החשבון', page: 'עמוד', other: 'עמוד' };
const CLICK = { add_to_cart: 'הוספה לסל', stock_check: 'בדיקת מלאי בסניף', contact: 'יצירת קשר', variation: 'בחירת צבע/מידה', compare: 'השוואה', wishlist: 'מועדפים', filter: 'סינון', info: 'מפרט/מידע', gallery: 'תמונות', product: 'מעבר למוצר', nav: 'תפריט', sort: 'מיון', outbound: 'קישור חיצוני', coupon: 'קופון' };
const CLICK_ORDER = ['add_to_cart', 'stock_check', 'contact', 'variation', 'compare', 'wishlist', 'info', 'filter', 'gallery', 'product', 'nav', 'sort', 'outbound', 'coupon'];
const DEVICE = { mobile: 'נייד', tablet: 'טאבלט', desktop: 'מחשב' };
const SOURCE_NAME = (s) => (s === 'direct' ? 'כניסה ישירה' : s);

const TASTE_TITLE = { sport: 'ספורט', series: 'סדרות', type: 'מוצרים', feature: 'תכונות', colour: 'צבעים', material: 'חומרים', size: 'מידות', audience: 'למי' };
// The row's one line: the strongest sport, series and colour.
const tasteLine = (taste) => ['sport', 'series', 'colour'].map((d) => taste?.find((t) => t.dim === d)?.values[0]?.value).filter(Boolean);

function Taste({ taste }) {
  return <div className="mb-4 rounded-lg bg-slate-50 p-3">
    <h5 className="mb-2 text-[11px] font-semibold text-slate-500">מה מעניין אותם</h5>
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">{taste.map((t) => <div key={t.dim} className="grid grid-cols-[3.5rem_minmax(0,1fr)] items-start gap-2">
      <dt className="pt-0.5 text-xs text-slate-400">{TASTE_TITLE[t.dim] || t.dim}</dt>
      <dd className="flex flex-wrap gap-1.5">{t.values.map((v) => <span key={v.value} title={`משקל ${v.weight}`}
        className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs ${v.share >= 0.999 ? 'border-slate-900 font-semibold text-slate-900' : 'border-slate-200 text-slate-600'}`}>
        {v.value}<span className="inline-block h-1 w-8 overflow-hidden rounded bg-slate-200"><span className="block h-full rounded bg-slate-700" style={{ width: `${Math.max(8, Math.round(v.share * 100))}%` }} /></span>
      </span>)}</dd>
    </div>)}</dl>
  </div>;
}

function Browsing({ b }) {
  const clicks = CLICK_ORDER.filter((k) => b.clicks[k]);
  return <section className="rounded-lg border border-slate-200 p-3 md:col-span-3">
    <h4 className="mb-2 text-xs font-semibold text-slate-500">גלישה באתר</h4>
    {b.taste?.length > 0 && <Taste taste={b.taste} />}
    <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-slate-700">
      <span><b className="tabular-nums">{duration(b.activeMs)}</b> זמן פעיל</span>
      <span><b className="tabular-nums">{fmt(b.visits)}</b> {b.visits === 1 ? 'ביקור' : 'ביקורים'}</span>
      <span><b className="tabular-nums">{fmt(b.pages)}</b> עמודים</span>
      {b.priceRange && <span>מחירים שנצפו <b className="tabular-nums">{shekel(b.priceRange.min)}–{shekel(b.priceRange.max)}</b> (ממוצע {shekel(b.priceRange.avg)})</span>}
      {b.device && <span className="text-slate-500">{DEVICE[b.device] || b.device}</span>}
    </div>
    <div className="grid gap-4 md:grid-cols-3">
      <div>
        <h5 className="mb-1.5 text-[11px] font-semibold text-slate-400">המוצרים שהכי עניינו</h5>
        {b.products.length ? <ul className="space-y-1">{b.products.map((p) => <li key={p.id} className="flex justify-between gap-2 text-[13px]">
          <span className="truncate text-slate-800">{p.name}</span>
          <span className="shrink-0 text-xs tabular-nums text-slate-500">{p.views > 1 ? `${fmt(p.views)} צפיות · ` : ''}{duration(p.ms)}</span>
        </li>)}</ul> : <p className="text-xs text-slate-400">לא נצפו מוצרים</p>}
        {b.categories.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{b.categories.map((c) => <span key={c.slug} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">{c.name}</span>)}</div>}
      </div>
      <div>
        <h5 className="mb-1.5 text-[11px] font-semibold text-slate-400">פעולות</h5>
        {clicks.length ? <div className="flex flex-wrap gap-1.5">{clicks.map((k) => <span key={k} className={`rounded-full border px-2 py-0.5 text-xs ${['add_to_cart', 'stock_check', 'contact'].includes(k) ? 'border-slate-900 font-semibold text-slate-900' : 'border-slate-200 text-slate-600'}`}>{CLICK[k] || k} <span className="tabular-nums">{fmt(b.clicks[k])}</span></span>)}</div> : <p className="text-xs text-slate-400">אין פעולות</p>}
        {b.keyClicks.length > 0 && <ul className="mt-2 space-y-0.5 text-xs text-slate-500">{b.keyClicks.slice(0, 6).map((c, i) => <li key={i}>{CLICK[c.kind] || c.kind}: {c.label}</li>)}</ul>}
      </div>
      <div>
        <h5 className="mb-1.5 text-[11px] font-semibold text-slate-400">מאיפה הגיעו</h5>
        {b.visitsLog.length ? <ul className="space-y-1 text-xs text-slate-600">{b.visitsLog.map((v, i) => <li key={i}>
          <span className="font-medium text-slate-800">{SOURCE_NAME(v.source)}</span>{v.campaign && <> · {v.campaign}</>}{v.device && <> · {DEVICE[v.device] || v.device}</>}
          <div className="text-slate-400">{dateTime(v.at)}</div>
        </li>)}</ul> : <p className="text-xs text-slate-400">—</p>}
      </div>
    </div>
    {b.trail.length > 0 && <details className="mt-3">
      <summary className="cursor-pointer text-xs font-semibold text-slate-500">עמודים אחרונים ({fmt(b.trail.length)})</summary>
      <ol className="mt-2 space-y-1">{b.trail.map((t, i) => <li key={i} className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] gap-2 text-xs">
        <span className="text-slate-400">{PAGE_TYPE[t.type] || t.type}</span>
        <span className="truncate text-slate-700" title={t.path}>{t.name || t.path}</span>
        <span className="tabular-nums text-slate-400">{duration(t.ms)}{t.scroll ? ` · ${t.scroll}%` : ''} · {dateTime(t.at)}</span>
      </li>)}</ol>
    </details>}
  </section>;
}

// Imported from the store's mailing tool (Flashy): segment, purchases in branches and online, favourites, consent.
const SEGMENT = {
  champions: ['אלופים', 'bg-emerald-50 text-emerald-700'], loyal_customers: ['נאמנים', 'bg-emerald-50 text-emerald-700'],
  potential_loyalists: ['בדרך לנאמנות', 'bg-sky-50 text-sky-700'], new_customers: ['לקוחות חדשים', 'bg-sky-50 text-sky-700'],
  promising: ['מבטיחים', 'bg-sky-50 text-sky-700'], need_attention: ['דורשים תשומת לב', 'bg-amber-50 text-amber-700'],
  about_to_sleep: ['עומדים להירדם', 'bg-amber-50 text-amber-700'], at_risk: ['בסיכון', 'bg-rose-50 text-rose-700'],
  cant_lose_them: ['אסור לאבד', 'bg-rose-50 text-rose-700'], hibernating: ['רדומים', 'bg-slate-100 text-slate-600'],
};
const CONSENT = { subscribed: ['מאשר', 'text-emerald-700'], unsubscribed: ['הסיר את עצמו', 'text-rose-700'], 'non-subscribed': ['לא אישר', 'text-slate-500'] };
const day = (value) => value ? new Date(value).toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—';

function CrmCard({ crm }) {
  const { dashboard } = useOptimizer();
  const dbName = dashboard?.store?.dbName;
  const seg = SEGMENT[crm.segment];
  const prev = SEGMENT[crm.previousSegment];
  const row = (label, value) => value != null && value !== '' && <div className="flex justify-between gap-3"><dt className="text-slate-500">{label}</dt><dd className="text-left font-medium text-slate-800">{value}</dd></div>;
  const consent = (ch) => { const c = CONSENT[crm.consent?.[ch]]; return c ? <span className={c[1]}>{c[0]}</span> : '—'; };
  const fav = [crm.favorite?.category, crm.favorite?.brand && crm.favorite.brand !== 'ללא יצרן' && crm.favorite.brand !== '-' ? crm.favorite.brand : null].filter(Boolean).join(' · ');
  return <section className="rounded-lg border border-violet-200 bg-violet-50/40 p-3 md:col-span-3">
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <h4 className="text-xs font-semibold text-violet-800">{dbName && dbName !== 'manoVino' ? 'כרטיס לקוח מ-Flashy' : 'כרטיס לקוח'}</h4>
      {seg && <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${seg[1]}`}>{seg[0]}</span>}
      {prev && crm.previousSegment !== crm.segment && <span className="text-[11px] text-slate-500">קודם: {prev[0]}</span>}
      {crm.loyalty && <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[11px] font-medium text-violet-800">חבר מועדון{crm.loyalty.since ? ` מ-${day(crm.loyalty.since)}` : ''}</span>}
    </div>
    <div className="grid gap-x-6 gap-y-1 text-[13px] md:grid-cols-3">
      <dl className="space-y-1">
        {row('קניות', crm.purchases != null ? `${fmt(crm.purchases)}${crm.offline != null ? ` (${fmt(crm.offline)} בסניף · ${fmt(crm.online)} באתר)` : ''}` : null)}
        {row('סך הכול', crm.spent ? shekel(crm.spent) : null)}
        {row('ממוצע להזמנה', crm.aov ? shekel(crm.aov) : null)}
        {row('קנייה ראשונה', crm.firstPurchase && day(crm.firstPurchase))}
        {row('קנייה אחרונה', crm.lastPurchase && day(crm.lastPurchase))}
        {row('קנייה צפויה הבאה', crm.nextPurchase && `${day(crm.nextPurchase)}${crm.cycleDays ? ` (כל ~${fmt(crm.cycleDays)} ימים)` : ''}`)}
      </dl>
      <dl className="space-y-1">
        {row('סניף מועדף', crm.favorite?.branch)}
        {row('אוהב', fav)}
        {row('עיר', crm.city)}
        {row('יום הולדת', crm.birthday && new Date(crm.birthday).toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit' }))}
        {row('עגלה פתוחה', crm.cart && `${fmt(crm.cart.count)} מוצרים${crm.cart.value ? ` · ${shekel(crm.cart.value)}` : ''}`)}
      </dl>
      <dl className="space-y-1">
        <div className="flex justify-between gap-3"><dt className="text-slate-500">דיוור במייל</dt><dd className="font-medium">{consent('email')}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-slate-500">SMS</dt><dd className="font-medium">{consent('sms')}</dd></div>
        {row('מיילים שפתח', crm.emails?.opens ? `${fmt(crm.emails.opens)}${crm.emails.clicks ? ` · ${fmt(crm.emails.clicks)} הקלקות` : ''}` : null)}
        {row('הצטרף', crm.signup?.at && `${day(crm.signup.at)}${crm.signup.list ? ` · ${crm.signup.list}` : crm.signup.popup ? ' · פופאפ באתר' : ''}`)}
      </dl>
    </div>
    {crm.bought?.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-1.5"><span className="text-xs text-slate-500">קנה לאחרונה:</span>{crm.bought.map((b, i) => <span key={i} className="rounded-full border border-violet-200 bg-white px-2 py-0.5 text-xs text-slate-700">{b}</span>)}</div>}
  </section>;
}

function Stat({ icon: Icon, value, label }) {
  return <span className="inline-flex items-center gap-1 text-xs text-slate-500" title={label}><Icon className="h-3.5 w-3.5 text-slate-400" /><span className="tabular-nums text-slate-700">{fmt(value)}</span><span className="hidden xl:inline">{label}</span></span>;
}

function StockProducts({ title, items, box, heading, underline }) {
  return <section className={`rounded-lg border p-3 md:col-span-3 ${box}`}>
    <h4 className={`mb-2 text-xs font-semibold ${heading}`}>{title}</h4>
    <ul className="space-y-2">{items.map((item) => <li key={item.id} className="text-[13px]">
      {item.url ? <a href={item.url} target="_blank" rel="noopener noreferrer" className={`font-semibold text-slate-900 underline underline-offset-2 ${underline}`}>{item.name}</a> : <span className="font-semibold text-slate-900">{item.name}</span>}
      <div className="text-xs text-slate-500">{item.query && <>חיפוש: ״{item.query}״ · </>}{dateTime(item.searchedAt)}{item.restockedAt && <> · חזר למלאי {dateTime(item.restockedAt)}</>}</div>
    </li>)}</ul>
  </section>;
}

function Conversation({ id }) {
  const { request } = useOptimizer();
  const [detail, setDetail] = useState(null), [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    request(`concierge/conversations/${encodeURIComponent(id)}`, { signal: controller.signal }).then(setDetail).catch((e) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [id, request]);
  if (error) return <p className="text-xs text-rose-600">{error}</p>;
  if (!detail) return <p className="text-xs text-slate-400">טוען שיחה…</p>;
  const turns = detail.transcript?.length ? detail.transcript : (detail.legacy || []).map((m) => (m.role === 'user' ? { message: m.text } : { reply: m.text }));
  return <div className="space-y-2 rounded-lg bg-slate-50 p-3">
    {turns.map((t, i) => <div key={i} className="space-y-1 text-[13px] leading-relaxed">
      {(t.message || t.query) && <p><span className="font-semibold text-slate-900">לקוח: </span>{t.message || t.query}</p>}
      {t.reply && <p className="whitespace-pre-wrap break-words text-slate-600"><span className="font-semibold text-indigo-700">קונסיירז׳: </span>{emphasized(t.reply)}</p>}
      {!!t.products?.length && <p className="text-xs text-slate-400">הוצגו: {t.products.map((p) => p.name).filter(Boolean).join(' · ')}</p>}
    </div>)}
    {!turns.length && <p className="text-xs text-slate-400">אין תמליל לשיחה הזו</p>}
  </div>;
}

// The customer's journey (dashboard/profiles/journey): every visit of their sessions as a timeline, concierge or not.
const ORDER_STATUS = { placed: '', paid: 'שולמה', failed: 'התשלום נכשל', cancelled: 'בוטלה', refunded: 'הוחזרה', pending: 'ממתינה לתשלום', 'thank-you': 'הגיעו לעמוד התודה, התשלום לא דווח', unconfirmed: 'לא אושרה' };
const ORDER_TONE = { paid: 'text-emerald-700', failed: 'text-rose-700', cancelled: 'text-rose-700', refunded: 'text-amber-700', pending: 'text-amber-700', 'thank-you': 'text-slate-500', unconfirmed: 'text-slate-500' };
const deviceText = (d) => [d.type, d.system, d.browser].filter(Boolean).join(' · ');
const STEP_ICON = { search: Search, click: MousePointerClick, cart: ShoppingCart, checkout: CreditCard, order: ShoppingBag, concierge: MessageSquare, page: FileText };
const timeOnly = (value) => new Date(value).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
const span = (from, to) => { const ms = Date.parse(to) - Date.parse(from); return ms >= 60000 ? ` · ${duration(ms)}` : ''; };
const VISITS_SHOWN = 4;

function ProductLink({ name, url }) {
  return url ? <a href={url} target="_blank" rel="noopener noreferrer" className="underline decoration-slate-300 underline-offset-2">{name}</a> : <span>{name}</span>;
}
const FromConcierge = () => <span className="mr-1.5 rounded bg-indigo-50 px-1.5 text-[11px] font-medium text-indigo-700">הוצג בקונסיירז׳</span>;

function Step({ step, chat, setChat }) {
  const Icon = STEP_ICON[step.kind] || FileText;
  const quiet = step.kind === 'page';
  let body;
  if (step.kind === 'search') body = <>חיפוש ״{step.query}״{step.empty ? <span className="text-rose-600"> · ללא תוצאות</span> : step.results ? <span className="text-slate-400"> · {fmt(step.results)} תוצאות</span> : null}</>;
  else if (step.kind === 'click') body = <>קליק על <ProductLink name={step.product || `מוצר ${step.productId}`} url={step.url} />{step.fromConcierge && <FromConcierge />}</>;
  else if (step.kind === 'cart') body = <>הוספה לסל: <ProductLink name={step.product || `מוצר ${step.productId}`} url={step.url} />{step.price ? <span className="text-slate-400"> · {shekel(step.price)}</span> : null}{step.fromConcierge && <FromConcierge />}</>;
  else if (step.kind === 'checkout') body = 'מעבר לקופה';
  else if (step.kind === 'page') body = <>{PAGE_TYPE[step.page] || 'עמוד'}{step.name ? `: ${step.name}` : ''}{step.ms >= 5000 ? ` · ${duration(step.ms)}` : ''}</>;
  else if (step.kind === 'concierge') body = <>שיחת קונסיירז׳{step.query ? ` ״${step.query}״` : ''}<span className="text-slate-400"> · {step.turns === 1 ? 'תור אחד' : `${fmt(step.turns)} תורות`}{step.shown ? ` · הוצגו ${fmt(step.shown)} מוצרים` : ''}</span>
    {step.conversationId && <button type="button" onClick={() => setChat(chat === step.conversationId ? null : step.conversationId)} className="mr-2 text-xs font-medium text-indigo-700">{chat === step.conversationId ? 'סגירה' : 'לשיחה'}</button>}</>;
  else if (step.kind === 'order') body = <>
    <span className="font-semibold">הזמנה #{step.orderId}</span>{step.total != null && <span className="tabular-nums"> · {shekel(step.total)}</span>}
    {ORDER_STATUS[step.status] !== '' && <span className={`font-medium ${ORDER_TONE[step.status] || ''}`}> · {ORDER_STATUS[step.status] || step.status}</span>}{step.erp && <span className="text-slate-500"> · ERP {step.erp}</span>}
    {step.items.length > 0 && <ul className="text-xs text-slate-500">{step.items.map((item, i) => <li key={i}>{item.name || `מוצר ${item.productId}`}{item.quantity > 1 ? ` ×${item.quantity}` : ''}{item.fromConcierge && <FromConcierge />}</li>)}</ul>}
  </>;
  return <li className={`grid grid-cols-[2.75rem_1rem_minmax(0,1fr)] gap-x-2 text-[13px] leading-6 ${quiet ? 'text-slate-400' : 'text-slate-700'}`}>
    <time className="tabular-nums text-xs leading-6 text-slate-400">{timeOnly(step.at)}</time>
    <Icon className={`mt-1 h-3.5 w-3.5 ${step.kind === 'order' ? 'text-emerald-600' : 'text-slate-400'}`} />
    <div className="min-w-0 break-words">{body}{step.kind === 'concierge' && chat === step.conversationId && <div className="mt-1.5"><Conversation id={step.conversationId} /></div>}</div>
  </li>;
}

// Key facts about the customer, from the same journey data.
function Facts({ profile, data }) {
  const f = data.summary;
  const facts = [
    ['פעילות', `${dateTime(f.firstAt)} – ${dateTime(f.lastAt)} · ${fmt(f.activeDays)} ${f.activeDays === 1 ? 'יום' : 'ימים'} · ${fmt(data.totals.visits)} ${data.totals.visits === 1 ? 'ביקור' : 'ביקורים'}`],
    ['רכישות', f.paid.orders ? `${f.paid.orders === 1 ? (data.paymentReported ? 'הזמנה אחת ששולמה' : 'הזמנה אחת') : `${fmt(f.paid.orders)} ${data.paymentReported ? 'הזמנות ששולמו' : 'הזמנות'}`} · ${shekel(f.paid.total)}` : (data.paymentReported ? 'אין הזמנה ששולמה' : 'אין הזמנות'),
      [f.failedOrders && `${fmt(f.failedOrders)} נכשלו או בוטלו`, f.unconfirmedOrders && `${fmt(f.unconfirmedOrders)} ללא אישור תשלום`].filter(Boolean).join(' · ')],
    ['מכשירים', data.devices.map(deviceText).join(' / ') || '—'],
    ['קונסיירז׳', f.conversations ? `${fmt(f.conversations)} ${f.conversations === 1 ? 'שיחה' : 'שיחות'}` : 'לא השתמשו'],
    ['חיפושים', f.topSearches.length ? f.topSearches.map((q) => q.n > 1 ? `${q.query} (${fmt(q.n)})` : q.query).join(' · ') : 'לא חיפשו', f.zeroResultSearches ? `${fmt(f.zeroResultSearches)} בלי תוצאות` : ''],
    ['נשאר בסל', f.leftInCart.length ? f.leftInCart.map((c) => c.name + (c.price ? ` (${shekel(c.price)})` : '')).join(' · ') : '—'],
    ...(f.sources.length ? [['מקורות הגעה', f.sources.map(SOURCE_NAME).join(' · ')]] : []),
  ];
  return <section className="rounded-lg border border-slate-200 p-3 md:col-span-3" data-testid="profile-facts">
    <h4 className="mb-2 text-xs font-semibold text-slate-500">עיקרי הפרופיל{profile.sources.length > 0 && <span className="font-normal text-slate-400"> · מזוהה לפי {profile.sources.map((x) => SOURCE[x] || x).join(' ו')}</span>}</h4>
    <dl className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">{facts.map(([label, value, note]) => <div key={label} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2 text-[13px]">
      <dt className="text-xs leading-5 text-slate-400">{label}</dt>
      <dd className="min-w-0 break-words text-slate-800">{value}{note && <span className="text-xs text-slate-500"> · {note}</span>}</dd>
    </div>)}</dl>
  </section>;
}

// Like the For you view: what the customer's clicks, cart and orders (and product pages, with browsing) were about.
function Chips({ title, items }) {
  if (!items?.length) return null;
  return <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-2">
    <dt className="pt-0.5 text-xs text-slate-400">{title}</dt>
    <dd className="flex flex-wrap gap-1.5">{items.map((v) => <span key={v.name} title={`משקל ${v.weight}`}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs ${v.share >= 0.999 ? 'border-slate-900 font-semibold text-slate-900' : 'border-slate-200 text-slate-600'}`}>
      {v.name}<span className="inline-block h-1 w-8 overflow-hidden rounded bg-slate-200"><span className="block h-full rounded bg-slate-700" style={{ width: `${Math.max(8, Math.round(v.share * 100))}%` }} /></span>
    </span>)}</dd>
  </div>;
}

function Interests({ interests }) {
  const p = interests.priceRange;
  return <section className="rounded-lg border border-slate-200 p-3 md:col-span-3" data-testid="profile-interests">
    <h4 className="mb-2 text-xs font-semibold text-slate-500">תחומי עניין <span className="font-normal text-slate-400">· לפי קליקים, סל והזמנות, פעולות אחרונות שוקלות יותר</span></h4>
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
      <Chips title="קטגוריות" items={interests.categories} />
      <Chips title="תת־קטגוריות" items={interests.subcategories} />
      <Chips title="תכונות" items={interests.features} />
      {p && <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-2"><dt className="pt-0.5 text-xs text-slate-400">טווח מחירים</dt>
        <dd className="text-[13px] text-slate-800"><b className="tabular-nums">{shekel(p.min)}–{shekel(p.max)}</b> · בדרך כלל סביב <b className="tabular-nums">{shekel(p.typical)}</b></dd></div>}
      {interests.products.length > 0 && <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-2 sm:col-span-2"><dt className="pt-0.5 text-xs text-slate-400">מוצרים מובילים</dt>
        <dd className="text-[13px] text-slate-700">{interests.products.map((x) => x.name + (x.price ? ` (${shekel(x.price)})` : '')).join(' · ')}</dd></div>}
    </dl>
  </section>;
}

function ProfileDetails({ profile }) {
  const { data, error, loading } = useOptimizerResource(`dashboard/profiles/journey?${new URLSearchParams({ key: profile.key })}`);
  if (!data) return <div className="md:col-span-3"><ResourceState loading={loading} error={error} /></div>;
  return <>
    {data.summary && <Facts profile={profile} data={data} />}
    {data.interests && (data.interests.categories.length > 0 || data.interests.priceRange) && <Interests interests={data.interests} />}
    <Journey data={data} />
  </>;
}

function Journey({ data }) {
  const [all, setAll] = useState(false);
  const [chat, setChat] = useState(null);
  return <section className="rounded-lg border border-slate-200 p-3 md:col-span-3" data-testid="profile-journey">
    <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-500"><Route className="h-3.5 w-3.5" />מסע הלקוח באתר</h4>
    {!data.visits.length ? <p className="text-xs text-slate-400">לא נקלטה פעילות מהסשנים של הלקוח</p> : <>
      <p className="mb-3 text-xs text-slate-500">{fmt(data.totals.visits)} {data.totals.visits === 1 ? 'ביקור' : 'ביקורים'} · {fmt(data.totals.searches)} חיפושים · {fmt(data.totals.clicks)} קליקים · {fmt(data.totals.cart)} הוספות לסל · {fmt(data.totals.conversations)} שיחות קונסיירז׳ · {data.totals.paidOrders === 1 ? (data.paymentReported ? 'הזמנה אחת ששולמה' : 'הזמנה אחת') : `${fmt(data.totals.paidOrders)} ${data.paymentReported ? 'הזמנות ששולמו' : 'הזמנות'}`}{data.devices.length > 0 && <> · {data.devices.map(deviceText).join(' / ')}</>}</p>
      <ol className="space-y-3">{(all ? data.visits : data.visits.slice(0, VISITS_SHOWN)).map((visit) => <li key={visit.startedAt} className={`rounded-lg border-r-2 pr-3 ${visit.ordered ? 'border-emerald-400' : 'border-slate-200'}`}>
        <div className="mb-1 text-xs font-semibold text-slate-600">{dateTime(visit.startedAt)}<span className="font-normal text-slate-400">{span(visit.startedAt, visit.endedAt)}{visit.device && <> · {deviceText(visit.device)}</>}{visit.source && <> · {SOURCE_NAME(visit.source.name)}{visit.source.campaign && ` (${visit.source.campaign})`}</>}</span></div>
        <ol className="space-y-0.5">{visit.steps.map((step, i) => <Step key={i} step={step} chat={chat} setChat={setChat} />)}</ol>
        {visit.truncated && <p className="text-[11px] text-slate-400">מוצגות הפעולות האחרונות בביקור.</p>}
      </li>)}</ol>
      {data.visits.length > VISITS_SHOWN && <button type="button" className="mt-2 text-xs font-medium text-indigo-700" onClick={() => setAll((v) => !v)}>{all ? 'פחות ביקורים' : `עוד ${fmt(data.visits.length - VISITS_SHOWN)} ביקורים`}</button>}
      {data.moreVisits > 0 && all && <p className="mt-1 text-[11px] text-slate-400">ועוד {fmt(data.moreVisits)} ביקורים ישנים יותר שלא מוצגים.</p>}
    </>}
  </section>;
}

function ProfileRow({ profile, arrivalOptions }) {
  const [open, setOpen] = useState(false);
  const [chat, setChat] = useState(null);
  const name = profile.firstName || profile.email || profile.phone;
  return <li className="border-t border-slate-100 first:border-t-0">
    <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
      className="grid w-full grid-cols-1 gap-2 px-5 py-3 text-right hover:bg-slate-50 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.6fr)_minmax(0,1.5fr)_auto] md:items-center">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {open ? <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" /> : <ChevronLeft className="h-4 w-4 shrink-0 text-slate-400" />}
          <span className="truncate text-[14px] font-semibold text-slate-900">{name}</span>
        </div>
        <div className="mr-6 mt-0.5 flex flex-wrap gap-1">{profile.sources.map((s) => <span key={s} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">{SOURCE[s] || s}</span>)}
          {profile.arrivals?.length > 0 && <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[11px] text-sky-800" title="מקורות שתועדו בביקורים ובהזמנות">
            מקור הגעה · {profile.arrivals.map((id, i) => <React.Fragment key={id}>{i > 0 && ' · '}<bdi>{arrivalOptions[id]}</bdi></React.Fragment>)}
          </span>}
          {profile.backInStock?.length > 0 && <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700"><PackageCheck className="h-3 w-3" />{profile.backInStock.length === 1 ? 'מוצר שחיפשו חזר למלאי' : `${fmt(profile.backInStock.length)} מוצרים שחיפשו חזרו למלאי`}</span>}
          {tasteLine(profile.browsing?.taste).length > 0 && <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">{tasteLine(profile.browsing.taste).join(' · ')}</span>}
          {SEGMENT[profile.crm?.segment] && <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${SEGMENT[profile.crm.segment][1]}`} title="סגמנט ב-Flashy">{SEGMENT[profile.crm.segment][0]}</span>}
          {profile.waiting?.length > 0 && <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700"><Clock className="h-3 w-3" />{profile.waiting.length === 1 ? 'מחכה למוצר' : `מחכה ל-${fmt(profile.waiting.length)} מוצרים`}</span>}
        </div>
      </div>
      <div className="min-w-0 space-y-0.5 text-[13px] text-slate-600">
        {profile.email && <div className="flex items-center gap-1.5 truncate" dir="ltr" style={{ justifyContent: 'flex-end' }}><span className="truncate">{profile.email}</span><Mail className="h-3.5 w-3.5 shrink-0 text-slate-400" /></div>}
        {profile.phone && <div className="flex items-center gap-1.5" dir="ltr" style={{ justifyContent: 'flex-end' }}><span>{profile.phone}</span><Phone className="h-3.5 w-3.5 shrink-0 text-slate-400" /></div>}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <Stat icon={Search} value={profile.activity.searches} label="חיפושים" />
        <Stat icon={MousePointerClick} value={profile.activity.clicks} label="קליקים" />
        <Stat icon={ShoppingCart} value={profile.activity.cart} label="הוספות לסל" />
        <Stat icon={MessageSquare} value={profile.activity.conversations} label="שיחות קונסיירז׳" />
        <Stat icon={ShoppingBag} value={profile.activity.orders} label="הזמנות" />
        {profile.browsing && <span className="inline-flex items-center gap-1 text-xs text-slate-500" title="זמן פעיל באתר"><Timer className="h-3.5 w-3.5 text-slate-400" /><span className="tabular-nums text-slate-700">{duration(profile.browsing.activeMs)}</span><span className="hidden xl:inline">באתר</span></span>}
      </div>
      <div className="text-xs text-slate-400 md:text-left">
        {profile.revenue > 0 && <div className="text-[13px] font-semibold text-slate-900" title="הזמנות ששולמו">{shekel(profile.revenue)}</div>}
        {profile.unverifiedRevenue > 0 && <div className="text-xs text-slate-400" title="הזמנות שהתשלום שלהן לא דווח">{shekel(profile.unverifiedRevenue)} ללא אישור תשלום</div>}
        {dateTime(profile.lastSeen)}
      </div>
    </button>
    {open && <div className="grid gap-5 bg-white px-5 pb-5 md:grid-cols-3">
      {profile.backInStock?.length > 0 && <StockProducts title="חזרו למלאי" items={profile.backInStock} box="border-emerald-200 bg-emerald-50" heading="text-emerald-800" underline="decoration-emerald-300" />}
      {profile.crm && <CrmCard crm={profile.crm} />}
      <ProfileDetails profile={profile} />
      {profile.browsing && <Browsing b={profile.browsing} />}
      {profile.waiting?.length > 0 && <StockProducts title="מחכים לחזרה למלאי" items={profile.waiting} box="border-amber-200 bg-amber-50" heading="text-amber-800" underline="decoration-amber-300" />}
      <section>
        <h4 className="mb-2 text-xs font-semibold text-slate-500">חיפושים אחרונים</h4>
        {profile.lastSearches.length ? <div className="flex flex-wrap gap-1.5">{profile.lastSearches.map((q) => <span key={q} className="rounded-full border border-slate-200 px-2 py-0.5 text-xs text-slate-700">{q}</span>)}</div> : <p className="text-xs text-slate-400">אין חיפושים</p>}
        <p className="mt-3 text-xs text-slate-400">{fmt(profile.sessions)} {profile.sessions === 1 ? 'סשן' : 'סשנים'} · נראה לראשונה {dateTime(profile.firstSeen)}</p>
      </section>
      <section>
        <h4 className="mb-2 text-xs font-semibold text-slate-500">הזמנות</h4>
        {profile.orders.length ? <ul className="space-y-2">{profile.orders.map((o) => <li key={o.id} className="text-[13px]">
          <div className="flex justify-between gap-2"><span className="text-slate-700">#{o.id}</span><span className="font-semibold tabular-nums">{o.total != null ? shekel(o.total) : '—'}</span></div>
          {o.status && o.status !== 'paid' && ORDER_STATUS[o.status] && <div className={`text-xs ${ORDER_TONE[o.status] || 'text-slate-500'}`}>{ORDER_STATUS[o.status]}</div>}
          {o.items.length > 0 && <ul className="text-xs text-slate-500">{o.items.map((item, i) => <li key={i}>{item}</li>)}</ul>}
          <div className="text-xs text-slate-400">{dateTime(o.at)}</div>
        </li>)}</ul> : <p className="text-xs text-slate-400">אין הזמנות מהסשנים האלה</p>}
      </section>
      <section>
        <h4 className="mb-2 text-xs font-semibold text-slate-500">שיחות קונסיירז׳</h4>
        {profile.conversations.length ? <ul className="space-y-1.5">{profile.conversations.map((c) => <li key={c.id}>
          <button type="button" onClick={() => setChat(chat === c.id ? null : c.id)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-right text-[13px] hover:border-slate-300">
            <span className="line-clamp-2 text-slate-700">{c.preview || 'שיחה שנפתחה מהחיפוש'}</span>
            <span className="text-xs text-slate-400">{dateTime(c.at)} · {c.turns === 1 ? "תור אחד" : `${fmt(c.turns)} תורות`}</span>
          </button>
          {chat === c.id && <div className="mt-1.5"><Conversation id={c.id} /></div>}
        </li>)}</ul> : <p className="text-xs text-slate-400">אין שיחות</p>}
      </section>
    </div>}
  </li>;
}

const PROFILE_FILTERS = [
  ['orders', 'הזמנות באתר', { '': 'כל ההזמנות', none: 'ללא הזמנות', one: 'הזמנה אחת', repeat: 'שתי הזמנות ומעלה' }],
  ['activity', 'פעילות באתר', { '': 'כל הפעילויות', search: 'חיפשו באתר', click: 'לחצו על מוצר', cart: 'הוסיפו לסל', chat: 'שוחחו בצ׳אט' }],
  ['arrival', 'הגיעו מ־', { '': 'כל מקורות ההגעה' }],
  ['recent', 'נראו לאחרונה', { '': 'בכל זמן', '7': 'בשבוע האחרון', '30': 'ב־30 הימים האחרונים', '90': 'ב־90 הימים האחרונים', inactive: 'לפני יותר מ־90 יום' }],
  ['source', 'מקור הזיהוי', { '': 'כל המקורות', order: 'הזמנה', account: 'חשבון רשום' }],
  ['contact', 'פרטי קשר', { '': 'כל הלקוחות', email: 'עם אימייל', phone: 'עם טלפון', both: 'עם אימייל וטלפון' }],
  ['segment', 'סיווג ב־CRM', { '': 'כל הסיווגים', ...Object.fromEntries(Object.entries(SEGMENT).map(([key, [label]]) => [key, label])), none: 'ללא סיווג' }],
  ['sort', 'מיון לפי', { '': 'נראו לאחרונה', first: 'הצטרפו לאחרונה', orders: 'הכי הרבה הזמנות', sessions: 'הכי הרבה סשנים' }],
];

export default function ProfilesPanel({ visible }) {
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({});
  const stock = filters.restock;
  const change = (key, value) => {
    setPage(1);
    setFilters((prev) => ({ ...prev, [key]: value }));
  };
  const reset = () => { setPage(1); setFilters({}); setQuery(''); setDraft(''); };
  const active = query || Object.values(filters).some(Boolean);
  const params = new URLSearchParams({ page: String(page) });
  if (query) params.set('query', query);
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  const { data, error, loading } = useOptimizerResource(`dashboard/profiles?${params}`, { enabled: visible });
  // Keep the store's controls in place while a new filtered page loads.
  const [hasCrm, setHasCrm] = useState(false);
  const [hasStock, setHasStock] = useState(false);
  const [arrivalOptions, setArrivalOptions] = useState({});
  useEffect(() => {
    if (data) {
      setHasCrm(!!data.hasCrm);
      setHasStock(!!data.restockCounts);
      setArrivalOptions(data.arrivalOptions || {});
    }
  }, [data]);
  const submit = (e) => { e.preventDefault(); setPage(1); setQuery(draft.trim()); };
  return <div className="space-y-4">
    <Card>
      <CardHeader title="פרופילי לקוחות"
        subtitle="לקוחות שזוהו לפי הזמנה או חשבון רשום, עם החיפושים, השיחות, ההזמנות והגלישה שלהם באתר. הגלישה באתר נאספת רק אצל מי שאישר עוגיות."
        right={<form onSubmit={submit} className="flex items-center gap-2">
          <input type="search" maxLength={120} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="חיפוש לפי שם, אימייל או טלפון"
            className="w-48 sm:w-64 max-w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" aria-label="חיפוש לקוח" />
          <button type="submit" className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800">חפש</button>
        </form>} />
      <div className="mt-4">
        <div role="group" aria-label="סינון פרופילים" className="grid grid-cols-2 gap-3 border-y border-slate-100 bg-slate-50/70 px-5 py-4 md:grid-cols-3 xl:grid-cols-4">
          {PROFILE_FILTERS.map(([key, label, options]) => key === 'segment' && !hasCrm ? null :
            <label key={key} className="min-w-0 text-xs font-medium text-slate-600">{label}
              <select aria-label={label} value={filters[key] || ''} onChange={(e) => change(key, e.target.value)}
                className={`mt-1 block w-full rounded-lg border px-2 py-2 text-[13px] ${filters[key] ? 'border-indigo-400 bg-indigo-50 text-indigo-800' : 'border-slate-200 bg-white text-slate-800'}`}>
                <option value="">{options['']}</option>
                {Object.entries(key === 'arrival' ? arrivalOptions : options).filter(([id]) => id).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
              </select>
            </label>)}
          <button type="button" disabled={!active && !draft} onClick={reset}
            className="self-end rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50">איפוס סינון וחיפוש</button>
        </div>
        <div className="px-5 py-3 text-xs text-slate-500" role="status">
          {data && <b className="text-slate-800">{data.total === 1 ? 'לקוח אחד' : `${fmt(data.total)} לקוחות`}{active ? ' בתוצאות' : ''}</b>}
          {query && <button type="button" className="mr-2 rounded bg-indigo-50 px-2 py-1 text-indigo-800" onClick={() => { setDraft(''); setQuery(''); setPage(1); }}>״{query}״ ×</button>}
          {(filters.orders || filters.sort === 'orders') && <span className="mr-2">ספירת ההזמנות כוללת גם הזמנות שלא שולמו.</span>}
          {filters.arrival && <span className="mr-2">לפי הביקורים וההזמנות שתועדו. לקוח יכול להופיע בכמה מקורות הגעה.</span>}
        </div>
        {hasStock && <div className="flex flex-wrap gap-2 px-5 pb-3">
          {STOCK_FILTERS.map(({ id, label, icon: Icon, on, off }) => <button key={id} type="button" aria-pressed={stock === id} onClick={() => change('restock', stock === id ? '' : id)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium ${stock === id ? on : off}`}>
            <Icon className="h-3.5 w-3.5" />{label}{data?.restockCounts && <span className="tabular-nums">({fmt(data.restockCounts[id])})</span>}
          </button>)}
        </div>}
        <ResourceState loading={loading && !data} error={error} empty={data && !data.profiles.length ? (active ? 'אין לקוחות שמתאימים לסינון. אפשר לשנות את הבחירה או לאפס את הסינון.' : 'עדיין אין לקוחות מזוהים. פרופילים נוצרים בכל הזמנה ובכל ביקור של לקוח מחובר.') : ''} />
        {data?.profiles?.length > 0 && <>
          <ul>{data.profiles.map((p) => <ProfileRow key={p.key} profile={p} arrivalOptions={data.arrivalOptions} />)}</ul>
          {data.totalPages > 1 && <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="disabled:opacity-40">הקודם</button>
            <span>עמוד {page} מתוך {data.totalPages}</span>
            <button type="button" disabled={page >= data.totalPages} onClick={() => setPage((p) => p + 1)} className="disabled:opacity-40">הבא</button>
          </div>}
        </>}
      </div>
    </Card>
  </div>;
}
