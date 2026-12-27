"use client";

// The store brain: one interface for the store's agents, marketing, customers and
// store tools. Home is a command map: the orchestrator in the middle, every agent
// wired to it, each showing what it is plugged into and the state of its area.
// The chat with an agent opens in a side panel; when the orchestrator delegates,
// the wire to that agent lights up.
import { Component, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Brain, Route, Users, ShoppingCart, Search, MessageCircle, Megaphone, Package, ShieldCheck,
  CheckCircle2, AlertTriangle, XCircle, MinusCircle, ArrowUp, KeyRound, Copy, Check, Trash2, X, Maximize2, RefreshCw, Sparkles, ChevronLeft, Loader2, Mail, Plug,
  Workflow, Inbox, UserRound, Server, Footprints, Lightbulb, Zap, ListOrdered, SlidersHorizontal, Bot, BarChart3, MonitorPlay, LockKeyhole, Undo2, Play, PauseCircle, CreditCard, FileText, House, LayoutGrid, Watch, Briefcase,
} from "lucide-react";
import { DESKS } from "../../../../lib/store-brain/desks.js";
import { OptimizerProvider } from "../client-demo/OptimizerContext";
import ProfilesPanel from "../client-demo/ProfilesPanel";
import WeeklySuggestionsPanel from "../client-demo/WeeklySuggestionsPanel";
import ActiveCampaignsPanel from "../client-demo/ActiveCampaignsPanel";
import ResultsPanel from "../client-demo/ResultsPanel";
import ClientProductsPanel from "../client-demo/ClientProductsPanel";
import ClientChatbotPanel from "../client-demo/ClientChatbotPanel";
import ClientAnalyticsPanel from "../client-demo/ClientAnalyticsPanel";
import CarmellaPanel from "../client-demo/CarmellaPanel";
import CarmellaSearchDemo from "../client-demo/CarmellaSearchDemo";
import CarmellaResultsPanel from "../client-demo/CarmellaResultsPanel";
import TakeoverAnalyticsPanel from "../client-demo/TakeoverAnalyticsPanel";
import CustomerJourneysPanel from "../client-demo/CustomerJourneysPanel";
import SearchDemoPanel from "../client-demo/SearchDemoPanel";
import "./brain.css";

const nf = new Intl.NumberFormat("he-IL");
const num = (n) => (n == null ? "–" : nf.format(Math.round(n)));
const money = (n) => (n == null ? "–" : `₪${nf.format(Math.round(n))}`);
const pct = (n) => (n == null ? "–" : `${n}%`);
const ltr = (s) => `⁦${s}⁩`;
const range = (r, fallback) => (r && r.low !== r.high ? ltr(`${num(r.low)}–${num(r.high)}`) : num(fallback));
const dm = (day) => day.slice(5).split("-").reverse().join(".");

const ICON = { home: Workflow, journey: Route, profiles: Users, cart: ShoppingCart, search: Search, concierge: MessageCircle, campaigns: Megaphone, messaging: Mail, merch: Package, data: ShieldCheck, ops: Server };
const TONE = { good: { label: "תקין", Icon: CheckCircle2 }, warn: { label: "לבדיקה", Icon: AlertTriangle }, bad: { label: "דורש טיפול", Icon: XCircle }, neutral: { label: "אין נתונים", Icon: MinusCircle } };
const STATUS = { ok: { label: "תקין", Icon: CheckCircle2 }, warn: { label: "חלקי", Icon: AlertTriangle }, bad: { label: "בעייתי", Icon: XCircle }, missing: { label: "לא נאסף", Icon: MinusCircle } };
const TOOL_LABEL = {
  profiles: "קהלים", store_snapshot: "תמונת מצב", data_health: "אמינות", traffic: "תנועה", search: "חיפוש", concierge: "צ'אטבוט", concierge_conversations: "שיחות",
  cart: "עגלות", orders: "הזמנות", categories: "קטגוריות", catalog: "קטלוג", product_lookup: "מוצר", shopper_journey: "מסע קונה", journey: "משפך", buyer_journeys: "מסעות קונים", campaigns: "מקורות",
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

// ── Command map: the orchestrator in the middle, every agent wired to it ──────
// What each agent reads from. The status of every source comes from the data-health
// checks and the outside connections (Meta, Flashy) the home route returns.
const SOURCES = {
  journey: [["אירועי אתר", "freshness"], ["הזמנות", "orders_coverage"], ["צפיות בדפים", "pageviews"], ["איחוד מזהים", "identity"]],
  profiles: [["הזמנות", "orders_coverage"], ["מקור הזמנה", "attribution"], ["איחוד מזהים", "identity"]],
  cart: [["אירועי עגלה", "freshness"], ["הזמנות", "orders_coverage"], ["סינון בוטים", "ghost_carts"]],
  search: [["חיפוש Semantix", "freshness"], ["קטלוג", "catalog"], ["מוצרים מזוהים", "products"]],
  concierge: [["צ'אטבוט", "chat"], ["הזמנות", "orders_coverage"]],
  campaigns: [["Meta Ads", "meta"], ["מקור הזמנה", "attribution"], ["הזמנות", "orders_coverage"]],
  messaging: [["Flashy", "flashy"], ["פרסונות", "personas"], ["עגלות", "freshness"]],
  merch: [["קטלוג", "catalog"], ["מוצרים מזוהים", "products"], ["הזמנות", "orders_coverage"]],
  data: [["עדכניות", "freshness"], ["כפילויות", "duplicates"], ["כיסוי הזמנות", "orders_coverage"], ["מזהים", "identity"]],
};
const SRC_STATUS = { ok: "מחובר ותקין", warn: "מחובר, חלקי", bad: "תקלה", missing: "לא מחובר / לא נאסף", unknown: "לא ענה בזמן" };
function sourceStatus(home, key, card) {
  const s = home.sources || {};
  if (key === "meta") return s.meta || "unknown";
  if (key === "flashy") return s.flashy || "unknown";
  if (key === "catalog") return "ok";
  if (key === "chat") return card?.tone === "neutral" ? "missing" : "ok";
  if (key === "personas") return home.cards?.find((c) => c.id === "profiles")?.tone === "neutral" ? "missing" : "ok";
  return s.checks?.[key] || "missing";
}

// Around the orchestrator: start side, end side, and the data agent underneath as the foundation.
const RING = { start: ["journey", "profiles", "cart", "search"], end: ["campaigns", "messaging", "concierge", "merch"], base: "data" };
const TONE_RANK = { bad: 0, warn: 1, good: 2, neutral: 3 };

function Spark({ rows }) {
  if (!rows?.length || rows.length < 2) return null;
  const vals = rows.map((r) => r.revenue || 0); const max = Math.max(...vals, 1);
  const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * 100},${28 - (v / max) * 26}`).join(" ");
  return (
    <svg className="cm-spark" viewBox="0 0 100 30" preserveAspectRatio="none" role="img" aria-label="הכנסה יומית">
      <polyline points={`0,30 ${pts} 100,30`} className="area" />
      <polyline points={pts} className="line" />
    </svg>
  );
}

function HealthRing({ score }) {
  const r = 22; const c = 2 * Math.PI * r; const v = Math.max(0, Math.min(100, score || 0));
  const tone = v >= 85 ? "good" : v >= 60 ? "warn" : "bad";
  return (
    <svg className={`cm-ring ${tone}`} width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
      <circle cx="28" cy="28" r={r} className="track" />
      <circle cx="28" cy="28" r={r} className="val" strokeDasharray={`${(c * v) / 100} ${c}`} transform="rotate(-90 28 28)" />
      <text x="28" y="32" textAnchor="middle">{score ?? "–"}</text>
    </svg>
  );
}

function AgentNode({ c, home, open, ask, active, nodeRef }) {
  const desk = DESKS.find((d) => d.id === c.id);
  const Icon = ICON[c.id];
  const tone = TONE[c.tone] || TONE.neutral;
  return (
    <article ref={nodeRef} className={`cm-node t-${c.tone}${active ? " active" : ""}`}>
      <header className="cm-node-h">
        <span className="cm-node-ico"><Icon size={17} /></span>
        <div className="cm-node-t"><b>{desk.name}</b><span>{desk.agent}</span></div>
        <span className={`sb-pill ${c.tone}`}><tone.Icon size={12} aria-hidden="true" />{tone.label}</span>
      </header>
      <div className="cm-src">
        <span className="cm-src-l">מחובר ל</span>
        {(SOURCES[c.id] || []).map(([label, key]) => {
          const st = sourceStatus(home, key, c);
          return <span key={label} className={`cm-chip s-${st}`} title={`${label}: ${SRC_STATUS[st] || st}`}><i aria-hidden="true" />{label}</span>;
        })}
      </div>
      <p className="cm-node-ins">{c.insight}</p>
      {c.metrics.length > 0 && <div className="cm-node-m">{c.metrics.map((m) => <div key={m.label}><span>{m.label}</span><b className="sb-num">{m.value}</b></div>)}</div>}
      <footer className="cm-node-f">
        {active ? <span className="cm-busy"><span className="sb-working" />עונה למתאם</span> : <button type="button" className="sb-link" onClick={() => open(c.id)}>דו״ח מלא<ChevronLeft size={14} /></button>}
        <button type="button" className="cm-ask-btn" onClick={() => ask(c.id)}><Sparkles size={13} />שאל</button>
      </footer>
    </article>
  );
}

function CommandMap({ home, days, open, ask, askCore, working, coreBusy, goApprovals }) {
  const wrap = useRef(null); const core = useRef(null); const nodes = useRef({});
  const [wires, setWires] = useState({ w: 0, h: 0, list: [] });
  const [q, setQ] = useState("");

  useLayoutEffect(() => {
    if (!home) return undefined;
    const measure = () => {
      const w = wrap.current; const c = core.current; if (!w || !c) return;
      const W = w.getBoundingClientRect(); const C = c.getBoundingClientRect();
      // Single column (narrow screens): no wires, the nodes carry a coloured edge instead.
      if (C.width > W.width * 0.7) { setWires({ w: W.width, h: W.height, list: [] }); return; }
      const list = [];
      const side = (ids) => ids.forEach((id, i) => {
        const el = nodes.current[id]; if (!el) return;
        const R = el.getBoundingClientRect();
        const right = R.left >= C.right - 2;
        const x1 = (right ? R.left : R.right) - W.left; const y1 = R.top + Math.min(R.height / 2, 70) - W.top;
        const x2 = (right ? C.right : C.left) - W.left; const y2 = C.top + C.height * (0.16 + (0.5 * i) / Math.max(1, ids.length - 1)) - W.top;
        const mx = (x1 + x2) / 2;
        list.push({ id, x1, y1, x2, y2, d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}` });
      });
      side(RING.start); side(RING.end);
      const b = nodes.current[RING.base];
      if (b) {
        const R = b.getBoundingClientRect();
        const x1 = R.left + R.width / 2 - W.left; const y1 = R.top - W.top; const x2 = C.left + C.width / 2 - W.left; const y2 = C.bottom - W.top;
        list.push({ id: RING.base, x1, y1, x2, y2, d: `M${x1},${y1} C${x1},${(y1 + y2) / 2} ${x2},${(y1 + y2) / 2} ${x2},${y2}` });
      }
      setWires({ w: W.width, h: W.height, list });
    };
    measure();
    const ro = new ResizeObserver(measure); ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [home]);

  if (!home) {
    return (
      <div className="cm-map loading">
        <div className="cm-col">{RING.start.map((id) => <div key={id} className="cm-node sb-skel" style={{ height: 210 }} />)}</div>
        <div className="cm-core-col"><div className="cm-core"><div className="cm-orb big"><span /><span /><Brain size={26} /></div><p className="cm-loading-t">המתאם אוסף דיווחים מהסוכנים…</p></div></div>
        <div className="cm-col">{RING.end.map((id) => <div key={id} className="cm-node sb-skel" style={{ height: 210 }} />)}</div>
      </div>
    );
  }

  const k = home.kpis || {};
  const byId = Object.fromEntries(home.cards.map((c) => [c.id, c]));
  const attention = [...home.cards].filter((c) => c.tone === "bad" || c.tone === "warn").sort((a, b) => TONE_RANK[a.tone] - TONE_RANK[b.tone]).slice(0, 3);
  const pending = home.pending_actions?.length || 0;
  const node = (id) => byId[id] && <AgentNode key={id} c={byId[id]} home={home} open={open} ask={ask} active={working.has(id)} nodeRef={(el) => { nodes.current[id] = el; }} />;
  const submit = (e) => { e.preventDefault(); if (q.trim()) { askCore(q.trim()); setQ(""); } };

  return (
    <div className="cm-map" ref={wrap}>
      <svg className="cm-wires" width={wires.w} height={wires.h} aria-hidden="true">
        <defs>
          <linearGradient id="cm-grad" x1="0" x2="1"><stop offset="0" stopColor="var(--wire-a)" /><stop offset="1" stopColor="var(--wire-b)" /></linearGradient>
        </defs>
        {wires.list.map((w) => {
          const on = working.has(w.id); const tone = byId[w.id]?.tone || "neutral";
          return (
            <g key={w.id} className={`cm-wire t-${tone}${on ? " on" : ""}${coreBusy && !on ? " dim" : ""}`}>
              <path d={w.d} className="base" />
              <path d={w.d} className="flow" />
              <circle r={on ? 4.5 : 3} className="pulse">
                <animateMotion dur={on ? "1.1s" : `${3.2 + (w.y1 % 7) / 5}s`} repeatCount="indefinite" path={w.d} keyPoints={on ? "1;0" : "0;1"} keyTimes="0;1" calcMode="linear" />
              </circle>
              <circle cx={w.x1} cy={w.y1} r="4.5" className="port" />
              <circle cx={w.x2} cy={w.y2} r="3.5" className="port core" />
            </g>
          );
        })}
      </svg>

      <div className="cm-col">{RING.start.map(node)}</div>

      <div className="cm-core-col">
        <section className={`cm-core${coreBusy ? " busy" : ""}`} ref={core} aria-label="המתאם">
          <header className="cm-core-h">
            <div className="cm-orb"><span /><span /><Brain size={22} /></div>
            <div><b>המתאם</b><span>{coreBusy ? "מחלק שאלות לסוכנים…" : `${home.cards.length} סוכנים מחוברים · ${days} ימים אחרונים`}</span></div>
          </header>

          <div className="cm-core-rev">
            <div><span className="cm-lbl">הכנסה</span><b className="sb-num">{money(k.revenue?.value)}</b><Change value={k.revenue?.change_pct} /></div>
            <Spark rows={home.daily} />
          </div>
          <div className="cm-core-kpis">
            <div><span className="cm-lbl">הזמנות</span><b className="sb-num">{num(k.paid_orders?.value)}</b><Change value={k.paid_orders?.change_pct} /></div>
            <div><span className="cm-lbl">הזמנה ממוצעת</span><b className="sb-num">{money(k.avg_order_value)}</b></div>
            <div><span className="cm-lbl">מבקרים ביום</span><b className="sb-num">{range(k.avg_daily_visitors_range, k.avg_daily_visitors)}</b></div>
          </div>
          {k.customers && (k.customers.new.orders + k.customers.returning.orders) > 0 && <div className="cm-core-kpis">
            <div><span className="cm-lbl">לקוחות חוזרים</span><b className="sb-num">{num(k.customers.returning.orders)}</b><span className="cm-lbl">{money(k.customers.returning.revenue)}</span></div>
            <div><span className="cm-lbl">לקוחות חדשים</span><b className="sb-num">{num(k.customers.new.orders)}</b><span className="cm-lbl">{money(k.customers.new.revenue)}</span></div>
            <div><span className="cm-lbl">חוזרים מהמזוהים</span><b className="sb-num">{pct(k.customers.returning_share_of_known_pct)}</b></div>
          </div>}

          <button type="button" className="cm-health" onClick={() => open("data")}>
            <HealthRing score={home.data_health?.score} />
            <div><b>אמינות הנתונים</b><span>{home.data_health ? `${home.data_health.grade || ""} · כמה אפשר לסמוך על המספרים` : "אין בדיקות"}</span></div>
            <ChevronLeft size={16} className="cm-chev" />
          </button>

          {pending > 0 && (
            <button type="button" className="cm-pending" onClick={goApprovals}>
              <Inbox size={16} /><span><b className="sb-num">{num(pending)}</b> {pending === 1 ? "פעולה מחכה" : "פעולות מחכות"} לאישור שלך</span><ChevronLeft size={16} className="cm-chev" />
            </button>
          )}

          <div className="cm-attn">
            <h4>מה דורש תשומת לב</h4>
            {attention.length ? attention.map((c) => {
              const d = DESKS.find((x) => x.id === c.id);
              return (
                <button key={c.id} type="button" className={`cm-attn-i t-${c.tone}`} onClick={() => open(c.id)}>
                  <i aria-hidden="true" /><span><b>{d.short}</b> {c.insight}</span>
                </button>
              );
            }) : <p className="cm-calm"><CheckCircle2 size={14} />כל הסוכנים מדווחים שהגזרה שלהם תקינה.</p>}
          </div>

          <form className="cm-core-ask" onSubmit={submit}>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="שאלה לכל הסוכנים…" aria-label="שאלה למתאם" disabled={coreBusy} />
            <button type="submit" disabled={!q.trim() || coreBusy} aria-label="שליחה"><ArrowUp size={16} /></button>
          </form>
          <div className="cm-core-chips">{DESKS[0].asks.slice(0, 2).map((t) => <button key={t} type="button" onClick={() => askCore(t)} disabled={coreBusy}>{t}</button>)}</div>
        </section>
        <div className="cm-base">{node(RING.base)}</div>
      </div>

      <div className="cm-col">{RING.end.map(node)}</div>
    </div>
  );
}

// ── Actions: what the agents did alone, what waits for approval, their rounds ──
const MODE_LABEL = { auto: "לבד", approve: "באישור", off: "כבוי" };
function AutonomyPanel({ dbName }) {
  const [d, setD] = useState(null); const [err, setErr] = useState(null); const [saving, setSaving] = useState(false);
  const q = dbName ? `?dbName=${encodeURIComponent(dbName)}` : "";
  useEffect(() => { fetch(`/api/store-brain/autonomy${q}`).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || "שגיאה"); setD(j); }).catch((e) => setErr(e.message)); }, [q]);
  const save = async (patch) => {
    setSaving(true); setErr(null);
    try {
      const r = await fetch("/api/store-brain/autonomy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dbName, ...patch }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || "שגיאה"); setD(j);
    } catch (e) { setErr(e.message); } finally { setSaving(false); }
  };
  if (err && !d) return <div className="sb-banner err"><XCircle size={16} />{err}</div>;
  if (!d) return <div className="sb-card sb-skel" style={{ height: 160 }} />;
  const p = d.policy;
  return (
    <Panel title="עצמאות הסוכנים" aside={p.paused ? "הסוכנים מושהים: כל שינוי מחכה לאישור" : `עד ${p.daily_limit} שינויים לבד ביממה`}
      note="לבד = הסוכן מבצע ומדווח, ואפשר לבטל כל שינוי. באישור = השינוי מחכה כאן. כבוי = הסוכן רק מתאר מה היה משנה. שינוי בחיפוש שהוריד הוספות לעגלה ולחיצות מתבטל לבד אחרי 3 ימים.">
      {err && <div className="sb-err">{err}</div>}
      <div className="sb-auto-top">
        <button type="button" className={`sb-btn${p.paused ? " sb-btn-primary" : ""}`} disabled={saving} onClick={() => save({ paused: !p.paused })}>{p.paused ? <><Play size={14} />הפעלת הסוכנים</> : <><PauseCircle size={14} />השהיית כל הסוכנים</>}</button>
        <label className="sb-auto-check"><input type="checkbox" checked={!!p.patrol} disabled={saving} onChange={(e) => save({ patrol: e.target.checked })} />סיור יומי: כל סוכן בודק את התחום שלו ומתקן בלי שישאלו אותו</label>
        {d.platform && <label className="sb-auto-check"><input type="checkbox" checked={!!d.platform.patrol} disabled={saving} onChange={(e) => save({ platform: { patrol: e.target.checked } })} />סיור תשתית (כל החנויות): סוכן התשתית בודק שרתים ו-CDN כל 6 שעות</label>}
        <label className="sb-auto-num">שינויים לבד ביממה <input type="number" min={0} max={100} defaultValue={p.daily_limit} disabled={saving} onBlur={(e) => Number(e.target.value) !== p.daily_limit && save({ daily_limit: Number(e.target.value) })} /></label>
      </div>
      <ul className="sb-auto-list">
        {d.areas.map((a) => (
          <li key={a.id}>
            <div><b>{a.title}</b><span className="sb-muted">{a.detail}</span></div>
            <div className="sb-seg" role="group" aria-label={a.title}>
              {d.modes.map((m) => <button key={m} type="button" aria-pressed={a.mode === m} disabled={saving} onClick={() => a.mode !== m && save({ areas: { [a.id]: m } })}>{MODE_LABEL[m]}</button>)}
            </div>
          </li>
        ))}
      </ul>
      <div className="sb-auto-top">
        <label className="sb-auto-num">נמען בדיקה (מייל) <input type="email" dir="ltr" placeholder={p.test_email || "you@store.co.il"} disabled={saving} onBlur={(e) => e.target.value && save({ test_email: e.target.value })} /></label>
        <label className="sb-auto-num">נמען בדיקה (SMS) <input type="tel" dir="ltr" placeholder={p.test_phone || "05x…"} disabled={saving} onBlur={(e) => e.target.value && save({ test_phone: e.target.value })} /></label>
        {!d.messaging_connected && <span className="sb-muted">דיוור Semantix לא מחובר למוח עדיין (SEMANTIX_ADMIN_TOKEN).</span>}
      </div>
    </Panel>
  );
}

const PATROL_DESKS = ["search", "merch", "cart", "data", "campaigns", "messaging", "ops"];
function PatrolPanel({ dbName, onChange }) {
  const [list, setList] = useState(null); const [busy, setBusy] = useState(null); const [err, setErr] = useState(null);
  const q = dbName ? `?dbName=${encodeURIComponent(dbName)}` : "";
  const load = () => fetch(`/api/store-brain/patrol${q}`).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || "שגיאה"); setList(j.patrols || []); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [q]);
  const run = async (desk) => {
    setBusy(desk); setErr(null);
    try {
      const r = await fetch("/api/store-brain/patrol", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dbName, desk }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || "שגיאה"); await load(); onChange?.();
    } catch (e) { setErr(e.message); } finally { setBusy(null); }
  };
  return (
    <Panel title="סיורים" aside="מה כל סוכן בדק ועשה לבד" note="סיור לוקח עד דקה. הסוכן פועל רק לפי העצמאות שהוגדרה למעלה.">
      {err && <div className="sb-err">{err}</div>}
      <div className="sb-row-flex" style={{ flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
        {PATROL_DESKS.map((id) => { const desk = DESKS.find((x) => x.id === id); return (
          <button key={id} type="button" className="sb-btn" disabled={!!busy} onClick={() => run(id)}>{busy === id ? <Loader2 size={14} className="sb-spin" /> : <Play size={14} />}סיור: {desk?.agent || id}</button>
        ); })}
      </div>
      {!list ? <div className="sb-skel" style={{ height: 60 }} /> : !list.length ? <div className="sb-empty">עוד לא היו סיורים</div> : (
        <ul className="sb-actions">
          {list.slice(0, 8).map((r) => (
            <li key={r.id} className="sb-action">
              <div className="sb-action-h"><b>{DESKS.find((x) => x.id === r.desk)?.agent || r.desk}</b><span className="sb-pill neutral">{new Date(r.at).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" })}</span></div>
              <p className="sb-action-why" style={{ whiteSpace: "pre-wrap" }}>{r.text || "—"}</p>
              {r.actions?.length > 0 && <p className="sb-action-why sb-muted">{r.actions.map((a) => `${a.summary} (${a.status === "done" ? "בוצע" : a.status === "pending" ? "מחכה לאישור" : a.status})`).join(" · ")}</p>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function ApprovalsPage({ dbName, onChange }) {
  const [list, setList] = useState(null); const [error, setError] = useState(null);
  const load = () => fetch(`/api/store-brain/actions${dbName ? `?dbName=${encodeURIComponent(dbName)}` : ""}`).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || "שגיאה"); setList(j.actions || []); }).catch((e) => setError(e.message));
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [dbName]);
  if (error) return <div className="sb-banner err"><XCircle size={16} />{error}</div>;
  if (!list) return <div className="sb-card sb-skel" style={{ height: 220 }} />;
  const open = list.filter((a) => a.status === "pending" || a.status === "partial");
  const alone = list.filter((a) => a.mode === "auto" && a.status !== "pending");
  const past = list.filter((a) => !(a.status === "pending" || a.status === "partial") && a.mode !== "auto");
  const dayAgo = Date.now() - 86400000;
  const changed = () => { load(); onChange?.(); };
  return (<>
    <Figs items={[
      { k: "בוצעו לבד ביממה", v: num(alone.filter((a) => new Date(a.created_at) > dayAgo).length) },
      { k: "פעילים עכשיו", v: num(list.filter((a) => a.status === "done").length) },
      { k: "מחכות לאישור", v: num(open.length), alert: open.length > 0 },
      { k: "בוטלו", v: num(list.filter((a) => a.status === "undone").length), s: "ביד או אחרי מדידה" },
    ]} />
    <AutonomyPanel dbName={dbName} />
    <Panel title="מחכה לאישור שלך" aside="שינויים בתחומים שמוגדרים 'באישור'" note="הצעה שלא אושרה תוך 7 ימים פגה.">
      <ActionsList actions={open} dbName={dbName} onChange={changed} />
    </Panel>
    <Panel title="מה הסוכנים עשו לבד" aside="כל שינוי אפשר לבטל">
      <ActionsList actions={alone} dbName={dbName} onChange={changed} empty="הסוכנים עוד לא שינו כלום לבד" />
    </Panel>
    <PatrolPanel dbName={dbName} onChange={changed} />
    <h2 className="sb-h2">היסטוריה<small>הצעות שאושרו, נדחו או פגו</small></h2>
    <section className="sb-card sb-card-pad"><ActionsList actions={past} dbName={dbName} onChange={changed} empty="עוד אין פעולות" /></section>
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
    <Panel title="המשפך" aside="כמה קונים הגיעו לכל שלב" note="מי שהגיע לשלב מתקדם נספר גם בשלבים שלפניו. האחוז בסוגריים: כמה עברו מהשלב הקודם.">
      <div className="sb-funnel">
        {j.funnel.map((s, i) => (
          <div key={s.step} className="sb-step">
            <span className="sb-step-name">{s.step}</span>
            <span className="sb-step-track"><span className={`sb-step-fill${i === j.funnel.length - 1 ? " last" : ""}`} style={{ width: `${s.of_all_pct}%` }} /></span>
            <span className="sb-step-v">{num(s.shoppers)} · {s.of_all_pct}%{i > 0 && s.of_previous_pct != null ? ` (${s.of_previous_pct}%)` : ""}</span>
          </div>
        ))}
      </div>
    </Panel>
    <div className="sb-grid-2">
      <Panel title="המסלולים של מי שקנה"><Rows rows={j.top_buyer_paths} limit={5} label={(r) => <Path p={r.path} />} value={(r) => <b>{num(r.shoppers)}</b>} bar={(r) => r.shoppers} /></Panel>
      <Panel title="המסלולים של מי שנטש"><Rows rows={j.top_abandon_paths} limit={5} label={(r) => <Path p={r.path} />} value={(r) => <b>{num(r.shoppers)}</b>} bar={(r) => r.shoppers} hot={() => true} /></Panel>
    </div>
    <BuyerJourneys b={d.buyer_journeys} />
  </>);
}

// ── What buyers really did before paying (buyer_journeys) ─────────────────────
const STEP = {
  home: { Icon: House, text: () => "דף הבית" }, category: { Icon: LayoutGrid, text: (l) => l || "קטגוריה" }, product: { Icon: Watch, text: (l) => l || "דף מוצר" },
  page: { Icon: FileText, text: (l) => l || "דף תוכן" }, search: { Icon: Search, text: (l) => `חיפוש: ${l}` }, search_page: { Icon: Search, text: () => "תוצאות חיפוש" },
  cart: { Icon: ShoppingCart, text: (l) => `לעגלה: ${l || "מוצר"}` }, cart_page: { Icon: ShoppingCart, text: () => "דף העגלה" },
  checkout: { Icon: CreditCard, text: () => "קופה" }, chat: { Icon: MessageCircle, text: () => "שאלה לצ'אט" },
};
const deviceName = (d) => DEVICE[String(d || "").toLowerCase()] || d;
const DEVICE = { mobile: "נייד", desktop: "מחשב", tablet: "טאבלט" };
const mins = (n) => (n == null ? "–" : n < 1 ? "פחות מדקה" : `${Math.round(n)} דק׳`);
const few = (n, one, many) => (n === 1 ? one : `${num(n)} ${many}`);
// Model names are Latin inside Hebrew sentences.
const M = ({ children }) => <bdi>{children}</bdi>;

function Pairs({ rows, from, limit = 6 }) {
  if (!rows?.length) return <div className="sb-empty">אין מספיק הזמנות בתקופה</div>;
  const max = Math.max(...rows.map((r) => r.orders));
  return <ul className="sb-pairs">{rows.slice(0, limit).map((r) => (
    <li key={`${r[from]}-${r.bought}`}>
      <span className="a"><M>{r[from]}</M></span><ChevronLeft size={14} aria-hidden="true" /><span className="b"><M>{r.bought}</M></span>
      <b className="sb-num">{num(r.orders)}</b>
      <span className="sb-row-bar"><span style={{ width: `${(100 * r.orders) / max}%` }} /></span>
    </li>
  ))}</ul>;
}

function Story({ s }) {
  return (
    <div className="sb-story">
      <div className="sb-story-h">
        <div><b><M>{s.bought}</M></b><span>{[s.plan && (s.plan.startsWith("חבילה") ? null : `תוכנית ${s.plan}`), s.persona].filter(Boolean).join(" · ")}</span></div>
        <strong className="sb-num">{money(s.total)}</strong>
      </div>
      <div className="sb-traits">
        <span>{few(s.visits, "ביקור אחד", "ביקורים")}</span><span>{few(s.pages, "דף אחד", "דפים")}</span><span>{mins(s.minutes)} באתר</span>
        <span>{s.days_to_order ? few(s.days_to_order, "יום אחד עד ההזמנה", "ימים עד ההזמנה") : "הזמנה באותו יום"}</span>
        {s.channel && <span>הגיע דרך: {s.channel}</span>}{s.device && <span>{deviceName(s.device)}</span>}
      </div>
      <p className="sb-story-models"><span className="sb-muted">צפה ב-{few(s.models_count, "דגם אחד", "דגמים")}: </span>{s.models_seen.map((m, i) => <span key={m} style={{ display: "contents" }}>{i > 0 && ", "}<M>{m}</M></span>)}</p>
      <ol className="sb-visits">
        {s.timeline.map((v, i) => (
          <li key={i}>
            <div className="sb-visit-d"><b>יום {v.day + 1}</b><span>{mins(v.minutes)}</span></div>
            <div className="sb-visit-s">
              {v.steps.map((e, k) => { const t = STEP[e.type] || STEP.page; return (
                <span key={k} style={{ display: "contents" }}>
                  {v.hidden_steps > 0 && k === 3 && <span className="sb-chip more">ועוד {few(v.hidden_steps, "צעד", "צעדים")}</span>}
                  <span className={`sb-chip ${e.type}`} title={e.seconds ? `${secs(e.seconds)} בדף` : undefined}><t.Icon size={13} aria-hidden="true" /><bdi>{t.text(e.label)}</bdi>{e.times > 1 && <em>×{e.times}</em>}</span>
                </span>
              ); })}
            </div>
            {i === 0 && s.hidden_visits > 0 && <div className="sb-visit-gap">ועוד {few(s.hidden_visits, "ביקור", "ביקורים")} בדרך</div>}
          </li>
        ))}
        <li className="done"><div className="sb-visit-d"><b>יום {s.days_to_order + 1}</b></div><div className="sb-visit-s"><span className="sb-chip paid"><CheckCircle2 size={14} aria-hidden="true" />הזמנה שולמה: <M>{s.bought}</M></span></div></li>
      </ol>
    </div>
  );
}

export function BuyerJourneys({ b }) {
  const [at, setAt] = useState(0);
  if (!b?.tracked || !b.orders_with_journey) return null;
  const t = b.stats; const s = b.stories[Math.min(at, b.stories.length - 1)];
  return (<>
    <h2 className="sb-h2">מה קונים עשו לפני ששילמו<small>{num(b.orders_with_journey)} מתוך {num(b.paid_orders)} הזמנות ששולמו ב-{b.days} ימים</small></h2>
    <Figs items={[
      { k: "ביקורים עד ההזמנה", v: String(t.median_visits), s: `חציון · ${pct(t.returned_pct)} חזרו לפחות פעם אחת` },
      { k: "דפים וזמן באתר", v: `${t.median_pages} · ${mins(t.median_minutes)}`, s: "חציון לקונה" },
      { k: "השוו בין דגמים", v: pct(t.compared_pct), s: `${pct(t.compared_3_pct)} ראו 3 דגמים ומעלה` },
      { k: "קנו דגם אחר", v: pct(t.changed_mind_pct), s: "מהדגם הראשון שראו" },
      { k: "קנו ביום אחר", v: pct(t.other_day_pct), s: "לא ביום הביקור הראשון" },
    ]} />
    <div className="sb-grid-2">
      <Panel title="ראו ראשון, קנו בסוף" aside="מספר הזמנות"><Pairs rows={b.first_seen_vs_bought} from="first_seen" /></Panel>
      <Panel title="שקלו, ובחרו אחרת" aside="מספר הזמנות"><Pairs rows={b.considered} from="considered" /></Panel>
    </div>
    {s && <>
      <h2 className="sb-h2">מסעות אמיתיים<small>בלי שם, פרטי קשר או עיר</small></h2>
      <div className="sb-card sb-stories">
        <div className="sb-story-list" role="tablist" aria-label="בחירת מסע">
          {b.stories.map((x, i) => (
            <button key={i} type="button" role="tab" aria-selected={i === at} onClick={() => setAt(i)}>
              <b><M>{x.bought}</M></b><span>{few(x.visits, "ביקור אחד", "ביקורים")} · {few(x.models_count, "דגם אחד", "דגמים")} · {x.days_to_order ? few(x.days_to_order, "יום", "ימים") : "באותו יום"}</span>
            </button>
          ))}
        </div>
        <Story key={at} s={s} />
      </div>
    </>}
    <p className="sb-note">צפיות בדפים נאספות מ-{b.page_views_since ? dm(b.page_views_since) : "תחילת המדידה"}, רק ממי שאישר מדידה, ולכן צעדים מוקדמים של מסע ארוך יכולים לחסור. המסעות שמוצגים הם העשירים ביותר ולא מדגם מייצג; הקונה הטיפוסי נמצא במספרים שלמעלה.</p>
  </>);
}

// ── Pages and popular journeys between pages (browsing beacon) ────────────────
const secs = (n) => (n == null ? "–" : n >= 60 ? `${Math.floor(n / 60)}:${String(Math.round(n % 60)).padStart(2, "0")} דק׳` : `${Math.round(n)} שנ׳`);
export function PagesPage({ d }) {
  const [tab, setTab] = useState("all");
  const p = d.pages; if (!p) return null;
  if (!p.tracked) return <div className="sb-banner"><AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} /><span>אין עדיין צפיות בדפים לחנות הזאת בתקופה הזו. הן מגיעות מהסקריפט של פרופילי הגלישה בתוסף (שליחה אחת לכל דף שנעזב).</span></div>;
  const list = tab === "products" ? p.top_products : tab === "categories" ? p.top_categories : p.top_pages;
  return (<>
    <Figs items={[
      { k: "צפיות בדפים", v: num(p.page_views), s: `${num(p.visits)} ביקורים · ${num(p.visitors)} מבקרים` },
      { k: "דפים לביקור", v: String(p.pages_per_visit), s: `חציון ${num(p.median_pages_per_visit)}` },
      { k: "ביקור של דף אחד", v: pct(p.bounce_pct), alert: p.bounce_pct >= 60 },
      { k: "הגיעו לקופה", v: pct(p.visits_reached_checkout_pct), s: `${pct(p.visits_ordered_pct)} הזמינו` },
    ]} />
    <Panel title="המסעות הפופולריים" aside="הצעדים הראשונים של כל ביקור, לפי מספר ביקורים" note="כל ביקור לפי סוגי הדפים שעבר בהם, עד 5 צעדים. ביקור נגמר אחרי 30 דקות בלי פעילות; צעדים זהים ברצף מאוחדים (מוצר ×3). ביקורים של דף אחד לא נספרים כאן (הם ב'ביקור של דף אחד' למעלה). מסלול שנגמר בהזמנה אינו הוכחה שהדפים גרמו לה.">
      <div className="sb-table-wrap">
        <table className="sb-table">
          <thead><tr><th>מסלול</th><th>ביקורים</th><th>מכלל הביקורים</th><th>זמן בביקור</th></tr></thead>
          <tbody>{(p.top_journeys || []).map((j) => <tr key={j.path}><td className="name" style={{ maxWidth: 620 }} title={j.path}><Path p={j.path} /></td><td><b>{num(j.visits)}</b></td><td>{pct(j.share_pct)}</td><td>{j.avg_minutes < 1 ? `${Math.round(j.avg_minutes * 60)} שנ׳` : `${j.avg_minutes} דק׳`}</td></tr>)}</tbody>
        </table>
      </div>
      {!p.top_journeys?.length && <div className="sb-empty">עוד אין ביקורים של יותר מדף אחד</div>}
    </Panel>
    <div className="sb-grid-2">
      <Panel title="מסעות לפי קטגוריה" aside="אותם מסעות, עם שם הקטגוריה"><Rows rows={p.top_named_journeys} empty="אין ביקורים שעברו בקטגוריה" limit={6} label={(r) => <Path p={r.path} />} value={(r) => <><b>{num(r.visits)}</b>{r.ordered ? ` · ${num(r.ordered)} הזמינו` : ""}</>} bar={(r) => r.visits} /></Panel>
      <Panel title="מסעות שנגמרו בהזמנה" note="ביקור שמתחיל בדף התודה עצמו (חזרה מדף תשלום חיצוני) לא נספר כאן."><Rows rows={p.ordering_journeys} empty="אין עדיין ביקור שהגיע לדף התודה" limit={6} label={(r) => <Path p={r.path} />} value={(r) => <b>{num(r.orders)}</b>} bar={(r) => r.orders} /></Panel>
    </div>
    <Panel title="מעברים בין דפים" aside="מאיזה דף לאיזה דף עוברים הכי הרבה"><Rows rows={p.top_moves} limit={10} label={(r) => <Path p={`${r.from} ← ${r.to}`} />} value={(r) => <b>{num(r.moves)}</b>} bar={(r) => r.moves} /></Panel>
    <Panel title="הדפים" aside={<span className="sb-seg" role="group" aria-label="סוג דף" style={{ display: "inline-flex" }}>{[["all", "הכול"], ["products", "מוצרים"], ["categories", "קטגוריות"]].map(([k, l]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>)}</span>} note="זמן = זמן צפייה פעיל בממוצע (רק כשהלשונית גלויה והמבקר פעיל). יציאה = הדף האחרון של הביקור. אדום = מעל 70% יציאות מדף שאינו דף תודה.">
      <div className="sb-table-wrap">
        <table className="sb-table">
          <thead><tr><th>דף</th><th>סוג</th><th>צפיות</th><th>מבקרים</th><th>זמן</th><th>גלילה</th><th>כניסות</th><th>יציאות</th><th>ביקורים שהזמינו</th></tr></thead>
          <tbody>{(list || []).map((r, i) => <tr key={i}><td className="name" title={r.path || r.page}>{r.page}</td><td>{r.type_label}</td><td><b>{num(r.views)}</b></td><td>{num(r.visitors)}</td><td>{secs(r.avg_seconds)}</td><td>{r.avg_scroll_pct == null ? "–" : `${r.avg_scroll_pct}%`}</td><td>{num(r.entries)}</td><td className={r.exit_pct > 70 && r.type !== "thankyou" && r.views >= 5 ? "sb-st-bad" : ""}>{pct(r.exit_pct)}</td><td>{num(r.visits_that_ordered)}</td></tr>)}</tbody>
        </table>
      </div>
      {!list?.length && <div className="sb-empty">אין נתונים</div>}
    </Panel>
    <div className="sb-grid-2">
      <Panel title="דפי כניסה" aside="איפה ביקורים מתחילים"><Rows rows={p.landing_pages} limit={8} label={(r) => `${r.page} · ${r.type_label}`} value={(r) => <><b>{num(r.entries)}</b> · {pct(r.bounce_pct)} עזבו מיד</>} bar={(r) => r.entries} /></Panel>
      <Panel title="דפי יציאה" aside="איפה ביקורים נגמרים"><Rows rows={p.exit_pages} limit={8} label={(r) => `${r.page} · ${r.type_label}`} value={(r) => <><b>{num(r.exits)}</b> · {pct(r.exit_pct)}</>} bar={(r) => r.exits} hot={(r) => r.exit_pct > 70} /></Panel>
    </div>
    <Panel title="סוגי דפים"><Rows rows={p.by_type} label={(r) => r.type_label} value={(r) => <><b>{num(r.views)}</b> · {pct(r.share_pct)} · {secs(r.avg_seconds)}</>} bar={(r) => r.views} /></Panel>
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
const ACTION_STATUS = { pending: "מחכה לאישור", running: "רץ", done: "בוצע", partial: "בוצע חלקית", failed: "נכשל", rejected: "נדחה", expired: "פג תוקף", undone: "בוטל", undoing: "מבטל" };
const VERDICT = { waiting: "נמדד אחרי 3 ימים", better: "שיפור", same: "בלי שינוי ברור", worse: "הרע", too_little_traffic: "מעט מדי חיפושים למדידה" };
const actorOf = (by) => { const id = String(by || "").split(/[:>]/).pop(); const desk = DESKS.find((x) => x.id === id); return `${desk?.agent || by}${String(by || "").startsWith("patrol") ? " (סיור)" : ""}`; };
function resultLine(a) {
  const r = a.result || {};
  if (a.kind === "meta_budget") return `תקציב ${r.from} ← ${r.to} ${r.currency || ""}`;
  if (a.kind === "meta_pause" || a.kind === "meta_resume") return `${r.from} ← ${r.to}`;
  if (a.kind === "meta_audience") return `הועלו ${num(r.uploaded)} אנשי קשר (מוצפנים) · התאמה ב-Meta תוך 24 שעות`;
  if (a.kind === "flashy_flow") return `נשלח ל-${num(r.sent)} מתוך ${num(r.recipients)}${r.failed ? ` · ${num(r.failed)} נכשלו` : ""}`;
  if (a.kind === "flashy_test") return `נשלח ל-${r.to}`;
  if (a.kind?.startsWith("search_")) return `${r.products?.length ? r.products.map((p) => p.name).slice(0, 4).join(", ") : ""}${r.expires_at ? ` · פעיל עד ${new Date(r.expires_at).toLocaleDateString("he-IL")}` : ""}`;
  if (a.kind === "tracking_rule" || a.kind === "storefront_setting") return `${r.path}: ${JSON.stringify(r.before?.[0]?.value ?? null)} ← ${JSON.stringify(r.value)}`;
  if (a.kind === "rollout_split") return `Semantix ${r.split?.from}% ← ${r.split?.to}%`;
  if (a.kind === "campaign_draft") return `טיוטה "${r.campaign?.name}"${r.would_reach ? ` · תגיע עכשיו ל-${num(r.would_reach.eligible ?? r.would_reach.total ?? 0)}` : ""}`;
  if (a.kind === "campaign_schedule") return `${r.campaign?.status === "scheduled" ? "מתוזמן" : r.campaign?.status} ${r.campaign?.send_at ? new Date(r.campaign.send_at).toLocaleString("he-IL") : ""}${r.live === false ? " (מצב בדיקה)" : ""}`;
  return "";
}
function ActionsList({ actions, dbName, onChange, empty = "אין פעולות שמחכות לאישור" }) {
  const [busy, setBusy] = useState(null); const [err, setErr] = useState(null);
  if (!actions?.length) return <div className="sb-empty">{empty}</div>;
  const decide = async (a, decision) => {
    if (decision === "approve" && !window.confirm(`לאשר ולבצע עכשיו?\n\n${a.summary}`)) return;
    if (decision === "undo" && !window.confirm(`לבטל את השינוי?\n\n${a.summary}`)) return;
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
          <div className="sb-action-h"><b>{a.summary}</b><span className={`sb-pill ${a.status === "done" ? "good" : a.status === "failed" ? "bad" : a.status === "pending" || a.status === "partial" ? "warn" : "neutral"}`}>{a.mode === "auto" && a.status === "done" ? "בוצע לבד" : ACTION_STATUS[a.status] || a.status}</span></div>
          <p className="sb-action-why">{a.reason}</p>
          {a.expected && <p className="sb-action-why"><span className="sb-muted">צפוי:</span> {a.expected}</p>}
          {a.reach && <p className="sb-action-why sb-muted">{num(a.reach.buyers)} קונים בפרסונה · {num(a.reach.with_email)} עם מייל · {num(a.reach.with_phone)} עם טלפון</p>}
          {a.status === "done" || a.status === "partial" || a.status === "undone" ? <p className="sb-action-why">{resultLine(a)}</p> : null}
          {a.outcome && <p className="sb-action-why"><span className="sb-muted">תוצאה:</span> {VERDICT[a.outcome.verdict] || a.outcome.verdict}{a.outcome.after ? ` · הוספות לעגלה ${a.outcome.before?.add_pct ?? "—"}% ← ${a.outcome.after.add_pct}% · לחיצות ${a.outcome.before?.click_pct ?? "—"}% ← ${a.outcome.after.click_pct}% (${num(a.outcome.after.searches)} חיפושים)` : ""}</p>}
          {a.status === "undone" && <p className="sb-action-why sb-muted">בוטל {a.undone_at ? new Date(a.undone_at).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" }) : ""}{a.undone_why && a.undone_why !== "user" ? `: ${a.undone_why}` : ""}</p>}
          {a.error && <div className="sb-err">{a.error}</div>}
          {a.undo_error && <div className="sb-err">הביטול נכשל: {a.undo_error}</div>}
          <div className="sb-action-f">
            <span className="sb-muted">{new Date(a.created_at).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" })} · {actorOf(a.proposed_by)}</span>
            {a.can_undo && <button type="button" className="sb-btn" disabled={busy === a.id} onClick={() => decide(a, "undo")}>{busy === a.id ? <Loader2 size={14} className="sb-spin" /> : <Undo2 size={14} />}ביטול</button>}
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
          <tbody>{cats.slice(0, 15).map((c) => <tr key={c.category}><td className="name" title={c.category}>{c.category}</td><td>{num(c.clicks)}</td><td>{num(c.adds_to_cart)}</td><td>{num(c.units_sold)}{c.units_in_plans ? <span className="sb-muted"> +{num(c.units_in_plans)} בתוכניות</span> : null}</td><td>{money(c.revenue)}</td></tr>)}</tbody>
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

const AVATAR_TRAITS = [
  ["same_day_pct", 60, "קונים באותו יום"],
  ["over_week_pct", 12, "מתלבטים יותר משבוע"],
  ["searched_pct", 15, "חיפשו לפני הקנייה"],
  ["concierge_pct", 3, "שאלו את הצ'אט"],
  ["repeat_pct", 8, "חוזרים לקנות"],
];

function AvatarCard({ a, i }) {
  const traits = AVATAR_TRAITS.filter(([key, min]) => a[key] >= min).map(([key, , label]) => `${pct(a[key])} ${label}`);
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
      {a.price_range && a.price_range.from !== a.price_range.to && <p className="sb-avatar-line"><span className="sb-muted">רוב ההזמנות:</span> בין {money(a.price_range.from)} ל-{money(a.price_range.to)}</p>}
      {a.models?.length > 0 && <Mix title="הדגמים שקנו" rows={a.models} />}
      {a.plans?.length > 1 && <Mix title="התוכנית שבחרו" rows={a.plans} />}
      {a.journey && <div className="sb-mini">
        <div><b>{a.journey.median_visits}</b><span>ביקורים</span></div><div><b>{a.journey.median_pages}</b><span>דפים</span></div>
        <div><b>{pct(a.journey.compared_pct)}</b><span>השוו דגמים</span></div><div><b>{pct(a.journey.changed_mind_pct)}</b><span>קנו דגם אחר</span></div>
        <p>הדרך לקנייה: חציון ביקורים ודפים, לפי {num(a.journey.orders)} הזמנות עם צפיות בדפים</p>
      </div>}
      {!a.models?.length && a.top_products?.[0]?.product && <p className="sb-avatar-line"><span className="sb-muted">הכי נקנה:</span> {a.top_products[0].product}</p>}
      {a.channels?.length > 0 && <p className="sb-avatar-line"><span className="sb-muted">מגיעים מ:</span> {a.channels.map((c) => `${c.key} ${pct(c.pct)}`).join(" · ")}{a.devices?.[0] ? ` · ${deviceName(a.devices[0].key)} ${pct(a.devices[0].pct)}` : ""}</p>}
      {a.landing?.length > 0 && <p className="sb-avatar-line"><span className="sb-muted">נוחתים ב:</span> {a.landing.slice(0, 2).map((c) => `${c.key} ${pct(c.pct)}`).join(" · ")}</p>}
      {a.when?.top_day && <p className="sb-avatar-line"><span className="sb-muted">קונים בעיקר:</span> יום {a.when.top_day.key} {pct(a.when.top_day.pct)} · {a.when.top_part.key} {pct(a.when.top_part.pct)}</p>}
      {a.cities?.length > 0 && <p className="sb-avatar-line"><span className="sb-muted">ערים:</span> {a.cities.map((c) => c.key).join(", ")}</p>}
      {a.groups?.length > 1 && !a.family && <p className="sb-avatar-line sb-muted" title={a.groups.join(", ")}>כולל: {a.groups.join(", ")}</p>}
      {a.channels?.length > 0 && <p className="sb-note" style={{ marginTop: 4 }}>מקור ידוע ל-{pct(a.source_known_pct)} מההזמנות של הקהל.</p>}
    </article>
  );
}

function Mix({ title, rows }) {
  const top = rows.slice(0, 4);
  return (
    <div className="sb-mix">
      <span className="sb-muted">{title}</span>
      <div className="sb-mix-bar" aria-hidden="true">{top.map((r, i) => <span key={r.key} className={`t${i}`} style={{ width: `${r.pct}%` }} />)}</div>
      <ul>{top.map((r, i) => <li key={r.key}><i className={`t${i}`} aria-hidden="true" /><bdi>{r.key}</bdi> <b className="sb-num">{pct(r.pct)}</b></li>)}</ul>
    </div>
  );
}

// What we can honestly say about occupation: the store never asks, so only the shoppers' own words and e-mail types.
function Worlds({ w }) {
  if (!w?.worlds?.length) return null;
  const e = w.order_email || {};
  return (<>
    <h2 className="sb-h2">עיסוק ותחומי פעילות<small>לפי מה שגולשים כתבו בעצמם בחיפוש ובצ&#39;אט</small></h2>
    <div className="sb-grid-2" style={{ marginTop: 0 }}>
      <Panel title="תחומים שהזכירו" aside={`${num(w.shoppers_who_wrote)} גולשים שכתבו משהו`}>
        <Rows rows={w.worlds} limit={9} label={(r) => r.label} value={(r) => <b>{num(r.shoppers)}</b>} bar={(r) => r.shoppers} />
      </Panel>
      <Panel title="מה ידוע על מקצוע הקונים" aside={`${num(e.orders)} הזמנות עם מייל`}>
        <Rows rows={[["מייל פרטי", e.personal], ["מייל של מקום עבודה", e.work], ["מייל אקדמי", e.academic], ["מייל ממשלתי או ציבורי", e.public]].filter(([, n]) => n).map(([key, n]) => ({ key, n }))} label={(r) => r.key} value={(r) => <b>{num(r.n)}</b>} bar={(r) => r.n} />
        <div className="sb-avatar-action" style={{ marginTop: 14 }}><Briefcase size={14} /><div><b>איך יודעים מקצוע באמת</b><span>הקופה לא שואלת על עיסוק, ולכן אנחנו לא מנחשים אותו. שאלה אחת לבחירה בקופה או במייל אחרי הקנייה (עיסוק ומטרת השימוש) תוסיף אותו לכל אווטאר.</span></div></div>
      </Panel>
    </div>
    <p className="sb-note">המילים מראות עניין, לא מקצוע מאומת: מי שחיפש &quot;שעון טקטי&quot; לא בהכרח משרת בצבא.</p>
  </>);
}

const FAMILY = { plan: "תוכניות NeuroBrave", watch: "שעונים וציוד" };
function AvatarList({ avatars }) {
  const [filters, setFilters] = useState({});
  const { search = "", trait, sort } = filters;
  const change = (key, value) => setFilters((prev) => ({ ...prev, [key]: value }));
  const needle = search.trim().toLowerCase();
  const selectedTrait = AVATAR_TRAITS.find(([key]) => key === trait);
  const facets = [["channels", "ערוץ הגעה"], ["cities", "עיר"]];
  const visible = avatars.filter((a) => {
    if (selectedTrait && !(a[trait] >= selectedTrait[1])) return false;
    if (facets.some(([key]) => filters[key] && !a[key]?.some((item) => item.key === filters[key]))) return false;
    return !needle || [a.name, a.who, ...(a.groups || []), ...(a.top_products || []).map((p) => p.product)]
      .some((value) => String(value || "").toLowerCase().includes(needle));
  });
  if (sort) visible.sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1));
  const select = (key, label, placeholder, options) => (
    <label key={key}>{label}
      <select className="sb-input" value={filters[key] || ""} onChange={(e) => change(key, e.target.value)} aria-label={label}>
        <option value="">{placeholder}</option>
        {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select>
    </label>
  );
  return (<>
    <div className="sb-card sb-avatar-filters" role="group" aria-label="סינון אווטארים">
      <label>חיפוש בקהלים
        <input className="sb-input" type="search" placeholder="שם, קטגוריה או מוצר מוביל" value={search} onChange={(e) => change("search", e.target.value)} />
      </label>
      {select("trait", "מאפיין קנייה", "כל המאפיינים", AVATAR_TRAITS.map(([key, min, label]) => [key, `${label} (${min}% ומעלה)`]))}
      {facets.map(([key, label]) => {
        const values = [...new Set(avatars.flatMap((a) => (a[key] || []).map((item) => item.key)).filter(Boolean))].sort((a, b) => a.localeCompare(b, "he"));
        return values.length > 0 && select(key, label, "הכול", values.map((v) => [v, v]));
      })}
      {select("sort", "מיון קהלים", "סדר מקורי", [["buyers", "מספר קונים"], ["revenue_share_pct", "חלק בהכנסה"], ["median_order", "הזמנה חציונית"], ["repeat_pct", "שיעור קונים חוזרים"]])}
      <button type="button" className="sb-btn" disabled={!Object.values(filters).some(Boolean)} onClick={() => setFilters({})}>איפוס סינון</button>
    </div>
    <p className="sb-note" role="status">{num(visible.length)} מתוך {num(avatars.length)} קהלים · הסינון חל על הכרטיסים בלבד. הנתונים בכל כרטיס מתייחסים לקהל כולו.</p>
    {visible.length && avatars.some((a) => a.family) && !sort ? Object.keys(FAMILY).map((f) => { const own = visible.filter((a) => a.family === f); const all = avatars.filter((a) => a.family === f); return own.length > 0 && <div key={f}>
      <h2 className="sb-h2">{FAMILY[f]}<small>{pct(Math.round(10 * all.reduce((s, a) => s + (a.share_pct || 0), 0)) / 10)} מההזמנות · {pct(Math.round(10 * all.reduce((s, a) => s + (a.revenue_share_pct || 0), 0)) / 10)} מההכנסה</small></h2>
      <div className="sb-agents wide">{own.map((a) => <AvatarCard key={a.name} a={a} i={avatars.indexOf(a)} />)}</div>
    </div>; })
      : visible.length ? <div className="sb-agents">{visible.map((a) => <AvatarCard key={a.name} a={a} i={avatars.indexOf(a)} />)}</div>
      : <div className="sb-empty">אין קהלים שמתאימים לסינון. אפשר לשנות את הבחירה או לאפס את הסינון.</div>}
  </>);
}

function CustomersSplit({ c }) {
  if (!c?.paid_orders) return null;
  const g = (t) => (c.groups || []).find((x) => x.type === t);
  const nw = g("new"); const rt = g("returning"); const unk = g("unknown");
  const kf = rt?.known_from || {};
  const shortHistory = !c.history?.crm;
  const rows = [nw, rt].filter(Boolean);
  const line = (label, renderValue) => <tr><td className="name">{label}</td>{rows.map((x) => <td key={x.type}>{renderValue(x)}</td>)}</tr>;
  return (<>
    <h2 className="sb-h2">לקוח חדש מול לקוח חוזר<small>{c.days} ימים · {num(c.paid_orders)} הזמנות · {pct(c.identified_orders_pct)} מזוהות</small></h2>
    <Figs items={[
      { k: "הזמנות מלקוחות חוזרים", v: pct(rt?.share_pct), s: `${num(rt?.orders)} הזמנות · ${money(rt?.revenue)}` },
      { k: "הזמנות מלקוחות חדשים", v: pct(nw?.share_pct), s: `${num(nw?.orders)} הזמנות · ${money(nw?.revenue)}` },
      { k: "הזמנה ממוצעת", v: `${money(rt?.avg_order)} / ${money(nw?.avg_order)}`, s: "חוזר / חדש" },
      rt?.median_days_since_previous != null && { k: "ימים מהקנייה הקודמת", v: num(rt.median_days_since_previous), s: "חציון, לקוחות חוזרים" },
    ]} />
    <div className="sb-grid-2">
      <Panel title="השוואה" note={unk?.orders ? `${num(unk.orders)} הזמנות (${pct(unk.share_pct)}) בלי מייל או טלפון לא נכנסות לאף קבוצה.` : undefined}>
        <div className="sb-table-wrap">
          <table className="sb-table">
            <thead><tr><th></th>{rows.map((x) => <th key={x.type}>{x.label}</th>)}</tr></thead>
            <tbody>
              {line("הזמנות", (x) => num(x.orders))}
              {line("מההכנסה", (x) => pct(x.revenue_share_pct))}
              {line("הזמנה חציונית", (x) => money(x.median_order))}
              {line("חיפשו באתר", (x) => pct(x.searched_pct))}
              {line("שאלו את הצ'אט", (x) => pct(x.concierge_pct))}
              {line("קטגוריה מובילה", (x) => x.top_categories?.[0] ? `${x.top_categories[0].key} ${pct(x.top_categories[0].pct)}` : "–")}
              {line("ערוץ מוביל", (x) => x.channels?.[0] ? `${x.channels[0].key} ${pct(x.channels[0].pct)}` : "–")}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="איך זיהינו לקוח חוזר" note={shortHistory ? `לחנות הזו אין היסטוריית CRM: ההזמנות באתר נשמרות מ-${c.history?.online_orders_since || "תחילת המעקב"}, אז חלק מה"חדשים" אולי קנו לפני כן.` : `לפי היסטוריית הקניות ב-CRM (${num(c.history?.crm_contacts)} אנשי קשר, כולל סניפים) והזמנות קודמות באתר. ${pct(rt?.first_online_order_pct)} מהחוזרים קנו באתר בפעם הראשונה.`}>
        <Rows rows={[
          { key: "הזמנה קודמת באתר", n: kf.earlier_online_order || 0 },
          { key: "קנו בסניף לפני כן (CRM)", n: kf.branch_history || 0 },
          { key: "קנו לפני כן (CRM)", n: kf.crm_history || 0 },
        ].filter((r) => r.n)} empty="אין לקוחות חוזרים בתקופה" label={(r) => r.key} value={(r) => <b>{num(r.n)}</b>} bar={(r) => r.n} />
      </Panel>
    </div>
  </>);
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
  if (!p) return <CustomersSplit c={d.customers} />;
  if (!p.avatars?.length) return (<><CustomersSplit c={d.customers} /><div className="sb-banner"><MinusCircle size={16} />אין מספיק הזמנות ב-90 הימים האחרונים כדי לבנות קהלים.</div></>);
  return (<>
    <CustomersSplit c={d.customers} />
    <Figs items={[
      { k: "קונים", v: num(p.buyers), s: `${num(p.orders)} הזמנות ב-${p.days} ימים` },
      { k: "קונים חוזרים", v: pct(p.repeat_buyers_pct) },
      { k: "לקוחות מזוהים", v: num(p.identified_customers), s: "פרופיל עם פרטי קשר" },
      { k: "הזמנות עם מקור", v: pct(p.orders_with_source_pct) },
    ]} />
    {(building || status === "pending") && !buildError && <div className="sb-banner"><Loader2 size={16} className="sb-spin" style={{ flexShrink: 0 }} /><span>בונה פרסונות של קונים מההזמנות (עד דקה). בינתיים מוצגות הקטגוריות.</span></div>}
    {buildError && <div className="sb-banner"><AlertTriangle size={16} style={{ flexShrink: 0 }} /><span>בניית הפרסונות לא הצליחה ({buildError}). מוצגות הקטגוריות; ננסה שוב בכניסה הבאה.</span></div>}
    <h2 className="sb-h2">{status === "ready" || status === "stale" ? "פרסונות הקונים" : "האווטארים"}<small>{status === "ready" || status === "stale" ? "קהלים שנבנו מההזמנות ששולמו" : "קבוצות קונים לפי מה שקנו"} · {p.days} ימים{p.other_orders ? ` · ${num(p.other_orders)} הזמנות בקבוצות קטנות או בלי מוצר מזוהה` : ""}</small></h2>
    <AvatarList avatars={p.avatars} />
    <Worlds w={p.worlds} />
    {p.decision_time_known === false && <p className="sb-note">זמן ההחלטה לא נמדד בחנות הזו: מזהה הקונה מתחלף בכל ביקור, אז אי אפשר לדעת מתי הוא הגיע לראשונה.</p>}
    <p className="sb-note">{p.personas_fixed ? "כל קונה משויך לאווטאר לפי המוצר היקר בהזמנה, ורק הזמנות ששולמו נספרות. המספרים מחושבים מחדש בכל כניסה; השמות, התיאורים וההמלצות קבועים. " : "השמות, התיאור והפעולה נכתבו על ידי מודל לפי המספרים ונשמרים לשבוע; כל המספרים מחושבים מההזמנות של הקהל. זמן ההחלטה נמדד מהצעד הראשון שראינו (חיפוש, קליק, עגלה או צ'אט) ועד ההזמנה. "} ערוצים, מכשירים וערים מוצגים רק כשלפחות 10 הזמנות של הקהל הגיעו עם מקור. <a className="sb-link" href="/dashboard/brain?view=customers">לפרופיל של כל לקוח</a></p>
  </>);
}

const PAGES = { profiles: ProfilesPage, journey: JourneyPage, pages: PagesPage, cart: CartPage, search: SearchPage, concierge: ConciergePage, campaigns: CampaignsPage, messaging: MessagingPage, merch: MerchPage, data: DataPage };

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

function ChatPanel({ desk, initial, dbName, convo, setConvo, setWorking, onClose }) {
  const [input, setInput] = useState("");
  const busy = convo.busy;
  const feed = useRef(null);
  const Icon = ICON[desk.id];
  useEffect(() => { if (feed.current) feed.current.scrollTop = feed.current.scrollHeight; }, [convo]);
  useEffect(() => { const k = (e) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const sent = useRef(false);
  // A question typed on the command map is sent as soon as the panel opens.
  useEffect(() => { if (initial && !sent.current) { sent.current = true; ask(initial); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  async function ask(text) {
    if (busy || !text.trim()) return;
    const history = convo.messages.map(({ role, content }) => ({ role, content }));
    const update = (fn) => setConvo((c) => { const m = [...c.messages]; const last = m[m.length - 1]; if (!last || last.role !== "assistant") return c; m[m.length - 1] = fn({ tools: [], wires: [], ...last }); return { ...c, messages: m }; });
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
    <aside className="sb-panel" role="dialog" aria-modal="true" aria-label={`שיחה עם ${desk.orchestrator ? "המתאם" : desk.agent}`}>
      <div className="sb-panel-h">
        <span className="sb-agent-ico"><Icon size={18} /></span>
        <div><b>{desk.orchestrator ? "המתאם" : desk.agent}</b><span>{desk.orchestrator ? "שואל את כל הסוכנים ומחבר תשובה אחת" : `רואה את כל הנתונים של ${desk.name}`}</span></div>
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
            {busy && i === convo.messages.length - 1 && !m.content && <span className="sb-thinking">{m.wires?.some((w) => !w.answer) ? "הסוכנים עובדים" : m.wires?.length ? "המתאם כותב" : "קורא את הנתונים"}</span>}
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
  // Admin only: one token for several stores (one connector for all of them), and read-only unless write is ticked.
  const [stores, setStores] = useState(dbName || ""); const [write, setWrite] = useState(false);
  useEffect(() => { setStores(dbName || ""); }, [dbName]);
  const q = dbName ? `?dbName=${encodeURIComponent(dbName)}` : "";
  const origin = typeof window !== "undefined" ? window.location.origin : "https://www.semantix.co.il";
  const load = async () => { const r = await fetch(`/api/store-brain/tokens${q}`); const j = await r.json(); if (r.ok) setTokens(j.tokens || []); else setError(j.error); };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [dbName]);
  const create = async () => {
    setBusy(true); setError(null);
    const list = stores.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
    const payload = { dbName, label, scope: write ? "write" : "read", ...(dbName !== undefined && list.length > 1 ? { dbNames: list } : {}) };
    const r = await fetch("/api/store-brain/tokens", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }); const j = await r.json(); setBusy(false); if (!r.ok) return setError(j.error); setFresh(j); load(); };
  const revoke = async (id) => { if (!window.confirm("לבטל את הטוקן? כל לקוח MCP שמשתמש בו יפסיק לעבוד.")) return; await fetch("/api/store-brain/tokens", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dbName, id }) }); load(); };
  const url = `${origin}/api/mcp`;
  const serverName = fresh && (fresh.dbNames?.length > 1 ? "semantix" : `semantix-${fresh.dbName}`);
  const configs = fresh && [
    { t: "Claude Code", x: `claude mcp add --transport http ${serverName} ${url} --header "Authorization: Bearer ${fresh.token}"` },
    { t: "קובץ הגדרות MCP", x: JSON.stringify({ mcpServers: { [serverName]: { type: "http", url, headers: { Authorization: `Bearer ${fresh.token}` } } } }, null, 2) },
    { t: "מחבר מותאם ב-Claude (כתובת עם הטוקן)", x: `${url}/${fresh.token}` },
  ];
  return (<>
    <div className="sb-scrim" onClick={onClose} />
    <aside className="sb-panel" role="dialog" aria-modal="true" aria-label="ייצוא MCP">
      <div className="sb-panel-h"><span className="sb-agent-ico"><KeyRound size={18} /></span><div><b>ייצוא MCP</b><span>כל הסוכנים בתוך Claude או כל לקוח MCP</span></div><button type="button" className="sb-close" onClick={onClose} aria-label="סגירה"><X size={18} /></button></div>
      <div className="sb-panel-body">
        <p className="sb-muted" style={{ marginTop: 0 }}>כל כלי הנתונים, הסוכנים עצמם (ask_agent) והסקילים, בלי פרטים אישיים של קונים. טוקן לקריאה בלבד לא יכול לשנות כלום בחנות. טוקן עם כתיבה פועל לפי העצמאות של כל חנות. שומרים על הטוקן כמו על סיסמה.</p>
        <div className="sb-row-flex"><input className="sb-input" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="שם הטוקן" placeholder="שם לטוקן" /><button type="button" className="sb-btn sb-btn-primary" onClick={create} disabled={busy}>יצירת טוקן</button></div>
        {dbName !== undefined && <div style={{ marginTop: 10 }}><span className="sb-muted" style={{ fontSize: 12 }}>חנויות בטוקן (כמה מופרדות בפסיק = מחבר אחד לכולן)</span><input className="sb-input" dir="ltr" value={stores} onChange={(e) => setStores(e.target.value)} aria-label="חנויות בטוקן" placeholder="manoVino, garmin" /></div>}
        <label className="sb-row-flex" style={{ marginTop: 10, fontSize: 13 }}><input type="checkbox" checked={write} onChange={(e) => setWrite(e.target.checked)} />לאפשר פעולות שמשנות את החנות (כתיבה)</label>
        {error && <div className="sb-err">{error}</div>}
        {fresh && <div className="sb-fresh"><div style={{ fontWeight: 500, marginBottom: 8 }}>הטוקן מוצג פעם אחת בלבד. העתיקו אותו עכשיו.</div>
          {configs.map((c) => <div key={c.t}><div className="sb-row-flex" style={{ justifyContent: "space-between" }}><span className="sb-muted" style={{ fontSize: 12 }}>{c.t}</span><CopyBtn text={c.x} /></div><pre className="sb-pre">{c.x}</pre></div>)}</div>}
        <h3 className="sb-card-title" style={{ marginTop: 22 }}>טוקנים פעילים</h3>
        <Rows rows={tokens} empty="אין טוקנים פעילים" label={(t) => <>{t.label} <span className="sb-muted sb-num">{ltr(`…${t.hint}`)}</span> <span className="sb-muted" style={{ fontSize: 12 }}>{t.scope === "read" ? "קריאה" : "כתיבה"}{t.stores?.length > 1 ? ` · ${t.stores.length} חנויות` : ""}</span></>}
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

// ── The unified shell ─────────────────────────────────────────────────────────
// One sidebar for everything: the command map, approvals, marketing (campaigns,
// e-mail + SMS), customers (profiles, avatars), the specialist agents, and the
// store-management tools of the client dashboard (embedded as they are).
const VIEWS = {
  home: { label: "מרכז הפיקוד", Icon: Workflow, desk: "home", title: "מרכז הפיקוד", sub: "כל סוכן, למה הוא מחובר ומה מצב הגזרה שלו. כולם מדווחים למתאם." },
  analytics: { label: "אנליטיקות חיפוש", Icon: BarChart3, optimizer: "analytics", title: "אנליטיקות חיפוש", sub: "מה מחפשים, מה ממיר ומה כדאי לבדוק." },
  impact: { label: "אימפקט הקונסיירז׳", Icon: Route, optimizer: "journeys", feature: "journeys", title: "אימפקט הקונסיירז׳", sub: "מסעות של קונים שדיברו עם הצ׳אט, עד ההזמנה." },
  approvals: { label: "פעולות", Icon: Inbox, desk: "home", title: "פעולות הסוכנים", sub: "מה הסוכנים שינו לבד, מה מחכה לאישור, וכמה עצמאות יש לכל תחום." },
  campaigns: { label: "קמפיינים", Icon: Megaphone, desk: "campaigns" },
  messaging: { label: "אימייל ו-SMS", Icon: Mail, desk: "messaging" },
  customers: { label: "פרופילי לקוחות", Icon: UserRound, desk: "profiles", optimizer: "profiles", feature: "profiles", title: "פרופילי לקוחות", sub: "כל לקוח מזוהה: חיפושים, שיחות, הזמנות וגלישה באתר." },
  profiles: { label: "אווטארים", Icon: Users, desk: "profiles", title: "אווטארים של קהל הלקוחות", sub: "קבוצות קונים לפי מה שקנו ואיך הם קונים, עם פעולה לכל קבוצה." },
  journey: { label: "מסע לקוח", Icon: Route, desk: "journey" },
  pages: { label: "דפים ומסעות", Icon: Footprints, desk: "journey", screen: "pages", title: "דפים ומסעות באתר", sub: "אילו דפים הכי נצפים, איפה ביקורים מתחילים ונגמרים, ואילו מסלולים בין דפים הכי נפוצים." },
  cart: { label: "עגלות", Icon: ShoppingCart, desk: "cart" },
  search: { label: "חיפוש", Icon: Search, desk: "search" },
  concierge: { label: "צ'אטבוט", Icon: MessageCircle, desk: "concierge" },
  merch: { label: "מוצרים וקטגוריות", Icon: Package, desk: "merch" },
  data: { label: "אמינות נתונים", Icon: ShieldCheck, desk: "data" },
  ops: { label: "תשתית", Icon: Server, desk: "ops" },
  "m-suggestions": { label: "הצעות לשיפור", Icon: Lightbulb, optimizer: "suggestions", title: "הצעות לשיפור", sub: "הצעות שבועיות לשיפור החיפוש והמכירות." },
  "m-promos": { label: "קידומים פעילים", Icon: Zap, optimizer: "campaigns", title: "קידומים פעילים", sub: "מוצרים וקטגוריות שמקודמים עכשיו בתוצאות." },
  "m-demo": { label: "דמו חיפוש", Icon: MonitorPlay, optimizer: "search-demo", title: "דמו חיפוש", sub: "לנסות חיפושים כמו קונה באתר." },
  "m-results": { label: "סידור תוצאות", Icon: ListOrdered, optimizer: "results", title: "סידור תוצאות", sub: "איך התוצאות מסודרות לכל חיפוש." },
  "m-products": { label: "ניהול מוצרים", Icon: SlidersHorizontal, optimizer: "products", title: "ניהול מוצרים", sub: "הסתרה, הבלטה ותיקון מוצרים בחיפוש." },
  "m-chatbot": { label: "הגדרות צ'אטבוט", Icon: Bot, optimizer: "agent", lockable: "agent", title: "הגדרות צ'אטבוט", sub: "ההנחיות והידע של הצ'אטבוט בחנות." },
};
const NAV = [
  { items: ["home", "approvals", "analytics"] },
  { group: "שיווק", items: ["campaigns", "messaging"] },
  { group: "לקוחות", items: ["customers", "profiles", "pages", "impact"] },
  { group: "סוכנים", items: ["journey", "cart", "search", "concierge", "merch", "data", "ops"] },
  { group: "ניהול החנות", items: ["m-suggestions", "m-promos", "m-demo", "m-results", "m-products", "m-chatbot"] },
];
// Client-dashboard panel ids (their onNavigate) → views here.
export const FROM_PANEL = { analytics: "analytics", journeys: "impact", suggestions: "m-suggestions", campaigns: "m-promos", plans: "m-promos", "search-demo": "m-demo", results: "m-results", products: "m-products", agent: "m-chatbot", profiles: "customers", pages: "pages" };
// Stores running a search experiment: the client dashboard showed them analytics only, and so does this.
const ANALYTICS_ONLY_NAV = [{ items: ["analytics"] }];

// One embedded panel failing must not blank the whole interface.
class PanelBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidUpdate(prev) { if (prev.view !== this.props.view && this.state.error) this.setState({ error: null }); }
  render() {
    if (this.state.error) return <div className="sb-banner err"><XCircle size={16} />הפאנל לא נטען ({String(this.state.error.message || this.state.error)}). נסו לרענן.</div>;
    return this.props.children;
  }
}

function ManagePanels({ view, go, dbName, analyticsOnly }) {
  const [requests, setRequests] = useState({});
  // Same contract as the client dashboard: onNavigate(panel, prompt, { query, conversationId }).
  const nav = (id, prompt, options) => {
    if (prompt || options?.query || options?.conversationId) setRequests((r) => ({ ...r, [id]: { text: prompt || "", query: options?.query || null, conversationId: options?.conversationId, nonce: Date.now() } }));
    go(FROM_PANEL[id] || "home");
  };
  const panel = VIEWS[view]?.optimizer;
  return (
    <div className="cm-manage">
      {panel === "analytics" && (dbName === "carmella" ? <CarmellaPanel onTry={(query) => nav("search-demo", null, { query })} /> : analyticsOnly ? <TakeoverAnalyticsPanel /> : <ClientAnalyticsPanel onNavigate={nav} />)}
      {panel === "journeys" && <CustomerJourneysPanel visible incoming={requests.journeys} />}
      {panel === "search-demo" && (dbName === "carmella" ? <CarmellaSearchDemo incoming={requests["search-demo"]} onArrange={(query) => nav("results", null, { query })} /> : <SearchDemoPanel visible />)}
      {panel === "profiles" && <ProfilesPanel visible />}
      {panel === "suggestions" && <WeeklySuggestionsPanel visible onNavigate={nav} />}
      {panel === "campaigns" && <ActiveCampaignsPanel visible onNavigate={nav} />}
      {panel === "results" && (dbName === "carmella" ? <CarmellaResultsPanel visible incoming={requests.results} /> : <ResultsPanel onNavigate={nav} incoming={requests.results} />)}
      {panel === "products" && <ClientProductsPanel visible onNavigate={nav} />}
      {panel === "agent" && <ClientChatbotPanel visible onNavigate={nav} request={requests.agent} />}
    </div>
  );
}

export default function StoreBrain({ session, embedded = false }) {
  const isAdmin = session?.user?.email?.toLowerCase() === "galpaz2210@gmail.com";
  const [dbName, setDbNameState] = useState("");
  const [draft, setDraft] = useState("");
  useEffect(() => {
    // ?store= (links from the admin store picker and the old client dashboard) wins over the last store.
    const v = (isAdmin && (new URLSearchParams(window.location.search).get("store") || window.localStorage.getItem("storeBrainDb"))) || "";
    setDbNameState(v); setDraft(v);
  }, [isAdmin]);
  const setDbName = (v) => { setDbNameState(v); if (isAdmin) window.localStorage.setItem("storeBrainDb", v); };
  const [view, setViewState] = useState("home");
  useEffect(() => { const v = new URLSearchParams(window.location.search).get("view"); if (v && VIEWS[v]) setViewState(v); }, []);
  const setView = (v) => {
    setViewState(v);
    const url = new URL(window.location.href); if (v === "home") url.searchParams.delete("view"); else url.searchParams.set("view", v);
    window.history.replaceState(null, "", url.pathname + url.search);
  };
  const [days, setDays] = useState(7);
  const [home, setHome] = useState(null);
  const [pages, setPages] = useState({});
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [convos, setConvos] = useState({});
  const [working, setWorking] = useState(() => new Set());
  const [chat, setChat] = useState(null);
  const [opening, setOpening] = useState(null);
  const [mcp, setMcp] = useState(false);
  const [conns, setConns] = useState(false);
  const [usedManage, setUsedManage] = useState(false);
  const [access, setAccess] = useState(null);
  useEffect(() => {
    if (isAdmin && !dbName) return;
    setAccess(null);
    fetch(`/api/store-brain/access${isAdmin ? `?dbName=${encodeURIComponent(dbName)}` : ""}`).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || "שגיאה"); setAccess(j); }).catch((e) => setAccess({ error: e.message }));
  }, [isAdmin, dbName]);
  const analyticsOnly = access?.access?.mode === "analytics-only";
  const allowed = (id) => {
    const v = VIEWS[id]; if (!v || !access || access.error) return id === "home";
    if (analyticsOnly) return id === "analytics";
    if (v.feature && !access.features?.[v.feature]) return false;
    if (v.lockable && access.access?.lockedPanels?.includes(v.lockable)) return false;
    return true;
  };
  const nav = analyticsOnly ? ANALYTICS_ONLY_NAV : NAV.map((g) => ({ ...g, items: g.items.filter(allowed) })).filter((g) => g.items.length);
  useEffect(() => { if (access && !access.error && !allowed(view)) setView(analyticsOnly ? "analytics" : "home"); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [access, view]);
  const meta = VIEWS[view] || VIEWS.home;
  const deskId = meta.desk && !meta.optimizer && view !== "approvals" && view !== "home" ? meta.desk : null;
  const desk = DESKS.find((d) => d.id === (meta.desk || "home")) || DESKS[0];
  const ready = (!isAdmin || dbName) && access && !access.error;
  const brainReady = ready && !analyticsOnly;
  const params = (extra) => { const p = new URLSearchParams({ days: String(days), ...extra }); if (isAdmin && dbName) p.set("dbName", dbName); return p; };
  useEffect(() => { if (meta.optimizer) setUsedManage(true); }, [meta.optimizer]);

  async function loadHome() {
    if (!brainReady) return;
    setLoading(true); setError(null);
    try { const r = await fetch(`/api/store-brain/home?${params()}`); const j = await r.json(); if (!r.ok) throw new Error(j.error || "שגיאה"); setHome(j); }
    catch (e) { setError(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { setHome(null); setPages({}); setConvos({}); loadHome(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [dbName, days, isAdmin, brainReady]);

  const pageKey = `${dbName}:${days}:${deskId}:${meta.screen || ""}`;
  const page = pages[pageKey];
  useEffect(() => {
    if (!brainReady || !deskId || page) return;
    setPages((s) => ({ ...s, [pageKey]: { loading: true } }));
    fetch(`/api/store-brain/desk?${params(meta.screen ? { desk: deskId, screen: meta.screen } : { desk: deskId })}`).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || "שגיאה"); setPages((s) => ({ ...s, [pageKey]: { data: j.data } })); })
      .catch((e) => setPages((s) => ({ ...s, [pageKey]: { error: e.message } })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageKey, brainReady, page]);

  const Page = deskId && PAGES[meta.screen || deskId];
  const chatDesk = chat && DESKS.find((d) => d.id === chat);
  const convo = (chat && convos[chat]) || { messages: [], busy: false };
  const setConvo = (id) => (fn) => setConvos((c) => ({ ...c, [id]: fn(c[id] || { messages: [], busy: false }) }));
  const refresh = () => { setPages({}); loadHome(); };
  const ask = (id, text) => { setOpening(text || null); setChat(id); };
  const pending = home?.pending_actions?.length || 0;
  const toneOf = (id) => home?.cards?.find((c) => c.id === id)?.tone;
  const title = meta.title || desk.name;
  const sub = meta.sub || desk.tagline;
  const counts = home?.cards?.reduce((m, c) => ({ ...m, [c.tone]: (m[c.tone] || 0) + 1 }), {}) || {};

  return (
    <div className={`sb-root cm-root${embedded ? " sb-embedded" : ""}`}>
      <nav className="sb-side" aria-label="ניווט">
        <div className="sb-brand"><span className="sb-brand-mark"><Brain size={18} /></span><div><b>מוח החנות</b><span dir="ltr">{home?.dbName || access?.dbName || dbName || "—"}</span></div></div>
        <div className="sb-nav">
          {nav.map((g, gi) => (
            <div key={gi} className="sb-nav-g">
              {g.group && <div className="sb-nav-gt">{g.group}</div>}
              <ul>
                {g.items.map((id) => {
                  const v = VIEWS[id]; const busy = working.has(v.desk) || (v.desk && convos[v.desk]?.busy);
                  const tone = !v.optimizer && id !== "home" && id !== "approvals" ? toneOf(v.desk) : null;
                  return (
                    <li key={id}>
                      <button type="button" className="sb-nav-item" aria-current={id === view ? "page" : undefined} onClick={() => setView(id)}>
                        <v.Icon size={17} /><span className="sb-nav-label">{v.label}</span>
                        {busy ? <span className="sb-working" aria-label="עובד" />
                          : id === "approvals" && pending ? <span className="sb-badge sb-num">{pending}</span>
                            : tone === "bad" || tone === "warn" ? <span className={`sb-dot ${tone}`} title={TONE[tone].label} /> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
        <div className="sb-side-foot">
          {isAdmin && <form className="sb-row-flex" onSubmit={(e) => { e.preventDefault(); setDbName(draft.trim()); }}><input dir="ltr" className="sb-input" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="dbName" aria-label="חנות" /><button className="sb-btn">טעינה</button></form>}
          {!analyticsOnly && <div className="sb-row-flex">
            <button type="button" className="sb-btn" style={{ flex: 1 }} onClick={() => setConns(true)} disabled={!brainReady}><Plug size={14} />חיבורים</button>
            <button type="button" className="sb-btn" style={{ flex: 1 }} onClick={() => setMcp(true)} disabled={!brainReady}><KeyRound size={14} />MCP</button>
            {embedded && <a className="sb-btn" href="/dashboard/brain" aria-label="מסך מלא"><Maximize2 size={14} /></a>}
          </div>}
          {analyticsOnly && <p className="sb-note" style={{ margin: 0, display: "flex", gap: 6 }}><LockKeyhole size={14} style={{ flexShrink: 0, marginTop: 2 }} />בזמן ניסוי החיפוש החשבון פתוח לאנליטיקות בלבד. שאר הכלים ייפתחו בהמשך.</p>}
        </div>
      </nav>

      <div className="sb-page">
        <header className="sb-top">
          <div>
            <h1>{title}</h1>
            <p>{sub}</p>
            {view === "home" && home && <div className="cm-tally">
              <span><i className="good" />{num(counts.good || 0)} תקינים</span>
              <span><i className="warn" />{num(counts.warn || 0)} לבדיקה</span>
              <span><i className="bad" />{num(counts.bad || 0)} דורשים טיפול</span>
            </div>}
          </div>
          <div className="sb-row-flex">
            {!meta.optimizer && view !== "approvals" && <div className="sb-seg" role="group" aria-label="תקופה">{[7, 30, 90].map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{d} ימים</button>)}</div>}
            {!meta.optimizer && <button type="button" className="sb-btn" onClick={refresh} aria-label="רענון"><RefreshCw size={14} className={loading ? "sb-spin" : ""} /></button>}
            {meta.desk && <button type="button" className="sb-btn sb-btn-primary" onClick={() => ask(desk.id)} disabled={!brainReady}><Sparkles size={14} />{desk.orchestrator ? "שאל את המתאם" : `שאל את ${desk.agent}`}</button>}
          </div>
        </header>
        <main className={`sb-content${view === "home" ? " cm-wide" : ""}`} key={view}>
          {error && <div className="sb-banner err"><XCircle size={16} />{error}</div>}
          {isAdmin && !dbName && <div className="sb-banner">בחרו חנות (dbName) בתחתית התפריט.</div>}
          {access?.error && <div className="sb-banner err"><XCircle size={16} />{access.error}</div>}
          {brainReady && view === "home" && <CommandMap home={home} days={days} open={setView} ask={(id) => ask(id)} askCore={(t) => ask("home", t)} working={working} coreBusy={!!convos.home?.busy} goApprovals={() => setView("approvals")} />}
          {brainReady && view === "approvals" && <ApprovalsPage dbName={isAdmin ? dbName : undefined} onChange={loadHome} />}
          {brainReady && Page && (page?.data ? <Page d={page.data} query={params} dbName={isAdmin ? dbName : undefined} openConnections={() => setConns(true)} reload={() => setPages((st) => { const n = { ...st }; delete n[pageKey]; return n; })} />
            : page?.error ? <div className="sb-banner err"><XCircle size={16} />{page.error}</div>
              : <><div className="sb-card sb-skel" style={{ height: 88 }} /><div className="sb-grid-2"><div className="sb-card sb-skel" style={{ height: 300 }} /><div className="sb-card sb-skel" style={{ height: 300 }} /></div></>)}
        </main>
        {/* The client dashboard's tools. The provider stays mounted once opened, so its store data loads once. */}
        {ready && usedManage && (
          <div className={meta.optimizer ? "sb-content cm-manage-wrap" : "cm-hidden"}>
            <OptimizerProvider key={dbName} isAdmin={isAdmin} store={isAdmin ? dbName : undefined}>
              <PanelBoundary view={view}><ManagePanels view={meta.optimizer ? view : null} go={setView} dbName={access?.dbName} analyticsOnly={analyticsOnly} /></PanelBoundary>
            </OptimizerProvider>
          </div>
        )}
      </div>

      {chatDesk && <ChatPanel key={chat} desk={chatDesk} initial={opening} dbName={isAdmin ? dbName : undefined} convo={convo} setConvo={setConvo(chat)} setWorking={setWorking} onClose={() => { setChat(null); setOpening(null); }} />}
      {mcp && <McpPanel dbName={isAdmin ? dbName : undefined} onClose={() => setMcp(false)} />}
      {conns && <ConnectionsPanel dbName={isAdmin ? dbName : undefined} onClose={() => setConns(false)} onChanged={refresh} />}
    </div>
  );
}
