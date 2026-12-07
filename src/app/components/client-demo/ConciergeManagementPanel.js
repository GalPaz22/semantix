'use client'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Save, RefreshCw, MessageSquare, ChevronLeft, ChevronRight, MousePointerClick, ShoppingCart, ShoppingBag, PencilLine, X } from 'lucide-react';
import { Card, PageHeader } from './ui';
import { useOptimizer, buttonClass } from './OptimizerContext';
import ConciergeTranscript, { safeUrl as url } from './ConciergeTranscript';
const field = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-indigo-400 disabled:opacity-50';
const date = value => value && Number.isFinite(new Date(value).getTime()) ? new Date(value).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' }) : '—';
const number = n => Number(n || 0).toLocaleString('he-IL');
const reason = value => ({ no_results: 'לא נמצאו תוצאות', out_of_stock: 'אזל מהמלאי', non_literal: 'בקשת ייעוץ', consultative: 'בקשת ייעוץ' }[value] || 'שיחה בחנות');
export default function ConciergeManagementPanel({ section, visible, onNavigate }) { return section === 'instructions' ? <Instructions visible={visible} /> : <Conversations visible={visible} onNavigate={onNavigate} />; }

function Instructions({ visible }) {
  const { request, mutate, ready } = useOptimizer();
  const [saved, setSaved] = useState(null), [draft, setDraft] = useState(null), [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const dirty = !!saved && !!draft && ['instructions','context','systemPrompt'].some(key => saved[key] !== draft[key]);
  const load = useCallback(async signal => { setLoading(true); setError(''); try { const next = await request('concierge/settings', { signal }); if (!signal?.aborted) { setSaved(next); setDraft(next); } } catch (e) { if (!signal?.aborted) setError(e.message); } finally { if (!signal?.aborted) setLoading(false); } }, [request]);
  useEffect(() => { if (!visible || !ready || saved) return; const controller = new AbortController(); load(controller.signal); return () => controller.abort(); }, [visible, ready, saved, load]);
  useEffect(() => { if (!dirty) return; const warn = event => { event.preventDefault(); event.returnValue = ''; }; window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn); }, [dirty]);
  const edit = (key, value) => { setDraft(d => ({ ...d, [key]: value })); setNotice(''); };
  const save = async event => { event.preventDefault(); if (busy || !dirty) return; setBusy(true); setError(''); setNotice(''); try { const next = await mutate('concierge/settings', { revision: saved.revision, instructions: draft.instructions, context: draft.context, systemPrompt: draft.systemPrompt }, 'PUT'); setSaved(next); setDraft(next); setNotice(next.message || 'ההוראות נשמרו'); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  return <div dir="rtl">
    <PageHeader eyebrow="הקונסיירז׳ בחנות" title="הוראות לצ׳אטבוט של הלקוחות" subtitle="קבעו את סגנון התשובות, איך להמליץ על מוצרים ואילו הנחיות חשוב לשמור בכל שיחה." right={<button type="button" className={buttonClass} disabled={!ready || loading || busy || dirty} onClick={() => load()}><RefreshCw className="h-4 w-4" />טעינת ההוראות העדכניות</button>} />
    {error && <div role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{error}</div>}
    {notice && <div role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</div>}
    {!ready || loading ? <Card className="p-8 text-center text-sm text-slate-500">{!ready ? 'בחרו חנות לצפייה בהנחיות שלה' : 'טוען את ההנחיות הקיימות…'}</Card> : !draft ? <button className={buttonClass} onClick={() => load()}><RefreshCw className="h-4 w-4" />טעינה מחדש</button> : <form onSubmit={save}>
      <Card className="p-5 md:p-6 space-y-6">
        <div className="flex items-center gap-2 text-xs text-slate-500"><span className={`h-2 w-2 rounded-full ${saved.enabled ? 'bg-emerald-500' : 'bg-slate-300'}`} />{saved.enabled ? 'הקונסיירז׳ פעיל בחנות' : 'הקונסיירז׳ אינו מופעל כרגע בחנות · אפשר להכין את ההוראות מראש'}</div>
        <div><label htmlFor="concierge-instructions" className="block font-semibold text-sm mb-2">הוראות נוספות לצ׳אטבוט</label><p className="text-xs text-slate-500 mb-3">ההוראות מצטרפות לפרומפט הקיים של החנות. אפשר לכתוב איך לפנות ללקוחות, מה לשאול לפני המלצה ומה חשוב להדגיש.</p><textarea id="concierge-instructions" className={field} rows={9} maxLength={8000} value={draft.instructions} disabled={busy} onChange={e => edit('instructions', e.target.value)} placeholder="לדוגמה: עני בקצרה ובשפה מקצועית ונעימה. לפני המלצה שאלי אם המוצר מיועד לעבודה ביתית או מקצועית. הציעי 2–3 אפשרויות והסבירי את ההבדל ביניהן." /><div className="text-left text-[11px] text-slate-400 mt-1">{number(draft.instructions.length)} / 8,000</div></div>
        <div><label htmlFor="concierge-context" className="block font-semibold text-sm mb-2">מידע ורקע על החנות</label><p className="text-xs text-slate-500 mb-3">פרטים שהצ׳אטבוט צריך לדעת — תחומי התמחות, קהל היעד ומדיניות שירות שברצונכם למסור.</p><textarea id="concierge-context" className={field} rows={4} maxLength={4000} value={draft.context} disabled={busy} onChange={e => edit('context', e.target.value)} /></div>
        <details className="border-t border-slate-100 pt-4"><summary className="cursor-pointer text-sm font-medium text-slate-600">עריכה מתקדמת — פרומפט ראשי מותאם</summary><p className="text-xs text-slate-500 my-3">טקסט כאן מחליף את הפרומפט הראשי הכללי. הנחיות ייעודיות לחנות, אם קיימות, וההוראות הנוספות ממשיכות להצטרף אליו. השאירו ריק כדי להשתמש בברירת המחדל.</p><label htmlFor="concierge-system-prompt" className="sr-only">פרומפט ראשי מותאם</label><textarea id="concierge-system-prompt" className={field} rows={10} maxLength={16000} value={draft.systemPrompt} disabled={busy} onChange={e => edit('systemPrompt', e.target.value)} /><button type="button" disabled={busy || !draft.systemPrompt} className="mt-2 text-xs text-indigo-600 disabled:opacity-40" onClick={() => edit('systemPrompt', '')}>חזרה לפרומפט ברירת המחדל</button></details>
        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-5"><button className={buttonClass} disabled={!dirty || busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}שמירת הוראות</button><button type="button" className="text-xs text-slate-500 disabled:opacity-40" disabled={!dirty || busy} onClick={() => { setDraft(saved); setError(''); setNotice(''); }}>ביטול שינויים</button>{dirty && <span className="text-xs text-amber-700">יש שינויים שטרם נשמרו</span>}</div>
      </Card>
      <p className="text-xs text-slate-500 mt-3">השינוי חל על הודעות חדשות בקונסיירז׳ שבחנות. שיחות שמורות מציגות את התשובות המקוריות ואינן משתנות בעקבות עריכת ההוראות.</p>
    </form>}
  </div>;
}

function Conversations({ visible, onNavigate }) {
  const { request, ready, dashboard } = useOptimizer();
  const [review, setReview] = useState(null);
  const [days, setDays] = useState('30'), [content, setContent] = useState('all'), [input, setInput] = useState(''), [query, setQuery] = useState(''), [page, setPage] = useState(1), [reload, setReload] = useState(0);
  const [list, setList] = useState(null), [selected, setSelected] = useState(null), [detail, setDetail] = useState(null), [loading, setLoading] = useState(false), [detailLoading, setDetailLoading] = useState(false), [error, setError] = useState(''), [detailError, setDetailError] = useState('');
  const params = useMemo(() => new URLSearchParams({ days, content, query, page: String(page) }).toString(), [days, content, query, page]);
  useEffect(() => {
    if (!visible || !ready) return; const controller = new AbortController(); setLoading(true); setError(''); setList(null); setSelected(null); setDetail(null);
    request(`concierge/conversations?${params}`, { signal: controller.signal }).then(data => { if (controller.signal.aborted) return; setList(data); setSelected((data.conversations.find(c => c.hasTranscript) || data.conversations[0])?.id || null); }).catch(e => { if (!controller.signal.aborted) setError(e.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [visible, ready, request, params, reload]);
  useEffect(() => {
    setDetail(null); setDetailError(''); if (!selected || !visible || !ready) { setDetailLoading(false); return; }
    const controller = new AbortController(); setDetailLoading(true);
    request(`concierge/conversations/${encodeURIComponent(selected)}`, { signal: controller.signal }).then(data => { if (!controller.signal.aborted) setDetail(data); }).catch(e => { if (!controller.signal.aborted) setDetailError(e.message); }).finally(() => { if (!controller.signal.aborted) setDetailLoading(false); });
    return () => controller.abort();
  }, [selected, visible, ready, request]);
  const filter = (fn, value) => { fn(value); setPage(1); };
  const corrected = correction => {
    setDetail(current => current?.id === review.id ? { ...current, correction } : current);
    setList(current => current ? { ...current, conversations: current.conversations.map(c => c.id === review.id ? { ...c, correction } : c) } : current);
    setReview(null);
  };
  return <div dir="rtl">
    <PageHeader eyebrow="הקונסיירז׳ בחנות" title="שיחות הלקוחות" subtitle="תוכן השיחה, מה קרה אחריה ותיקונים עם ההקשר המלא." right={<button className={buttonClass} disabled={loading || !ready} onClick={() => setReload(r => r + 1)}><RefreshCw className="h-4 w-4" />רענון</button>} />
    <Card className="p-4 mb-4"><form onSubmit={e => { e.preventDefault(); filter(setQuery, input.trim()); }} className="flex flex-wrap gap-3"><input className={`${field} flex-1 min-w-[180px]`} aria-label="חיפוש בשיחות הקונסיירז׳" maxLength={200} value={input} onChange={e => setInput(e.target.value)} placeholder="חיפוש לפי חיפוש בחנות או תוכן ההודעות" /><select className="rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white" aria-label="תקופת השיחות" value={days} onChange={e => filter(setDays, e.target.value)}><option value="7">7 ימים</option><option value="30">30 ימים</option><option value="90">90 ימים</option><option value="all">כל הזמן</option></select><select className="rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white" aria-label="סוג השיחות השמורות" value={content} onChange={e => filter(setContent, e.target.value)}><option value="all">כל הרשומות</option><option value="transcript">עם תוכן שיחה</option><option value="metadata">נתוני פעילות בלבד</option></select><button className={buttonClass}>חיפוש</button></form></Card>
    {error && <p role="alert" className="p-4 mb-4 rounded-xl bg-rose-50 text-rose-700 text-sm">{error}</p>}
    {list && <p className="text-xs text-slate-500 mb-4">{number(list.total)} רשומות בטווח שנבחר · {number(list.withTranscript)} עם תוכן שיחה שמור. רשומות ישנות עשויות להכיל נתוני פעילות בלבד.</p>}
    <div className="grid grid-cols-1 xl:grid-cols-[320px_minmax(0,1fr)] gap-4">
      <Card className="overflow-hidden"><div className="p-4 border-b border-slate-100 font-semibold text-sm">שיחות אחרונות</div>
        {!ready || loading ? <p role="status" className="p-8 text-sm text-center text-slate-500">{!ready ? 'בחרו חנות לצפייה בשיחות שלה' : 'טוען שיחות…'}</p> : !list?.conversations.length ? <p className="p-8 text-sm text-slate-500">לא נמצאו שיחות בטווח ובסינון שנבחרו.</p> : <div className="max-h-[65dvh] overflow-y-auto">{list.conversations.map(c => <button key={c.id} onClick={() => setSelected(c.id)} aria-pressed={selected === c.id} className={`w-full text-right px-4 py-4 border-b border-slate-100 ${selected === c.id ? 'bg-indigo-50' : 'hover:bg-slate-50'}`}><div className="flex items-center gap-2 text-sm font-medium"><MessageSquare className="h-4 w-4 shrink-0 text-slate-400" /><span className="truncate">{c.query || c.preview || 'שיחה ללא חיפוש פתיחה'}</span></div><p className="text-xs text-slate-500 mt-2">{date(c.updatedAt)} · {number(c.turns)} סבבים</p><span className={`inline-block text-[11px] mt-2 rounded-full px-2 py-1 ${c.hasTranscript ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{c.hasTranscript ? 'תוכן השיחה זמין' : 'נתוני פעילות בלבד'}</span><OutcomeSummary outcome={c.outcome} compact />{c.correction && <span className="mt-2 block text-[11px] text-indigo-700">נשמר תיקון לשיחה</span>}</button>)}</div>}
        {list?.totalPages > 1 && <div className="p-3 flex items-center justify-between text-xs border-t border-slate-100"><button aria-label="עמוד קודם בשיחות" className="p-2 disabled:opacity-30" disabled={loading || page <= 1} onClick={() => setPage(p => p - 1)}><ChevronRight className="h-4 w-4" /></button><span>עמוד {number(page)} מתוך {number(list.totalPages)}</span><button aria-label="עמוד הבא בשיחות" className="p-2 disabled:opacity-30" disabled={loading || page >= list.totalPages} onClick={() => setPage(p => p + 1)}><ChevronLeft className="h-4 w-4" /></button></div>}
      </Card>
      <Card className="min-w-0 overflow-hidden">{detailLoading ? <p role="status" className="p-10 text-center text-sm text-slate-500">טוען את תוכן השיחה…</p> : detailError ? <p role="alert" className="p-5 text-sm text-rose-700">{detailError}</p> : !detail ? <p className="p-10 text-center text-sm text-slate-500">בחרו שיחה כדי לראות את פרטיה</p> : <>
        <div className="px-5 py-4 border-b border-slate-100"><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold break-words">{detail.query || 'שיחת קונסיירז׳'}</h3><button type="button" className={buttonClass} disabled={!detail.contextRevision} onClick={() => setReview({ ...detail, targetTurn: detail.correction?.turnIndex ?? null })}><PencilLine className="h-4 w-4" />{detail.correction ? 'עריכת תיקון' : 'תיקון השיחה'}</button></div><p className="text-xs text-slate-500 mt-1">{reason(detail.reason)} · התחילה {date(detail.createdAt)} · עודכנה {date(detail.updatedAt)}{detail.visitor?.device && <> · {deviceText(detail.visitor.device)}</>}</p>{detail.visitor && !dashboard?.store?.journeys && <Outcome outcome={detail.visitor.outcome} />}{dashboard?.store?.journeys && onNavigate && <button className={`${buttonClass} mt-3`} onClick={() => onNavigate('journeys', null, { conversationId: selected })}>מה קרה אחרי השיחה</button>}</div>
        {!detail.hasTranscript ? <div className="p-6"><p className="text-sm font-medium text-slate-700">לשיחה הזו נשמרו נתוני פעילות בלבד</p><p className="text-sm text-slate-500 mt-2 leading-relaxed">טקסט ההודעות לא נשמר בגרסה שבה התקיימה השיחה, ולכן אין תמליל להצגה. לאחר עדכון מנוע החיפוש, שיחות חדשות נשמרות עם תוכן ההודעות והתשובות.</p></div> : <div className="p-4 md:p-6 space-y-5 max-h-[75dvh] overflow-y-auto" aria-label="תמליל שיחת הלקוח"><ConciergeTranscript detail={detail} onCorrect={detail.contextRevision ? i => setReview({ ...detail, targetTurn: i }) : undefined} />{detail.visitor && !dashboard?.store?.journeys && <Journey visitor={detail.visitor} />}</div>}
        <ConversationFollowup outcome={detail.outcome} />
        {detail.correction && <div role="status" className="mx-5 mb-5 rounded-xl border border-indigo-100 bg-indigo-50 p-4"><p className="text-sm font-medium text-indigo-900">תיקון שמור · {detail.correction.turnIndex == null ? 'כל השיחה' : `תשובה ${number(detail.correction.turnIndex + 1)}`}</p><p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">{detail.correction.note}</p><p className="mt-2 text-xs text-slate-500">נשמר {date(detail.correction.updatedAt)} עם הקשר השיחה, לבדיקה ולשיפור ההנחיות.</p></div>}
      </>}</Card>
    </div>
    {visible && review && <CorrectionDialog conversation={review} onClose={() => setReview(null)} onSaved={corrected} />}
  </div>;
}
const deviceText = d => [d.type, d.system, d.browser].filter(Boolean).join(' · ');
const shekels = n => `₪${Number(n).toLocaleString('he-IL', { maximumFractionDigits: 2 })}`;
function Outcome({ outcome }) {
  const chip = (text, strong) => <span key={text} className={`rounded-full border px-2.5 py-1 text-[11px] ${strong ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>{text}</span>;
  return <div className="flex flex-wrap gap-1.5 mt-2" aria-label="מה קרה אחרי השיחה">
    {outcome.clickedShown ? chip('לחצו על מוצר מהשיחה', true) : outcome.clicked ? chip('לחצו על מוצר') : chip('לא נרשמה לחיצה על מוצר')}
    {outcome.addedToCart ? chip('הוסיפו לסל', true) : !outcome.orders.length && chip('לא נוסף לסל')}
    {outcome.checkout && !outcome.orders.length && chip('הגיעו לתשלום', true)}
    {outcome.orders.length ? outcome.orders.map(o => chip(`רכשו${o.total ? ` ב־${shekels(o.total)}` : ''} · הזמנה ${o.orderId}${o.fromConversation ? ` · כולל מוצר מהשיחה${o.inCartBefore ? ' (היה בסל עוד לפניה)' : ''}` : ''}`, true)) : chip('לא נרשמה רכישה')}
  </div>;
}
function stepText(step) {
  if (step.kind === 'search') return `חיפוש: ״${step.query}״${step.empty ? ' (ללא תוצאות)' : ''}`;
  if (step.kind === 'click') return `לחיצה על ${step.product || 'מוצר'}`;
  if (step.kind === 'cart') return `הוספה לסל: ${step.product || 'מוצר'}`;
  if (step.kind === 'checkout') return 'מעבר לתשלום';
  return `רכישה${step.total ? ` ב־${shekels(step.total)}` : ''} · הזמנה ${step.orderId}${step.items?.length ? `: ${step.items.map(i => i.name).join(', ')}` : ''}`;
}
function Journey({ visitor }) {
  return <section className="rounded-2xl border border-slate-200 p-4"><h4 className="text-sm font-semibold">המסע באתר</h4><p className="text-[11px] text-slate-400 mt-1">מחצי שעה לפני השיחה ועד שבוע אחריה, מאותו דפדפן. פעולות ממכשיר אחר לא מופיעות.</p>
    {!visitor.steps.length ? <p className="text-xs text-slate-500 mt-3">לא נרשמו פעולות נוספות.</p> : <ol className="mt-3 space-y-2">{visitor.steps.map((step, i) => <li key={i} className={`flex gap-3 text-xs ${step.beforeConversation ? 'text-slate-400' : 'text-slate-700'}`}><time className="shrink-0 tabular-nums text-slate-400">{date(step.at)}</time><span className="min-w-0 break-words">{url(step.url) ? <a className="underline" href={url(step.url)} target="_blank" rel="noreferrer">{stepText(step)}</a> : stepText(step)}{step.fromConversation && !step.beforeConversation && <span className="text-emerald-700"> · מוצר מהשיחה</span>}</span></li>)}</ol>}
    {visitor.truncated && <p className="text-[11px] text-slate-400 mt-2">מוצגות 60 הפעולות הראשונות.</p>}
  </section>;
}

const outcomeStages = [{ kind: 'click', label: 'קליקים', icon: MousePointerClick }, { kind: 'cart', label: 'הוספות לסל', icon: ShoppingCart }, { kind: 'purchase', label: 'רכישות', icon: ShoppingBag }];
function OutcomeSummary({ outcome, compact = false }) {
  if (outcome?.status !== 'ok') return <span className="mt-3 block text-xs text-slate-400">{outcome?.reason === 'missing_identity' ? 'אין מזהה ביקור לשיוך פעולות' : 'נתוני ההמשך אינם זמינים כרגע'}</span>;
  return <div className="mt-3">{compact && <p className="mb-1.5 text-[11px] text-slate-500">מוצרים שהוצגו בשיחה</p>}<div className={compact ? 'flex flex-wrap gap-1.5' : 'grid grid-cols-1 sm:grid-cols-3 gap-3'} aria-label="פעולות על מוצרים שהוצגו בשיחה">{outcomeStages.map(({ kind, label, icon: Icon }) => {
    const count = outcome.recommendedCounts?.[kind];
    return <div key={kind} className={`flex items-center gap-1.5 rounded-lg ${compact ? 'px-2 py-1 text-[11px]' : 'border px-3 py-3 text-sm'} ${count > 0 ? 'border-emerald-100 bg-emerald-50 text-emerald-800' : 'border-slate-100 bg-slate-50 text-slate-500'}`}><Icon className="h-3.5 w-3.5 shrink-0" /><span>{count == null ? `${label}: לא זמין` : `${number(count)} ${label}`}</span></div>;
  })}</div></div>;
}
function ConversationFollowup({ outcome }) {
  const matching = (outcome?.events || []).filter(event => event.relation === 'shown_product');
  const additional = (outcome?.events || []).filter(event => event.relation !== 'shown_product');
  return <section aria-label="מה קרה בהמשך השיחה" className="border-t border-slate-100 p-5">
    <h4 className="text-sm font-semibold">פעולות על מוצרים שהוצגו בשיחה</h4>
    <OutcomeSummary outcome={outcome} />
    <p className="mt-3 text-xs leading-relaxed text-slate-500">המונים כוללים רק פעולות על מוצרים שהקונסיירז׳ הציג לפני הפעולה, באותו ביקור. התאמה למוצר אינה מוכיחה שהקליק נעשה מתוך חלונית הקונסיירז׳. פער של יותר מ־30 דקות מסיים ביקור.</p>
    {outcome?.status === 'ok' && <p className={`mt-2 text-xs ${outcome.directClicks > 0 ? 'text-emerald-700' : 'text-slate-500'}`}>{outcome.directClicks > 0 ? `תועדו ${number(outcome.directClicks)} קליקים ישירים מתוך הקונסיירז׳.` : 'אין תיעוד ישיר של קליק מתוך הקונסיירז׳; מקור הקליק אינו ידוע.'}</p>}
    <OutcomeTimeline events={matching} />
    {additional.length > 0 && <details className="mt-4 rounded-xl border border-slate-200 bg-slate-50/50 p-4"><summary className="cursor-pointer text-sm font-medium text-slate-600">פעילות נוספת באותו ביקור</summary><p className="mt-2 text-xs leading-relaxed text-slate-500">פעולות שלא הוכחה להן התאמה למוצר שהוצג קודם בשיחה. הן אינן נכללות במונים של מוצרי השיחה.</p><OutcomeTimeline events={additional} /></details>}
    {outcome?.events?.length === 100 && <p className="mt-3 text-xs text-slate-400">מוצגות 100 הפעולות הראשונות בביקור. המונים כוללים את כל הפעולות שנקלטו.</p>}
  </section>;
}
function OutcomeTimeline({ events }) {
  return events.length > 0 && <ol className="mt-4 space-y-3">{events.map((event, index) => {
      const { icon: Icon } = outcomeStages.find(stage => stage.kind === event.kind);
      return <li key={index} className="flex items-start gap-3 text-sm"><span className="rounded-full bg-slate-100 p-2 text-slate-500"><Icon className="h-3.5 w-3.5" /></span><div className="min-w-0"><p className="text-slate-700 break-words">{{ click: 'קליק על מוצר', cart: 'הוספה לסל', purchase: 'רכישה' }[event.kind]}{event.product ? ` · ${event.product}` : ''}{event.orderId ? ` · הזמנה ${event.orderId}` : ''}</p><p className={`mt-1 text-[11px] ${event.relation === 'shown_product' ? 'text-emerald-700' : 'text-slate-500'}`}>{{ shown_product: 'מוצר שהוצג בשיחה · מקור הפעולה לא נמדד', other_product: 'מוצר שלא הוצג בשיחה לפני הפעולה', unknown_product: 'אין מספיק מידע להתאמה למוצרי השיחה' }[event.relation] || 'אין מספיק מידע להתאמה למוצרי השיחה'}</p><time className="text-xs text-slate-400">{date(event.at)}</time></div></li>;
    })}</ol>;
}
function CorrectionDialog({ conversation, onClose, onSaved }) {
  const { request } = useOptimizer();
  const dialog = useRef(null);
  const [note, setNote] = useState(conversation.correction?.note || '');
  const [turnIndex, setTurnIndex] = useState(conversation.targetTurn);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { const node = dialog.current; node.showModal(); return () => node.close(); }, []);
  const save = async event => {
    event.preventDefault(); if (busy || !note.trim()) return;
    setBusy(true); setError('');
    try {
      const result = await request(`concierge/conversations/${encodeURIComponent(conversation.id)}/correction`, { method: 'PUT', body: JSON.stringify({ note, turnIndex, revision: conversation.correction?.revision || null, contextRevision: conversation.contextRevision }) });
      onSaved(result.correction);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return <dialog ref={dialog} dir="rtl" aria-labelledby="correction-title" className="w-[calc(100%_-_2rem)] max-w-4xl max-h-[90dvh] rounded-2xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/40" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="flex items-center justify-between gap-4 border-b border-slate-100 p-5"><div><h3 id="correction-title" className="font-semibold">תיקון עם הקשר השיחה</h3><p className="mt-1 text-xs text-slate-500">{conversation.query || 'שיחת קונסיירז׳'} · {date(conversation.createdAt)}</p></div><button type="button" aria-label="סגירת חלונית התיקון" disabled={busy} className="rounded-lg p-2 hover:bg-slate-100 disabled:opacity-40" onClick={onClose}><X className="h-5 w-5" /></button></div>
    <div className="grid min-w-0 grid-cols-1 md:grid-cols-2">
      <div className="min-w-0 border-b border-slate-100 bg-slate-50/60 p-5 md:border-b-0 md:border-l"><h4 className="mb-3 text-sm font-semibold">הקשר השיחה</h4><div className="max-h-[35dvh] md:max-h-[55dvh] overflow-y-auto space-y-4" aria-label="הקשר השיחה לתיקון">
        {!conversation.hasTranscript && <p className="text-sm text-slate-500">לשיחה זו נשמרו רק נתוני פעילות. התיקון יישמר עם חיפוש הפתיחה והרקע הזמין.</p>}
        {conversation.transcript.map((turn, i) => <div key={i} className={`space-y-2 rounded-xl p-3 ${turnIndex === i ? 'bg-indigo-50 ring-1 ring-indigo-200' : 'bg-white'}`}><p className="text-[11px] text-slate-400">תשובה {number(i + 1)}</p>{(turn.message || turn.query) && <p className="whitespace-pre-wrap break-words text-sm"><span className="font-semibold">{turn.opening ? 'חיפוש פתיחה' : 'לקוח/ה'}: </span>{turn.message || turn.query}</p>}{turn.reply && <p className="whitespace-pre-wrap break-words text-sm text-slate-600"><span className="font-semibold text-indigo-700">קונסיירז׳: </span>{turn.reply}</p>}{turn.products.length > 0 && <p className="text-xs text-slate-500 break-words">מוצרים שהוצגו: {turn.products.map(p => p.name || p.id).join(' · ')}</p>}</div>)}
        {conversation.legacy.map((m, i) => <p key={i} className="text-sm whitespace-pre-wrap break-words"><span className="font-semibold">{m.role === 'user' ? 'לקוח/ה' : 'קונסיירז׳'}: </span>{m.text}</p>)}
      </div><OutcomeSummary outcome={conversation.outcome} compact /></div>
      <form onSubmit={save} className="min-w-0 space-y-4 p-5">
        <div><label htmlFor="correction-turn" className="mb-2 block text-sm font-medium">מה לתקן?</label><select id="correction-turn" className={field} disabled={busy} value={turnIndex ?? ''} onChange={e => setTurnIndex(e.target.value === '' ? null : Number(e.target.value))}><option value="">כל השיחה</option>{conversation.transcript.map((turn, i) => <option key={i} value={i}>תשובה {number(i + 1)}{turn.message || turn.query ? ` · ${(turn.message || turn.query).slice(0, 50)}` : ''}</option>)}</select></div>
        <div><label htmlFor="correction-note" className="mb-2 block text-sm font-medium">התיקון הרצוי</label><textarea id="correction-note" autoFocus className={field} rows={8} maxLength={4000} required disabled={busy} value={note} onChange={e => setNote(e.target.value)} placeholder="מה היה צריך לענות או לעשות אחרת? אפשר להוסיף תשובה נכונה, מוצר מתאים או הנחיה להמשך." /><p className="mt-1 text-left text-[11px] text-slate-400">{number(note.length)} / 4,000</p></div>
        <p className="text-xs leading-relaxed text-slate-500">התיקון נשמר עם ההודעות והמוצרים שהוצגו, לבדיקה ולשיפור ההנחיות. שינוי הוראות הבוט נעשה בלשונית ״הוראות לקונסיירז׳״.</p>
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        <div className="flex items-center gap-3"><button className={buttonClass} disabled={busy || !note.trim()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}שמירת תיקון</button><button type="button" disabled={busy} className="text-sm text-slate-500 disabled:opacity-40" onClick={onClose}>ביטול</button></div>
      </form>
    </div>
  </dialog>;
}
