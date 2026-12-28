'use client'
import React from 'react';
import { Wallet } from 'lucide-react';
import { Card } from './ui';

const date = value => new Date(value).toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem' });

export default function SearchRecoveryMetric({ snapshot }) {
  if (!snapshot) return null;
  const money = value => value.toLocaleString('he-IL', { style: 'currency', currency: snapshot.currency, minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const productVisibility = snapshot.comparison === 'current-native-purchased-product-visibility';
  const title = productVisibility ? 'רכישות של מוצרים שלא הופיעו בעמוד הראשון בחיפוש המקורי' : 'רכישות מחיפושים שהחזירו אפס תוצאות בחיפוש המקורי';
  return <Card className="p-5 border-emerald-200 bg-emerald-50/40">
    <div data-testid="search-recovery-metric">
      <div className="flex gap-2 text-sm font-bold text-slate-900"><Wallet className="h-4 w-4 shrink-0" />{title}</div>
      <strong className="mt-3 block text-3xl font-extrabold text-slate-900 tabular-nums" data-testid="search-recovery-amount">{money(snapshot.amount)}</strong>
      {snapshot.units != null && snapshot.distinctProducts != null && (
        <p className="mt-2 text-base font-bold text-emerald-800 tabular-nums" data-testid="search-recovery-products">
          {snapshot.units.toLocaleString('he-IL')} יחידות · {snapshot.distinctProducts.toLocaleString('he-IL')} מוצרים שונים
        </p>
      )}
      <p className="mt-2 text-xs font-semibold text-slate-600">{snapshot.orders} הזמנות · {snapshot.queryCount} ביטויי חיפוש</p>
      {snapshot.attributed && <p className="mt-1 text-xs leading-5 text-slate-600" data-testid="search-attributed-total">
        מתוך {money(snapshot.attributed.amount)} ב־{snapshot.attributed.orders} הזמנות שבהן נרכשו פריטים שנבחרו מתוצאות Semantix
      </p>}
      {productVisibility && <div className="mt-3 space-y-1 text-xs leading-5 text-slate-600" data-testid="search-recovery-breakdown">
        <p>מוצרים שלא נמצאו בחיפוש המקורי · <strong>{money(snapshot.breakdown.missingProduct)}</strong></p>
        <p>מוצרים מהעמוד השני ואילך · <strong>{money(snapshot.breakdown.belowFirstPage)}</strong></p>
      </div>}
      <p className="mt-2 text-xs leading-5 text-slate-500">תמונת מצב ל־{date(snapshot.generatedAt)} · קבועה גם כשמשנים את טווח התאריכים</p>
      <details className="mt-3 text-xs leading-6 text-slate-600">
        <summary className="cursor-pointer font-medium">תקופת המדידה ומשמעות הסכום</summary>
        <p className="mt-2">{productVisibility
          ? `פריטים שנבחרו מתוצאות Semantix ונרכשו. בבדיקת המקורי ב־${date(snapshot.nativeCheck.checkedAt)} המוצר שנרכש היה חסר או נמצא בעמוד מאוחר. לכל פריט ברשימה תועדה גם הוספה לסל לפני התשלום.`
          : `פריטים שנבחרו מתוצאות Semantix ונרכשו. אותם ביטויים החזירו אפס תוצאות בחיפוש המקורי בבדיקה ב־${date(snapshot.generatedAt)}.`}</p>
        {productVisibility && <ul className="mt-3 space-y-2" data-testid="search-recovery-evidence">
          {snapshot.evidence.map((item, index) => <li key={`${item.query}-${index}`}>״{item.query}״ · {item.product}{item.units > 1 && ` × ${item.units}`} · {money(item.amount)}<br />בחיפוש המקורי · {item.nativeRank === null ? 'המוצר לא נמצא' : `מקום ${item.nativeRank}`} · ב־Semantix · מקום {item.semantixRank}</li>)}
        </ul>}
        <p className="mt-2">נכללו ביקורים שבהם החיפוש הראשון היה בין {date(snapshot.window.from)} ל־{date(snapshot.window.cohortThrough)}, עם מעקב של {snapshot.window.followUpHours} שעות מהחיפוש הראשון. הרכישות נמדדו עד {date(snapshot.window.observedUntil)}. השעות לפי שעון ישראל.</p>
        <p className="mt-2">הסכומים כוללים רק פריטים שנלחצו בתוצאות ונרכשו באותו ביקור, ללא משלוח ושאר הסל. ההשוואה לחיפוש המקורי משקפת את יום הבדיקה ואינה מוכיחה תוספת הכנסה.</p>
      </details>
    </div>
  </Card>;
}
