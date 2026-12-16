'use client'
// The client dashboard now lives inside the store brain (/dashboard/brain): same
// panels, same permissions. Old links (?panel=…, ?store=…, ?journey=…) keep working.
import { useEffect } from "react";

const VIEW = { analytics: "analytics", journeys: "impact", suggestions: "m-suggestions", campaigns: "m-promos", plans: "m-promos", "search-demo": "m-demo", results: "m-results", products: "m-products", agent: "m-chatbot", profiles: "customers" };

export default function ClientDashboardRedirect() {
  useEffect(() => {
    const from = new URLSearchParams(window.location.search);
    const to = new URLSearchParams();
    const view = VIEW[from.get("panel")];
    if (view) to.set("view", view);
    if (from.get("store")) to.set("store", from.get("store"));
    window.location.replace(`/dashboard/brain${to.toString() ? `?${to}` : ""}`);
  }, []);
  return <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-400 text-sm" dir="rtl">עוברים לממשק החדש…</div>;
}
