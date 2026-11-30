'use client'
import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import ConciergeTranscript from './ConciergeTranscript';

const DAY = 86400000;
const dateTime = value => new Date(value).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const money = (amount, currency) => new Intl.NumberFormat('he-IL', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(amount);
const highlights = { purchase: 'הוצג כאן מוצר שנרכש', cart: 'הוצג כאן מוצר שנוסף לעגלה', click: 'הוצג כאן מוצר שהוקלק' };
const rank = { purchase: 3, cart: 2, click: 1 };

// What the shopper did with a product within 24 hours after this answer presented it.
export function productOutcome(journey, product, turn) {
  const shownAt = Date.parse(turn.finishedAt || turn.at);
  const after = at => !Number.isFinite(shownAt) || (Date.parse(at) >= shownAt && Date.parse(at) - shownAt <= DAY);
  const same = item => item.productId === String(product.id);
  const done = [
    journey.clicked.some(p => same(p) && after(p.at)) && 'הוקלק',
    journey.carted.some(p => same(p) && after(p.at)) && 'נוסף לעגלה',
    journey.orders.some(o => o.paid && after(o.at) && o.items.some(same)) && 'נרכש',
  ].filter(Boolean);
  return done.length ? done.join(' · ') : null;
}

export default function JourneyConversation({ journey, request, onClose }) {
  const conversations = journey.conversations;
  // Open on the conversation that led furthest.
  const [selected, setSelected] = useState(() => conversations.reduce((best, c) => (rank[c.highlight] || 0) > (rank[best.highlight] || 0) ? c : best, conversations[0]).id);
  const [detail, setDetail] = useState(null), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  const close = useRef(null), list = useRef(null);
  // A long list opens scrolled to the chosen conversation.
  useEffect(() => { const box = list.current, chosen = box?.querySelector('[aria-pressed="true"]'); if (chosen) box.scrollTop += chosen.getBoundingClientRect().top - box.getBoundingClientRect().top; }, []);
  useEffect(() => {
    const opener = document.activeElement, overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    close.current?.focus();
    const escape = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', escape);
    return () => { window.removeEventListener('keydown', escape); document.body.style.overflow = overflow; opener?.focus?.(); };
  }, [onClose]);
  useEffect(() => {
    const controller = new AbortController();
    setDetail(null); setError('');
    request(`concierge/conversations/${encodeURIComponent(selected)}`, { signal: controller.signal })
      .then(next => { if (!controller.signal.aborted) setDetail(next); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [selected, request, attempt]);
  const paid = journey.orders.filter(o => o.paid);
  const empty = detail && !detail.transcript?.length && !detail.legacy?.length;
  return <div dir="rtl" className="fixed inset-0 z-[60] flex justify-end bg-slate-900/40" onClick={onClose}>
    <div role="dialog" aria-modal="true" aria-label="השיחה עם הקונסיירז׳" data-testid="journey-conversation" className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
      <header className="border-b border-slate-100 p-4">
        <div className="flex items-center justify-between gap-3"><h2 className="font-semibold text-slate-900">השיחה עם הקונסיירז׳</h2><button ref={close} type="button" aria-label="סגירה" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" onClick={onClose}><X className="h-5 w-5" /></button></div>
        <p className="mt-1 text-sm leading-6 text-slate-600">מוצרים שהוקלקו: {journey.clicked.length} · נוספו לעגלה: {journey.carted.length} · {paid.length ? paid.map(o => o.amount != null && o.currency ? `רכישה: ${money(o.amount, o.currency)}` : 'רכישה').join(', ') : 'ללא רכישה ששולמה'}</p>
        {conversations.length > 1 && <div ref={list} className="mt-3 flex max-h-32 flex-col gap-1.5 overflow-y-auto" aria-label="בחירת שיחה">{conversations.map(c => <button key={c.id} type="button" aria-pressed={selected === c.id} onClick={() => setSelected(c.id)} className={`flex shrink-0 flex-wrap items-baseline gap-x-2 rounded-lg border px-3 py-2 text-right text-xs ${selected === c.id ? 'border-indigo-400 bg-indigo-50' : 'border-slate-200 hover:bg-slate-50'}`}><bdi dir="ltr" className="tabular-nums text-slate-500">{dateTime(c.at)}</bdi><bdi className="text-slate-800">{c.query || 'שיחת קונסיירז׳'}</bdi>{c.highlight && <span className="font-semibold text-emerald-700">{highlights[c.highlight]}</span>}</button>)}</div>}
      </header>
      <div className="flex-1 space-y-5 overflow-y-auto p-4" aria-label="תמליל השיחה">
        {error ? <div role="alert" className="text-sm text-rose-700"><p>{error}</p><button type="button" className="mt-2 font-medium underline" onClick={() => setAttempt(v => v + 1)}>לנסות שוב</button></div>
          : !detail ? <p role="status" className="p-8 text-center text-sm text-slate-500">טוען את השיחה…</p>
          : empty ? <p className="text-sm text-slate-500">לשיחה הזו לא נשמר תמליל.</p>
          : <ConciergeTranscript detail={detail} productNote={(product, turn) => productOutcome(journey, product, turn)} />}
      </div>
    </div>
  </div>;
}
