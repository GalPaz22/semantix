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
    <div className="grid items-start gap-5 xl:grid-cols-3">
      <Card className="xl:col-span-2">
        <CardHeader title="השאילתות הנפוצות" subtitle="עד 25 שאילתות לפי מספר חיפושים וחלקן מתוך הקבוצה שנבחרה" />
        <div className="px-5 py-4">
          <Segmented options={groups} value={group} onChange={select} />
          <div className="my-4 text-sm text-slate-500">{fmt(current.total)} חיפושים · {fmt(current.unique)} שאילתות שונות · {fmt(current.complex)} חיפושים שסומנו כמורכבים</div>
          {!current.total && <p>אין חיפושים בקבוצה בתקופה זו</p>}
          {current.top.map(row => <div key={row.query} className="grid grid-cols-[1fr_auto_auto] items-center gap-4 border-t py-3 text-sm tabular-nums">
            <div className="min-w-0 break-words"><bdi>{row.query}</bdi>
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
