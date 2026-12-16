"use client";

// The store brain: a calm admin dashboard. Home shows one card per agent with its
// figures and one insight; each agent has its own page; the chat with an agent
// opens in a side panel only when asked. On the home page the agent is the
// editor-in-chief, who sends questions to the other agents and writes one answer.
import { useEffect, useRef, useState } from "react";
import {
  Brain, LayoutDashboard, Route, Users, ShoppingCart, Search, MessageCircle, Megaphone, Package, ShieldCheck,
  CheckCircle2, AlertTriangle, XCircle, MinusCircle, ArrowUp, KeyRound, Copy, Check, Trash2, X, Maximize2, RefreshCw, Sparkles, ChevronLeft, Loader2, Mail, Plug,
} from "lucide-react";
import { DESKS } from "../../../../lib/store-brain/desks.js";
import "./brain.css";

const nf = new Intl.NumberFormat("he-IL");
const num = (n) => (n == null ? "–" : nf.format(Math.round(n)));
const money = (n) => (n == null ? "–" : `₪${nf.format(Math.round(n))}`);
const pct = (n) => (n == null ? "–" : `${n}%`);
const ltr = (s) => `⁦${s}⁩`;
const range = (r, fallback) => (r && r.low !== r.high ? ltr(`${num(r.low)}–${num(r.high)}`) : num(fallback));
const dm = (day) => day.slice(5).split("-").reverse().join(".");

const ICON = { home: LayoutDashboard, journey: Route, profiles: Users, cart: ShoppingCart, search: Search, concierge: MessageCircle, campaigns: Megaphone, messaging: Mail, merch: Package, data: ShieldCheck };
const TONE = { good: { label: "תקין", Icon: CheckCircle2 }, warn: { label: "לבדיקה", Icon: AlertTriangle }, bad: { label: "דורש טיפול", Icon: XCircle }, neutral: { label: "אין נתונים", Icon: MinusCircle } };
const STATUS = { ok: { label: "תקין", Icon: CheckCircle2 }, warn: { label: "חלקי", Icon: AlertTriangle }, bad: { label: "בעייתי", Icon: XCircle }, missing: { label: "לא נאסף", Icon: MinusCircle } };
const TOOL_LABEL = {
  profiles: "קהלים", store_snapshot: "תמונת מצב", data_health: "אמינות", traffic: "תנועה", search: "חיפוש", concierge: "צ'אטבוט", concierge_conversations: "שיחות",
  cart: "עגלות", orders: "הזמנות", categories: "קטגוריות", catalog: "קטלוג", product_lookup: "מוצר", shopper_journey: "מסע קונה", journey: "משפך", campaigns: "מקורות",
  meta_ads: "מטא", messaging: "דיוור", actions: "פעולות", propose_action: "הצעת פעולה",
};
const REASON = { non_literal: "שאלה חופשית", no_results: "חיפוש בלי תוצאות", search: "מתוך החיפוש", out_of_stock: "מוצר שאזל", advice: "בקשת ייעוץ", unclear: "חיפוש לא ברור" };

function Change({ value }) {
  if (value == null || value === 0) return null;
  return <span className={`sb-chg ${value > 0 ? "up" : "down"}`}>{value > 0 ? "▲" : "▼"} {Math.abs(value)}%</span>;
}

// ── Building blocks ───────────────────────────────────────────────────────────
function Bars({ rows, value, label, tip }) {
  const [hover, setHover] = useState(null);
  if (!rows?.length) return <div className="sb-empty">אין נתונים לתקופה</div>;
  const max = Math.max(...rows.map((r) => r[value] || 0), 1);
  return (
    <div className="sb-bars" role="img" aria-label={label}>
      <div className="sb-bars-plot">
        {rows.map((r, i) => (
          <div key={r.day} className="sb-bar-slot" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <div className="sb-bar" style={{ height: `${(100 * (r[value] || 0)) / max}%` }} />
            {hover === i && <div className="sb-tip">{dm(r.day)} · {tip(r)}</div>}
          </div>
        ))}
      </div>
      <div className="sb-axis"><span>{dm(rows[0].day)}</span><span>{dm(rows[rows.length - 1].day)}</span></div>
      <table className="sr-only"><tbody>{rows.map((r) => <tr key={r.day}><td>{r.day}</td><td>{r[value]}</td></tr>)}</tbody></table>
    </div>
  );
}

function Rows({ rows, label, value, bar, hot, empty = "אין נתונים", limit = 8 }) {
  if (!rows?.length) return <div className="sb-empty">{empty}</div>;
  const shown = rows.slice(0, limit);
  const max = bar ? Math.max(...shown.map(bar), 1) : 1;
  return (
    <ul className="sb-rows">
      {shown.map((r, i) => (
        <li key={i} className="sb-row">
          <span className="sb-row-l" title={typeof label(r) === "string" ? label(r) : undefined}>{label(r)}</span>
          <span className="sb-row-v">{value(r)}</span>
          {bar && <span className="sb-row-bar"><span className={hot && hot(r) ? "hot" : ""} style={{ width: `${(100 * bar(r)) / max}%` }} /></span>}
        </li>
      ))}
    </ul>
  );
}

const Figs = ({ items }) => (
  <div className="sb-card sb-figs">
    {items.filter(Boolean).map((f) => <div key={f.k} className="sb-fig"><div className="sb-kpi-l">{f.k}</div><div className={`sb-fig-v sb-num${f.alert ? " alert" : ""}`}>{f.v}</div>{f.s && <div className="sb-kpi-s">{f.s}</div>}</div>)}
  </div>
);
const Panel = ({ title, aside, children, note }) => (
  <section className="sb-card sb-card-pad"><h3 className="sb-card-title">{title}{aside && <small>{aside}</small>}</h3>{children}{note && <p className="sb-note">{note}</p>}</section>
);

// ── Home ──────────────────────────────────────────────────────────────────────
function AgentCard({ c, open, ask }) {
  const desk = DESKS.find((d) => d.id === c.id);
  const Icon = ICON[c.id];
  const tone = TONE[c.tone] || TONE.neutral;
  return (
    <article className="sb-card sb-agent">
      <div className="sb-agent-h">
        <span className="sb-agent-ico"><Icon size={18} /></span>
        <div><b>{desk.name}</b><span>{desk.agent}</span></div>
        <span className={`sb-pill ${c.tone}`}><tone.Icon size={12} aria-hidden="true" />{tone.label}</span>
      </div>
      <p className="sb-insight">{c.insight}</p>
      {c.metrics.length > 0 && (
        <div className="sb-metrics">{c.metrics.map((m) => <div key={m.label}><div className="sb-metric-l">{m.label}</div><div className="sb-metric-v sb-num">{m.value}</div></div>)}</div>
      )}
      <div className="sb-agent-f">
        <button type="button" className="sb-link" onClick={() => open(c.id)}>לכל הנתונים<ChevronLeft size={14} /></button>
        <button type="button" className="sb-btn" onClick={() => ask(c.id)}><Sparkles size={14} />שאל את הסוכן</button>
      </div>
    </article>
  );
}

function Home({ home, days, open, ask, dbName, reload }) {
  if (!home) {
    return (<>
      <div className="sb-card sb-skel" style={{ height: 92 }} />
      <div className="sb-agents" style={{ marginTop: 40 }}>{Array.from({ length: 6 }, (_, i) => <div key={i} className="sb-card sb-skel" style={{ height: 230 }} />)}</div>
    </>);
  }
  const k = home.kpis || {};
  return (<>
    <div className="sb-card sb-kpis">
      <div className="sb-kpi"><div className="sb-kpi-l">הכנסה</div><div className="sb-kpi-v sb-num">{money(k.revenue?.value)}<Change value={k.revenue?.change_pct} /></div><div className="sb-kpi-s">מול {days} הימים הקודמים</div></div>
      <div className="sb-kpi"><div className="sb-kpi-l">הזמנות</div><div className="sb-kpi-v sb-num">{num(k.paid_orders?.value)}<Change value={k.paid_orders?.change_pct} /></div><div className="sb-kpi-s">ששולמו</div></div>
      <div className="sb-kpi"><div className="sb-kpi-l">הזמנה ממוצעת</div><div className="sb-kpi-v sb-num">{money(k.avg_order_value)}</div></div>
      <div className="sb-kpi"><div className="sb-kpi-l">מבקרים ביום</div><div className="sb-kpi-v sb-num">{range(k.avg_daily_visitors_range, k.avg_daily_visitors)}</div><div className="sb-kpi-s">טווח, אחרי איחוד מזהים</div></div>
    </div>
    {home.pending_actions?.length > 0 && (<>
      <h2 className="sb-h2">מחכה לאישור שלך<small>הסוכנים הציעו, שום דבר לא בוצע עדיין</small></h2>
      <section className="sb-card sb-card-pad"><ActionsList actions={home.pending_actions} dbName={dbName} onChange={reload} /></section>
    </>)}
    <h2 className="sb-h2">הסוכנים<small>תובנה אחת מכל סוכן, מחושבת מהנתונים של {days} הימים האחרונים</small></h2>
    <div className="sb-agents">{home.cards.map((c) => <AgentCard key={c.id} c={c} open={open} ask={ask} />)}</div>
  </>);
}

// ── Agent pages ───────────────────────────────────────────────────────────────
const Path = ({ p }) => <span className="sb-path">{String(p).split(" ← ").map((s, i, a) => <span key={i} style={{ display: "contents" }}><span>{s}</span>{i < a.length - 1 && <em>←</em>}</span>)}</span>;

function JourneyPage({ d }) {
  const j = d.journey; if (!j) return null; const b = j.buyers || {};
  return (<>
    <Figs items={[
      { k: "קונים במסע", v: num(j.shoppers), s: "אחרי איחוד מזהים" },
      { k: "קנו", v: pct(j.shoppers ? Math.round((1000 * b.count) / j.shoppers) / 10 : null), s: `${num(b.count)} קונים` },
      { k: "זמן עד הזמנה", v: b.median_hours_to_order < 1 ? `${Math.round(b.median_hours_to_order * 60)} דק׳` : `${b.median_hours_to_order} ש׳`, s: `${pct(b.bought_within_24h_pct)} קנו תוך יממה` },
      { k: "חיפשו לפני שקנו", v: pct(b.searched_before_buying_pct) },
    ]} />
    <Panel title="המשפך" aside="כמה קונים הגיעו לכל שלב" note="שלבים לא חייבים לבוא לפי הסדר: הוספה לעגלה מדף קטגוריה לא עוברת בקליק שנמדד.">
      <div className="sb-funnel">
        {j.funnel.map((s, i) => (
          <div key={s.step} className="sb-step">
            <span className="sb-step-name">{s.step}</span>
            <span className="sb-step-track"><span className={`sb-step-fill${i === j.funnel.length - 1 ? " last" : ""}`} style={{ width: `${s.of_all_pct}%` }} /></span>
            <span className="sb-step-v">{num(s.shoppers)} · {s.of_all_pct}%</span>
          </div>
        ))}
      </div>
    </Panel>
    <div className="sb-grid-2">
      <Panel title="המסלולים של מי שקנה"><Rows rows={j.top_buyer_paths} limit={5} label={(r) => <Path p={r.path} />} value={(r) => <b>{num(r.shoppers)}</b>} bar={(r) => r.shoppers} /></Panel>
      <Panel title="המסלולים של מי שנטש"><Rows rows={j.top_abandon_paths} limit={5} label={(r) => <Path p={r.path} />} value={(r) => <b>{num(r.shoppers)}</b>} bar={(r) => r.shoppers} hot={() => true} /></Panel>
    </div>
  </>);
}

function CartPage({ d }) {
  const c = d.cart; if (!c) return null; const g = c.ghost_carts;
  return (<>
    {g?.pct_of_cart_sessions >= 10 && <div className="sb-banner"><AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} /><span>{num(g.sessions)} סשני עגלה ({pct(g.pct_of_cart_sessions)}) הוצאו מהחישוב: מוצר אחד בלי חיפוש, קליק או קופה, בכל שעות היממה. זה דפוס של זחלנים שעוקבים אחרי קישורי add-to-cart (למשל כפתור "קנייה מהירה" בלי nofollow), לא של קונים.</span></div>}
    <Figs items={[
      { k: "נשאר בעגלות", v: c.abandoned_value == null ? "—" : money(c.abandoned_value), s: c.abandoned_value == null ? "החנות לא שולחת מחיר בעגלה" : `${num(c.abandoned_carts)} עגלות`, alert: c.abandoned_value != null },
      { k: "סשנים עם עגלה", v: num(c.cart_sessions) },
      { k: "הגיעו לקופה", v: pct(c.reached_checkout_pct) },
      { k: "הזמינו", v: pct(c.ordered_pct) },
    ]} />
    <div className="sb-grid-2">
      <Panel title="הכי ננטשים" aside="ננטשו מתוך נוספו" note="אדום = יותר מ-80% מההוספות של המוצר ננטשו.">
        <Rows rows={c.top_abandoned} label={(r) => r.product_name || r.product_id} value={(r) => <><b>{num(r.abandoned_adds)}</b> / {num(r.adds)}</>} bar={(r) => r.abandoned_adds} hot={(r) => r.adds && r.abandoned_adds / r.adds > 0.8} />
      </Panel>
      <Panel title="הכי מוסיפים לעגלה"><Rows rows={c.top_added} label={(r) => r.product_name || r.product_id} value={(r) => <b>{num(r.adds)}</b>} bar={(r) => r.adds} /></Panel>
    </div>
  </>);
}

function SearchPage({ d }) {
  const s = d.search; if (!s) return null;
  return (<>
    <Figs items={[
      { k: "חיפושים", v: num(s.searches), s: `${num(s.searchers)} מחפשים` },
      { k: "בלי תוצאות", v: pct(s.zero_result_rate_pct), s: `${num(s.zero_result_searches)} חיפושים`, alert: s.zero_result_rate_pct > 5 },
      { k: "מחפשים שלחצו", v: pct(s.searchers_who_clicked_pct) },
      { k: "מחפשים שהזמינו", v: pct(s.searchers_who_ordered_pct) },
    ]} />
    <div className="sb-grid-2">
      <Panel title="מה מחפשים"><Rows rows={s.top_queries} label={(r) => r.query} value={(r) => <b>{num(r.searches)}</b>} bar={(r) => r.searches} hot={(r) => r.zero_results > 0} /></Panel>
      <Panel title="מה לא נמצא"><Rows rows={s.top_zero_result_queries} empty="אין חיפושים בלי תוצאות" label={(r) => r.query} value={(r) => <b>{num(r.searches)}</b>} bar={(r) => r.searches} hot={() => true} /></Panel>
    </div>
  </>);
}

function ConciergePage({ d }) {
  const c = d.concierge; if (!c) return null;
  if (!c.available) return <div className="sb-banner"><MinusCircle size={16} />אין צ'אטבוט בחנות הזו.</div>;
  return (<>
    <Figs items={[
      { k: "שיחות", v: num(c.conversations), s: `${num(c.shoppers)} קונים` },
      { k: "ענו לצ'אט", v: pct(c.shoppers_who_replied_pct) },
      { k: "הוסיפו לעגלה", v: pct(c.shoppers_who_added_to_cart_pct) },
      { k: "הכנסה ממשוחחים", v: money(c.revenue_from_chat_shoppers), s: `${num(c.orders_from_chat_shoppers)} הזמנות` },
    ]} />
    <div className="sb-grid-2">
      <Panel title="למה הצ'אט נפתח"><Rows rows={c.open_reasons} label={(r) => REASON[r.reason] || r.reason} value={(r) => <b>{num(r.conversations)}</b>} bar={(r) => r.conversations} /></Panel>
      <Panel title="שאלות פתיחה נפוצות" note="הזמנות של משוחחים הן מתאם, לא הוכחה שהצ'אט גרם להן."><Rows rows={c.top_openers?.filter((r) => r.opener)} label={(r) => r.opener} value={(r) => <b>{num(r.conversations)}</b>} bar={(r) => r.conversations} /></Panel>
    </div>
  </>);
}

// ── Actions the agents proposed ───────────────────────────────────────────────
const ACTION_STATUS = { pending: "מחכה לאישור", running: "רץ", done: "בוצע", partial: "בוצע חלקית", failed: "נכשל", rejected: "נדחה", expired: "פג תוקף" };
function resultLine(a) {
  const r = a.result || {};
  if (a.kind === "meta_budget") return `תקציב ${r.from} ← ${r.to} ${r.currency || ""}`;
  if (a.kind === "meta_pause" || a.kind === "meta_resume") return `${r.from} ← ${r.to}`;
  if (a.kind === "meta_audience") return `הועלו ${num(r.uploaded)} אנשי קשר (מוצפנים) · התאמה ב-Meta תוך 24 שעות`;
  if (a.kind === "flashy_flow") return `נשלח ל-${num(r.sent)} מתוך ${num(r.recipients)}${r.failed ? ` · ${num(r.failed)} נכשלו` : ""}`;
  if (a.kind === "flashy_test") return `נשלח ל-${r.to}`;
  return "";
}
function ActionsList({ actions, dbName, onChange, empty = "אין פעולות שמחכות לאישור" }) {
  const [busy, setBusy] = useState(null); const [err, setErr] = useState(null);
  if (!actions?.length) return <div className="sb-empty">{empty}</div>;
  const decide = async (a, decision) => {
    if (decision === "approve" && !window.confirm(`לאשר ולבצע עכשיו?\n\n${a.summary}`)) return;
    setBusy(a.id); setErr(null);
    try {
      const r = await fetch("/api/store-brain/actions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dbName, id: a.id, decision }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || "שגיאה"); onChange?.(j.action);
    } catch (e) { setErr(e.message); } finally { setBusy(null); }
  };
  return (<>
    {err && <div className="sb-err">{err}</div>}
    <ul className="sb-actions">
      {actions.map((a) => (
        <li key={a.id} className={`sb-action ${a.status}`}>
          <div className="sb-action-h"><b>{a.summary}</b><span className={`sb-pill ${a.status === "done" ? "good" : a.status === "failed" ? "bad" : a.status === "pending" || a.status === "partial" ? "warn" : "neutral"}`}>{ACTION_STATUS[a.status] || a.status}</span></div>
          <p className="sb-action-why">{a.reason}</p>
          {a.expected && <p className="sb-action-why"><span className="sb-muted">צפוי:</span> {a.expected}</p>}
          {a.reach && <p className="sb-action-why sb-muted">{num(a.reach.buyers)} קונים בפרסונה · {num(a.reach.with_email)} עם מייל · {num(a.reach.with_phone)} עם טלפון</p>}
          {a.status === "done" || a.status === "partial" ? <p className="sb-action-why">{resultLine(a)}</p> : null}
          {a.error && <div className="sb-err">{a.error}</div>}
          <div className="sb-action-f">
            <span className="sb-muted">{new Date(a.created_at).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" })} · {DESKS.find((x) => x.id === a.proposed_by)?.agent || a.proposed_by}</span>
            {(a.status === "pending" || a.status === "partial") && <span className="sb-row-flex">
              <button type="button" className="sb-btn" disabled={busy === a.id} onClick={() => decide(a, "reject")}>דחייה</button>
              <button type="button" className="sb-btn sb-btn-primary" disabled={busy === a.id} onClick={() => decide(a, "approve")}>{busy === a.id ? <Loader2 size={14} className="sb-spin" /> : <Check size={14} />}{a.status === "partial" ? "המשך שליחה" : "אישור וביצוע"}</button>
            </span>}
          </div>
        </li>
      ))}
    </ul>
  </>);
}
const NotConnected = ({ what, openConnections }) => (
  <div className="sb-banner"><Plug size={16} style={{ flexShrink: 0, marginTop: 2 }} /><span>{what} עוד לא מחובר לחנות הזו. <button type="button" className="sb-link" onClick={openConnections}>לחיבור</button></span></div>
);

function MetaPanel({ m, openConnections }) {
  if (!m) return null;
  if (m.error) return <div className="sb-banner err"><XCircle size={16} />Meta: {m.error}</div>;
  if (!m.connected) return <NotConnected what="Meta Ads" openConnections={openConnections} />;
  const t = m.totals || {};
  return (<>
    <h2 className="sb-h2">Meta Ads<small>{m.account?.name} · {m.period?.since} עד {m.period?.until} · לפי ייחוס של Meta</small></h2>
    <Figs items={[
      { k: "הוצאה", v: money(t.spend) },
      { k: "רכישות לפי Meta", v: num(t.purchases), s: money(t.purchase_value) },
      { k: "ROAS", v: t.roas == null ? "–" : String(t.roas), alert: t.roas != null && t.roas < 1.5 },
      { k: "עלות לרכישה", v: t.cost_per_purchase == null ? "–" : money(t.cost_per_purchase) },
    ]} />
    <Panel title="קמפיינים" aside="לפי הוצאה" note={`רכישות והכנסה כפי ש-Meta מייחסת לעצמה (פיקסל, 7 ימים מקליק / יום מצפייה), לא ספירה של החנות. תקציבים ב-${m.account?.currency || "מטבע החשבון"}. אדום = הוציא ₪300 ומעלה בלי רכישה.`}>
      <div className="sb-table-wrap">
        <table className="sb-table">
          <thead><tr><th>קמפיין</th><th>סטטוס</th><th>תקציב יומי</th><th>הוצאה</th><th>CTR</th><th>רכישות</th><th>ROAS</th></tr></thead>
          <tbody>{(m.rows || []).slice(0, 20).map((r) => <tr key={r.id}><td className="name" title={r.name}>{r.name}</td><td>{r.status === "ACTIVE" ? "פעיל" : r.status === "PAUSED" || r.status === "CAMPAIGN_PAUSED" ? "מושהה" : r.status}</td><td>{r.daily_budget == null ? "–" : money(r.daily_budget)}</td><td>{money(r.spend)}</td><td>{pct(r.ctr_pct)}</td><td>{num(r.purchases)}</td><td className={r.spend >= 300 && !r.purchases ? "sb-st-bad" : ""}>{r.roas == null ? "–" : r.roas}</td></tr>)}</tbody>
        </table>
      </div>
    </Panel>
  </>);
}

function CampaignsPage({ d, openConnections }) {
  const c = d.campaigns; if (!c) return null; const g = c.google_ads_signal || {};
  const path = (u) => { try { return decodeURIComponent(new URL(u).pathname); } catch { return u; } };
  return (<>
    {c.source_coverage_pct < 50 && <div className="sb-banner"><AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />רק {pct(c.source_coverage_pct)} מההזמנות ({num(c.orders_with_source)} מתוך {num(c.paid_orders)}) מגיעות עם מקור, אז הטבלאות כאן הן מדגם. התיקון: לשלוח את מקור ההזמנה (Order Attribution) עם כל הזמנה.</div>}
    <Figs items={[
      { k: "הזמנות", v: num(c.paid_orders) },
      { k: "עם מקור ידוע", v: pct(c.source_coverage_pct), alert: c.source_coverage_pct < 50 },
      { k: "קונים מ-Google Ads", v: num(g.shoppers), s: "לפי gclid" },
      { k: "הזמנות שלהם", v: num(g.their_paid_orders), s: money(g.their_revenue) },
    ]} />
    <div className="sb-grid-2">
      <Panel title="ערוצים"><Rows rows={c.by_channel} empty="לא נאסף" label={(r) => r.key} value={(r) => <><b>{money(r.revenue)}</b> · {num(r.orders)}</>} bar={(r) => r.revenue} /></Panel>
      <Panel title="דפי נחיתה"><Rows rows={c.by_landing_page} empty="לא נאסף" label={(r) => path(r.key)} value={(r) => <><b>{money(r.revenue)}</b> · {num(r.orders)}</>} bar={(r) => r.revenue} /></Panel>
    </div>
    <MetaPanel m={d.meta_ads} openConnections={openConnections} />
  </>);
}

function MessagingPage({ d, dbName, reload, openConnections }) {
  const m = d.messaging; if (!m) return null;
  const e = m.email || {}; const sm = m.sms || {}; const flows = m.automations?.flows || [];
  const ids = m.identified_shoppers || {};
  return (<>
    {m.error && <div className="sb-banner err"><XCircle size={16} />Flashy: {m.error}</div>}
    {!m.connected && !m.error && <NotConnected what="Flashy (אימייל ו-SMS)" openConnections={openConnections} />}
    <Figs items={[
      m.connected && { k: "הכנסה מדיוור", v: money((e.revenue || 0) + (sm.revenue || 0)), s: "לפי Flashy" },
      m.connected && { k: "פתיחה במייל", v: pct(e.open_rate_pct), s: `${num(e.campaigns)} קמפיינים` },
      m.connected && { k: "קליקים ב-SMS", v: pct(sm.click_rate_pct), s: `${num(sm.campaigns)} קמפיינים` },
      { k: "קונים מזוהים", v: num(ids.with_email), s: `${num(ids.with_phone)} עם טלפון` },
    ]} />
    {m.connected && <div className="sb-grid-2">
      <Panel title="אוטומציות" aside={`${m.automations?.period_days || 31} ימים אחרונים`}><Rows rows={flows} empty="אין נתוני אוטומציות" label={(r) => r.name} value={(r) => <><b>{money(r.revenue)}</b> · {num(r.sent)} נשלחו</>} bar={(r) => r.revenue} /></Panel>
      <Panel title="קמפיינים במייל" aside="לפי הכנסה" note="הכנסה ורכישות כפי ש-Flashy מייחס להודעות שלו, לא הוכחה שההודעה גרמה לקנייה."><Rows rows={e.top} empty="אין קמפיינים בתקופה" label={(r) => r.name || r.subject} value={(r) => <><b>{money(r.revenue)}</b> · {num(r.clicks)} קליקים</>} bar={(r) => r.revenue} /></Panel>
    </div>}
    <Panel title="פעולות שהסוכנים הציעו" note="שום דבר לא נשלח ולא משתנה בלי אישור כאן. השליחה עצמה יוצאת מ-Flashy, לפי ההסכמות וההסרות שלו.">
      <ActionsList actions={d.actions} dbName={dbName} onChange={reload} empty="עוד אין הצעות" />
    </Panel>
  </>);
}

function MerchPage({ d }) {
  const cats = d.categories?.categories || []; const cat = d.catalog || {};
  return (<>
    <Figs items={[
      { k: "מוצרים", v: num(cat.products) },
      { k: "במלאי", v: pct(cat.in_stock_pct), s: `${num(cat.in_stock)} מוצרים` },
      { k: "במבצע", v: num(cat.on_sale) },
      { k: "לא בחיפוש החכם", v: num(cat.missing_embedding), alert: cat.missing_embedding > 0 },
    ]} />
    <Panel title="קטגוריות" aside="לפי הכנסה" note="קטגוריה עם הרבה קליקים ומעט מכירות היא המקום הראשון לבדוק מחיר, מלאי וסידור.">
      <div className="sb-table-wrap">
        <table className="sb-table">
          <thead><tr><th>קטגוריה</th><th>קליקים</th><th>לעגלה</th><th>יחידות</th><th>הכנסה</th></tr></thead>
          <tbody>{cats.slice(0, 15).map((c) => <tr key={c.category}><td className="name" title={c.category}>{c.category}</td><td>{num(c.clicks)}</td><td>{num(c.adds_to_cart)}</td><td>{num(c.units_sold)}</td><td>{money(c.revenue)}</td></tr>)}</tbody>
        </table>
      </div>
    </Panel>
  </>);
}

function DataPage({ d }) {
  const h = d.data_health; if (!h) return null;
  return (<>
    <Figs items={[{ k: "ציון אמינות", v: `${h.score}/100`, s: h.grade }, { k: "בדיקות תקינות", v: num(h.checks.filter((c) => c.status === "ok").length) }, { k: "דורשות טיפול", v: num(h.checks.filter((c) => c.status === "warn" || c.status === "bad").length) }]} />
    <section className="sb-card">
      <ul className="sb-checks">
        {h.checks.map((c) => {
          const st = STATUS[c.status] || STATUS.missing;
          return (
            <li key={c.key} className="sb-check">
              <st.Icon size={16} className={`sb-st-${c.status}`} aria-hidden="true" />
              <h5>{c.title} <span className={`sb-st-${c.status}`} style={{ fontWeight: 400, fontSize: 12 }}>· {st.label}</span></h5>
              <span className="sb-num">{c.value}</span>
              <p>{c.detail}</p>
              {c.fix && <p className="fix">מה מתקן: {c.fix}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  </>);
}


function Share({ label, pct: p }) {
  return <div className="sb-share"><span>{label}</span><span className="sb-share-track"><span style={{ width: `${Math.min(100, p || 0)}%` }} /></span><b className="sb-num">{pct(p)}</b></div>;
}

function AvatarCard({ a, i }) {
  const traits = [
    a.same_day_pct >= 60 && `${pct(a.same_day_pct)} קונים באותו יום`,
    a.over_week_pct >= 12 && `${pct(a.over_week_pct)} מתלבטים יותר משבוע`,
    a.searched_pct >= 15 && `${pct(a.searched_pct)} חיפשו לפני`,
    a.concierge_pct >= 3 && `${pct(a.concierge_pct)} שאלו את הצ'אט`,
    a.repeat_pct >= 8 && `${pct(a.repeat_pct)} חוזרים לקנות`,
  ].filter(Boolean);
  return (
    <article className="sb-card sb-avatar">
      <div className="sb-agent-h">
        <span className="sb-avatar-badge">{String.fromCharCode(0x05D0 + i)}</span>
        <div><b>{a.name}</b><span>{num(a.buyers)} קונים · הזמנה חציונית {money(a.median_order)}</span></div>
      </div>
      <div className="sb-avatar-shares">
        <Share label="מההזמנות" pct={a.share_pct} />
        <Share label="מההכנסה" pct={a.revenue_share_pct} />
      </div>
      {a.who && <p className="sb-avatar-who">{a.who}</p>}
      {traits.length > 0 && <div className="sb-traits">{traits.map((t) => <span key={t}>{t}</span>)}</div>}
      {a.action && <div className="sb-avatar-action"><Sparkles size={14} /><div><b>פעולה מומלצת</b><span>{a.action}</span></div></div>}
      {a.top_products?.[0]?.product && <p className="sb-avatar-line"><span className="sb-muted">הכי נקנה:</span> {a.top_products[0].product}</p>}
      {a.channels?.length > 0 && <p className="sb-avatar-line"><span className="sb-muted">מגיעים מ:</span> {a.channels.map((c) => `${c.key} ${pct(c.pct)}`).join(" · ")}{a.devices?.[0] ? ` · ${a.devices[0].key} ${pct(a.devices[0].pct)}` : ""}</p>}
      {a.cities?.length > 0 && <p className="sb-avatar-line"><span className="sb-muted">ערים:</span> {a.cities.map((c) => c.key).join(", ")}</p>}
      {a.groups?.length > 1 && <p className="sb-avatar-line sb-muted" title={a.groups.join(", ")}>כולל: {a.groups.join(", ")}</p>}
      {a.channels?.length > 0 && <p className="sb-note" style={{ marginTop: 4 }}>מקור ידוע ל-{pct(a.source_known_pct)} מההזמנות של הקהל.</p>}
    </article>
  );
}

const personaRuns = new Set();
function ProfilesPage({ d, query, reload }) {
  const p = d.profiles;
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState(null);
  const status = p?.personas_status;
  useEffect(() => {
    if (!query || !(status === "pending" || status === "stale")) return;
    const q = query({}); const key = q.toString();
    if (personaRuns.has(key)) return; personaRuns.add(key);
    setBuilding(true);
    fetch(`/api/store-brain/personas?${q}`, { method: "POST" })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || "שגיאה"); reload?.(); })
      .catch((e) => setBuildError(e.message)).finally(() => setBuilding(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);
  if (!p) return null;
  if (!p.avatars?.length) return <div className="sb-banner"><MinusCircle size={16} />אין מספיק הזמנות ב-90 הימים האחרונים כדי לבנות קהלים.</div>;
  return (<>
    <Figs items={[
      { k: "קונים", v: num(p.buyers), s: `${num(p.orders)} הזמנות ב-${p.days} ימים` },
      { k: "קונים חוזרים", v: pct(p.repeat_buyers_pct) },
      { k: "לקוחות מזוהים", v: num(p.identified_customers), s: "פרופיל עם פרטי קשר" },
      { k: "הזמנות עם מקור", v: pct(p.orders_with_source_pct) },
    ]} />
    {(building || status === "pending") && !buildError && <div className="sb-banner"><Loader2 size={16} className="sb-spin" style={{ flexShrink: 0 }} /><span>בונה פרסונות של קונים מההזמנות (עד דקה). בינתיים מוצגות הקטגוריות.</span></div>}
    {buildError && <div className="sb-banner"><AlertTriangle size={16} style={{ flexShrink: 0 }} /><span>בניית הפרסונות לא הצליחה ({buildError}). מוצגות הקטגוריות; ננסה שוב בכניסה הבאה.</span></div>}
    <h2 className="sb-h2">{status === "ready" || status === "stale" ? "פרסונות הקונים" : "האווטארים"}<small>{status === "ready" || status === "stale" ? "קהלים שנבנו מההזמנות ששולמו" : "קבוצות קונים לפי מה שקנו"} · {p.days} ימים{p.other_orders ? ` · ${num(p.other_orders)} הזמנות בקבוצות קטנות או בלי מוצר מזוהה` : ""}</small></h2>
    <div className="sb-agents">{p.avatars.map((a, i) => <AvatarCard key={a.name} a={a} i={i} />)}</div>
    {p.decision_time_known === false && <p className="sb-note">זמן ההחלטה לא נמדד בחנות הזו: מזהה הקונה מתחלף בכל ביקור, אז אי אפשר לדעת מתי הוא הגיע לראשונה.</p>}
    <p className="sb-note">השמות, התיאור והפעולה נכתבו על ידי מודל לפי המספרים ונשמרים לשבוע; כל המספרים מחושבים מההזמנות של הקהל. זמן ההחלטה נמדד מהצעד הראשון שראינו (חיפוש, קליק, עגלה או צ'אט) ועד ההזמנה. ערוצים, מכשירים וערים מוצגים רק כשלפחות 10 הזמנות של הקהל הגיעו עם מקור. <a className="sb-link" href="/dashboard/client">לפרופיל של כל לקוח</a></p>
  </>);
}

const PAGES = { profiles: ProfilesPage, journey: JourneyPage, cart: CartPage, search: SearchPage, concierge: ConciergePage, campaigns: CampaignsPage, messaging: MessagingPage, merch: MerchPage, data: DataPage };

// ── Chat panel ────────────────────────────────────────────────────────────────
function inline(text, key) {
  return text.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/g).map((part, i) => (part.startsWith("**") && part.endsWith("**") ? <strong key={`${key}-${i}`}>{part.slice(2, -2)}</strong>
    : part.length > 2 && part.startsWith("*") && part.endsWith("*") ? <em key={`${key}-${i}`}>{part.slice(1, -1)}</em> : part));
}
function AgentText({ text }) {
  return (
    <div className="sb-a">
      {String(text || "").split("\n").map((raw, i) => {
        const line = raw.trimEnd();
        if (!line.trim()) return <div key={i} style={{ height: 6 }} />;
        if (/^-{3,}$/.test(line.trim())) return <hr key={i} />;
        const h = line.match(/^#{1,4}\s+(.*)$/); if (h) return <h6 key={i}>{inline(h[1], i)}</h6>;
        const b = line.match(/^(\s*)[*-]\s+(.*)$/); if (b) return <div key={i} className="li" style={{ paddingInlineStart: b[1].length >= 2 ? 16 : 0 }}><span>{inline(b[2], i)}</span></div>;
        return <div key={i}>{inline(line, i)}</div>;
      })}
    </div>
  );
}

function Wire({ w }) {
  const [open, setOpen] = useState(false);
  const desk = DESKS.find((d) => d.id === w.desk);
  return (
    <div className="sb-wire">
      <button type="button" className="sb-wire-h" onClick={() => w.answer && setOpen((v) => !v)} aria-expanded={open}>
        <b>{desk?.agent || w.desk}</b>
        {w.answer ? <span className="sb-wire-st done"><Check size={13} />ענה · {open ? "סגירה" : "הצגה"}</span> : <span className="sb-wire-st busy"><span className="sb-working" />עובד</span>}
        <span className="q">{w.question}</span>
      </button>
      {open && w.answer && <div className="sb-wire-body"><AgentText text={w.answer} /></div>}
    </div>
  );
}

function ChatPanel({ desk, dbName, convo, setConvo, setWorking, onClose }) {
  const [input, setInput] = useState("");
  const busy = convo.busy;
  const feed = useRef(null);
  const Icon = ICON[desk.id];
  useEffect(() => { if (feed.current) feed.current.scrollTop = feed.current.scrollHeight; }, [convo]);
  useEffect(() => { const k = (e) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);

  async function ask(text) {
    if (busy || !text.trim()) return;
    const history = convo.messages.map(({ role, content }) => ({ role, content }));
    const update = (fn) => setConvo((c) => { const m = [...c.messages]; m[m.length - 1] = fn({ ...m[m.length - 1] }); return { ...c, messages: m }; });
    setConvo((c) => ({ busy: true, messages: [...c.messages, { role: "user", content: text }, { role: "assistant", content: "", tools: [], wires: [] }] }));
    setInput("");
    try {
      const res = await fetch("/api/store-brain/agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dbName, desk: desk.id, messages: [...history, { role: "user", content: text }] }) });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || `שגיאה ${res.status}`);
      const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n"); buffer = lines.pop();
        for (const line of lines) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          if (ev.type === "delegate") setWorking((s) => new Set(s).add(ev.desk));
          if (ev.type === "desk_done") setWorking((s) => { const n = new Set(s); n.delete(ev.desk); return n; });
          update((last) => {
            if (ev.type === "text") last.content += ev.text;
            else if (ev.type === "tool" && ev.name !== "store_snapshot") last.tools = [...last.tools, ev.name];
            else if (ev.type === "delegate") last.wires = [...last.wires, { desk: ev.desk, question: ev.question }];
            else if (ev.type === "desk_done") last.wires = last.wires.map((w) => (w.desk === ev.desk && !w.answer ? { ...w, answer: ev.answer } : w));
            else if (ev.type === "error") last.error = ev.message;
            return last;
          });
        }
      }
    } catch (e) { update((last) => ({ ...last, error: e.message })); }
    finally { setWorking(new Set()); setConvo((c) => ({ ...c, busy: false })); }
  }

  return (<>
    <div className="sb-scrim" onClick={onClose} />
    <aside className="sb-panel" role="dialog" aria-modal="true" aria-label={`שיחה עם ${desk.agent}`}>
      <div className="sb-panel-h">
        <span className="sb-agent-ico"><Icon size={18} /></span>
        <div><b>{desk.agent}</b><span>{desk.orchestrator ? "שואל את כל הסוכנים ומחבר תשובה אחת" : `רואה את כל הנתונים של ${desk.name}`}</span></div>
        <button type="button" className="sb-close" onClick={onClose} aria-label="סגירה"><X size={18} /></button>
      </div>
      <div className="sb-feed" ref={feed}>
        {!convo.messages.length && (
          <div className="sb-asks"><span className="sb-asks-t">אפשר להתחיל מכאן</span>{desk.asks.map((q) => <button key={q} type="button" className="sb-ask" onClick={() => ask(q)}>{q}</button>)}</div>
        )}
        {convo.messages.map((m, i) => (m.role === "user" ? <div key={i} className="sb-q">{m.content}</div> : (
          <div key={i}>
            {m.wires?.map((w, j) => <Wire key={j} w={w} />)}
            {(m.content || m.error || m.tools?.length > 0) && (
              <div className="sb-ans">
                {m.tools?.length > 0 && <div className="sb-tools">{m.tools.map((t, j) => <span key={j} className="sb-tool">{TOOL_LABEL[t] || t}</span>)}</div>}
                {m.content && <AgentText text={m.content} />}
                {m.error && <div className="sb-err">שגיאה: {m.error}</div>}
              </div>
            )}
            {busy && i === convo.messages.length - 1 && !m.content && <span className="sb-thinking">{m.wires?.some((w) => !w.answer) ? "הסוכנים עובדים" : m.wires?.length ? "העורך כותב" : "קורא את הנתונים"}</span>}
          </div>
        )))}
      </div>
      <form className="sb-compose" onSubmit={(e) => { e.preventDefault(); ask(input); }}>
        <textarea rows={1} value={input} disabled={busy} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(input); } }} placeholder="שאלה…" aria-label={`שאלה ל${desk.agent}`} />
        <button type="submit" className="sb-send" disabled={busy || !input.trim()} aria-label="שליחה"><ArrowUp size={18} /></button>
      </form>
    </aside>
  </>);
}

// ── MCP export ────────────────────────────────────────────────────────────────
function CopyBtn({ text }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="sb-btn" onClick={() => { navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }}>{done ? <Check size={14} /> : <Copy size={14} />}{done ? "הועתק" : "העתקה"}</button>;
}

function McpPanel({ dbName, onClose }) {
  const [tokens, setTokens] = useState([]); const [fresh, setFresh] = useState(null);
  const [label, setLabel] = useState("Claude"); const [error, setError] = useState(null); const [busy, setBusy] = useState(false);
  const q = dbName ? `?dbName=${encodeURIComponent(dbName)}` : "";
  const origin = typeof window !== "undefined" ? window.location.origin : "https://www.semantix.co.il";
  const load = async () => { const r = await fetch(`/api/store-brain/tokens${q}`); const j = await r.json(); if (r.ok) setTokens(j.tokens || []); else setError(j.error); };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [dbName]);
  const create = async () => { setBusy(true); setError(null); const r = await fetch("/api/store-brain/tokens", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dbName, label }) }); const j = await r.json(); setBusy(false); if (!r.ok) return setError(j.error); setFresh(j); load(); };
  const revoke = async (id) => { if (!window.confirm("לבטל את הטוקן? כל לקוח MCP שמשתמש בו יפסיק לעבוד.")) return; await fetch("/api/store-brain/tokens", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dbName, id }) }); load(); };
  const url = `${origin}/api/mcp`;
  const configs = fresh && [
    { t: "Claude Code", x: `claude mcp add --transport http semantix-${fresh.dbName} ${url} --header "Authorization: Bearer ${fresh.token}"` },
    { t: "קובץ הגדרות MCP", x: JSON.stringify({ mcpServers: { [`semantix-${fresh.dbName}`]: { type: "http", url, headers: { Authorization: `Bearer ${fresh.token}` } } } }, null, 2) },
    { t: "מחבר מותאם ב-Claude (כתובת עם הטוקן)", x: `${url}/${fresh.token}` },
  ];
  return (<>
    <div className="sb-scrim" onClick={onClose} />
    <aside className="sb-panel" role="dialog" aria-modal="true" aria-label="ייצוא MCP">
      <div className="sb-panel-h"><span className="sb-agent-ico"><KeyRound size={18} /></span><div><b>ייצוא MCP</b><span>כל הסוכנים בתוך Claude או כל לקוח MCP</span></div><button type="button" className="sb-close" onClick={onClose} aria-label="סגירה"><X size={18} /></button></div>
      <div className="sb-panel-body">
        <p className="sb-muted" style={{ marginTop: 0 }}>19 כלים וסקילים מוכנים, בלי פרטים אישיים של קונים. הכלי היחיד שכותב הוא הצעת פעולה, שמחכה לאישור כאן. שומרים על הטוקן כמו על סיסמה.</p>
        <div className="sb-row-flex"><input className="sb-input" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="שם הטוקן" placeholder="שם לטוקן" /><button type="button" className="sb-btn sb-btn-primary" onClick={create} disabled={busy}>יצירת טוקן</button></div>
        {error && <div className="sb-err">{error}</div>}
        {fresh && <div className="sb-fresh"><div style={{ fontWeight: 500, marginBottom: 8 }}>הטוקן מוצג פעם אחת בלבד. העתיקו אותו עכשיו.</div>
          {configs.map((c) => <div key={c.t}><div className="sb-row-flex" style={{ justifyContent: "space-between" }}><span className="sb-muted" style={{ fontSize: 12 }}>{c.t}</span><CopyBtn text={c.x} /></div><pre className="sb-pre">{c.x}</pre></div>)}</div>}
        <h3 className="sb-card-title" style={{ marginTop: 22 }}>טוקנים פעילים</h3>
        <Rows rows={tokens} empty="אין טוקנים פעילים" label={(t) => <>{t.label} <span className="sb-muted sb-num">{ltr(`…${t.hint}`)}</span></>}
          value={(t) => <span className="sb-row-flex">{t.last_used_at ? `${new Date(t.last_used_at).toLocaleDateString("he-IL")} · ${t.calls} קריאות` : "לא בשימוש"}<button type="button" onClick={() => revoke(t.id)} aria-label="ביטול טוקן" style={{ color: "var(--bad)" }}><Trash2 size={14} /></button></span>} />
      </div>
    </aside>
  </>);
}

// ── Connections (Meta Ads, Flashy) ────────────────────────────────────────────
const FIELD_LABEL = { ad_account_id: "מזהה חשבון מודעות (act_…)", pixel_id: "מזהה פיקסל (לא חובה)", sms_from: "שם שולח SMS מאושר", email_from: "כתובת שולח למייל", email_from_name: "שם שולח למייל", test_phone: "טלפון לבדיקות", test_email: "מייל לבדיקות" };
function ConnectionForm({ c, spec, dbName, onSaved }) {
  const [secret, setSecret] = useState(""); const [config, setConfig] = useState(c.config || {});
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(null);
  const save = async () => {
    setBusy(true); setErr(null);
    try { const r = await fetch("/api/store-brain/connections", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dbName, kind: c.kind, secret, config }) }); const j = await r.json(); if (!r.ok) throw new Error(j.error || "שגיאה"); setSecret(""); onSaved(j.connections); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!window.confirm(`לנתק את ${c.title}? הסוכנים יפסיקו לראות את הנתונים, והצעות שמחכות לא יוכלו לרוץ.`)) return;
    const r = await fetch("/api/store-brain/connections", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dbName, kind: c.kind }) }); const j = await r.json(); if (r.ok) onSaved(j.connections);
  };
  return (
    <section className="sb-card sb-card-pad" style={{ marginBottom: 14 }}>
      <h3 className="sb-card-title">{c.title}<small>{c.connected ? (c.check_error ? "החיבור נכשל" : c.account?.name ? `מחובר · ${c.account.name}${c.account.currency ? ` · ${c.account.currency}` : ""}` : "מחובר") : "לא מחובר"}</small></h3>
      {c.check_error && <div className="sb-err">{c.check_error}</div>}
      <label className="sb-field"><span>{spec.secretLabel}{c.connected ? ` (שמור, מסתיים ב-${c.secret_hint}; השאירו ריק כדי לא לשנות)` : ""}</span><input dir="ltr" type="password" autoComplete="off" className="sb-input" value={secret} onChange={(e) => setSecret(e.target.value)} /></label>
      {spec.fields.map((f) => <label key={f} className="sb-field"><span>{FIELD_LABEL[f] || f}</span><input dir="ltr" className="sb-input" value={config[f] || ""} onChange={(e) => setConfig((x) => ({ ...x, [f]: e.target.value }))} /></label>)}
      {err && <div className="sb-err">{err}</div>}
      <div className="sb-row-flex" style={{ marginTop: 10 }}>
        <button type="button" className="sb-btn sb-btn-primary" onClick={save} disabled={busy}>{busy ? <Loader2 size={14} className="sb-spin" /> : <Check size={14} />}{c.connected ? "שמירה ובדיקה" : "חיבור"}</button>
        {c.connected && <button type="button" className="sb-btn" onClick={remove} style={{ color: "var(--bad)" }}><Trash2 size={14} />ניתוק</button>}
      </div>
    </section>
  );
}
function ConnectionsPanel({ dbName, onClose, onChanged }) {
  const [data, setData] = useState(null); const [error, setError] = useState(null);
  const q = dbName ? `?dbName=${encodeURIComponent(dbName)}` : "";
  useEffect(() => { fetch(`/api/store-brain/connections${q}`).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); setData(j); }).catch((e) => setError(e.message)); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [dbName]);
  return (<>
    <div className="sb-scrim" onClick={onClose} />
    <aside className="sb-panel" role="dialog" aria-modal="true" aria-label="חיבורים">
      <div className="sb-panel-h"><span className="sb-agent-ico"><Plug size={18} /></span><div><b>חיבורים</b><span>חשבונות שהסוכנים קוראים מהם ומציעים בהם פעולות</span></div><button type="button" className="sb-close" onClick={onClose} aria-label="סגירה"><X size={18} /></button></div>
      <div className="sb-panel-body">
        <p className="sb-muted" style={{ marginTop: 0 }}>המפתחות נשמרים מוצפנים בשרת ולא מוצגים שוב. סוכן לא משנה שום דבר בחשבון בעצמו: כל שינוי מגיע כהצעה ומחכה לאישור שלכם.</p>
        {error && <div className="sb-err">{error}</div>}
        {data?.connections.map((c) => <ConnectionForm key={c.kind} c={c} spec={data.kinds[c.kind]} dbName={dbName} onSaved={(list) => { setData((d) => ({ ...d, connections: list })); onChanged?.(); }} />)}
      </div>
    </aside>
  </>);
}

// ── The brain ─────────────────────────────────────────────────────────────────
export default function StoreBrain({ session, embedded = false }) {
  const isAdmin = session?.user?.email?.toLowerCase() === "galpaz2210@gmail.com";
  const [dbName, setDbNameState] = useState("");
  const [draft, setDraft] = useState("");
  useEffect(() => { const v = (isAdmin && window.localStorage.getItem("storeBrainDb")) || ""; setDbNameState(v); setDraft(v); }, [isAdmin]);
  const setDbName = (v) => { setDbNameState(v); if (isAdmin) window.localStorage.setItem("storeBrainDb", v); };
  const [deskId, setDeskId] = useState("home");
  const [days, setDays] = useState(7);
  const [home, setHome] = useState(null);
  const [pages, setPages] = useState({});
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [convos, setConvos] = useState({});
  const [working, setWorking] = useState(() => new Set());
  const [chat, setChat] = useState(null);
  const [mcp, setMcp] = useState(false);
  const [conns, setConns] = useState(false);
  const desk = DESKS.find((d) => d.id === deskId) || DESKS[0];
  const ready = !isAdmin || dbName;
  const params = (extra) => { const p = new URLSearchParams({ days: String(days), ...extra }); if (isAdmin && dbName) p.set("dbName", dbName); return p; };

  async function loadHome() {
    if (!ready) return;
    setLoading(true); setError(null);
    try { const r = await fetch(`/api/store-brain/home?${params()}`); const j = await r.json(); if (!r.ok) throw new Error(j.error || "שגיאה"); setHome(j); }
    catch (e) { setError(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { setHome(null); setPages({}); setConvos({}); loadHome(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [dbName, days, isAdmin]);

  const pageKey = `${dbName}:${days}:${deskId}`;
  useEffect(() => {
    if (!ready || desk.orchestrator || pages[pageKey]) return;
    setPages((s) => ({ ...s, [pageKey]: { loading: true } }));
    fetch(`/api/store-brain/desk?${params({ desk: deskId })}`).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || "שגיאה"); setPages((s) => ({ ...s, [pageKey]: { data: j.data } })); })
      .catch((e) => setPages((s) => ({ ...s, [pageKey]: { error: e.message } })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageKey, ready]);

  const page = pages[pageKey];
  const Page = PAGES[deskId];
  const chatDesk = chat && DESKS.find((d) => d.id === chat);
  const convo = (chat && convos[chat]) || { messages: [], busy: false };
  const setConvo = (id) => (fn) => setConvos((c) => ({ ...c, [id]: fn(c[id] || { messages: [], busy: false }) }));
  const refresh = () => { setPages({}); loadHome(); };

  return (
    <div className={`sb-root${embedded ? " sb-embedded" : ""}`}>
      <nav className="sb-side" aria-label="סוכנים">
        <div className="sb-brand"><span className="sb-brand-mark"><Brain size={18} /></span><div><b>מוח החנות</b><span>{home?.dbName || dbName || "—"}</span></div></div>
        <ul className="sb-nav">
          {DESKS.map((d) => {
            const Icon = ICON[d.id];
            const busy = working.has(d.id) || convos[d.id]?.busy;
            return (
              <li key={d.id}>
                <button type="button" className="sb-nav-item" aria-current={d.id === deskId ? "page" : undefined} onClick={() => setDeskId(d.id)}>
                  <Icon size={17} /><span className="sb-nav-label">{d.orchestrator ? "סקירה" : d.name}</span>{busy && <span className="sb-working" aria-label="עובד" />}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="sb-side-foot">
          {isAdmin && <form className="sb-row-flex" onSubmit={(e) => { e.preventDefault(); setDbName(draft.trim()); }}><input dir="ltr" className="sb-input" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="dbName" aria-label="חנות" /><button className="sb-btn">טעינה</button></form>}
          <div className="sb-row-flex">
            <button type="button" className="sb-btn" style={{ flex: 1 }} onClick={() => setConns(true)} disabled={!ready}><Plug size={14} />חיבורים</button>
            <button type="button" className="sb-btn" style={{ flex: 1 }} onClick={() => setMcp(true)}><KeyRound size={14} />ייצוא MCP</button>
            {embedded && <a className="sb-btn" href="/dashboard/brain" aria-label="מסך מלא"><Maximize2 size={14} /></a>}
          </div>
        </div>
      </nav>

      <div className="sb-page">
        <header className="sb-top">
          <div><h1>{desk.orchestrator ? "סקירה" : desk.name}</h1><p>{desk.orchestrator ? "מה כל סוכן רואה עכשיו" : desk.tagline}</p></div>
          <div className="sb-row-flex">
            <div className="sb-seg" role="group" aria-label="תקופה">{[7, 30, 90].map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{d} ימים</button>)}</div>
            <button type="button" className="sb-btn" onClick={refresh} aria-label="רענון"><RefreshCw size={14} className={loading ? "animate-spin" : ""} /></button>
            <button type="button" className="sb-btn sb-btn-primary" onClick={() => setChat(deskId)} disabled={!ready}><Sparkles size={14} />{desk.orchestrator ? "שאל את העורך הראשי" : `שאל את ${desk.agent}`}</button>
          </div>
        </header>
        <main className="sb-content" key={deskId}>
          {error && <div className="sb-banner err"><XCircle size={16} />{error}</div>}
          {isAdmin && !dbName && <div className="sb-banner">בחרו חנות (dbName) בתחתית התפריט.</div>}
          {ready && (desk.orchestrator
            ? <Home home={home} days={days} open={setDeskId} ask={setChat} dbName={isAdmin ? dbName : undefined} reload={loadHome} />
            : page?.data ? <Page d={page.data} query={params} dbName={isAdmin ? dbName : undefined} openConnections={() => setConns(true)} reload={() => setPages((st) => { const n = { ...st }; delete n[pageKey]; return n; })} /> : page?.error ? <div className="sb-banner err"><XCircle size={16} />{page.error}</div>
            : <><div className="sb-card sb-skel" style={{ height: 88 }} /><div className="sb-grid-2"><div className="sb-card sb-skel" style={{ height: 300 }} /><div className="sb-card sb-skel" style={{ height: 300 }} /></div></>)}
        </main>
      </div>

      {chatDesk && <ChatPanel key={chat} desk={chatDesk} dbName={isAdmin ? dbName : undefined} convo={convo} setConvo={setConvo(chat)} setWorking={setWorking} onClose={() => setChat(null)} />}
      {mcp && <McpPanel dbName={isAdmin ? dbName : undefined} onClose={() => setMcp(false)} />}
      {conns && <ConnectionsPanel dbName={isAdmin ? dbName : undefined} onClose={() => setConns(false)} onChanged={refresh} />}
    </div>
  );
}
