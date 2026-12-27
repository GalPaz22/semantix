'use client'
import React, { useEffect, useRef, useState } from 'react';
import { ListOrdered, Loader2, Search } from 'lucide-react';
import { Card, PageHeader } from './ui';
import { useOptimizer, buttonClass } from './OptimizerContext';

const shekels = n => new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' }).format(n);

// A shopper's view of the Semantix search on Carmella's own catalog. Trying it changes nothing on the site.
export default function CarmellaSearchDemo({ onArrange, incoming }) {
  const { request, dashboard } = useOptimizer();
  const [query, setQuery] = useState('');
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const ticket = useRef(0);
  useEffect(() => { ticket.current = 0; return () => { ticket.current = -1; }; }, []);
  const popular = (dashboard?.report?.top || []).slice(0, 14).map(row => row.query);

  const run = async value => {
    const text = value.trim();
    if (!text || ticket.current < 0) return;
    const mine = ++ticket.current;
    setQuery(text); setLoading(true); setError('');
    try {
      const data = await request('dashboard/search', { method: 'POST', body: JSON.stringify({ query: text, view: 'shopper' }) });
      if (mine === ticket.current) setResult(data);
    } catch (e) {
      if (mine === ticket.current) { setError(e.message); setResult(null); }
    } finally {
      if (mine === ticket.current) setLoading(false);
    }
  };
  // A search opened from the failed searches in analytics.
  useEffect(() => { if (incoming?.query) run(incoming.query); }, [incoming?.nonce]);
  // Keep the engine's order: only the alternatives after the last matching product stand apart.
  const found = result?.products || [];
  const split = found.findLastIndex(p => !p.alternative) + 1;
  const direct = found.slice(0, split), similar = found.slice(split);

  return <div dir="rtl" className="space-y-5">
    <PageHeader eyebrow="CARMELLA × SEMANTIX" title="דמו חיפוש"
      subtitle="חפשו כמו קונה באתר וראו מה החיפוש של Semantix מציג מתוך הקטלוג שלכם. הניסיון כאן לא משנה דבר באתר ולא נספר בנתוני החיפוש." />
    <Card className="p-4 sm:p-5">
      <form onSubmit={e => { e.preventDefault(); run(query); }} className="flex gap-3">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute right-3 top-3 h-5 w-5 text-slate-400" />
          <input type="search" aria-label="חיפוש מוצר" maxLength={200} value={query} onChange={e => setQuery(e.target.value)}
            placeholder="מה מחפשים? למשל: שמן זית, חלב, תפוח אדמה"
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-3 pl-3 pr-10 text-sm outline-none focus:border-indigo-400" />
        </div>
        <button className={buttonClass} disabled={loading || !query.trim()}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}חיפוש
        </button>
      </form>
      {popular.length > 0 && <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="text-xs text-slate-500">מה הלקוחות מחפשים:</span>
        {popular.map(term => <button key={term} type="button" onClick={() => run(term)}
          className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 hover:border-indigo-300 hover:text-indigo-700"><bdi>{term}</bdi></button>)}
      </div>}
    </Card>
    {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{error}</div>}
    <div aria-live="polite" className={loading ? 'opacity-50 transition-opacity' : ''}>
      {!result && loading && <Card className="p-12 text-center text-sm text-slate-500">מחפש בקטלוג…</Card>}
      {result && <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold text-slate-900">
          {direct.length ? <>{direct.length} תוצאות עבור ״<bdi>{result.query}</bdi>״</> : <>לא נמצא מוצר זמין שמתאים בדיוק ל״<bdi>{result.query}</bdi>״</>}
        </h2>
          {onArrange && <button type="button" onClick={() => onArrange(result.query)} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:border-indigo-300 hover:text-indigo-700"><ListOrdered className="h-4 w-4" />סידור התוצאות</button>}
        </div>
        {direct.length > 0 && <Grid products={direct} />}
        {similar.length > 0 && <section className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-600">מוצרים דומים</h3>
          <Grid products={similar} />
        </section>}
      </div>}
    </div>
  </div>;
}

function Grid({ products }) {
  return <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
    {products.map(p => {
      const body = <>
        <div className="flex aspect-square items-center justify-center overflow-hidden rounded-xl bg-white">
          {p.image ? <img src={p.image} alt="" loading="lazy" className="h-full w-full object-contain" /> : <Search className="h-6 w-6 text-slate-200" />}
        </div>
        <p className="mt-3 line-clamp-2 min-h-[2.5rem] text-sm leading-5 text-slate-800">{p.name}</p>
        <p className="mt-2 flex items-baseline gap-2 text-sm">
          {p.price !== null && <strong className="tabular-nums text-slate-900">{shekels(p.price)}</strong>}
          {p.regularPrice !== null && <s className="text-xs tabular-nums text-slate-400">{shekels(p.regularPrice)}</s>}
        </p>
      </>;
      const box = 'block h-full rounded-2xl border border-slate-200/80 bg-white p-3';
      return <li key={p.id}>{p.url
        ? <a href={p.url} target="_blank" rel="noopener noreferrer" className={`${box} transition hover:border-indigo-300 hover:shadow-sm`}>{body}</a>
        : <div className={box}>{body}</div>}</li>;
    })}
  </ul>;
}
