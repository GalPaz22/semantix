'use client'
import React from 'react';
import { PencilLine } from 'lucide-react';

const date = value => value && Number.isFinite(new Date(value).getTime()) ? new Date(value).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' }) : '—';
export const safeUrl = value => { try { const u = new URL(value); return ['http:', 'https:'].includes(u.protocol) ? u.href : null; } catch { return null; } };

// The messages, answers and product cards of one saved conversation. productNote adds a line under a product card.
export default function ConciergeTranscript({ detail, productNote, onCorrect }) {
  return <>{(detail.transcript || []).map((turn, i) => <div key={i} className="space-y-3">
    {turn.opening ? <p className="text-xs text-center text-slate-400">פתיחה אוטומטית בעקבות החיפוש ״{turn.query || detail.query}״</p> : turn.message && <Bubble customer text={turn.message} />}
    {turn.reply && <Bubble text={turn.reply} />}
    {turn.products?.length > 0 && <div className="flex flex-wrap gap-2">{turn.products.map((p, index) => {
      const link = safeUrl(p.url), picture = safeUrl(p.image), note = productNote?.(p, turn);
      return <a key={`${p.id}-${index}`} href={link || undefined} target={link ? '_blank' : undefined} rel="noreferrer" className={`flex gap-2 items-center rounded-xl border p-2 text-xs max-w-[250px] ${note ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200 bg-white'}`}>{picture && <img src={picture} loading="lazy" alt="" className="w-11 h-11 rounded-lg object-contain bg-white" />}<div className="min-w-0"><p className="font-medium break-words">{p.name || 'מוצר שהוצג'}</p>{p.price != null && <p className="text-slate-500 mt-1">{p.price} ₪</p>}{note && <p className="mt-1 font-semibold text-emerald-800">{note}</p>}</div></a>;
    })}</div>}
    {turn.error && <p className="text-xs text-rose-600">השיחה הסתיימה בשגיאה: {turn.error}</p>}{turn.interrupted && <p className="text-xs text-amber-700">התשובה הופסקה לפני שהושלמה</p>}{turn.at && <p className="text-[11px] text-slate-400 text-center">{date(turn.at)}</p>}
    {turn.reply && onCorrect && <button type="button" className="inline-flex items-center gap-1.5 text-xs text-indigo-600 hover:text-indigo-800" onClick={() => onCorrect(i)}><PencilLine className="h-3.5 w-3.5" />תיקון התשובה הזו</button>}
  </div>)}{(detail.legacy || []).map((m, i) => <Bubble key={i} customer={m.role === 'user'} text={m.text} />)}</>;
}

function Bubble({ customer = false, text }) { return <div className={`flex ${customer ? 'justify-start' : 'justify-end'}`}><div className={`max-w-[90%] px-4 py-3 text-sm whitespace-pre-wrap break-words rounded-2xl leading-relaxed ${customer ? 'bg-indigo-600 text-white rounded-tr-sm' : 'bg-slate-50 border border-slate-200 text-slate-800 rounded-tl-sm'}`}><p className={`text-[11px] mb-1 ${customer ? 'text-indigo-100' : 'text-slate-400'}`}>{customer ? 'לקוח/ה' : 'הקונסיירז׳'}</p>{customer ? text : emphasized(text)}</div></div>; }
// The store widget draws **names** in bold; so does the record of what it showed.
export function emphasized(text) { return String(text || '').split(/(\*\*[^*\n]+\*\*)/g).map((part, i) => (/^\*\*[^*\n]+\*\*$/.test(part) ? <strong key={i}>{part.slice(2, -2)}</strong> : part)); }
