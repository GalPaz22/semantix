'use client'
import { MessagesSquare, Users, MousePointerClick, ShoppingCart, ShoppingBag, Wallet } from 'lucide-react';
import { Card } from './ui';
const number = value => value == null ? '—' : value.toLocaleString('he-IL');
const money = revenue => !revenue ? '—' : revenue.orders === 0 ? '0' : revenue.totals.length ? revenue.totals.map(total => new Intl.NumberFormat('he-IL', { style: 'currency', currency: total.currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(total.amount)).join(' · ') : '—';
const percent = value => value == null ? '—' : `${(value * 100).toLocaleString('he-IL', { maximumFractionDigits: 1 })}%`;

export default function GarminConciergeImpact({ data }) {
  const { coverage, recommended, revenue, recommendedRevenue, followUp } = data;
  const verified = data.paymentVerification?.status === 'ok';
  const excludedLabels = { failed: 'כשל בתשלום', cancelled: 'ביטול', refunded: 'החזר מלא', pending: 'ממתינות לתשלום', 'on-hold': 'ממתינות לאישור', unknown: 'ללא סטטוס מאומת' };
  const stages = [
    [MousePointerClick, 'המשיכו לקליק', data.clickVisits, data.clickRate, recommended.clickVisits],
    [ShoppingCart, 'המשיכו לעגלה', data.cartVisits, data.cartRate, recommended.cartVisits],
    [ShoppingBag, 'המשיכו לרכישה ששולמה', data.purchaseRate == null ? null : data.purchaseVisits, data.purchaseRate, data.purchaseRate == null ? null : recommended.purchaseVisits],
  ];
  return <section aria-label="ביצועי הקונסיירז׳" data-testid="garmin-concierge-impact" className="mb-5 rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4 sm:p-5">
    <div className="flex items-center gap-2"><MessagesSquare className="h-5 w-5 text-indigo-600" /><h2 className="font-semibold text-slate-900">ביצועי הקונסיירז׳</h2></div>
    <p className="mt-2 mb-4 text-sm text-slate-600">כמה ביקורים המשיכו לקליק, לעגלה ולרכישה אחרי הפעלת הקונסיירז׳, בטווח התאריכים שנבחר.</p>
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
      <Card className="p-4"><div className="flex items-center gap-2 text-sm text-slate-600"><Wallet className="h-4 w-4 shrink-0" />סכום הזמנות ששולמו אחרי קונסיירז׳</div>
        <div className="mt-3 text-3xl font-bold text-indigo-950 tabular-nums break-words">{money(revenue)}</div>
        <p className="mt-2 text-sm text-slate-500">{revenue ? `${number(revenue.orders)} הזמנות ששולמו באותו ביקור · ${number(revenue.measuredOrders)} עם סכום ומטבע${revenue.missingOrders ? ' · סכום חלקי' : ''}` : 'אימות סכומי התשלום אינו זמין כרגע'}</p>
        <div className="mt-3 border-t border-slate-100 pt-3 text-sm text-slate-700"><strong>{money(recommendedRevenue)}</strong> מתוכן בהזמנות שכללו מוצר שהומלץ בשיחה</div>
      </Card>
      <Card className="p-4"><div className="flex items-center gap-2 text-sm text-slate-600"><Users className="h-4 w-4" />ביקורים עם קונסיירז׳</div><div className="mt-3 text-3xl font-bold text-indigo-950 tabular-nums">{number(data.visits)}</div><p className="mt-2 text-sm text-slate-500">{number(data.engagedVisits)} עם דיאלוג · {number(data.recommendationVisits)} עם מוצרים שהומלצו</p></Card>
      {stages.map(([Icon, label, count, rate, matched]) => <Card key={label} className="p-4">
        <div className="flex items-center gap-2 text-sm text-slate-600"><Icon className="h-4 w-4" />{label}</div>
        <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1"><strong className="text-3xl text-indigo-950 tabular-nums">{number(count)}</strong><span className="text-lg font-semibold text-indigo-600 tabular-nums">{percent(rate)}</span></div>
        <p className="mt-2 text-sm text-slate-500">{count == null ? (verified ? 'לא נקלטו רכישות בטווח שנבחר' : 'אימות התשלום אינו זמין כרגע') : `מתוך ${number(data.visits)} ביקורים עם קונסיירז׳`}</p>
        <div className="mt-3 border-t border-slate-100 pt-3 text-sm text-slate-700"><strong className="tabular-nums">{number(matched)}</strong> מתוכם למוצר שהומלץ בשיחה</div>
      </Card>)}
    </div>
    {followUp?.revenue && <div className="mt-4 rounded-xl border border-indigo-100 bg-white/70 p-4 text-sm leading-6 text-slate-700">
      <p><strong>כולל רכישות מאוחרות — עד 24 שעות מההפעלה:</strong> {number(followUp.revenue.orders)} הזמנות ששולמו בסך <strong>{money(followUp.revenue)}</strong>{followUp.revenue.missingOrders ? ' · סכום חלקי' : ''}.</p>
      <p>מתוכן {number(followUp.recommendedRevenue.orders)} הזמנות שכללו מוצר שהומלץ בשיחה, בסך <strong>{money(followUp.recommendedRevenue)}</strong>{followUp.recommendedRevenue.missingOrders ? ' · סכום חלקי' : ''}. הסכומים כוללים את ההזמנות מאותו ביקור ואינם מתווספים אליהן.</p>
    </div>}
    {!verified && <p role="status" className="mt-3 text-sm text-amber-800">לא ניתן לאמת כרגע תשלומים במערכת ההזמנות. סכומי ההכנסות וההמרה לרכישה אינם מוצגים עד לאימות.</p>}
    {data.paymentVerification?.excludedOrders > 0 && <p className="mt-3 text-sm text-slate-600">הוחרגו מהכסף ומספירת הרכישות {number(data.paymentVerification.excludedOrders)} הזמנות ללא תשלום מאומת ({Object.entries(data.paymentVerification.excludedStatuses).map(([status, count]) => `${excludedLabels[status] || 'סטטוס אחר'}: ${number(count)}`).join(' · ')}).</p>}
    <p className="mt-4 text-sm leading-6 text-slate-600">כל שלב נספר פעם אחת לביקור, אחרי ההפעלה ובאותו ביקור. ההתאמה למוצר שהומלץ דורשת שהמוצר הוצג בשיחה לפני הפעולה, וברכישה — הופיע בפריטי ההזמנה.</p>
    {data.visits === 0 && <p role="status" className="mt-3 text-sm text-slate-600">לא נמצאו ביקורים מזוהים עם קונסיירז׳ בטווח שנבחר.</p>}
    <details className="mt-2 text-sm leading-6 text-slate-500"><summary className="cursor-pointer">איך נספרות ההמרות</summary>
      <p className="mt-2">ביקור מסתיים אחרי יותר מ־30 דקות ללא פעילות שנמדדה. פעולות שקדמו להפעלה או התרחשו בביקור אחר אינן נספרות. כל שלב נמדד בנפרד, ולכן רכישה יכולה להופיע גם ללא קליק או הוספה לעגלה שנקלטו.</p>
      <p>המספר הראשי כולל פעולות בחנות אחרי ההפעלה; השורה התחתונה מציגה התאמה למוצרים שהומלצו. מקור הקליק אינו מסומן בנפרד, ולכן גם התאמה למוצר אינה מוכיחה שהקליק בוצע מתוך השיחה. הפעלה יכולה להיות אוטומטית. הנתונים אינם מודדים תוספת מכירות שנגרמה מהקונסיירז׳.</p>
      <p>הסכומים הם מלוא סכום ההזמנה ששולם, בניכוי החזרים שנרשמו במערכת ההזמנות, כולל מוצרים שלא הומלצו בשיחה. הזמנה נספרת פעם אחת גם אם דווחה כמה פעמים או עם מזהים שונים. סכומים ללא מטבע או סכום תקין אינם נכללים בסכום ומסומנים כחלקיים. מטבעות שונים מוצגים בנפרד.</p>
      <p>העגלה מבוססת על אירועים שנקלטו באתר. רכישה נספרת רק לאחר אימות תאריך תשלום וסטטוס שולם או הושלם במערכת ההזמנות. כשל וביטול אינם נכללים. האימות מתרענן עם נתוני הדאשבורד; כשאינו זמין, הכסף וההמרה לרכישה מסומנים כחסרים.</p>
      <p>כיסוי המדידה: {number(coverage.identifiedConversations)} מתוך {number(coverage.conversations)} הפעלות ו־{number(coverage.identifiedOrders)} מתוך {number(coverage.orders)} הזמנות עם מזהה שניתן לשייך לביקור. רשומות ללא מזהה אינן משתתפות בשיוך.</p>
    </details>
  </section>;
}
