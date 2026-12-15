"use client";

// Store brain: every layer of the site on one screen, an agent that sees all of it,
// and an MCP export so the same tools work from Claude or any MCP client.
import { useEffect, useMemo, useRef, useState } from "react";
import { Brain, Send, RefreshCw, Copy, Check, KeyRound, Trash2, Search, MessageCircle, ShoppingCart, Receipt, Users, LayoutGrid, Package, Wrench, ShieldCheck, CheckCircle2, AlertTriangle, XCircle, MinusCircle } from "lucide-react";

const nf = new Intl.NumberFormat("he-IL");
const money = (n) => (n == null ? "–" : `₪${nf.format(Math.round(n))}`);
const num = (n) => (n == null ? "–" : nf.format(n));
const pct = (n) => (n == null ? "–" : `${n}%`);

const TOOL_LABEL = {
  store_snapshot: "תמונת מצב", traffic: "תנועה", search: "חיפוש", concierge: "צ'אטבוט", concierge_conversations: "שיחות צ'אט",
  cart: "עגלות", orders: "הזמנות", categories: "קטגוריות", catalog: "קטלוג", product_lookup: "חיפוש מוצר", shopper_journey: "מסע קונה",
};

const SKILL_BUTTONS = [
  { name: "weekly_report", label: "דוח שבועי" },
  { name: "fix_zero_results", label: "תיקון חיפושים בלי תוצאות" },
  { name: "cart_abandonment", label: "עגלות נטושות" },
  { name: "concierge_review", label: "בדיקת הצ'אטבוט" },
  { name: "category_review", label: "ביצועי קטגוריות" },
  { name: "campaign_plan", label: "תכנון קמפיין" },
];

function Change({ value }) {
  if (value == null) return null;
  const up = value > 0;
  return <span className={`text-xs font-medium ${up ? "text-emerald-700" : value < 0 ? "text-rose-700" : "text-gray-500"}`}>{up ? "▲" : value < 0 ? "▼" : ""} {Math.abs(value)}%</span>;
}

function Kpi({ label, value, change, hint }) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="text-2xl font-semibold text-gray-900 tabular-nums">{value}</span>
        <Change value={change} />
      </div>
      {hint && <div className="mt-1 text-xs text-gray-500">{hint}</div>}
    </div>
  );
}

// One series, one hue: bars anchored to the baseline, rounded data end, hover tooltip.
function DailyBars({ rows, valueKey, format = num, label }) {
  const [hover, setHover] = useState(null);
  if (!rows?.length) return <div className="text-sm text-gray-500">אין נתונים לתקופה</div>;
  const max = Math.max(...rows.map((r) => r[valueKey] || 0), 1);
  return (
    <div className="relative" role="img" aria-label={label}>
      <div className="flex items-end gap-[2px] h-24" dir="ltr">
        {rows.map((r, i) => (
          <div key={r.day} className="flex-1 h-full flex items-end cursor-default" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <div className={`w-full rounded-t ${hover === i ? "bg-indigo-700" : "bg-indigo-500"}`} style={{ height: `${Math.max(2, (100 * (r[valueKey] || 0)) / max)}%` }} />
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-gray-500 mt-1 tabular-nums" dir="ltr">
        <span>{rows[0].day.slice(5)}</span><span>{rows[rows.length - 1].day.slice(5)}</span>
      </div>
      {hover != null && (
        <div className="absolute -top-2 left-1/2 -translate-x-1/2 -translate-y-full bg-gray-900 text-white text-xs rounded-md px-2 py-1 whitespace-nowrap pointer-events-none">
          {rows[hover].day} · {format(rows[hover][valueKey])}
        </div>
      )}
      <table className="sr-only"><tbody>{rows.map((r) => <tr key={r.day}><td>{r.day}</td><td>{r[valueKey]}</td></tr>)}</tbody></table>
    </div>
  );
}

function Layer({ icon: Icon, title, children, note }) {
  return (
    <section className="bg-white rounded-xl border border-gray-200 p-5">
      <h3 className="flex items-center gap-2 font-semibold text-gray-900 mb-3"><Icon className="w-4 h-4 text-indigo-600" />{title}</h3>
      {children}
      {note && <p className="mt-3 text-xs text-gray-500">{note}</p>}
    </section>
  );
}

function Stat({ label, value }) {
  return <div className="flex justify-between py-1 text-sm"><span className="text-gray-600">{label}</span><span className="font-medium text-gray-900 tabular-nums">{value}</span></div>;
}

function List({ rows, render, empty = "אין" }) {
  if (!rows?.length) return <div className="text-sm text-gray-500">{empty}</div>;
  return <ul className="divide-y divide-gray-100">{rows.map((r, i) => <li key={i} className="py-1.5 text-sm flex justify-between gap-3">{render(r)}</li>)}</ul>;
}

function CopyButton({ text }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" onClick={() => { navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }}
      className="inline-flex items-center gap-1 text-xs text-indigo-700 hover:text-indigo-900">
      {done ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}{done ? "הועתק" : "העתקה"}
    </button>
  );
}


// Status always carries an icon and a word, never colour alone.
const HEALTH_STATUS = {
  ok: { label: "תקין", icon: CheckCircle2, cls: "text-emerald-700" },
  warn: { label: "חלקי", icon: AlertTriangle, cls: "text-amber-700" },
  bad: { label: "בעייתי", icon: XCircle, cls: "text-rose-700" },
  missing: { label: "לא נאסף", icon: MinusCircle, cls: "text-gray-500" },
};

function DataHealth({ health }) {
  const [open, setOpen] = useState(false);
  if (!health) return null;
  const tone = health.score >= 85 ? "border-emerald-200 bg-emerald-50" : health.score >= 60 ? "border-amber-200 bg-amber-50" : "border-rose-200 bg-rose-50";
  const problems = health.checks.filter((c) => c.status === "bad" || c.status === "warn").length;
  return (
    <section className={`rounded-xl border p-4 ${tone}`}>
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex flex-wrap items-center justify-between gap-2 text-right" aria-expanded={open}>
        <span className="flex items-center gap-2 font-semibold text-gray-900">
          <ShieldCheck className="w-5 h-5 text-gray-700" />בריאות הנתונים: <span className="tabular-nums">{health.score ?? "–"}/100</span> · {health.grade}
        </span>
        <span className="text-sm text-gray-700">{problems ? `${problems} בדיקות דורשות טיפול · ` : ""}{open ? "הסתרה" : "פירוט"}</span>
      </button>
      {open && (
        <ul className="mt-3 divide-y divide-white/70">
          {health.checks.map((c) => {
            const st = HEALTH_STATUS[c.status] || HEALTH_STATUS.missing;
            const Icon = st.icon;
            return (
              <li key={c.key} className="py-2.5 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 font-medium text-gray-900"><Icon className={`w-4 h-4 ${st.cls}`} aria-hidden="true" />{c.title}<span className={`text-xs ${st.cls}`}>({st.label})</span></span>
                  {c.value != null && <span className="tabular-nums text-gray-800 shrink-0">{c.value}</span>}
                </div>
                <p className="mt-1 text-gray-700">{c.detail}</p>
                {c.fix && <p className="mt-1 text-gray-600"><span className="font-medium">מה מתקן:</span> {c.fix}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function McpExport({ dbName }) {
  const [tokens, setTokens] = useState([]);
  const [fresh, setFresh] = useState(null);
  const [label, setLabel] = useState("Claude");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const origin = typeof window !== "undefined" ? window.location.origin : "https://www.semantix.co.il";
  const q = dbName ? `?dbName=${encodeURIComponent(dbName)}` : "";

  async function load() {
    const res = await fetch(`/api/store-brain/tokens${q}`);
    const data = await res.json();
    if (res.ok) setTokens(data.tokens || []); else setError(data.error);
  }
  useEffect(() => { setFresh(null); load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [dbName]);

  async function create() {
    setBusy(true); setError(null);
    const res = await fetch("/api/store-brain/tokens", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dbName, label }) });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) return setError(data.error);
    setFresh(data); load();
  }
  async function revoke(id) {
    if (!window.confirm("לבטל את הטוקן? כל לקוח MCP שמשתמש בו יפסיק לעבוד.")) return;
    await fetch("/api/store-brain/tokens", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dbName, id }) });
    load();
  }

  const url = `${origin}/api/mcp`;
  const configs = fresh && [
    { title: "Claude Code", text: `claude mcp add --transport http semantix-${fresh.dbName} ${url} --header "Authorization: Bearer ${fresh.token}"` },
    { title: "קובץ הגדרות MCP (JSON)", text: JSON.stringify({ mcpServers: { [`semantix-${fresh.dbName}`]: { type: "http", url, headers: { Authorization: `Bearer ${fresh.token}` } } } }, null, 2) },
    { title: "Claude (מחבר מותאם אישית): כתובת עם הטוקן בתוכה", text: `${url}/${fresh.token}` },
  ];

  return (
    <Layer icon={KeyRound} title="ייצוא MCP" note="קריאה בלבד: הטוקן פותח את כל שכבות החנות הזו, ובלי פרטים אישיים של קונים. מי שמחזיק אותו רואה את נתוני החנות, אז שומרים עליו כמו על סיסמה.">
      <p className="text-sm text-gray-600 mb-3">מחברים את Claude או כל לקוח MCP לנתוני החנות: 12 כלים (בריאות נתונים, תנועה, חיפוש, צ'אטבוט, עגלות, הזמנות, קטגוריות, קטלוג, מסע קונה) ו-6 סקילים מוכנים.</p>
      <div className="flex gap-2 mb-3">
        <input value={label} onChange={(e) => setLabel(e.target.value)} className="flex-1 border border-gray-300 rounded-lg px-3 py-1.5 text-sm" placeholder="שם לטוקן (למשל: Claude של המנהל)" aria-label="שם הטוקן" />
        <button type="button" onClick={create} disabled={busy} className="bg-indigo-600 hover:bg-indigo-700 text-white text-sm rounded-lg px-3 py-1.5 disabled:opacity-50">יצירת טוקן</button>
      </div>
      {error && <div className="text-sm text-rose-700 mb-2">{error}</div>}
      {fresh && (
        <div className="border border-amber-300 bg-amber-50 rounded-lg p-3 mb-3 space-y-3">
          <div className="text-sm font-medium text-amber-900">הטוקן מוצג פעם אחת בלבד. העתיקו אותו עכשיו.</div>
          {configs.map((c) => (
            <div key={c.title}>
              <div className="flex justify-between items-center mb-1"><span className="text-xs font-medium text-gray-700">{c.title}</span><CopyButton text={c.text} /></div>
              <pre dir="ltr" className="text-[11px] bg-white border border-gray-200 rounded p-2 overflow-x-auto whitespace-pre-wrap break-all">{c.text}</pre>
            </div>
          ))}
        </div>
      )}
      <List rows={tokens} empty="אין טוקנים פעילים" render={(t) => (<>
        <span className="text-gray-800">{t.label} <span className="text-gray-500 tabular-nums" dir="ltr">…{t.hint}</span></span>
        <span className="flex items-center gap-3 text-xs text-gray-500">
          {t.last_used_at ? `שימוש אחרון ${new Date(t.last_used_at).toLocaleDateString("he-IL")} · ${t.calls} קריאות` : "עוד לא בשימוש"}
          <button type="button" onClick={() => revoke(t.id)} className="text-rose-600 hover:text-rose-800" aria-label="ביטול טוקן"><Trash2 className="w-4 h-4" /></button>
        </span>
      </>)} />
    </Layer>
  );
}


// Light Markdown for agent answers: headings, bullets, bold. Builds React nodes, no HTML injection.
function inline(text, key) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={`${key}-${i}`}>{part.slice(2, -2)}</strong> : part);
}
function AgentText({ text }) {
  const lines = String(text || "").split("\n");
  return (
    <div className="space-y-1">
      {lines.map((raw, i) => {
        const line = raw.trimEnd();
        if (!line.trim()) return <div key={i} className="h-1" />;
        if (/^-{3,}$/.test(line.trim())) return <hr key={i} className="border-gray-200 my-2" />;
        const h = line.match(/^#{1,4}\s+(.*)$/);
        if (h) return <div key={i} className="font-semibold text-gray-900 mt-2">{inline(h[1], i)}</div>;
        const b = line.match(/^(\s*)[*-]\s+(.*)$/);
        if (b) return <div key={i} className="flex gap-1.5" style={{ paddingInlineStart: b[1].length >= 2 ? 16 : 0 }}><span className="text-gray-400">•</span><span>{inline(b[2], i)}</span></div>;
        return <div key={i}>{inline(line, i)}</div>;
      })}
    </div>
  );
}

function Agent({ dbName }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const scroller = useRef(null);
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight; }, [messages]);
  useEffect(() => setMessages([]), [dbName]);

  async function ask({ text, skill }) {
    if (busy) return;
    const skillLabel = skill && SKILL_BUTTONS.find((s) => s.name === skill)?.label;
    const history = messages.map(({ role, content }) => ({ role, content }));
    const shown = [...messages, { role: "user", content: text || skillLabel }, { role: "assistant", content: "", tools: [] }];
    setMessages(shown); setInput(""); setBusy(true);
    try {
      const res = await fetch("/api/store-brain/agent", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dbName, skill, messages: skill ? history : [...history, { role: "user", content: text }] }),
      });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || "שגיאה");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n"); buffer = lines.pop();
        for (const line of lines) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          setMessages((m) => {
            const copy = [...m]; const last = { ...copy[copy.length - 1] };
            if (ev.type === "text") last.content += ev.text;
            else if (ev.type === "tool") last.tools = [...(last.tools || []), ev.name];
            else if (ev.type === "error") last.content += `\n[שגיאה: ${ev.message}]`;
            copy[copy.length - 1] = last; return copy;
          });
        }
      }
    } catch (e) {
      setMessages((m) => { const copy = [...m]; copy[copy.length - 1] = { role: "assistant", content: `[שגיאה: ${e.message}]`, tools: [] }; return copy; });
    } finally { setBusy(false); }
  }

  return (
    <Layer icon={Brain} title="הסוכן של החנות">
      <div className="flex flex-wrap gap-2 mb-3">
        {SKILL_BUTTONS.map((s) => (
          <button key={s.name} type="button" disabled={busy} onClick={() => ask({ skill: s.name })} className="text-xs border border-indigo-200 text-indigo-800 bg-indigo-50 hover:bg-indigo-100 rounded-full px-3 py-1 disabled:opacity-50">{s.label}</button>
        ))}
      </div>
      <div ref={scroller} className="h-96 overflow-y-auto space-y-3 bg-gray-50 rounded-lg p-3">
        {!messages.length && <p className="text-sm text-gray-500">הסוכן כבר מכיר את תמונת המצב של השבוע בכל השכבות. שאלו כל דבר, למשל: "למה ההכנסה ירדה אתמול?" או "מה קונים מי שמדברים עם הצ'אטבוט?"</p>}
        {messages.map((m, i) => (
          <div key={i} className={m.role === "user" ? "flex justify-start" : "flex justify-end"}>
            <div className={`max-w-[85%] rounded-xl px-3 py-2 text-sm ${m.role === "user" ? "whitespace-pre-wrap " : ""}${m.role === "user" ? "bg-indigo-600 text-white" : "bg-white border border-gray-200 text-gray-900"}`}>
              {m.tools?.length > 0 && (
                <div className="flex flex-wrap gap-1 mb-1.5">{m.tools.map((t, j) => <span key={j} className="inline-flex items-center gap-1 text-[11px] bg-gray-100 text-gray-600 rounded px-1.5 py-0.5"><Wrench className="w-3 h-3" />{TOOL_LABEL[t] || t}</span>)}</div>
              )}
              {m.role === "assistant" && m.content ? <AgentText text={m.content} /> : (m.content || (busy && i === messages.length - 1 ? "חושב…" : ""))}
            </div>
          </div>
        ))}
      </div>
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (input.trim()) ask({ text: input.trim() }); }}>
        <input value={input} onChange={(e) => setInput(e.target.value)} disabled={busy} className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm" placeholder="שאלה על החנות…" aria-label="שאלה לסוכן" />
        <button type="submit" disabled={busy || !input.trim()} className="bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg px-3 disabled:opacity-50" aria-label="שליחה"><Send className="w-4 h-4" /></button>
      </form>
    </Layer>
  );
}

export default function StoreBrainPanel({ session, onboarding }) {
  const isAdmin = session?.user?.email?.toLowerCase() === "galpaz2210@gmail.com";
  const ownDb = onboarding?.credentials?.dbName || onboarding?.dbName || "";
  // The admin's chosen store survives the panel remounting (the dashboard
  // re-renders panels when the session refreshes).
  const remembered = () => (typeof window !== "undefined" && isAdmin && window.localStorage.getItem("storeBrainDb")) || "";
  const [dbName, setDbNameState] = useState(() => remembered() || ownDb);
  const [draftDb, setDraftDb] = useState(() => remembered() || ownDb);
  const setDbName = (value) => {
    setDbNameState(value);
    if (isAdmin && typeof window !== "undefined") window.localStorage.setItem("storeBrainDb", value);
  };
  useEffect(() => {
    if (!dbName && ownDb) { setDbNameState(ownDb); setDraftDb(ownDb); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownDb]);
  const [days, setDays] = useState(7);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  async function load() {
    setLoading(true); setError(null);
    try {
      const params = new URLSearchParams({ days: String(days) });
      if (isAdmin && dbName) params.set("dbName", dbName);
      const res = await fetch(`/api/store-brain/snapshot?${params}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "שגיאה");
      setData(json);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { if (dbName || !isAdmin) load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [dbName, days]);

  const L = data?.layers || {};
  const k = data?.kpis || {};
  const scopedDb = isAdmin ? dbName : undefined;
  const daily = useMemo(() => L.traffic?.daily || [], [L.traffic]);

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-gray-900 flex items-center gap-2"><Brain className="w-6 h-6 text-indigo-600" />מוח החנות</h2>
          <p className="text-sm text-gray-600">כל שכבות האתר במקום אחד: תנועה, חיפוש, צ'אטבוט, קטגוריות, עגלות והזמנות{data?.dbName ? ` · ${data.dbName}` : ""}</p>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <form onSubmit={(e) => { e.preventDefault(); setDbName(draftDb.trim()); }} className="flex gap-1">
              <input dir="ltr" value={draftDb} onChange={(e) => setDraftDb(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm w-32" placeholder="dbName" aria-label="חנות" />
              <button className="text-sm border border-gray-300 rounded-lg px-2">טעינה</button>
            </form>
          )}
          <div className="inline-flex rounded-lg border border-gray-300 overflow-hidden text-sm" role="group" aria-label="תקופה">
            {[7, 30, 90].map((d) => <button key={d} type="button" onClick={() => setDays(d)} className={`px-3 py-1.5 ${days === d ? "bg-indigo-600 text-white" : "bg-white text-gray-700"}`}>{d} ימים</button>)}
          </div>
          <button type="button" onClick={load} className="p-2 text-gray-600 hover:text-gray-900" aria-label="רענון"><RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} /></button>
        </div>
      </div>

      {error && <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-lg p-3 text-sm">{error}</div>}
      {loading && !data && <div className="text-sm text-gray-500">טוען את כל השכבות…</div>}
      {isAdmin && !dbName && !data && <div className="text-sm text-gray-600">בחרו חנות (dbName) כדי לטעון את כל השכבות שלה.</div>}

      {data && (<>
        <DataHealth health={data.data_health} />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Kpi label="הכנסה (הזמנות ששולמו)" value={money(k.revenue?.value)} change={k.revenue?.change_pct} hint={`מול ${days} הימים הקודמים`} />
          <Kpi label="הזמנות" value={num(k.paid_orders?.value)} change={k.paid_orders?.change_pct} hint={`הזמנה ממוצעת ${money(k.avg_order_value)}`} />
          <Kpi label="מבקרים ביום (ממוצע)" value={k.avg_daily_visitors_range && k.avg_daily_visitors_range.low !== k.avg_daily_visitors_range.high ? `\u2066${num(k.avg_daily_visitors_range.low)}–${num(k.avg_daily_visitors_range.high)}\u2069` : num(k.avg_daily_visitors)} hint="קונים שעשו פעולה באתר, אחרי איחוד מזהים" />
          <Kpi label="ערך שנשאר בעגלות" value={money(k.abandoned_value)} hint={`${num(k.cart_sessions?.value)} סשנים עם עגלה`} />
          <Kpi label="חיפושים" value={num(k.searches?.value)} change={k.searches?.change_pct} />
          <Kpi label="חיפושים בלי תוצאות" value={pct(k.zero_result_rate_pct?.value)} hint={`קודם ${pct(k.zero_result_rate_pct?.previous)}`} />
          <Kpi label="מחפשים שהזמינו" value={pct(k.searchers_who_ordered_pct?.value)} hint={`קודם ${pct(k.searchers_who_ordered_pct?.previous)}`} />
          <Kpi label="שיחות צ'אטבוט" value={k.concierge_conversations == null ? "אין צ'אטבוט" : num(k.concierge_conversations)} />
        </div>

        <div className="grid lg:grid-cols-2 gap-4">
          <Agent dbName={scopedDb} />
          <McpExport dbName={scopedDb} />
        </div>

        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
          <Layer icon={Users} title="תנועה" note={L.traffic?.pages?.tracked ? null : "צפיות בדפים (קטגוריה, מוצר, בית) ייכנסו כשהחנות תשלח את ביקון הפרופילים."}>
            <DailyBars rows={daily} valueKey="sessions" label="מבקרים ביום" />
            <div className="mt-3"><List rows={L.traffic?.order_sources} empty="מקור ההזמנות עוד לא נאסף" render={(r) => (<><span className="text-gray-700">{r.utm_source || (r.source === "unknown" ? "מקור לא ידוע" : r.source)}</span><span className="tabular-nums">{num(r.orders)} הזמנות · {money(r.revenue)}</span></>)} /></div>
          </Layer>

          <Layer icon={Receipt} title="הזמנות" note={L.orders?.orders_after_concierge != null ? `${num(L.orders.orders_after_search)} הזמנות של מי שחיפש באתר · ${num(L.orders.orders_after_concierge)} של מי שדיבר עם הצ'אטבוט (מתאם, לא בהכרח סיבה)` : null}>
            <DailyBars rows={L.orders?.daily} valueKey="revenue" format={money} label="הכנסה ביום" />
            <div className="mt-3"><List rows={L.orders?.top_products} render={(p) => (<><span className="truncate text-gray-700">{p.product_name || p.product_id}</span><span className="tabular-nums shrink-0">{money(p.revenue)}</span></>)} /></div>
          </Layer>

          <Layer icon={ShoppingCart} title="עגלות">
            <Stat label="הוספות לעגלה" value={num(L.cart?.add_to_cart_events)} />
            <Stat label="הגיעו לקופה" value={pct(L.cart?.reached_checkout_pct)} />
            <Stat label="הזמינו" value={pct(L.cart?.ordered_pct)} />
            <Stat label="עגלות נטושות" value={num(L.cart?.abandoned_carts)} />
            <div className="mt-2 text-xs font-medium text-gray-500">הכי ננטשים</div>
            <List rows={L.cart?.top_abandoned} render={(p) => (<><span className="truncate text-gray-700">{p.product_name || p.product_id}</span><span className="tabular-nums shrink-0">{num(p.abandoned_adds)}/{num(p.adds)}</span></>)} />
          </Layer>

          <Layer icon={Search} title="חיפוש">
            <Stat label="חיפושים / מחפשים" value={`${num(L.search?.searches)} / ${num(L.search?.searchers)}`} />
            <Stat label="לחצו / הוסיפו לעגלה / הזמינו" value={`${pct(L.search?.searchers_who_clicked_pct)} / ${pct(L.search?.searchers_who_added_to_cart_pct)} / ${pct(L.search?.searchers_who_ordered_pct)}`} />
            <Stat label="זמן תגובה ממוצע" value={`${num(L.search?.avg_response_ms)} ms`} />
            <div className="mt-2 text-xs font-medium text-gray-500">בלי תוצאות</div>
            <List rows={L.search?.top_zero_result_queries} empty="אין חיפושים בלי תוצאות" render={(r) => (<><span className="text-gray-700">{r.query}</span><span className="tabular-nums">{num(r.searches)}</span></>)} />
          </Layer>

          <Layer icon={MessageCircle} title="צ'אטבוט" note={L.concierge?.available ? L.concierge.attribution_note && "ההזמנות כאן הן של קונים שפתחו את הצ'אט, לא בהכרח בגללו." : null}>
            {L.concierge?.available ? (<>
              <Stat label="שיחות / קונים" value={`${num(L.concierge.conversations)} / ${num(L.concierge.shoppers)}`} />
              <Stat label="קונים שענו לצ'אט" value={pct(L.concierge.shoppers_who_replied_pct)} />
              <Stat label="הוסיפו לעגלה" value={pct(L.concierge.shoppers_who_added_to_cart_pct)} />
              <Stat label="הזמנות / הכנסה" value={`${num(L.concierge.orders_from_chat_shoppers)} / ${money(L.concierge.revenue_from_chat_shoppers)}`} />
              <Stat label="עלות מודל" value={`$${L.concierge.model_cost_usd}`} />
            </>) : <div className="text-sm text-gray-500">אין צ'אטבוט בחנות הזו</div>}
          </Layer>

          <Layer icon={Package} title="קטלוג">
            <Stat label="מוצרים" value={num(L.catalog?.products)} />
            <Stat label="במלאי" value={`${num(L.catalog?.in_stock)} (${pct(L.catalog?.in_stock_pct)})`} />
            <Stat label="במבצע" value={num(L.catalog?.on_sale)} />
            <Stat label="בלי embedding (לא נמצאים בחיפוש חכם)" value={num(L.catalog?.missing_embedding)} />
            <Stat label="בלי קטגוריה" value={num(L.catalog?.without_category)} />
          </Layer>
        </div>

        <Layer icon={LayoutGrid} title="קטגוריות" note={data.categories?.note && "מחושב מאירועי המוצרים לפי הקטגוריה הראשונה של כל מוצר בחנות."}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-right text-xs text-gray-500 border-b border-gray-200">
                <th className="py-2 font-medium">קטגוריה</th><th className="font-medium">קליקים</th><th className="font-medium">הוספות לעגלה</th><th className="font-medium">קליק לעגלה</th><th className="font-medium">יחידות שנמכרו</th><th className="font-medium">הכנסה</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-100 tabular-nums">
                {(data.categories?.categories || []).map((c) => (
                  <tr key={c.category}><td className="py-1.5 text-gray-800">{c.category}</td><td>{num(c.clicks)}</td><td>{num(c.adds_to_cart)}</td><td>{pct(c.click_to_cart_pct)}</td><td>{num(c.units_sold)}</td><td>{money(c.revenue)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Layer>
      </>)}
    </div>
  );
}
