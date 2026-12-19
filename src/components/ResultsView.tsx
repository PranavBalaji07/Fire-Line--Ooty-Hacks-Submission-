"use client";
import { useCallback, useEffect, useState } from "react";
import type { StoredSummary } from "@/lib/fireline/store";

const LABEL: Record<string, string> = {
  none: "No intervention",
  random: "Random static",
  greedy: "Nearest-fire greedy",
  front: "Nearest-front greedy",
  greedy_prio: "Greedy + local prio",
  front_prio: "Front + local prio",
  risk: "Risk-prioritised",
  mpc: "Optimised MPC",
  mpc_fb: "MPC + firebreak min-cut",
  mpc_noens: "MPC − ensemble",
  mpc_noreplan: "MPC plan-once (stale)",
  mpc_noreplan_live: "MPC plan-once (live)",
  cf: "Counterfactual (CRN)",
};
const SCN = ["default", "wind_shift", "reduced_fleet", "dry_extreme", "multi_ignition"];
const fmtP = (p: number | undefined) => (p === undefined ? "–" : p < 0.001 ? "<0.001" : p.toFixed(3));
const th = "px-2 py-1 text-left font-medium text-slate-400";
const td = "px-2 py-1 tabular-nums";

export default function ResultsView() {
  const [data, setData] = useState<StoredSummary[] | null>(null);
  const [meta, setMeta] = useState<{ source?: string; storage?: string; riskSource?: string }>({});
  const [nSeeds, setNSeeds] = useState(20);
  const [progress, setProgress] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/results");
    const j = await r.json();
    setData(j.summaries ?? []);
    setMeta({ source: j.source, storage: j.storage, riskSource: j.riskSource });
  }, []);
  useEffect(() => {
    let alive = true;
    fetch("/api/results")
      .then((r) => r.json())
      .then((j) => {
        if (!alive) return;
        setData(j.summaries ?? []);
        setMeta({ source: j.source, storage: j.storage, riskSource: j.riskSource });
      })
      .catch((e) => { if (alive) setErr(String(e)); });
    return () => { alive = false; };
  }, []);

  const runAll = async () => {
    setErr(null);
    try {
      const updated: StoredSummary[] = [];
      for (let i = 0; i < SCN.length; i++) {
        setProgress(`Evaluating ${SCN[i]} (${i + 1}/${SCN.length}) with ${nSeeds} seeds × all strategies…`);
        const r = await fetch("/api/evaluate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scenario: SCN[i], nSeeds }) });
        if (!r.ok) throw new Error(`evaluate failed ${r.status}`);
        const j = await r.json();
        if (j.summary) {
          updated.push({
            ...j.summary,
            batchId: i + 1,
            createdAt: new Date().toISOString(),
            durationMs: j.durationMs ?? 0,
            config: {},
            source: j.source,
            riskSource: j.riskSource,
            storage: j.persisted ? "postgres" : "file",
          });
        }
      }
      if (meta.storage === "postgres") await load();
      else setData(updated);
    } catch (e) { setErr(String(e)); } finally { setProgress(null); }
  };

  if (!data) return <div className="p-8 text-slate-400">{err ?? "Loading results…"}</div>;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-700 bg-slate-900 p-3 text-sm">
        <div className="flex flex-wrap items-end gap-3">
          <label className="block"><span className="block text-xs text-slate-400">seeds per scenario (5–100)</span>
            <input className="w-24 rounded border border-slate-600 bg-slate-800 px-2 py-1" type="number" min={5} max={100} value={nSeeds} onChange={(e) => setNSeeds(Number(e.target.value))} /></label>
          <button className="rounded bg-emerald-600 px-3 py-1.5 font-medium hover:bg-emerald-500 disabled:opacity-40" disabled={!!progress} onClick={runAll}>Re-run evaluation (all scenarios)</button>
          <span className="text-xs text-slate-400">Source: <b className="uppercase">{meta.source ?? "synthetic"}</b> · risk: <b>{meta.riskSource ?? "heuristic"}</b> · backend: <b>{meta.storage ?? "file"}</b></span>
          {progress && <span className="text-amber-300">{progress}</span>}
        </div>
        <p className="mt-2 text-xs text-slate-400">Every strategy runs on identical paired seeds (101…), weather and per-cell CRN dice. CIs: 95% percentile bootstrap of the mean. Tests: two-sided paired Wilcoxon signed-rank with <b>Holm-Bonferroni</b> adjusted p-values (<code>p_adj</code>). Works completely offline from <code>reports/summary.json</code> when PostgreSQL is not configured.</p>
        {err && <div className="mt-2 text-red-400">{err}</div>}
      </div>

      {data.length === 0 && <div className="rounded-xl border border-dashed border-slate-600 p-6 text-slate-400">No evaluation stored yet. Run <code>npm run evaluate -- 50</code> or press “Re-run evaluation”.</div>}

      {data.length > 0 && (
        <div className="rounded-xl border border-slate-700 bg-slate-900 p-3">
          <h3 className="mb-2 font-semibold">Headline: Optimised MPC vs stronger baseline (<code>front</code>) &amp; Counterfactual (<code>cf</code>)</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr>
                  <th className={th}>Scenario</th><th className={th}>n</th><th className={th}>Greedy ha</th><th className={th}>Front ha</th>
                  <th className={th}>MPC ha</th><th className={th}>CF ha</th><th className={th}>MPC Δ vs front</th><th className={th}>p_adj</th><th className={th}>win rate</th>
                </tr>
              </thead>
              <tbody>
                {data.map((s) => {
                  const g = s.strategies.find((x) => x.strategy === "greedy");
                  const fr = s.strategies.find((x) => x.strategy === "front");
                  const m = s.strategies.find((x) => x.strategy === "mpc");
                  const cf = s.strategies.find((x) => x.strategy === "cf");
                  const c = s.comparisons.find((x) => x.strategy === "mpc" && x.vs === (fr ? "front" : "greedy") && x.metric === "burnedHa");
                  if (!g || !m || !c) return null;
                  return (
                    <tr key={s.scenario} className="border-t border-slate-800">
                      <td className={td}>{s.scenario}</td><td className={td}>{s.nSeeds}</td>
                      <td className={td}>{g.metrics.burnedHa.mean.toFixed(0)}</td>
                      <td className={td}>{fr ? fr.metrics.burnedHa.mean.toFixed(0) : "–"}</td>
                      <td className={`${td} font-bold text-orange-300`}>{m.metrics.burnedHa.mean.toFixed(0)}</td>
                      <td className={`${td} text-sky-300`}>{cf ? cf.metrics.burnedHa.mean.toFixed(0) : "–"}</td>
                      <td className={td}>{c.meanDiff.toFixed(0)} ha ({c.pctImprovement.toFixed(0)}%)</td>
                      <td className={td}>{fmtP(c.pAdj ?? c.p)}</td>
                      <td className={td}>{(100 * c.winRate).toFixed(0)}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {data.map((s) => {
        const maxHa = Math.max(...s.strategies.map((x) => x.metrics.burnedHa.ci[1]), 1);
        return (
          <div key={s.scenario} className="rounded-xl border border-slate-700 bg-slate-900 p-3">
            <h3 className="mb-2 font-semibold">{s.scenario} <span className="text-xs font-normal text-slate-400">· {s.nSeeds} seeds · {new Date(s.createdAt).toLocaleString()}</span></h3>
            <div className="grid gap-4 xl:grid-cols-2">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead><tr><th className={th}>Strategy</th><th className={th}>Burned ha [95% CI]</th><th className={th}>Contain.</th><th className={th}>Contained</th><th className={th}>Travel km</th><th className={th}>Value lost</th><th className={th}>Treated</th></tr></thead>
                  <tbody>
                    {s.strategies.map((x) => (
                      <tr key={x.strategy} className={`border-t border-slate-800 ${x.strategy === "mpc" ? "bg-orange-950/40" : x.strategy === "cf" ? "bg-sky-950/30" : ""}`}>
                        <td className={td}>{LABEL[x.strategy] ?? x.strategy}</td>
                        <td className={td}>{x.metrics.burnedHa.mean.toFixed(0)} [{x.metrics.burnedHa.ci[0].toFixed(0)}, {x.metrics.burnedHa.ci[1].toFixed(0)}]</td>
                        <td className={td}>{x.metrics.containmentStep.mean.toFixed(0)}</td><td className={td}>{(100 * x.containedRate).toFixed(0)}%</td>
                        <td className={td}>{x.metrics.travelKm.mean.toFixed(1)}</td><td className={td}>{x.metrics.valueLost.mean.toFixed(0)}</td><td className={td}>{x.metrics.cellsTreated.mean.toFixed(0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <svg viewBox={`0 0 460 ${s.strategies.length * 22 + 18}`} className="w-full">
                {s.strategies.map((x, i) => {
                  const sc = (v: number) => 145 + (v / maxHa) * 295, y = 8 + i * 22;
                  const fill = x.strategy === "mpc" ? "#f97316" : x.strategy === "cf" ? "#38bdf8" : x.strategy.startsWith("mpc") ? "#fb923c88" : "#64748b";
                  return (
                    <g key={x.strategy}>
                      <text x={0} y={y + 11} fontSize={10} fill="#cbd5e1">{LABEL[x.strategy] ?? x.strategy}</text>
                      <rect x={145} y={y} width={Math.max(1, sc(x.metrics.burnedHa.mean) - 145)} height={14} fill={fill} />
                      <line x1={sc(x.metrics.burnedHa.ci[0])} x2={sc(x.metrics.burnedHa.ci[1])} y1={y + 7} y2={y + 7} stroke="#fff" />
                      <line x1={sc(x.metrics.burnedHa.ci[0])} x2={sc(x.metrics.burnedHa.ci[0])} y1={y + 3} y2={y + 11} stroke="#fff" />
                      <line x1={sc(x.metrics.burnedHa.ci[1])} x2={sc(x.metrics.burnedHa.ci[1])} y1={y + 3} y2={y + 11} stroke="#fff" />
                    </g>
                  );
                })}
                <text x={145} y={s.strategies.length * 22 + 14} fontSize={9} fill="#94a3b8">mean burned hectares with 95% bootstrap CI (lower is better)</text>
              </svg>
            </div>
            <details className="mt-2">
              <summary className="cursor-pointer text-xs text-slate-300">Paired tests on burned area (raw p &amp; Holm-Bonferroni p_adj)</summary>
              <table className="mt-1 w-full text-xs">
                <thead><tr><th className={th}>Method</th><th className={th}>vs</th><th className={th}>mean diff ha [95% CI]</th><th className={th}>improvement</th><th className={th}>win rate</th><th className={th}>p</th><th className={th}>p_adj</th></tr></thead>
                <tbody>
                  {s.comparisons.filter((c) => c.metric === "burnedHa").map((c, i) => (
                    <tr key={i} className="border-t border-slate-800">
                      <td className={td}>{LABEL[c.strategy] ?? c.strategy}</td>
                      <td className={td}>{LABEL[c.vs] ?? c.vs}</td>
                      <td className={td}>{c.meanDiff.toFixed(0)} [{c.ci[0].toFixed(0)}, {c.ci[1].toFixed(0)}]</td>
                      <td className={td}>{c.pctImprovement.toFixed(0)}%</td>
                      <td className={td}>{(100 * c.winRate).toFixed(0)}%</td>
                      <td className={td}>{fmtP(c.p)}</td>
                      <td className={td}>{fmtP(c.pAdj)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </div>
        );
      })}
    </div>
  );
}
