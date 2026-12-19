"use client";
import { useEffect, useState } from "react";
import MethodView from "./MethodView";
import ResultsView from "./ResultsView";
import SimView from "./SimView";

const TABS = [
  ["sim", "Simulation & coordination"],
  ["results", "Results & statistics"],
  ["method", "Data, method & limits"],
] as const;

export default function Dashboard() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("sim");
  const [meta, setMeta] = useState<{ source: "real" | "synthetic"; riskSource: "model" | "heuristic"; db: string }>({
    source: "synthetic",
    riskSource: "heuristic",
    db: "offline-file-mode",
  });

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then((d) => {
        if (d?.source) setMeta({ source: d.source, riskSource: d.riskSource ?? "heuristic", db: d.db ?? "offline-file-mode" });
      })
      .catch(() => {});
  }, []);

  const isReal = meta.source === "real";
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-gradient-to-r from-slate-900 to-orange-950/40 px-6 py-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight"><span className="text-orange-400">🔥 FIRELINE</span> · wildfire simulation &amp; containment intelligence</h1>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold tracking-wide uppercase ${
                  isReal
                    ? "border-emerald-500/60 bg-emerald-950/80 text-emerald-300"
                    : "border-amber-500/60 bg-amber-950/80 text-amber-300"
                }`}
              >
                {isReal ? "REAL DATA" : "SYNTHETIC DATA"}
              </span>
              <span className="rounded-full border border-slate-600 bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                risk: {meta.riskSource === "model" ? "ML model" : "heuristic"}
              </span>
            </div>
            <p className="text-xs text-slate-400">64×64 grid · 100 m cells · 10-min steps · stochastic CA · ensemble forecasting · MPC &amp; counterfactual dispatch · offline ({meta.db})</p>
          </div>
          <nav className="flex gap-1">
            {TABS.map(([k, l]) => (
              <button key={k} onClick={() => setTab(k)} className={`rounded-t px-3 py-1.5 text-sm ${tab === k ? "bg-orange-600 font-semibold" : "bg-slate-800 text-slate-300 hover:bg-slate-700"}`}>{l}</button>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-[1700px] p-4">
        <div className={tab === "sim" ? "" : "hidden"}><SimView /></div>
        {tab === "results" && <ResultsView />}
        {tab === "method" && <MethodView />}
      </main>
    </div>
  );
}
