'use client'
import React, { useEffect, useMemo, useState } from 'react';
import { Route, RefreshCw, MousePointerClick, ShoppingCart, ShoppingBag, Search, MessagesSquare, CreditCard, Package, ChevronLeft, ChevronRight } from 'lucide-react';
import { Card, PageHeader } from './ui';
import { useOptimizer, buttonClass } from './OptimizerContext';
const date = value => value ? new Date(value).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'medium' }) : '—';
const number = value => value == null ? '—' : Number(value).toLocaleString('he-IL');
const money = (amount, currency) => amount == null || !currency ? '—' : new Intl.NumberFormat('he-IL', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(amount);
const icons = { search: Search, click: MousePointerClick, cart: ShoppingCart, purchase: ShoppingBag, order: CreditCard, checkout: CreditCard, concierge: MessagesSquare, recommendation: Package };
const statuses = { failed: 'כשל בתשלום', cancelled: 'בוטלה', pending: 'ממתינה לתשלום', 'on-hold': 'ממתינה לאישור', refunded: 'הוחזרה', unverified: 'התשלום לא אומת' };
const links = value => { try { const u = new URL(value); if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) return null; u.search = ''; u.hash = ''; return u.href; } catch { return null; } };
function title(step) {
  if (step.kind === 'search') return `חיפוש: ${step.query}`;
  if (step.kind === 'click') return `קליק על ${step.product || `מוצר ${step.productId}`}`;
  if (step.kind === 'cart') return `הוספה לעגלה: ${step.product || `מוצר ${step.productId}`}`;
  if (step.kind === 'purchase') return `רכישה ששולמה · ${money(step.total, step.currency)}`;
  if (step.kind === 'order') return `הזמנה שנקלטה · ${statuses[step.paymentStatus] || 'ללא תשלום מאומת'}`;
  if (step.kind === 'checkout') return 'כניסה לתשלום';
  if (step.kind === 'concierge') return step.selected ? 'פתיחת שיחת הקונסיירז׳ שנבחרה' : 'פתיחת קונסיירז׳ באותו ביקור';
  return 'מוצרים שהוצגו בקונסיירז׳';
}
export function CustomerJourneyDetail({ journey }) {
  if (journey.status === 'unidentified') return <Card className="p-6 text-sm text-slate-600">לשיחה הזו לא נשמר מזהה סשן שניתן לקשר לפעילות בחנות.</Card>;
  const paid = journey.paymentVerification.status === 'ok';
  return <div className="space-y-4" data-testid="customer-journey-detail">
    <Card className="p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">{journey.query || 'המסע שנבחר'}</h2><p className="mt-2 text-sm text-slate-500">{date(journey.visit.from)} עד {date(journey.visit.to)}</p></div><div className="text-sm text-slate-500">מזהה מסע <span dir="ltr" className="font-mono">{journey.sessionReference}</span>{journey.device && <p className="mt-1">{[journey.device.type, journey.device.system, journey.device.browser].filter(Boolean).join(' · ')}</p>}</div></div>
      <p className="mt-3 text-sm text-slate-500">מוצגות פעולות מאותו סשן ובאותו ביקור. ביקור מסתיים אחרי יותר מ־30 דקות ללא פעילות שנקלטה.</p>
    </Card>
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">{[[MousePointerClick, 'קליקים על מוצרים', 'clicks'], [ShoppingCart, 'הוספות לעגלה', 'carts'], [ShoppingBag, 'רכישות ששולמו', 'purchases']].map(([Icon, label, key]) => <Card key={key} className="p-4"><div className="flex items-center gap-2 text-sm text-slate-600"><Icon className="h-4 w-4" />{label}</div><p className="mt-3 text-3xl font-bold text-indigo-950 tabular-nums">{number(journey.counts[key])}</p><p className="mt-2 text-sm text-slate-500">אחרי השיחה שנבחרה: {number(journey.afterConversation[key])}</p></Card>)}</div>
    <Card className="p-4"><div className="flex flex-wrap justify-between gap-3 text-sm"><span>סכום הזמנות ששולמו בביקור הזה</span><strong className="text-indigo-950">{!paid ? 'האימות אינו זמין' : journey.revenue.totals.length ? journey.revenue.totals.map(t => money(t.amount, t.currency)).join(' · ') : journey.revenue.missingOrders ? 'סכום חסר' : '0 ₪'}</strong></div><p className="mt-2 text-sm text-slate-500">סכומי הזמנות מלאים בניכוי החזרים שנרשמו. הזמנות שנכשלו או בוטלו מוצגות בציר הזמן ואינן נספרות כרכישה.{journey.revenue?.missingOrders > 0 && ' סכום חלקי: לחלק מההזמנות חסר סכום או מטבע.'}</p></Card>
    {!paid && <p role="status" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">לא ניתן לאמת כרגע תשלומים במערכת ההזמנות. הרכישות והכסף מסומנים כחסרים.</p>}
    <Card className="p-5"><h3 className="font-semibold">ציר הזמן של הסשן</h3><p className="mt-2 text-sm text-slate-500">הפעולות מסודרות לפי הזמן שבו נקלטו. ״מוצר שהומלץ״ מציין שהמוצר הוצג בקונסיירז׳ לפני הפעולה.</p>
      <ol className="mt-5 space-y-4">{journey.steps.map((step, i) => { const Icon = icons[step.kind] || Route; return <li key={`${step.at}-${i}`} className={`relative rounded-xl border p-4 ${step.selected ? 'border-indigo-200 bg-indigo-50' : step.kind === 'purchase' ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200'}`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><Icon className={`h-4 w-4 shrink-0 ${step.kind === 'purchase' ? 'text-emerald-700' : 'text-indigo-600'}`} /><strong className="text-sm break-words">{links(step.url) ? <a href={links(step.url)} target="_blank" rel="noreferrer" className="underline underline-offset-4">{title(step)}</a> : title(step)}</strong><time className="mr-auto text-sm text-slate-500 tabular-nums">{date(step.at)}</time></div>
        <div className="mt-2 flex flex-wrap gap-2 text-sm">{step.beforeConversation && <span className="text-slate-500">לפני השיחה שנבחרה</span>}{step.fromConversation && <span className="font-medium text-indigo-700">מוצר שהומלץ בקונסיירז׳ לפני הפעולה</span>}{step.orderId && <span className="text-slate-500">הזמנה {step.orderId}</span>}</div>
        {step.query && step.kind === 'concierge' && <p className="mt-2 text-sm text-slate-600">{step.query}</p>}
        {step.products?.length > 0 && <p className="mt-2 text-sm text-slate-600">{step.products.map(p => p.name || `מוצר ${p.id}`).join(' · ')}</p>}
        {step.items?.length > 0 && <ul className="mt-2 space-y-1 text-sm text-slate-600">{step.items.map((item, n) => <li key={n}>{item.name || `מוצר ${item.productId}`} · כמות {number(item.quantity)}{item.fromConversation && <span className="text-indigo-700"> · הומלץ בשיחה</span>}</li>)}</ul>}
      </li>; })}</ol>
      {journey.truncated && <p className="mt-4 text-sm text-slate-500">מוצגות 300 הפעולות האחרונות. הספירות כוללות את כל הפעולות שנקלטו בביקור.</p>}
    </Card>
  </div>;
}
export default function CustomerJourneysPanel(props) {
  const { request, ready } = useOptimizer();
  return <CustomerJourneysWorkspace {...props} request={request} ready={ready} />;
}
export function CustomerJourneysWorkspace({ visible, incoming, request, ready }) {
  const [days, setDays] = useState('30'), [input, setInput] = useState(''), [query, setQuery] = useState(''), [page, setPage] = useState(1), [selected, setSelected] = useState(null), [auto, setAuto] = useState(true), [reload, setReload] = useState(0);
  const [list, setList] = useState(null), [detail, setDetail] = useState(null), [loading, setLoading] = useState(false), [detailLoading, setDetailLoading] = useState(false), [error, setError] = useState(''), [detailError, setDetailError] = useState('');
  const params = useMemo(() => new URLSearchParams({ days, page: String(page), query }).toString(), [days, page, query]);
  useEffect(() => { const id = new URLSearchParams(window.location.search).get('journey'); if (id) setSelected(id); }, []);
  useEffect(() => { if (incoming?.conversationId) setSelected(incoming.conversationId); }, [incoming?.nonce, incoming?.conversationId]);
  useEffect(() => { if (!visible || !auto || !ready) return; const timer = setInterval(() => { if (document.visibilityState === 'visible') setReload(v => v + 1); }, 30000); return () => clearInterval(timer); }, [visible, auto, ready]);
  useEffect(() => {
    if (!visible || !ready) return; const controller = new AbortController(); setLoading(true); setError('');
    request(`dashboard/journeys?${params}`, { signal: controller.signal }).then(data => { if (!controller.signal.aborted) { setList(data); setSelected(current => current || data.journeys[0]?.id || null); } }).catch(e => { if (!controller.signal.aborted) setError(e.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [visible, ready, request, params, reload]);
  useEffect(() => {
    if (!visible || !ready || !selected) { setDetailLoading(false); return; } const controller = new AbortController(); setDetailLoading(true); setDetailError('');
    request(`dashboard/journeys/${encodeURIComponent(selected)}`, { signal: controller.signal }).then(data => { if (!controller.signal.aborted) setDetail(data); }).catch(e => { if (!controller.signal.aborted) setDetailError(e.message); }).finally(() => { if (!controller.signal.aborted) setDetailLoading(false); });
    return () => controller.abort();
  }, [visible, ready, request, selected, reload]);
  const choose = id => { setSelected(id); const url = new URL(window.location.href); url.searchParams.set('journey', id); window.history.replaceState(null, '', url.pathname + url.search); };
  const change = (setter, value) => { setter(value); setPage(1); setSelected(null); setDetail(null); setList(null); const url = new URL(window.location.href); url.searchParams.delete('journey'); window.history.replaceState(null, '', url.pathname + url.search); };
  const journey = detail?.id === selected ? detail : null;
  return <div dir="rtl" data-testid="customer-journeys-panel">
    <PageHeader eyebrow="מעקב אחר הסשן" title="מסעות לקוח" subtitle="קליק, הוספה לעגלה ורכישה ששולמה — ברצף אחד של הפעולות בביקור." right={<div className="flex flex-wrap items-center gap-3"><label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} />עדכון כל 30 שניות</label><button className={buttonClass} onClick={() => setReload(v => v + 1)} disabled={!ready || loading || detailLoading}><RefreshCw className={`h-4 w-4 ${loading || detailLoading ? 'animate-spin' : ''}`} />רענון</button></div>} />
    <form className="mb-4 flex flex-wrap gap-3" onSubmit={e => { e.preventDefault(); change(setQuery, input.trim()); }}><input aria-label="חיפוש מסעות לפי החיפוש בחנות" className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white p-3 text-sm" placeholder="חיפוש לפי חיפוש הפתיחה בחנות" maxLength={200} value={input} onChange={e => setInput(e.target.value)} /><select aria-label="טווח מסעות לקוח" className="rounded-xl border border-slate-200 bg-white p-3 text-sm" value={days} onChange={e => change(setDays, e.target.value)}>{[7, 30, 90].map(n => <option key={n} value={n}>{n} ימים</option>)}</select><button className={buttonClass}>חיפוש</button></form>
    {error && <p role="alert" className="mb-4 rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{error}</p>}
    <div className="grid grid-cols-1 xl:grid-cols-[280px_minmax(0,1fr)] gap-4 items-start">
      <Card className="overflow-hidden"><div className="border-b border-slate-100 p-4"><h2 className="font-semibold">סשנים עם קונסיירז׳</h2><p className="mt-2 text-sm text-slate-500">{list ? `${number(list.total)} סשנים · השיחה האחרונה בסינון שנבחר` : 'טוען סשנים…'}</p></div>
        {!list && loading ? <p role="status" className="p-5 text-sm text-slate-500">טוען מסעות…</p> : !list?.journeys.length ? <p className="p-5 text-sm text-slate-500">לא נמצאו סשנים בטווח ובחיפוש שנבחרו.</p> : <ul className="max-h-[65dvh] overflow-y-auto">{list.journeys.map(j => <li key={j.id}><button className={`w-full border-b border-slate-100 p-4 text-right ${selected === j.id ? 'bg-indigo-50 text-indigo-950' : 'hover:bg-slate-50'}`} aria-pressed={selected === j.id} onClick={() => choose(j.id)}><p className="text-sm font-semibold break-words">{j.query || 'קונסיירז׳ בחנות'}</p><p className="mt-2 text-sm text-slate-500">{date(j.startedAt)}</p><p className="mt-1 text-sm text-slate-500">{number(j.conversations)} שיחות בסשן בטווח שנבחר</p></button></li>)}</ul>}
        {list?.totalPages > 1 && <div className="flex items-center justify-between p-3 text-sm"><button aria-label="עמוד קודם במסעות" disabled={page <= 1 || loading} onClick={() => { setPage(p => p - 1); setSelected(null); setDetail(null); setList(null); }} className="p-2 disabled:opacity-30"><ChevronRight className="h-4 w-4" /></button><span>{page} / {list.totalPages}</span><button aria-label="עמוד הבא במסעות" disabled={page >= list.totalPages || loading} onClick={() => { setPage(p => p + 1); setSelected(null); setDetail(null); setList(null); }} className="p-2 disabled:opacity-30"><ChevronLeft className="h-4 w-4" /></button></div>}
      </Card>
      <div className="min-w-0">{detailError ? <p role="alert" className="rounded-xl bg-rose-50 p-5 text-sm text-rose-700">{detailError}</p> : journey ? <CustomerJourneyDetail journey={journey} /> : <Card className="p-8 text-center text-sm text-slate-500">{detailLoading ? 'טוען את הפעולות מהסשן…' : 'בחרו סשן כדי לראות את מסע הלקוח'}</Card>}</div>
    </div>
    {journey?.generatedAt && <p className="mt-4 text-sm text-slate-500">עודכן {date(journey.generatedAt)} · רכישות מאומתות מול מערכת ההזמנות. פעולות ממכשיר אחר אינן משויכות אוטומטית לסשן הזה.</p>}
  </div>;
}
