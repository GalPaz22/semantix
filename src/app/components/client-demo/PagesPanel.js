'use client'
import React, { useState } from 'react';
import { useOptimizer, useOptimizerResource, ResourceState } from './OptimizerContext';
import { Card, CardHeader, fmt } from './ui';

// Pages and popular journeys between pages, from the browsing beacon (dashboard/pages → lib/store-brain/pages.js).
const num = (n) => (n == null ? '–' : fmt(Math.round(n)));
const pct = (n) => (n == null ? '–' : `${n}%`);
const secs = (n) => (n == null ? '–' : n >= 60 ? `${Math.floor(n / 60)}:${String(Math.round(n % 60)).padStart(2, '0')} דק׳` : `${Math.round(n)} שנ׳`);

function Path({ p }) {
  return <span className="inline-flex flex-wrap items-center gap-1">{String(p).split(' ← ').map((s, i, a) => <React.Fragment key={i}>
    <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">{s}</span>
    {i < a.length - 1 && <span className="text-xs text-slate-400">←</span>}
  </React.Fragment>)}</span>;
}

function Bars({ rows, label, value, bar, hot, empty = 'אין נתונים', limit = 8 }) {
  if (!rows?.length) return <div className="px-5 pb-5 text-sm text-slate-400">{empty}</div>;
  const shown = rows.slice(0, limit);
  const max = Math.max(...shown.map(bar), 1);
  return <ul className="space-y-2.5 px-5 pb-5">{shown.map((r, i) => <li key={i}>
    <div className="flex items-start justify-between gap-3 text-[13px]"><span className="min-w-0 text-slate-700">{label(r)}</span><span className="shrink-0 tabular-nums text-slate-600">{value(r)}</span></div>
    <div className="mt-1 h-1 rounded bg-slate-100"><div className={`h-1 rounded ${hot && hot(r) ? 'bg-rose-500' : 'bg-indigo-500'}`} style={{ width: `${(100 * bar(r)) / max}%` }} /></div>
  </li>)}</ul>;
}

const Note = ({ children }) => <p className="px-5 pb-5 text-xs leading-relaxed text-slate-400">{children}</p>;

export default function PagesPanel({ visible }) {
  const { dashboard } = useOptimizer();
  const [days, setDays] = useState(dashboard?.defaultDays === 30 ? 30 : 7);
  const [tab, setTab] = useState('all');
  const { data: p, error, loading } = useOptimizerResource(`dashboard/pages?days=${days}`, { enabled: visible });
  const seg = (items, value, set) => <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">{items.map(([k, l]) => <button key={k} type="button" onClick={() => set(k)} aria-pressed={value === k}
    className={`rounded-md px-3 py-1 text-xs ${value === k ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>{l}</button>)}</div>;

  const state = <ResourceState loading={loading} error={error} empty={!p ? 'אין נתונים' : null} />;
  const header = <div className="flex flex-wrap items-center justify-between gap-3">
    <div><h2 className="text-lg font-semibold text-slate-900">דפים ומסעות באתר</h2><p className="text-[13px] text-slate-500">אילו דפים הכי נצפים, איפה ביקורים מתחילים ונגמרים, ואילו מסלולים בין דפים הכי נפוצים.</p></div>
    {seg([[7, '7 ימים'], [30, '30 ימים'], [90, '90 ימים']], days, setDays)}
  </div>;
  if (!p || loading || error) return <div className="space-y-4">{header}{state}</div>;
  if (!p.tracked) return <div className="space-y-4">{header}<Card className="p-6 text-sm text-slate-600">עוד אין צפיות בדפים בתקופה הזו. הן מגיעות מסקריפט הגלישה של התוסף, דף אחד בכל פעם שגולש עוזב דף, ויופיעו כאן אחרי ההתקנה.</Card></div>;

  const list = tab === 'products' ? p.top_products : tab === 'categories' ? p.top_categories : p.top_pages;
  const figs = [
    { k: 'צפיות בדפים', v: num(p.page_views), s: `${num(p.visits)} ביקורים · ${num(p.visitors)} מבקרים` },
    { k: 'דפים לביקור', v: String(p.pages_per_visit), s: `חציון ${num(p.median_pages_per_visit)}` },
    { k: 'ביקור של דף אחד', v: pct(p.bounce_pct), alert: p.bounce_pct >= 60 },
    { k: 'הגיעו לקופה', v: pct(p.visits_reached_checkout_pct), s: `${pct(p.visits_ordered_pct)} הזמינו` },
  ];
  return <div className="space-y-4">
    {header}
    <Card className="grid grid-cols-2 divide-x divide-x-reverse divide-slate-100 md:grid-cols-4">{figs.map((f) => <div key={f.k} className="p-5">
      <div className="text-xs text-slate-500">{f.k}</div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${f.alert ? 'text-rose-600' : 'text-slate-900'}`}>{f.v}</div>
      {f.s && <div className="mt-0.5 text-xs text-slate-400">{f.s}</div>}
    </div>)}</Card>

    <Card>
      <CardHeader title="המסעות הפופולריים" subtitle="כל ביקור לפי סוגי הדפים שעבר בהם, עד 5 צעדים" />
      <div className="overflow-x-auto px-5 pt-3"><table className="w-full text-[13px]">
        <thead><tr className="border-b border-slate-100 text-right text-xs text-slate-400"><th className="py-2 font-medium">מסלול</th><th className="py-2 font-medium">ביקורים</th><th className="py-2 font-medium">מכלל הביקורים</th><th className="py-2 font-medium">זמן בביקור</th></tr></thead>
        <tbody>{(p.top_journeys || []).map((j) => <tr key={j.path} className="border-b border-slate-50">
          <td className="py-2 pl-3"><Path p={j.path} /></td><td className="py-2 font-semibold tabular-nums">{num(j.visits)}</td><td className="py-2 tabular-nums">{pct(j.share_pct)}</td>
          <td className="py-2 tabular-nums">{j.avg_minutes < 1 ? `${Math.round(j.avg_minutes * 60)} שנ׳` : `${j.avg_minutes} דק׳`}</td>
        </tr>)}</tbody>
      </table></div>
      {!p.top_journeys?.length && <div className="px-5 pt-3 text-sm text-slate-400">עוד אין ביקורים של יותר מדף אחד</div>}
      <Note>ביקור נגמר אחרי 30 דקות בלי פעילות; צעדים זהים ברצף מאוחדים (מוצר ×3). ביקורים של דף אחד לא נספרים כאן. מסלול שנגמר בהזמנה אינו הוכחה שהדפים גרמו לה.</Note>
    </Card>

    <div className="grid gap-4 lg:grid-cols-2">
      <Card><CardHeader title="מסעות לפי קטגוריה" subtitle="אותם מסעות, עם שם הקטגוריה" /><div className="pt-4"><Bars rows={p.top_named_journeys} empty="אין ביקורים שעברו בקטגוריה" limit={6} label={(r) => <Path p={r.path} />} value={(r) => <><b>{num(r.visits)}</b>{r.ordered ? ` · ${num(r.ordered)} הזמינו` : ''}</>} bar={(r) => r.visits} /></div></Card>
      <Card><CardHeader title="מסעות שנגמרו בהזמנה" subtitle="ביקורים שהגיעו לדף התודה" /><div className="pt-4"><Bars rows={p.ordering_journeys} empty="אין עדיין ביקור שהגיע לדף התודה" limit={6} label={(r) => <Path p={r.path} />} value={(r) => <b>{num(r.orders)}</b>} bar={(r) => r.orders} /></div></Card>
    </div>

    <Card><CardHeader title="מעברים בין דפים" subtitle="מאיזה דף לאיזה דף עוברים הכי הרבה" /><div className="pt-4"><Bars rows={p.top_moves} limit={10} label={(r) => <Path p={`${r.from} ← ${r.to}`} />} value={(r) => <b>{num(r.moves)}</b>} bar={(r) => r.moves} /></div></Card>

    <Card>
      <CardHeader title="הדפים" subtitle="צפיות, זמן צפייה פעיל, גלילה, כניסות ויציאות" right={seg([['all', 'הכול'], ['products', 'מוצרים'], ['categories', 'קטגוריות']], tab, setTab)} />
      <div className="overflow-x-auto px-5 pt-3"><table className="w-full whitespace-nowrap text-[13px]">
        <thead><tr className="border-b border-slate-100 text-right text-xs text-slate-400">{['דף', 'סוג', 'צפיות', 'מבקרים', 'זמן', 'גלילה', 'כניסות', 'יציאות', 'ביקורים שהזמינו'].map((h) => <th key={h} className="py-2 pl-3 font-medium">{h}</th>)}</tr></thead>
        <tbody>{(list || []).map((r, i) => <tr key={i} className="border-b border-slate-50 tabular-nums">
          <td className="max-w-[320px] truncate py-2 pl-3 text-slate-800" title={r.path || r.page}>{r.page}</td><td className="py-2 pl-3 text-slate-500">{r.type_label}</td>
          <td className="py-2 pl-3 font-semibold">{num(r.views)}</td><td className="py-2 pl-3">{num(r.visitors)}</td><td className="py-2 pl-3">{secs(r.avg_seconds)}</td>
          <td className="py-2 pl-3">{r.avg_scroll_pct == null ? '–' : `${r.avg_scroll_pct}%`}</td><td className="py-2 pl-3">{num(r.entries)}</td>
          <td className={`py-2 pl-3 ${r.exit_pct > 70 && r.type !== 'thankyou' && r.views >= 5 ? 'font-semibold text-rose-600' : ''}`}>{pct(r.exit_pct)}</td><td className="py-2 pl-3">{num(r.visits_that_ordered)}</td>
        </tr>)}</tbody>
      </table></div>
      {!list?.length && <div className="px-5 pt-3 text-sm text-slate-400">אין נתונים</div>}
      <Note>זמן = זמן צפייה פעיל בממוצע (רק כשהלשונית גלויה והגולש פעיל). יציאה = הדף האחרון של הביקור. אדום = מעל 70% יציאות.</Note>
    </Card>

    <div className="grid gap-4 lg:grid-cols-2">
      <Card><CardHeader title="דפי כניסה" subtitle="איפה ביקורים מתחילים" /><div className="pt-4"><Bars rows={p.landing_pages} label={(r) => `${r.page} · ${r.type_label}`} value={(r) => <><b>{num(r.entries)}</b> · {pct(r.bounce_pct)} עזבו מיד</>} bar={(r) => r.entries} hot={(r) => r.bounce_pct > 80} /></div></Card>
      <Card><CardHeader title="דפי יציאה" subtitle="איפה ביקורים נגמרים" /><div className="pt-4"><Bars rows={p.exit_pages} label={(r) => `${r.page} · ${r.type_label}`} value={(r) => <><b>{num(r.exits)}</b> · {pct(r.exit_pct)}</>} bar={(r) => r.exits} hot={(r) => r.exit_pct > 70} /></div></Card>
    </div>
  </div>;
}
