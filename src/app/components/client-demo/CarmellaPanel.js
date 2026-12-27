'use client'
import React, { useState } from 'react';
import { Card, CardHeader, Segmented, PageHeader } from './ui';
import { ResourceState, useOptimizer, buttonClass } from './OptimizerContext';

const ranges = [1, 7, 30, 90].map(id => ({ id, label: id === 1 ? '24 שעות' : id + ' ימים' }));
const groups = ['הכול', 'חיפוש קיים', 'Semantix'].map((label, id) => ({ label, id }));
const fmt = n => n.toLocaleString('he-IL');

export default function CarmellaPanel() {
  const { dashboard, days, setDays, refresh, loading, error } = useOptimizer();
  const [group, select] = useState(0);
  const report = dashboard.report;
  const current = group ? report.arms[group - 1] : report;
  const tagged = report.arms.reduce((sum, arm) => sum + arm.total, 0);
  return <div dir="rtl" className="space-y-6">
    <PageHeader eyebrow="CARMELLA × SEMANTIX" title="מה מחפשים בכרמלה?"
      subtitle="שאילתות שהתקבלו בתקופה שנבחרה, כולל חיפושים חוזרים."
      right={<div className="flex flex-wrap gap-2">
        <Segmented options={ranges} value={days} onChange={setDays} />
        <button className={buttonClass} disabled={loading} onClick={refresh}>רענון</button>
      </div>} />
    <ResourceState loading={loading} error={error} />
    <section className="rounded-2xl bg-slate-950 p-6 text-white">
      <div className="grid grid-cols-2 gap-5 md:grid-cols-4">
        {[['סך החיפושים', report.total], ['שאילתות שונות', report.unique],
          ['A · חיפוש קיים', report.arms[0].total], ['B · Semantix', report.arms[1].total]]
          .map(([name, count]) => <div key={name}><div className="text-sm text-slate-300">{name}</div>
            <strong className="mt-2 block text-3xl tabular-nums">{fmt(count)}</strong></div>)}
      </div>
      <p className="mt-5 border-t border-white/15 pt-4 text-sm text-slate-300">
        {fmt(report.total - tagged)} חיפושים ללא שיוך לגרסה. נתוני A/B מציגים ספירת שאילתות לפי תגית בלבד ואינם מעידים על המרה או על גרסה מנצחת.
      </p>
    </section>
      <SearchConversions key={days} funnel={report.funnel} />
    <div className="grid items-start gap-5 xl:grid-cols-3">
      <Card className="xl:col-span-2">
        <CardHeader title="השאילתות הנפוצות" subtitle="עד 25 שאילתות לפי מספר חיפושים וחלקן מתוך הקבוצה שנבחרה, ולכל אחת המוצר שהכי הקליקו עליו" />
        <div className="px-5 py-4">
          <Segmented options={groups} value={group} onChange={select} />
          <div className="my-4 text-sm text-slate-500">{fmt(current.total)} חיפושים · {fmt(current.unique)} שאילתות שונות · {fmt(current.complex)} חיפושים שסומנו כמורכבים</div>
          {!current.total && <p>אין חיפושים בקבוצה בתקופה זו</p>}
          {current.top.map(row => <div key={row.query} className="grid grid-cols-[1fr_auto_auto] items-center gap-4 border-t py-3 text-sm tabular-nums">
            <div className="min-w-0 break-words"><bdi>{row.query}</bdi>
              {row.product && <p className="mt-1 text-xs text-slate-500">הכי מוקלק: <TopProduct product={row.product} /></p>}
              <div className="mt-2 h-1 rounded bg-indigo-400" style={{ width: 100 * row.count / current.top[0].count + '%' }} />
            </div>
            <strong>{fmt(row.count)}</strong><span className="w-14 text-left text-slate-500">{(100 * row.count / current.total).toFixed(1)}%</span>
          </div>)}
        </div>
      </Card>
      <Card>
        <CardHeader title="חיפושים ללא תוצאות" subtitle="עד 10 דיווחים אחרונים מכל הגרסאות לפי שעון ישראל" />
        <div className="divide-y px-5 pb-4 text-sm">
          {!report.misses.length && <p className="py-4">אין דיווחים בתקופה זו</p>}
          {report.misses.map((row, i) => <div key={i} className="flex justify-between gap-3 py-3">
            <bdi className="min-w-0 break-words">{row.query}</bdi>
            <time className="shrink-0 text-slate-500">{new Date(row.last_seen).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day:'numeric', month:'numeric', hour:'2-digit', minute:'2-digit' })}</time>
          </div>)}
        </div>
      </Card>
    </div>
  </div>;
}

function TopProduct({ product }) {
  const name = <bdi>{product.name}</bdi>;
  return <>{product.url ? <a href={product.url} target="_blank" rel="noopener noreferrer" className="text-indigo-700 hover:underline">{name}</a> : name}
    <span className="whitespace-nowrap text-slate-500"> · {product.clicks === 1 ? 'קליק אחד' : fmt(product.clicks) + ' קליקים'}</span></>;
}
const day = t => new Date(t).toLocaleDateString('he-IL', {timeZone:'Asia/Jerusalem'});
const stages = [['click','קליק על מוצר'], ['cart','הוספה לסל'], ['purchase','רכישה']];
function SearchConversions({ funnel }) {
  const [selection, setSelection] = useState(1);
  const [limit, setLimit] = useState(15);
  const [a,b] = funnel;
  const terms = funnel[selection - 1].converted;
  return <Card className="p-5 space-y-5">
    <h2 className="text-xl font-semibold">חיפושים שהובילו לפעולה</h2>
    {a.total > 0 && b.total > 0 && (a.last < b.first || b.last < a.first) &&
      <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">תקופות הפעילות אינן חופפות. אי אפשר להסיק מהפערים איזו גרסה עדיפה.</p>}
    <div className="grid gap-4 md:grid-cols-2">
      {funnel.map((row,i) => <section key={i} className="rounded-xl border border-slate-200 p-4">
        <h3 className="font-semibold">{groups[i+1].label} · {fmt(row.total)} חיפושים מדידים</h3>
        {!!row.total && <p className="my-2 text-xs text-slate-500">{day(row.first)} עד {day(row.last)}</p>}
        {stages.map(([key,label]) => <div key={key} className="flex justify-between border-t py-3 text-sm">
          <span>{label}</span><strong className="tabular-nums">{row[key] == null || !row.total ? 'אין נתונים' :
            <bdi dir="ltr">{fmt(row[key])} · {(100 * row[key] / row.total).toFixed(1)}%</bdi>}</strong>
        </div>)}
      </section>)}
    </div>
    <p className="text-sm leading-6 text-slate-600">כל אחוז מחושב מתוך החיפושים הייחודיים עם מזהי חיפוש, ביקור ומשתמש תואמים בגרסה. כל חיפוש נספר פעם אחת לכל פעולה, גם אם בוצעה מספר פעמים. הוספה לסל לפי דיווח האתר. רכישה לפי הזמנה שהושלמה וקושרה לחיפוש. המוצר הכי מוקלק נספר מתוך אותם חיפושים, פעם אחת לכל חיפוש.</p>
    {a.purchase == null && b.purchase == null && <p className="text-sm text-amber-900">אין דיווחי רכישה שניתן לקשר לחיפושים בתקופה זו.</p>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="font-semibold">שאילתות שהובילו לפעולה</h3>
      <Segmented options={groups.slice(1)} value={selection} onChange={id => {setSelection(id); setLimit(15);}} />
    </div>
    {terms.length ? <div className="overflow-x-auto">
      <table className="w-full text-right text-sm tabular-nums">
        <thead><tr>{['שאילתה','המוצר הכי מוקלק','חיפושים','קליק','סל','רכישה'].map(title => <th key={title} className="p-2">{title}</th>)}</tr></thead>
        <tbody>{terms.slice(0, limit).map(row => <tr key={row.query} className="border-t">
          <td className="max-w-xs break-words p-2"><bdi>{row.query}</bdi></td>
          <td className="max-w-xs break-words p-2">{row.product ? <TopProduct product={row.product} /> : '—'}</td>
          {['total','click','cart','purchase'].map(key => <td key={key} className="p-2">{row[key] == null ? '—' : fmt(row[key])}</td>)}
        </tr>)}</tbody>
      </table>
      {terms.length > limit && <button className={buttonClass} onClick={() => setLimit(limit+25)}>הצגת שאילתות נוספות</button>}
    </div> : <p className="text-sm text-slate-500">לא נמצאו פעולות מקושרות בגרסה זו.</p>}
  </Card>;
}
