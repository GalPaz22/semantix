'use client'
import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ChevronLeft, ChevronRight, Check, MessageSquare } from 'lucide-react';
import { Card, PageHeader, Segmented } from './ui';
import { useOptimizer, buttonClass } from './OptimizerContext';
import JourneyConversation from './JourneyConversation';

const number = value => value == null ? '—' : Number(value).toLocaleString('he-IL');
const money = (amount, currency) => amount == null || !currency ? '—' : new Intl.NumberFormat('he-IL', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(amount);
const sum = revenue => !revenue ? '—' : revenue.totals.length ? revenue.totals.map(t => money(t.amount, t.currency)).join(' · ') : revenue.orders ? '—' : money(0, 'ILS');
const day = value => new Date(value).toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', year: 'numeric' });
const dateTime = value => new Date(value).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const percent = (part, whole) => !whole ? '—' : `${(part / whole * 100).toLocaleString('he-IL', { maximumFractionDigits: 1 })}%`;
const statuses = { failed: 'התשלום נכשל', cancelled: 'ההזמנה בוטלה', pending: 'ממתינה לתשלום', 'on-hold': 'ממתינה לאישור', refunded: 'הוחזרה', unverified: 'התשלום לא אומת' };
const ranges = [{ id: 'all', label: 'מאז ההתחלה' }, { id: '30', label: '30 ימים' }, { id: '7', label: '7 ימים' }];

function Money({ revenue }) {
  const { shown, all } = revenue;
  const missing = all.missingOrders > 0;
  return <div className="grid grid-cols-1 md:grid-cols-2 gap-3" data-testid="impact-money">
    <div className="rounded-2xl bg-indigo-950 p-5 sm:p-6 text-white">
      <p className="text-sm text-indigo-200">נקנה מוצר שהקונסיירז׳ הציג</p>
      <p className="mt-2 text-4xl sm:text-5xl font-bold tabular-nums break-words">{sum(shown)}</p>
      <p className="mt-3 text-sm text-indigo-100">{shown.orders === 1 ? 'הזמנה אחת ששולמה' : `${number(shown.orders)} הזמנות ששולמו`}, וכללו מוצר שהוצג בשיחה לפני הרכישה</p>
    </div>
    <Card className="p-5 sm:p-6">
      <p className="text-sm text-slate-500">כל מה שנקנה אחרי שימוש בקונסיירז׳</p>
      <p className="mt-2 text-4xl sm:text-5xl font-bold text-slate-900 tabular-nums break-words">{sum(all)}</p>
      <p className="mt-3 text-sm text-slate-600">{all.orders === 1 ? 'הזמנה אחת ששולמה' : `${number(all.orders)} הזמנות ששולמו`}, כולל ההזמנות עם מוצר שהוצג, וגם הזמנות של מוצרים שלא הוצגו בשיחה</p>
      {missing && <p className="mt-2 text-sm text-amber-700">סכום חלקי: ב־{number(all.missingOrders)} הזמנות חסר סכום.</p>}
    </Card>
  </div>;
}

function Funnel({ data }) {
  const stages = [
    ['השתמשו בקונסיירז׳', { all: data.shoppers }, null],
    ['הקליקו על מוצר', data.clicked, 'על מוצר שהוצג'],
    ['הוסיפו לעגלה', data.carted, 'הוסיפו מוצר שהוצג'],
    ['רכשו ושילמו', data.purchased, 'רכשו מוצר שהוצג'],
  ];
  return <Card className="p-5"><h2 className="font-semibold text-slate-900">מה הגולשים עשו אחרי הקונסיירז׳</h2>
    <ol className="mt-4 space-y-4" data-testid="impact-funnel">{stages.map(([label, value, shownLabel]) => <li key={label} className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[150px_minmax(0,1fr)_220px] items-center gap-x-4 gap-y-2">
      <span className="text-sm text-slate-700">{label}</span>
      <div className="order-3 col-span-2 sm:order-none sm:col-span-1 relative h-3 rounded-full bg-slate-100 overflow-hidden" aria-hidden="true">
        {value && data.shoppers > 0 && <div className="absolute inset-y-0 right-0 rounded-full bg-indigo-300" style={{ width: `${value.all ? Math.max(1, value.all / data.shoppers * 100) : 0}%` }} />}
        {value?.shown > 0 && data.shoppers > 0 && <div className="absolute inset-y-0 right-0 rounded-full bg-indigo-700" style={{ width: `${Math.max(0.6, value.shown / data.shoppers * 100)}%` }} />}
      </div>
      <div className="text-left sm:text-right">
        <p className="flex items-baseline justify-end sm:justify-start gap-2"><strong className="text-xl tabular-nums text-slate-900">{number(value?.all)}</strong>{shownLabel && value && <span className="text-sm text-slate-500 tabular-nums">{percent(value.all, data.shoppers)}</span>}</p>
        {shownLabel && value && <p className="text-xs text-indigo-700">מתוכם {number(value.shown)} {shownLabel}</p>}
      </div>
    </li>)}</ol>
  </Card>;
}

function Product({ product }) {
  const label = <span className="break-words">{product.name}</span>;
  return <li className="text-sm leading-6 text-slate-800">
    {product.url ? <a href={product.url} target="_blank" rel="noreferrer" className="underline decoration-slate-300 underline-offset-4">{label}</a> : label}
    {product.quantity > 1 && <span className="text-slate-500"> × {number(product.quantity)}</span>}
    {product.shown && <span className="mr-2 inline-flex items-center gap-1 rounded-md bg-indigo-50 px-1.5 text-xs font-medium text-indigo-700 whitespace-nowrap"><Check className="h-3 w-3" />הוצג בקונסיירז׳</span>}
  </li>;
}

function Column({ title, products, empty }) {
  const [open, setOpen] = useState(false);
  return <div className="min-w-0"><h4 className="text-xs font-semibold text-slate-500">{title}</h4>
    {products.length ? <ul className="mt-2 space-y-1.5">{(open ? products : products.slice(0, 4)).map((p, i) => <Product key={i} product={p} />)}</ul> : <p className="mt-2 text-sm text-slate-400">{empty}</p>}
    {products.length > 4 && <button type="button" className="mt-2 text-xs font-medium text-indigo-700" onClick={() => setOpen(v => !v)}>{open ? 'פחות' : `עוד ${number(products.length - 4)}`}</button>}
  </div>;
}

const stepText = step => {
  if (step.kind === 'concierge') return step.query ? `שימוש בקונסיירז׳: ״${step.query}״` : 'שימוש בקונסיירז׳';
  if (step.kind === 'click') return `קליק: ${step.name}`;
  if (step.kind === 'cart') return `הוספה לעגלה: ${step.name}`;
  return step.order.paid ? `רכישה ששולמה: ${money(step.order.amount, step.order.currency)}` : `הזמנה ${step.order.orderId}: ${statuses[step.order.status] || 'לא שולמה'}`;
};

export function JourneyCard({ journey, onOpenConversation }) {
  const paid = journey.orders.filter(o => o.paid);
  const unpaid = journey.orders.filter(o => !o.paid);
  const total = {};
  for (const o of paid) if (o.amount != null && o.currency) total[o.currency] = (total[o.currency] || 0) + o.amount;
  return <article className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5" data-testid="customer-journey">
    <div className="flex flex-col sm:flex-row items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-slate-900 break-words">{journey.questions.length ? `״${journey.questions[0]}״` : 'שיחה שנפתחה אוטומטית'}</p>
        <p className="mt-1 text-xs leading-5 text-slate-500 line-clamp-2 break-words">שימוש בקונסיירז׳ ב־{dateTime(journey.startedAt)}{journey.questions.length > 1 && <> · שאלו גם: {journey.questions.slice(1).map(q => `״${q}״`).join(', ')}</>}</p>
      </div>
      {paid.length > 0 && <div className="shrink-0 sm:text-left"><p className="text-xl font-bold text-emerald-700 tabular-nums">{Object.entries(total).map(([currency, amount]) => money(amount, currency)).join(' · ') || 'סכום חסר'}</p><p className="text-xs text-slate-500">{paid.map(o => `הזמנה ${o.orderId} · ${dateTime(o.at)}`).join(' | ')}</p></div>}
    </div>
    <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4 border-t border-slate-100 pt-4">
      <Column title="הקליקו" products={journey.clicked} empty="לא נקלט קליק" />
      <Column title="הוסיפו לעגלה" products={journey.carted} empty="לא נקלטה הוספה לעגלה" />
      <div><Column title="רכשו" products={paid.flatMap(o => o.items)} empty={paid.length ? 'פירוט המוצרים לא נקלט' : 'ללא רכישה ששולמה'} />
        {unpaid.map(o => <p key={o.orderId} className="mt-2 text-xs text-amber-700">הזמנה {o.orderId}: {statuses[o.status] || 'לא שולמה'}</p>)}
      </div>
    </div>
    {onOpenConversation && journey.conversations.length > 0 && <button type="button" className={`${buttonClass} mt-4 w-full sm:w-auto`} onClick={() => onOpenConversation(journey)}><MessageSquare className="h-4 w-4" />{journey.conversations.length > 1 ? `לצפייה בשיחות (${number(journey.conversations.length)})` : 'לצפייה בשיחה'}</button>}
    <details className="mt-3 text-sm"><summary className="cursor-pointer text-xs text-slate-500">לפי סדר הזמנים</summary>
      <ol className="mt-3 space-y-2 border-r-2 border-slate-100 pr-4">{journey.steps.map((step, i) => <li key={i} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3"><time className="text-xs leading-6 text-slate-400 tabular-nums">{dateTime(step.at)}</time><span className="break-words text-slate-700">{stepText(step)}</span></li>)}</ol>
      {journey.truncated && <p className="mt-2 text-xs text-slate-400">מוצגות הפעולות האחרונות.</p>}
    </details>
  </article>;
}

function Products({ products, shownOnly }) {
  const [limit, setLimit] = useState(20);
  const rows = products.map(p => shownOnly ? { ...p, clicked: p.shownClicked, carted: p.shownCarted, purchased: p.shownPurchased } : p)
    .filter(p => p.clicked || p.carted || p.purchased)
    .sort((a, b) => b.purchased - a.purchased || b.carted - a.carted || b.clicked - a.clicked);
  if (!rows.length) return <Card className="p-8 text-center text-sm text-slate-500">אין מוצרים להצגה בטווח שנבחר</Card>;
  return <Card className="overflow-hidden"><div className="overflow-x-auto"><table className="w-full text-sm text-right" data-testid="impact-products">
    <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3 font-medium">מוצר</th><th className="p-3 font-medium whitespace-nowrap">גולשים שהקליקו</th><th className="p-3 font-medium whitespace-nowrap">גולשים שהוסיפו לעגלה</th><th className="p-3 font-medium whitespace-nowrap">יחידות שנרכשו</th></tr></thead>
    <tbody>{rows.slice(0, limit).map(p => <tr key={p.name} className="border-t border-slate-100"><td className="p-3 min-w-[200px]">{p.url ? <a href={p.url} target="_blank" rel="noreferrer" className="underline decoration-slate-300 underline-offset-4">{p.name}</a> : p.name}</td><td className="p-3 tabular-nums">{number(p.clicked)}</td><td className="p-3 tabular-nums">{number(p.carted)}</td><td className={`p-3 tabular-nums ${p.purchased ? 'font-bold text-emerald-700' : 'text-slate-400'}`}>{number(p.purchased)}</td></tr>)}</tbody>
  </table></div>
    {rows.length > limit && <button type="button" className="w-full border-t border-slate-100 p-3 text-sm font-medium text-indigo-700" onClick={() => setLimit(v => v + 40)}>הצגת עוד מוצרים ({number(rows.length - limit)})</button>}
  </Card>;
}

export default function CustomerJourneysPanel(props) {
  const { request, ready } = useOptimizer();
  return <CustomerJourneysWorkspace {...props} request={request} ready={ready} />;
}

export function CustomerJourneysWorkspace({ visible, incoming, request, ready }) {
  const [range, setRange] = useState('all'), [view, setView] = useState('purchase'), [tab, setTab] = useState('journeys'), [shownOnly, setShownOnly] = useState(true), [page, setPage] = useState(1);
  const [talk, setTalk] = useState(null);
  const [conversation, setConversation] = useState(null), [reload, setReload] = useState(0);
  const [data, setData] = useState(null), [loading, setLoading] = useState(false), [error, setError] = useState('');
  useEffect(() => { const id = new URLSearchParams(window.location.search).get('journey'); if (id) setConversation(id); }, []);
  useEffect(() => { if (incoming?.conversationId) { setConversation(incoming.conversationId); setRange('all'); } }, [incoming?.nonce, incoming?.conversationId]);
  useEffect(() => {
    if (!visible || !ready) return;
    const controller = new AbortController();
    setLoading(true); setError('');
    const params = new URLSearchParams({ range, view, page: String(page), ...(shownOnly ? { shown: '1' } : {}), ...(conversation ? { conversation } : {}) });
    request(`dashboard/journeys?${params}`, { signal: controller.signal })
      .then(next => { if (!controller.signal.aborted) setData(next); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [visible, ready, request, range, view, page, shownOnly, conversation, reload]);
  const changeRange = value => { setRange(value); setPage(1); setData(null); };
  const closeTalk = useCallback(() => setTalk(null), []);
  const closeFocus = () => {
    setConversation(null);
    const url = new URL(window.location.href); url.searchParams.delete('journey'); window.history.replaceState(null, '', url.pathname + url.search);
  };
  // Never show one range's numbers under another range's label.
  const current = data?.range === range ? data : null;
  const stale = loading && current && (current.view !== view || current.page !== page);
  const views = [['purchase', 'רכשו'], ['cart', 'הוסיפו לעגלה'], ['click', 'הקליקו']].map(([id, label]) => ({ id, label: current ? `${label} (${number(current.counts[id])})` : label }));
  return <div dir="rtl" data-testid="customer-journeys-panel">
    <PageHeader title="אימפקט הקונסיירז׳" subtitle={current ? `${day(current.from)} עד ${day(current.to)} · מה גולשים הקליקו, הוסיפו לעגלה ורכשו בתוך 24 שעות משימוש בקונסיירז׳.` : 'מה גולשים הקליקו, הוסיפו לעגלה ורכשו אחרי שימוש בקונסיירז׳.'}
      right={<div className="flex flex-wrap items-center gap-2"><Segmented options={ranges} value={range} onChange={changeRange} /><button className={buttonClass} onClick={() => setReload(v => v + 1)} disabled={!ready || loading}><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />רענון</button></div>} />
    {error && <p role="alert" className="mb-4 rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{error}</p>}
    {!current ? !error && <Card className="p-10 text-center text-sm text-slate-500"><p role="status">מחשב את הנתונים ומאמת תשלומים…</p></Card> : <div className="space-y-4">
      {conversation && <section className="rounded-2xl border-2 border-indigo-200 bg-indigo-50/50 p-3 sm:p-4">
        <div className="mb-3 flex items-center justify-between gap-3"><h2 className="font-semibold">מה קרה אחרי השיחה שנבחרה</h2><button type="button" className="text-sm font-medium text-indigo-700" onClick={closeFocus}>סגירה</button></div>
        {current.focused ? <JourneyCard journey={current.focused} onOpenConversation={setTalk} /> : <p className="text-sm text-slate-600">{loading ? 'טוען…' : 'לשיחה הזו אין פעילות שאפשר לקשר לגולש.'}</p>}
      </section>}
      {current.revenue ? <Money revenue={current.revenue} /> : <p role="status" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">לא ניתן לאמת כרגע תשלומים במערכת ההזמנות, ולכן סכומים ורכישות אינם מוצגים. נסו לרענן.</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
        <Segmented options={[{ id: 'journeys', label: 'רכישות, עגלה וקליקים' }, { id: 'products', label: 'לפי מוצר' }, { id: 'summary', label: 'סיכום' }]} value={tab} onChange={setTab} />
        {tab !== 'summary' && <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={shownOnly} onChange={e => { setShownOnly(e.target.checked); setPage(1); }} />רק מוצרים שהוצגו בקונסיירז׳</label>}
      </div>
      {tab === 'summary' ? <Funnel data={current} /> : tab === 'products' ? <Products products={current.products} shownOnly={shownOnly} /> : <>
        <Segmented size="sm" options={views} value={view} onChange={v => { setView(v); setPage(1); }} />
        <div className={`space-y-3 ${stale ? 'opacity-50' : ''}`} aria-busy={loading}>
          {current.journeys.map(journey => <JourneyCard key={journey.id} journey={journey} onOpenConversation={setTalk} />)}
          {!current.journeys.length && <Card className="p-8 text-center text-sm text-slate-500">{view === 'purchase' && !current.revenue ? 'הרכישות יוצגו אחרי אימות התשלומים' : 'לא נמצאו מסעות כאלה בטווח שנבחר'}</Card>}
        </div>
        {current.totalPages > 1 && <div className="flex items-center justify-center gap-4 text-sm"><button type="button" aria-label="עמוד קודם" disabled={current.page <= 1 || loading} onClick={() => setPage(current.page - 1)} className="p-2 disabled:opacity-30"><ChevronRight className="h-4 w-4" /></button><span>{number(current.page)} מתוך {number(current.totalPages)}</span><button type="button" aria-label="עמוד הבא" disabled={current.page >= current.totalPages || loading} onClick={() => setPage(current.page + 1)} className="p-2 disabled:opacity-30"><ChevronLeft className="h-4 w-4" /></button></div>}
      </>}
      <details className="pt-2 text-xs leading-6 text-slate-500"><summary className="cursor-pointer">איך זה מחושב</summary>
        <p className="mt-2">גולש הוא דפדפן אחד. פעולה נספרת אם קרתה עד 24 שעות אחרי שהדפדפן השתמש בקונסיירז׳. שיחה יכולה להיפתח אוטומטית בעקבות חיפוש. ״הוצג בקונסיירז׳״ אומר שאותו מוצר הופיע בשיחה לפני הפעולה; הקליק או הרכישה יכלו להגיע גם ממקום אחר באתר. לכן הנתונים מראים מה קרה אחרי השימוש, ולא כמה מכירות נוספו בזכותו.</p>
        <p>רכישה נספרת רק אחרי אימות תשלום במערכת ההזמנות. הסכום הוא ההזמנה המלאה בניכוי החזרים שנרשמו. כל הזמנה נספרת פעם אחת. פעולות ממכשיר אחר אינן משויכות.{Object.keys(current.paymentVerification.excluded).length > 0 && ` לא נספרו: ${Object.entries(current.paymentVerification.excluded).map(([status, n]) => `${statuses[status] || status} (${number(n)})`).join(', ')}.`}</p>
        <p>עודכן {dateTime(current.generatedAt)}</p>
      </details>
    </div>}
    {visible && talk && <JourneyConversation key={talk.id} journey={talk} request={request} onClose={closeTalk} />}
  </div>;
}
