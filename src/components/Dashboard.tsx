"use client";
import { useState } from "react";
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
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-gradient-to-r from-slate-900 to-orange-950/40 px-6 py-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="text-2xl font-bold tracking-tight"><span className="text-orange-400">🔥 FIRELINE</span> · wildfire simulation &amp; containment intelligence</h1>
            <p className="text-xs text-slate-400">64×64 grid · 100 m cells · 10-min steps · stochastic CA · ensemble forecasting · MPC dispatch · runs fully offline on a synthetic landscape</p>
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
