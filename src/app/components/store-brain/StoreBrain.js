"use client";

// The store brain: a newsroom of agents. The rail lists the desks, the middle is
// the desk's own screen (live data), the console on the side talks to the desk's
// agent. The front page belongs to the editor-in-chief, who sends questions to
// the desks and writes one answer from theirs; desks at work light up in the rail.
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, AlertTriangle, XCircle, MinusCircle, ArrowUp, KeyRound, Copy, Check, Trash2, X, Maximize2, RefreshCw } from "lucide-react";
import { DESKS } from "../../../../lib/store-brain/desks.js";
import "./brain.css";

const nf = new Intl.NumberFormat("he-IL");
const num = (n) => (n == null ? "–" : nf.format(Math.round(n)));
const money = (n) => (n == null ? "–" : `₪${nf.format(Math.round(n))}`);
const short = (n) => (n == null ? "–" : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : nf.format(Math.round(n)));
const pct = (n) => (n == null ? "–" : `${n}%`);
const ltr = (s) => `⁦${s}⁩`;
const range = (r, fallback) => (r && r.low !== r.high ? ltr(`${num(r.low)}–${num(r.high)}`) : num(fallback));

const TOOL_LABEL = {
  store_snapshot: "עמוד ראשי", data_health: "אמינות", traffic: "תנועה", search: "חיפוש", concierge: "צ'אטבוט", concierge_conversations: "שיחות",
  cart: "עגלות", orders: "הזמנות", categories: "קטגוריות", catalog: "קטלוג", product_lookup: "מוצר", shopper_journey: "מסע קונה", journey: "משפך", campaigns: "מקורות",
};
const REASON = { non_literal: "שאלה חופשית", no_results: "חיפוש בלי תוצאות", search: "מתוך החיפוש", out_of_stock: "מוצר שאזל", advice: "בקשת ייעוץ", unclear: "חיפוש לא ברור" };
const STATUS = {
  ok: { label: "תקין", Icon: CheckCircle2 }, warn: { label: "חלקי", Icon: AlertTriangle },
  bad: { label: "בעייתי", Icon: XCircle }, missing: { label: "לא נאסף", Icon: MinusCircle },
};

function Change({ value, invert }) {
  if (value == null || value === 0) return null;
  const good = invert ? value < 0 : value > 0;
  return <span className={`sb-chg ${good ? "up" : "down"}`}>{value > 0 ? "▲" : "▼"} {Math.abs(value)}%</span>;
}

// ── Charts ────────────────────────────────────────────────────────────────────
function Bars({ rows, value, format = num, label, tip }) {
  const [hover, setHover] = useState(null);
  if (!rows?.length) return <div className="sb-empty">אין נתונים לתקופה</div>;
  const max = Math.max(...rows.map((r) => r[value] || 0), 1);
  return (
    <div className="sb-bars" role="img" aria-label={label}>
      <div className="sb-bars-plot">
        {rows.map((r, i) => (
          <div key={r.day} className="sb-bar-slot" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <div className="sb-bar" style={{ height: `${(100 * (r[value] || 0)) / max}%` }} />
            {hover === i && <div className="sb-tip" style={{ left: "50%" }}>{r.day.slice(5).split("-").reverse().join(".")} · {tip ? tip(r) : format(r[value])}</div>}
          </div>
        ))}
      </div>
      <div className="sb-axis"><span>{rows[0].day.slice(5).split("-").reverse().join(".")}</span><span>{rows[rows.length - 1].day.slice(5).split("-").reverse().join(".")}</span></div>
      <table className="sr-only"><tbody>{rows.map((r) => <tr key={r.day}><td>{r.day}</td><td>{r[value]}</td></tr>)}</tbody></table>
    </div>
  );
}

// Visitors are a range per day: solid to the safe count, dashed up to the joined-ids count.
function RangeBars({ rows }) {
  const [hover, setHover] = useState(null);
  if (!rows?.length) return <div className="sb-empty">אין נתונים לתקופה</div>;
  const max = Math.max(...rows.map((r) => r.sessions || 0), 1);
  return (
    <div className="sb-bars" role="img" aria-label="מבקרים ביום, טווח">
      <div className="sb-bars-plot">
        {rows.map((r, i) => (
          <div key={r.day} className="sb-bar-slot" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <div className="sb-range" style={{ bottom: 0, height: `${(100 * (r.low ?? r.sessions)) / max}%` }} />
            <div className="sb-range-hi" style={{ bottom: `${(100 * (r.low ?? r.sessions)) / max}%`, height: `${(100 * Math.max(0, r.sessions - (r.low ?? r.sessions))) / max}%` }} />
            {hover === i && <div className="sb-tip" style={{ left: "50%" }}>{r.day.slice(5).split("-").reverse().join(".")} · {ltr(`${num(r.low ?? r.sessions)}–${num(r.sessions)}`)} מבקרים</div>}
          </div>
        ))}
      </div>
      <div className="sb-axis"><span>{rows[0].day.slice(5).split("-").reverse().join(".")}</span><span>{rows[rows.length - 1].day.slice(5).split("-").reverse().join(".")}</span></div>
      <div className="sb-legend"><span><i />בטוח</span><span><i className="dash" />עד (מזהים שלא חוברו)</span></div>
    </div>
  );
}

function Rows({ rows, label, value, bar, hot, empty = "אין" }) {
  if (!rows?.length) return <div className="sb-empty">{empty}</div>;
  const max = bar ? Math.max(...rows.map(bar), 1) : 1;
  return (
    <ul className="sb-rows">
      {rows.map((r, i) => (
        <li key={i} className="sb-row">
          <span className="sb-row-l" title={typeof label(r) === "string" ? label(r) : undefined}>{label(r)}</span>
          <span className="sb-row-v">{value(r)}</span>
          {bar && <span className="sb-row-bar"><span className={hot && hot(r) ? "hot" : "std"} style={{ width: `${(100 * bar(r)) / max}%` }} /></span>}
        </li>
      ))}
    </ul>
  );
}

const Fig = ({ k, v, s, alert }) => (<div className="sb-fig"><div className="sb-kicker">{k}</div><div className={`sb-fig-v sb-num${alert ? " alert" : ""}`}>{v}</div>{s && <div className="sb-fig-s">{s}</div>}</div>);
const Sec = ({ title, aside, children, note }) => (
  <section className="sb-sec"><div className="sb-sec-h"><h3>{title}</h3>{aside && <span className="sb-kicker">{aside}</span>}</div>{children}{note && <p className="sb-note">{note}</p>}</section>
);

// ── Desk screens ──────────────────────────────────────────────────────────────
function FrontPage({ snap, days, open }) {
  const k = snap.kpis || {}; const L = snap.layers || {}; const h = snap.data_health;
  const attr = h?.checks?.find((c) => c.key === "attribution");
  const story = {
    journey: { v: range(k.avg_daily_visitors_range, k.avg_daily_visitors), s: `מבקרים ביום · ${num(k.paid_orders?.value)} הזמנות` },
    cart: { v: money(k.abandoned_value), s: `נשארו בעגלות · ${pct(L.cart?.reached_checkout_pct)} הגיעו לקופה`, alert: true },
    search: { v: num(k.searches?.value), s: `חיפושים · ${pct(k.zero_result_rate_pct?.value)} בלי תוצאות`, alert: (k.zero_result_rate_pct?.value || 0) > 5 },
    concierge: { v: k.concierge_conversations == null ? "—" : num(k.concierge_conversations), s: k.concierge_conversations == null ? "אין צ'אטבוט בחנות" : `שיחות · ${money(L.concierge?.revenue_from_chat_shoppers)} מהמשוחחים` },
    campaigns: { v: attr?.value || "—", s: "מההזמנות מגיעות עם מקור", alert: attr && attr.status !== "ok" },
    merch: { v: pct(L.catalog?.in_stock_pct), s: `מהקטלוג במלאי · ${num(L.catalog?.products)} מוצרים` },
    data: { v: h ? `${h.score}` : "—", s: h ? `ציון אמינות · ${h.grade}` : "", alert: h && h.score < 60 },
  };
  return (
    <div className="sb-stagger">
      <div className="sb-lead">
        <div>
          <div className="sb-kicker">הכנסה · {days} ימים · הזמנות ששולמו</div>
          <div className="sb-lead-fig sb-num">{money(k.revenue?.value)}</div>
          <p className="sb-lead-cap"><Change value={k.revenue?.change_pct} /> מול {days} הימים הקודמים. {num(k.paid_orders?.value)} הזמנות, הזמנה ממוצעת {money(k.avg_order_value)}.</p>
        </div>
        <div><div className="sb-kicker" style={{ marginBottom: 12 }}>הכנסה ביום</div><Bars rows={L.orders?.daily} value="revenue" format={money} label="הכנסה ביום" tip={(r) => `${money(r.revenue)} · ${num(r.orders)} הזמנות`} /></div>
      </div>
      <div className="sb-stories">
        {DESKS.filter((d) => !d.orchestrator).map((d) => (
          <button key={d.id} type="button" className="sb-story" onClick={() => open(d.id)}>
            <span className="sb-kicker">{d.agent}</span>
            <h4>{d.name}</h4>
            <span className={`sb-fig-v sb-num${story[d.id]?.alert ? " alert" : ""}`}>{story[d.id]?.v}</span>
            <span className="sb-fig-s">{story[d.id]?.s}</span>
            <span className="sb-go">לדסק ←</span>
          </button>
        ))}
      </div>
      <Sec title="מבקרים ביום" aside={range(k.avg_daily_visitors_range, k.avg_daily_visitors) + " בממוצע"} note="קונים שעשו פעולה כלשהי (חיפוש, קליק, עגלה, קופה). הטווח קיים כי הדפדפן והשרת נותנים מזהים שונים לאותו קונה, ומחברים אותם רק כשהם נפגשים על הזמנה.">
        <RangeBars rows={L.traffic?.daily} />
      </Sec>
    </div>
  );
}

function JourneyScreen({ d }) {
  const j = d.journey; if (!j) return null;
  const b = j.buyers || {};
  return (
    <div className="sb-stagger">
      <div className="sb-figs">
        <Fig k="קונים במסע" v={num(j.shoppers)} s={`${j.days} ימים, אחרי איחוד מזהים`} />
        <Fig k="קנו" v={num(b.count)} s={pct(j.shoppers ? Math.round((1000 * b.count) / j.shoppers) / 10 : null) + " מהקונים"} />
        <Fig k="זמן עד הזמנה (חציון)" v={b.median_hours_to_order < 1 ? `${Math.round(b.median_hours_to_order * 60)} דק׳` : `${b.median_hours_to_order} ש׳`} s={`${pct(b.bought_within_24h_pct)} קנו תוך יממה`} />
        <Fig k="חזרו ביום אחר" v={pct(b.came_back_on_another_day_pct)} s="מהקונים לפני ההזמנה" />
        <Fig k="חיפשו לפני שקנו" v={pct(b.searched_before_buying_pct)} />
        <Fig k="דיברו עם הצ'אט לפני" v={pct(b.used_concierge_before_buying_pct)} />
      </div>
      <Sec title="המשפך" aside="כמה קונים הגיעו לכל שלב">
        <div className="sb-funnel">
          {j.funnel.map((s, i) => {
            const prev = j.funnel[i - 1];
            return (
              <div key={s.step}>
                <div className="sb-step">
                  <span className="sb-step-name">{s.step}</span>
                  <span className="sb-step-track"><span className="sb-step-fill" style={{ width: `${s.of_all_pct}%`, background: s.step === "הזמנה" ? "var(--signal)" : undefined }} /></span>
                  <span className="sb-step-v">{num(s.shoppers)} · {s.of_all_pct}%</span>
                </div>
              </div>
            );
          })}
        </div>
        <p className="sb-note">שלבים לא חייבים לבוא לפי הסדר: הרבה קונים מוסיפים לעגלה ישר מדף קטגוריה בלי קליק שנמדד, ולכן "הוספה לעגלה" יכולה להיות גדולה מ"קליק".</p>
      </Sec>
      <div className="sb-cols">
        <Sec title="מסלולים של קונים"><Rows rows={j.top_buyer_paths} label={(r) => <Path p={r.path} />} value={(r) => <b>{num(r.shoppers)}</b>} bar={(r) => r.shoppers} /></Sec>
        <Sec title="מסלולים של נוטשים"><Rows rows={j.top_abandon_paths} label={(r) => <Path p={r.path} />} value={(r) => <b>{num(r.shoppers)}</b>} bar={(r) => r.shoppers} hot={() => true} /></Sec>
      </div>
      <Sec title="נקודת הכניסה למסע"><Rows rows={j.entry_points} label={(r) => r.entry} value={(r) => <><b>{num(r.shoppers)}</b> · {pct(r.pct)}</>} bar={(r) => r.shoppers} /></Sec>
    </div>
  );
}
const Path = ({ p }) => <span className="sb-path">{String(p).split(" ← ").map((s, i, a) => <span key={i} style={{ display: "contents" }}><span>{s}</span>{i < a.length - 1 && <em>←</em>}</span>)}</span>;

function CartScreen({ d }) {
  const c = d.cart; if (!c) return null;
  return (
    <div className="sb-stagger">
      <div className="sb-figs">
        <Fig k="ערך שנשאר בעגלות" v={money(c.abandoned_value)} s={`${num(c.abandoned_carts)} עגלות נטושות`} alert />
        <Fig k="סשנים עם עגלה" v={num(c.cart_sessions)} s={`${num(c.add_to_cart_events)} הוספות`} />
        <Fig k="הגיעו לקופה" v={pct(c.reached_checkout_pct)} />
        <Fig k="הזמינו" v={pct(c.ordered_pct)} s="מהסשנים עם עגלה" />
        <Fig k="הוספות מתוך חיפוש" v={pct(c.from_search_pct)} />
      </div>
      <Sec title="המוצרים שהכי ננטשים" aside="ננטשו / נוספו">
        <Rows rows={c.top_abandoned} label={(r) => r.product_name || r.product_id} value={(r) => <><b>{num(r.abandoned_adds)}</b> / {num(r.adds)} · {pct(r.adds ? Math.round((100 * r.abandoned_adds) / r.adds) : 0)}</>} bar={(r) => r.abandoned_adds} hot={(r) => r.adds && r.abandoned_adds / r.adds > 0.8} />
        <p className="sb-note">פס כתום = יותר מ-80% מההוספות של המוצר ננטשו. {c.note ? "נטישה = סשן שהוסיף לעגלה ולא הגיע להזמנה בתקופה." : ""}</p>
      </Sec>
      <Sec title="המוצרים שהכי מוסיפים לעגלה"><Rows rows={c.top_added} label={(r) => r.product_name || r.product_id} value={(r) => <b>{num(r.adds)}</b>} bar={(r) => r.adds} /></Sec>
    </div>
  );
}

function SearchScreen({ d }) {
  const s = d.search; if (!s) return null;
  return (
    <div className="sb-stagger">
      <div className="sb-figs">
        <Fig k="חיפושים" v={num(s.searches)} s={`${num(s.searchers)} מחפשים`} />
        <Fig k="בלי תוצאות" v={pct(s.zero_result_rate_pct)} s={`${num(s.zero_result_searches)} חיפושים`} alert={s.zero_result_rate_pct > 5} />
        <Fig k="מחפשים שלחצו" v={pct(s.searchers_who_clicked_pct)} />
        <Fig k="הוסיפו לעגלה" v={pct(s.searchers_who_added_to_cart_pct)} />
        <Fig k="הזמינו" v={pct(s.searchers_who_ordered_pct)} />
        <Fig k="זמן תגובה" v={`${num(s.avg_response_ms)}ms`} s={`${pct(s.llm_share_pct)} עברו במודל`} />
      </div>
      <div className="sb-cols">
        <Sec title="מה מחפשים"><Rows rows={s.top_queries} label={(r) => r.query} value={(r) => <><b>{num(r.searches)}</b>{r.zero_results ? ` · ${num(r.zero_results)} ריקים` : ""}</>} bar={(r) => r.searches} hot={(r) => r.zero_results > 0} /></Sec>
        <Sec title="מה לא נמצא"><Rows rows={s.top_zero_result_queries} empty="אין חיפושים בלי תוצאות" label={(r) => r.query} value={(r) => <b>{num(r.searches)}</b>} bar={(r) => r.searches} hot={() => true} /></Sec>
      </div>
    </div>
  );
}

function ConciergeScreen({ d }) {
  const c = d.concierge; if (!c) return null;
  if (!c.available) return <div className="sb-banner"><MinusCircle size={18} />אין צ'אטבוט בחנות הזו.</div>;
  return (
    <div className="sb-stagger">
      <div className="sb-figs">
        <Fig k="שיחות" v={num(c.conversations)} s={`${num(c.shoppers)} קונים`} />
        <Fig k="ענו לצ'אט" v={pct(c.shoppers_who_replied_pct)} s={`${c.avg_turns} תורות בממוצע`} />
        <Fig k="הוסיפו לעגלה" v={pct(c.shoppers_who_added_to_cart_pct)} />
        <Fig k="הזמנות של משוחחים" v={num(c.orders_from_chat_shoppers)} s={money(c.revenue_from_chat_shoppers)} />
        <Fig k="עלות מודל" v={`$${c.model_cost_usd}`} />
      </div>
      <div className="sb-cols">
        <Sec title="למה הצ'אט נפתח"><Rows rows={c.open_reasons} label={(r) => REASON[r.reason] || r.reason} value={(r) => <b>{num(r.conversations)}</b>} bar={(r) => r.conversations} /></Sec>
        <Sec title="הפותחים הנפוצים"><Rows rows={c.top_openers?.filter((r) => r.opener)} label={(r) => r.opener} value={(r) => <b>{num(r.conversations)}</b>} bar={(r) => r.conversations} /></Sec>
      </div>
      <p className="sb-note">הזמנות של קונים שדיברו עם הצ'אט הן מתאם, לא הוכחה שהצ'אט גרם להן. שאלו את הסוכן כדי לקרוא שיחות אמיתיות.</p>
    </div>
  );
}

function CampaignsScreen({ d }) {
  const c = d.campaigns; if (!c) return null;
  const g = c.google_ads_signal || {};
  return (
    <div className="sb-stagger">
      {c.source_coverage_pct < 50 && (
        <div className="sb-banner"><AlertTriangle size={18} className="sb-st-warn" style={{ flexShrink: 0, marginTop: 2 }} />
          <span>רק {pct(c.source_coverage_pct)} מההזמנות ({num(c.orders_with_source)} מתוך {num(c.paid_orders)}) מגיעות עם מקור. הטבלאות כאן הן מדגם, לא התמונה המלאה. התיקון: לשלוח את נתוני ה-Order Attribution של החנות עם כל הזמנה.</span></div>
      )}
      <div className="sb-figs">
        <Fig k="הזמנות ששולמו" v={num(c.paid_orders)} s={`${c.days} ימים`} />
        <Fig k="עם מקור ידוע" v={pct(c.source_coverage_pct)} alert={c.source_coverage_pct < 50} />
        <Fig k="קונים מ-Google Ads" v={num(g.shoppers)} s="לפי gclid בעגלה" />
        <Fig k="הזמנות שלהם" v={num(g.their_paid_orders)} s={money(g.their_revenue)} />
      </div>
      <div className="sb-cols">
        <Sec title="ערוצים"><Rows rows={c.by_channel} empty="לא נאסף" label={(r) => r.key} value={(r) => <><b>{money(r.revenue)}</b> · {num(r.orders)}</>} bar={(r) => r.revenue} /></Sec>
        <Sec title="מכשירים"><Rows rows={c.by_device} empty="לא נאסף" label={(r) => r.key} value={(r) => <><b>{money(r.revenue)}</b> · {num(r.orders)}</>} bar={(r) => r.revenue} /></Sec>
      </div>
      {c.by_campaign?.length > 0 && <Sec title="קמפיינים"><Rows rows={c.by_campaign} label={(r) => r.key} value={(r) => <><b>{money(r.revenue)}</b> · {num(r.orders)}</>} bar={(r) => r.revenue} /></Sec>}
      <Sec title="דפי נחיתה"><Rows rows={c.by_landing_page} empty="לא נאסף" label={(r) => { try { return decodeURIComponent(new URL(r.key).pathname); } catch { return r.key; } }} value={(r) => <><b>{money(r.revenue)}</b> · {num(r.orders)}</>} bar={(r) => r.revenue} /></Sec>
    </div>
  );
}

function MerchScreen({ d }) {
  const cats = d.categories?.categories || []; const cat = d.catalog || {};
  return (
    <div className="sb-stagger">
      <div className="sb-figs">
        <Fig k="מוצרים בקטלוג" v={num(cat.products)} />
        <Fig k="במלאי" v={pct(cat.in_stock_pct)} s={`${num(cat.in_stock)} מוצרים`} />
        <Fig k="במבצע" v={num(cat.on_sale)} />
        <Fig k="לא בחיפוש החכם" v={num(cat.missing_embedding)} s="בלי embedding" alert={cat.missing_embedding > 0} />
        <Fig k="בלי קטגוריה" v={num(cat.without_category)} />
      </div>
      <Sec title="קטגוריות" note="מחושב מאירועי המוצרים לפי הקטגוריה הראשונה של כל מוצר. קטגוריה עם הרבה קליקים ומעט מכירות היא המקום הראשון לבדוק מחיר, מלאי וסידור.">
        <div className="sb-table-wrap">
          <table className="sb-table">
            <thead><tr><th>קטגוריה</th><th>קליקים</th><th>לעגלה</th><th>קליק→עגלה</th><th>יחידות</th><th>הכנסה</th></tr></thead>
            <tbody>{cats.map((c) => <tr key={c.category}><td className="name" title={c.category}>{c.category}</td><td className="n">{num(c.clicks)}</td><td className="n">{num(c.adds_to_cart)}</td><td className="n">{pct(c.click_to_cart_pct)}</td><td className="n">{num(c.units_sold)}</td><td className="n">{money(c.revenue)}</td></tr>)}</tbody>
          </table>
        </div>
      </Sec>
    </div>
  );
}

function HealthScreen({ d }) {
  const h = d.data_health; if (!h) return null;
  const color = h.score >= 85 ? "var(--good)" : h.score >= 60 ? "var(--warn)" : "var(--bad)";
  return (
    <div className="sb-stagger">
      <div className="sb-health">
        <div className="sb-score sb-num" style={{ color }}>{h.score}<small>/100</small></div>
        <div><div className="sb-kicker">ציון אמינות</div><div style={{ fontFamily: "var(--f-display)", fontSize: 30, fontWeight: 700 }}>{h.grade}</div><p className="sb-note" style={{ marginTop: 4 }}>כל מספר במוח נשען על הבדיקות האלה. בדיקה חלקית או בעייתית = המספרים שקשורים אליה הם הערכה, והסוכנים אומרים את זה ליד המספר.</p></div>
      </div>
      <ul className="sb-checks">
        {h.checks.map((c) => {
          const st = STATUS[c.status] || STATUS.missing;
          return (
            <li key={c.key} className="sb-check">
              <st.Icon size={17} className={`sb-st-${c.status}`} aria-hidden="true" />
              <h5>{c.title}<small className={`sb-st-${c.status}`}>{st.label}</small></h5>
              <span className="sb-num" style={{ fontSize: 14 }}>{c.value}</span>
              <p>{c.detail}</p>
              {c.fix && <p className="fix">מה מתקן: {c.fix}</p>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const SCREENS = { journey: JourneyScreen, cart: CartScreen, search: SearchScreen, concierge: ConciergeScreen, campaigns: CampaignsScreen, merch: MerchScreen, data: HealthScreen };

// ── Agent console ─────────────────────────────────────────────────────────────
function inline(text, key) {
  return text.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/g).map((part, i) => (part.startsWith("**") && part.endsWith("**") ? <strong key={`${key}-${i}`}>{part.slice(2, -2)}</strong>
    : part.length > 2 && part.startsWith("*") && part.endsWith("*") ? <em key={`${key}-${i}`} style={{ color: "var(--paper-2)" }}>{part.slice(1, -1)}</em> : part));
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
        <b>{desk?.name || w.desk}</b>
        {w.answer ? <span className="sb-wire-done">הוגש · {open ? "סגירה" : "קריאה"}</span> : <span className="sb-live">בעבודה</span>}
        <span className="q">{w.question}</span>
      </button>
      {open && w.answer && <div className="sb-wire-body">{w.tools?.length > 0 && <div className="sb-tools">{w.tools.map((t, i) => <span key={i} className="sb-tool">{TOOL_LABEL[t] || t}</span>)}</div>}<AgentText text={w.answer} /></div>}
    </div>
  );
}

function Console({ desk, dbName, convo, setConvo, setWorking }) {
  const [input, setInput] = useState("");
  const busy = convo.busy;
  const feed = useRef(null);
  useEffect(() => { if (feed.current) feed.current.scrollTop = feed.current.scrollHeight; }, [convo]);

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
            else if (ev.type === "desk_done") last.wires = last.wires.map((w) => (w.desk === ev.desk && !w.answer ? { ...w, answer: ev.answer, tools: ev.tools } : w));
            else if (ev.type === "error") last.error = ev.message;
            return last;
          });
        }
      }
    } catch (e) { update((last) => ({ ...last, error: e.message })); }
    finally { setWorking(new Set()); setConvo((c) => ({ ...c, busy: false })); }
  }

  return (
    <aside className="sb-console" aria-label={`שיחה עם ${desk.agent}`}>
      <div className="sb-console-h">
        <div className="sb-agent-tag">{desk.orchestrator ? "מנצח על כל הדסקים" : "סוכן מתמחה"}</div>
        <h3>{desk.agent}</h3>
        <p>{desk.orchestrator ? "שואל את הדסקים במקביל ומחבר תשובה אחת." : `רואה את כל הנתונים של דסק ${desk.name}, ויכול להעמיק במוצר או בקונה.`}</p>
      </div>
      <div className="sb-feed" ref={feed}>
        {!convo.messages.length && (
          <div className="sb-asks">{desk.asks.map((q) => <button key={q} type="button" className="sb-ask" onClick={() => ask(q)}>{q}</button>)}</div>
        )}
        {convo.messages.map((m, i) => (m.role === "user" ? <div key={i} className="sb-q">{m.content}</div> : (
          <div key={i}>
            {m.wires?.map((w, j) => <Wire key={j} w={w} />)}
            {m.tools?.length > 0 && <div className="sb-tools">{m.tools.map((t, j) => <span key={j} className="sb-tool">{TOOL_LABEL[t] || t}</span>)}</div>}
            {m.content ? <AgentText text={m.content} /> : busy && i === convo.messages.length - 1 && <span className="sb-thinking">{m.wires?.some((w) => !w.answer) ? "הדסקים עובדים" : m.wires?.length ? "העורך כותב" : "קורא את הנתונים"}</span>}
            {m.error && <div className="sb-err">שגיאה: {m.error}</div>}
          </div>
        )))}
      </div>
      <form className="sb-compose" onSubmit={(e) => { e.preventDefault(); ask(input); }}>
        <textarea rows={1} value={input} disabled={busy} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(input); } }} placeholder={`שאלה ל${desk.agent}…`} aria-label={`שאלה ל${desk.agent}`} />
        <button type="submit" className="sb-send" disabled={busy || !input.trim()} aria-label="שליחה"><ArrowUp size={20} /></button>
      </form>
    </aside>
  );
}

// ── MCP export ────────────────────────────────────────────────────────────────
function CopyBtn({ text }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="sb-btn" onClick={() => { navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }}>{done ? <Check size={14} /> : <Copy size={14} />}{done ? "הועתק" : "העתקה"}</button>;
}

function McpDrawer({ dbName, onClose }) {
  const [tokens, setTokens] = useState([]); const [fresh, setFresh] = useState(null);
  const [label, setLabel] = useState("Claude"); const [error, setError] = useState(null); const [busy, setBusy] = useState(false);
  const q = dbName ? `?dbName=${encodeURIComponent(dbName)}` : "";
  const origin = typeof window !== "undefined" ? window.location.origin : "https://www.semantix.co.il";
  const load = async () => { const r = await fetch(`/api/store-brain/tokens${q}`); const j = await r.json(); if (r.ok) setTokens(j.tokens || []); else setError(j.error); };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [dbName]);
  useEffect(() => { const k = (e) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const create = async () => { setBusy(true); setError(null); const r = await fetch("/api/store-brain/tokens", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dbName, label }) }); const j = await r.json(); setBusy(false); if (!r.ok) return setError(j.error); setFresh(j); load(); };
  const revoke = async (id) => { if (!window.confirm("לבטל את הטוקן? כל לקוח MCP שמשתמש בו יפסיק לעבוד.")) return; await fetch("/api/store-brain/tokens", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dbName, id }) }); load(); };
  const url = `${origin}/api/mcp`;
  const configs = fresh && [
    { t: "Claude Code", x: `claude mcp add --transport http semantix-${fresh.dbName} ${url} --header "Authorization: Bearer ${fresh.token}"` },
    { t: "קובץ הגדרות MCP", x: JSON.stringify({ mcpServers: { [`semantix-${fresh.dbName}`]: { type: "http", url, headers: { Authorization: `Bearer ${fresh.token}` } } } }, null, 2) },
    { t: "מחבר מותאם ב-Claude (כתובת עם הטוקן)", x: `${url}/${fresh.token}` },
  ];
  return (<>
    <div className="sb-drawer-bg" onClick={onClose} />
    <div className="sb-drawer" role="dialog" aria-modal="true" aria-label="ייצוא MCP">
      <button type="button" className="sb-btn" onClick={onClose} style={{ float: "left" }} aria-label="סגירה"><X size={16} /></button>
      <div className="sb-kicker">ייצוא</div>
      <h3>המוח, בתוך Claude</h3>
      <p style={{ color: "var(--paper-2)", fontWeight: 300 }}>כל הכלים של הדסקים (14 כלים: משפך, עגלות, חיפוש, צ'אטבוט, מקורות, קטגוריות, אמינות ועוד) וסקילים מוכנים, לכל לקוח MCP. קריאה בלבד ובלי פרטים אישיים של קונים.</p>
      <div className="sb-field" style={{ margin: "18px 0 8px" }}>
        <input className="sb-input" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="שם הטוקן" placeholder="שם לטוקן" />
        <button type="button" className="sb-btn sb-btn-solid" onClick={create} disabled={busy}><KeyRound size={14} />יצירת טוקן</button>
      </div>
      {error && <div className="sb-err">{error}</div>}
      {fresh && <div className="sb-fresh"><div style={{ color: "var(--warn)", fontSize: 14, marginBottom: 8 }}>הטוקן מוצג פעם אחת בלבד. העתיקו עכשיו ושמרו כמו סיסמה.</div>
        {configs.map((c) => <div key={c.t}><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><span className="sb-kicker">{c.t}</span><CopyBtn text={c.x} /></div><pre className="sb-pre">{c.x}</pre></div>)}</div>}
      <div className="sb-kicker" style={{ margin: "22px 0 6px" }}>טוקנים פעילים</div>
      <Rows rows={tokens} empty="אין טוקנים פעילים" label={(t) => <>{t.label} <span className="sb-num" style={{ color: "var(--faint)" }}>{ltr(`…${t.hint}`)}</span></>}
        value={(t) => <span style={{ display: "inline-flex", gap: 10, alignItems: "center" }}>{t.last_used_at ? `${new Date(t.last_used_at).toLocaleDateString("he-IL")} · ${t.calls} קריאות` : "לא בשימוש"}<button type="button" onClick={() => revoke(t.id)} aria-label="ביטול טוקן" style={{ color: "var(--bad)" }}><Trash2 size={14} /></button></span>} />
    </div>
  </>);
}

// ── The brain ─────────────────────────────────────────────────────────────────
export default function StoreBrain({ session, embedded = false, fontClass = "" }) {
  const isAdmin = session?.user?.email?.toLowerCase() === "galpaz2210@gmail.com";
  const [dbName, setDbNameState] = useState("");
  const [draft, setDraft] = useState("");
  useEffect(() => { const v = (isAdmin && window.localStorage.getItem("storeBrainDb")) || ""; setDbNameState(v); setDraft(v); }, [isAdmin]);
  const setDbName = (v) => { setDbNameState(v); if (isAdmin) window.localStorage.setItem("storeBrainDb", v); };
  const [deskId, setDeskId] = useState("home");
  const [days, setDays] = useState(7);
  const [snap, setSnap] = useState(null);
  const [screens, setScreens] = useState({});
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [convos, setConvos] = useState({});
  const [working, setWorking] = useState(() => new Set());
  const [mcp, setMcp] = useState(false);
  const desk = DESKS.find((d) => d.id === deskId) || DESKS[0];
  const ready = !isAdmin || dbName;
  const params = (extra) => { const p = new URLSearchParams({ days: String(days), ...extra }); if (isAdmin && dbName) p.set("dbName", dbName); return p; };

  async function loadSnap(force) {
    if (!ready) return;
    setLoading(true); setError(null);
    try { const r = await fetch(`/api/store-brain/snapshot?${params()}`); const j = await r.json(); if (!r.ok) throw new Error(j.error || "שגיאה"); setSnap(j); if (force) setScreens({}); }
    catch (e) { setError(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { setSnap(null); setScreens({}); setConvos({}); loadSnap(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [dbName, days, isAdmin]);

  const screenKey = `${dbName}:${days}:${deskId}`;
  useEffect(() => {
    if (!ready || desk.orchestrator || screens[screenKey]) return;
    setScreens((s) => ({ ...s, [screenKey]: { loading: true } }));
    fetch(`/api/store-brain/desk?${params({ desk: deskId })}`).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || "שגיאה"); setScreens((s) => ({ ...s, [screenKey]: { data: j.data } })); })
      .catch((e) => setScreens((s) => ({ ...s, [screenKey]: { error: e.message } })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screenKey, ready]);

  const k = snap?.kpis || {}; const L = snap?.layers || {};
  const railMeta = useMemo(() => ({
    home: money(k.revenue?.value), journey: range(k.avg_daily_visitors_range, k.avg_daily_visitors), cart: k.abandoned_value == null ? "" : `₪${short(k.abandoned_value)}`,
    search: pct(k.zero_result_rate_pct?.value), concierge: k.concierge_conversations == null ? "—" : num(k.concierge_conversations),
    campaigns: snap?.data_health?.checks?.find((c) => c.key === "attribution")?.value, merch: pct(L.catalog?.in_stock_pct), data: snap?.data_health ? `${snap.data_health.score}/100` : null,
  }), [snap]); // eslint-disable-line react-hooks/exhaustive-deps
  const today = new Date().toLocaleDateString("he-IL", { day: "2-digit", month: "2-digit", year: "numeric" });
  const scr = screens[screenKey];
  const Screen = SCREENS[deskId];
  const convo = convos[deskId] || { messages: [], busy: false };
  const setConvo = (fn) => setConvos((c) => ({ ...c, [deskId]: fn(c[deskId] || { messages: [], busy: false }) }));

  return (
    <div className={`sb-root ${fontClass}${embedded ? " sb-embedded" : ""}`}>
      <nav className="sb-rail" aria-label="דסקים">
        <div className="sb-mast">
          <h1>מוח<br />החנות<span>.</span></h1>
          <div className="sb-issue"><span className="sb-kicker">{snap?.dbName || dbName || "—"}</span><span className="sb-kicker sb-num">{today}</span></div>
        </div>
        <ul className="sb-desks">
          {DESKS.map((d, i) => (
            <li key={d.id}>
              <button type="button" className="sb-desk" aria-current={d.id === deskId ? "page" : undefined} onClick={() => setDeskId(d.id)}>
                <span className="sb-desk-no">{String(i).padStart(2, "0")}</span>
                <span className="sb-desk-name">{d.name}{(working.has(d.id) || (convos[d.id]?.busy && d.id !== deskId)) && <span className="sb-live">עובד</span>}</span>
                <span className="sb-desk-meta"><span>{d.short === "ראשי" ? "העורך" : d.agent.replace("סוכן ה", "").replace("סוכן ", "")}</span><span className="sb-num">{railMeta[d.id] || ""}</span></span>
              </button>
            </li>
          ))}
        </ul>
        <div className="sb-rail-foot">
          {isAdmin && <form className="sb-field" onSubmit={(e) => { e.preventDefault(); setDbName(draft.trim()); }}><input dir="ltr" className="sb-input" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="dbName" aria-label="חנות" /><button className="sb-btn">טעינה</button></form>}
          <div className="sb-seg" role="group" aria-label="תקופה">{[7, 30, 90].map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{d} ימים</button>)}</div>
          <div className="sb-field">
            <button type="button" className="sb-btn" style={{ flex: 1 }} onClick={() => setMcp(true)}><KeyRound size={14} />ייצוא MCP</button>
            <button type="button" className="sb-btn" onClick={() => loadSnap(true)} aria-label="רענון"><RefreshCw size={14} className={loading ? "animate-spin" : ""} /></button>
            {embedded && <a className="sb-btn" href="/dashboard/brain" aria-label="מסך מלא"><Maximize2 size={14} /></a>}
          </div>
        </div>
      </nav>

      <main className="sb-main" key={deskId}>
        <header className="sb-head">
          <div><span className="sb-agent-tag">{desk.agent}</span><h2>{desk.name}</h2><p>{desk.tagline}</p></div>
          <span className="sb-kicker sb-num">{days} ימים</span>
        </header>
        {error && <div className="sb-banner"><XCircle size={18} className="sb-st-bad" />{error}</div>}
        {isAdmin && !dbName && <div className="sb-banner">בחרו חנות (dbName) למטה ברשימת הדסקים.</div>}
        {desk.orchestrator
          ? (snap ? <FrontPage snap={snap} days={days} open={setDeskId} /> : ready && !error && <span className="sb-thinking">טוען את כל השכבות</span>)
          : scr?.data ? <Screen d={scr.data} /> : scr?.error ? <div className="sb-banner"><XCircle size={18} className="sb-st-bad" />{scr.error}</div> : ready && <span className="sb-thinking">טוען את הדסק</span>}
      </main>

      <Console key={`${deskId}:${dbName}`} desk={desk} dbName={isAdmin ? dbName : undefined} convo={convo} setConvo={setConvo} setWorking={setWorking} />
      {mcp && <McpDrawer dbName={isAdmin ? dbName : undefined} onClose={() => setMcp(false)} />}
    </div>
  );
}
