'use client'
import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Loader2, Search } from 'lucide-react';
import { Card, CardHeader, Segmented } from './ui';
import { useOptimizer, buttonClass } from './OptimizerContext';

const PAGE = 8;
const views = [{ id: 'examples', label: 'דוגמאות לתיקון' }, { id: 'all', label: 'הנפוצים ביותר' }];
const fmt = n => n.toLocaleString('he-IL');
const shekels = n => new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' }).format(n);
const day = t => new Date(t).toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric' });

// Searches that end empty on the site today, each beside the live Semantix answer for the same words. Answers are asked
// for only when the list is on screen, two at a time.
export default function CarmellaFailedSearches({ failed, onTry }) {
  const { request } = useOptimizer();
  const [shown, setShown] = useState(PAGE);
  const [answers, setAnswers] = useState({});
  const [seen, setSeen] = useState(false);
  const box = useRef(null), asked = useRef(new Set()), alive = useRef(true);
  const [view, setView] = useState(failed.examples.length ? 'examples' : 'all');
  const list = view === 'examples' ? failed.examples : failed.rows;
  const rows = list.slice(0, shown);

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (seen || !box.current) return;
    const watch = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) setSeen(true); }, { rootMargin: '200px' });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [seen]);

  const ask = async query => {
    asked.current.add(query);
    setAnswers(all => ({ ...all, [query]: undefined }));
    let answer;
    try { answer = await request('dashboard/search', { method: 'POST', body: JSON.stringify({ query, view: 'failed' }) }); }
    catch (e) { answer = { error: e.message }; }
    if (alive.current) setAnswers(all => ({ ...all, [query]: answer }));
  };
  useEffect(() => {
    if (!seen) return;
    const queue = rows.map(r => r.query).filter(q => !asked.current.has(q));
    queue.forEach(q => asked.current.add(q));
    const work = async () => { while (queue.length && alive.current) await ask(queue.shift()); };
    work(); work();
  }, [seen, shown, view, failed]);

  return <div ref={box}><Card>
    <CardHeader title="חיפושים שנכשלים היום באתר, והתיקון האוטומטי של Semantix"
      subtitle="ביטויים שלקוחות חיפשו בחיפוש הקיים של כרמלה וקיבלו אפס תוצאות, ולצדם מה ש‑Semantix מחזיר לאותו ביטוי ברגע זה" />
    <div className="px-5 py-4">
      {!failed.rows.length ? <p className="text-sm text-slate-500">אין דיווחים על חיפושים ללא תוצאות בתקופה זו.</p> : <>
        <div className="grid grid-cols-2 gap-4 rounded-xl bg-slate-50 p-4 md:grid-cols-4">
          {[['חיפושים שנכשלו', fmt(failed.total)],
            ['מתוך החיפושים באתר', failed.searches >= failed.total ? (100 * failed.total / failed.searches).toFixed(1) + '%' : 'אין נתונים'],
            ['לקוחות שנתקלו בכך', fmt(failed.visitors)],
            ['ביטויים שונים', fmt(failed.unique)]]
            .map(([name, value]) => <div key={name}><div className="text-xs text-slate-500">{name}</div>
              <strong className="mt-1 block text-2xl tabular-nums text-slate-900">{value}</strong></div>)}
        </div>
        <p className="mt-3 text-xs leading-5 text-slate-500">
          הדיווח האחרון ב‑{day(failed.last)}. האתר מדווח על כל ביטוי פעם אחת לביקור.
        </p>
        {failed.examples.length > 0 && <div className="mt-5"><Segmented options={views} value={view} onChange={id => { setView(id); setShown(PAGE); }} /></div>}
        <p className="mt-3 text-sm text-slate-600">
          {view === 'examples' ? 'דוגמאות שבחרנו מתוך חיפושים אמיתיים של לקוחות: האתר לא החזיר דבר, אף שיש בחנות מוצר זמין.'
            : 'לפי מספר הלקוחות שחיפשו. חלק מהביטויים הם מוצרים או מותגים שאינם זמינים בחנות, ולכן אין להם התאמה ישירה.'}
        </p>
        <ul className="mt-4">
          {rows.map(row => <Row key={row.query} row={row} answer={answers[row.query]} onTry={onTry} onRetry={() => ask(row.query)} />)}
        </ul>
        {shown < list.length && <button type="button" className={`${buttonClass} mt-4`} onClick={() => setShown(shown + PAGE)}>הצגת ביטויים נוספים</button>}
      </>}
    </div>
  </Card></div>;
}

function Row({ row, answer, onTry, onRetry }) {
  const works = answer?.current > 0;
  return <li className="grid gap-4 border-t border-slate-200 py-5 lg:grid-cols-[14rem_1fr]">
    <div className="min-w-0">
      <strong className="block break-words text-slate-900"><bdi>{row.query}</bdi></strong>
      <p className="mt-1 text-xs text-slate-500">{row.visitors === 1 ? 'לקוח אחד' : fmt(row.visitors) + ' לקוחות'} · {row.count === 1 ? 'חיפוש אחד' : fmt(row.count) + ' חיפושים'}</p>
      <p className={`mt-3 inline-block rounded-md px-2 py-1 text-xs ${works ? 'bg-slate-100 text-slate-700' : 'bg-rose-50 text-rose-700'}`}>
        {works ? answer.current === 1 ? 'באתר עכשיו: תוצאה אחת' : `באתר עכשיו: ${fmt(answer.current)} תוצאות` : answer?.current === 0 ? 'באתר עכשיו: 0 תוצאות' : 'באתר: 0 תוצאות'}</p>
    </div>
    <div className="min-w-0" aria-live="polite">
      {!answer ? <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />בודק ב‑Semantix…</p>
        : answer.error ? <p className="text-sm text-rose-700">{answer.error} <button type="button" onClick={onRetry} className="underline">לנסות שוב</button></p>
        : <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className={answer.direct ? 'font-medium text-emerald-700' : 'text-slate-600'}>
              {answer.direct ? (answer.direct === 1 ? 'Semantix: תוצאה אחת' : `Semantix: ${fmt(answer.direct)} תוצאות`)
                : answer.similar ? 'אין התאמה ישירה, מוצגים מוצרים אחרים במקום עמוד ריק' : 'גם Semantix לא מצא מוצר זמין'}</span>
            {onTry && <button type="button" onClick={() => onTry(row.query)} className="inline-flex items-center gap-1 text-indigo-700 hover:underline">לכל התוצאות<ArrowLeft className="h-3.5 w-3.5" /></button>}
          </div>
          <ul className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
            {answer.products.map(p => <li key={p.id} className="flex min-w-0 items-center gap-3">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white">
                {p.image ? <img src={p.image} alt="" loading="lazy" className="h-full w-full object-contain" /> : <Search className="h-4 w-4 text-slate-300" />}</span>
              <span className="min-w-0 text-xs leading-5">
                <span className="line-clamp-2 text-slate-800">{p.name}</span>
                {p.price !== null && <span className="tabular-nums text-slate-500">{shekels(p.price)}</span>}</span>
            </li>)}
          </ul>
        </>}
    </div>
  </li>;
}
