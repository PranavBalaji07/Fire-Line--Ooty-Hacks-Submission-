"use client";
import { useCallback, useEffect, useState } from "react";
import type { StoredSummary } from "@/lib/fireline/store";

const LABEL: Record<string, string> = {
  none: "No intervention", random: "Random static", greedy: "Nearest-fire greedy", risk: "Risk-prioritised",
  mpc: "Optimised MPC", mpc_fb: "MPC + firebreak min-cut", mpc_noens: "MPC − ensemble", mpc_noreplan: "MPC − replanning",
};
const SCN = ["default", "wind_shift", "reduced_fleet", "dry_extreme", "multi_ignition"];
const fmtP = (p: number) => (p < 0.001 ? "<0.001" : p.toFixed(3));
const th = "px-2 py-1 text-left font-medium text-slate-400";
const td = "px-2 py-1 tabular-nums";

export default function ResultsView() {
  const [data, setData] = useState<StoredSummary[] | null>(null);
  const [nSeeds, setNSeeds] = useState(20);
  const [progress, setProgress] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/results");
    setData((await r.json()).summaries);
  }, []);
  useEffect(() => { load().catch((e) => setErr(String(e))); }, [load]);

  const runAll = async () => {
    setErr(null);
    try {
      for (let i = 0; i < SCN.length; i++) {
        setProgress(`Evaluating ${SCN[i]} (${i + 1}/${SCN.length}) with ${nSeeds} seeds × 8 strategies…`);
        const r = await fetch("/api/evaluate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scenario: SCN[i], nSeeds }) });
        if (!r.ok) throw new Error(`evaluate failed ${r.status}`);
      }
      await load();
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
          {progress && <span className="text-amber-300">{progress}</span>}
        </div>
        <p className="mt-2 text-xs text-slate-400">Every strategy is run on the same seeds (101…), i.e. identical ignition points, weather and per-cell random numbers. Tuning of defaults used seeds 1–10 only. CIs: 95 % percentile bootstrap of the mean. p: two-sided paired Wilcoxon signed-rank, uncorrected for multiple comparisons. Results stored in PostgreSQL; the offline CLI (<code>npx tsx scripts/evaluate.ts 50</code>) also writes reports/RESULTS.md.</p>
        {err && <div className="mt-2 text-red-400">{err}</div>}
      </div>

      {data.length === 0 && <div className="rounded-xl border border-dashed border-slate-600 p-6 text-slate-400">No evaluation stored yet. Press “Re-run evaluation”.</div>}

      {data.length > 0 && (
        <div className="rounded-xl border border-slate-700 bg-slate-900 p-3">
          <h3 className="mb-2 font-semibold">Headline: Optimised MPC vs baselines (burned area, paired)</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr><th className={th}>Scenario</th><th className={th}>n</th><th className={th}>Greedy ha</th><th className={th}>MPC ha</th><th className={th}>Δ vs greedy [95% CI]</th><th className={th}>improvement</th><th className={th}>p</th><th className={th}>win rate</th><th className={th}>vs no-intervention</th></tr></thead>
              <tbody>
                {data.map((s) => {
                  const g = s.strategies.find((x) => x.strategy === "greedy"), m = s.strategies.find((x) => x.strategy === "mpc");
                  const c = s.comparisons.find((x) => x.strategy === "mpc" && x.vs === "greedy" && x.metric === "burnedHa");
                  const n = s.comparisons.find((x) => x.strategy === "mpc" && x.vs === "none" && x.metric === "burnedHa");
                  if (!g || !m || !c) return null;
                  return (
                    <tr key={s.scenario} className="border-t border-slate-800">
                      <td className={td}>{s.scenario}</td><td className={td}>{s.nSeeds}</td>
                      <td className={td}>{g.metrics.burnedHa.mean.toFixed(0)}</td><td className={`${td} font-bold text-orange-300`}>{m.metrics.burnedHa.mean.toFixed(0)}</td>
                      <td className={td}>{c.meanDiff.toFixed(0)} [{c.ci[0].toFixed(0)}, {c.ci[1].toFixed(0)}]</td>
                      <td className={td}>{c.pctImprovement.toFixed(0)} %</td><td className={td}>{fmtP(c.p)}</td><td className={td}>{(100 * c.winRate).toFixed(0)} %</td>
                      <td className={td}>{n ? `${n.pctImprovement.toFixed(0)} %` : "–"}</td>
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
            <h3 className="mb-2 font-semibold">{s.scenario} <span className="text-xs font-normal text-slate-400">· {s.nSeeds} seeds · computed in {(s.durationMs / 1000).toFixed(0)} s · {new Date(s.createdAt).toLocaleString()}</span></h3>
            <div className="grid gap-4 xl:grid-cols-2">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead><tr><th className={th}>Strategy</th><th className={th}>Burned ha [95% CI]</th><th className={th}>Contain. step</th><th className={th}>Contained</th><th className={th}>Travel km</th><th className={th}>Value lost</th><th className={th}>Cells treated</th></tr></thead>
                  <tbody>
                    {s.strategies.map((x) => (
                      <tr key={x.strategy} className={`border-t border-slate-800 ${x.strategy === "mpc" ? "bg-orange-950/40" : ""}`}>
                        <td className={td}>{LABEL[x.strategy]}</td>
                        <td className={td}>{x.metrics.burnedHa.mean.toFixed(0)} [{x.metrics.burnedHa.ci[0].toFixed(0)}, {x.metrics.burnedHa.ci[1].toFixed(0)}]</td>
                        <td className={td}>{x.metrics.containmentStep.mean.toFixed(0)}</td><td className={td}>{(100 * x.containedRate).toFixed(0)} %</td>
                        <td className={td}>{x.metrics.travelKm.mean.toFixed(1)}</td><td className={td}>{x.metrics.valueLost.mean.toFixed(0)}</td><td className={td}>{x.metrics.cellsTreated.mean.toFixed(0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <svg viewBox={`0 0 460 ${s.strategies.length * 22 + 18}`} className="w-full">
                {s.strategies.map((x, i) => {
                  const sc = (v: number) => 130 + (v / maxHa) * 310, y = 8 + i * 22;
                  return (
                    <g key={x.strategy}>
                      <text x={0} y={y + 11} fontSize={10} fill="#cbd5e1">{LABEL[x.strategy]}</text>
                      <rect x={130} y={y} width={sc(x.metrics.burnedHa.mean) - 130} height={14} fill={x.strategy === "mpc" ? "#f97316" : x.strategy.startsWith("mpc") ? "#fb923c88" : "#64748b"} />
                      <line x1={sc(x.metrics.burnedHa.ci[0])} x2={sc(x.metrics.burnedHa.ci[1])} y1={y + 7} y2={y + 7} stroke="#fff" />
                      <line x1={sc(x.metrics.burnedHa.ci[0])} x2={sc(x.metrics.burnedHa.ci[0])} y1={y + 3} y2={y + 11} stroke="#fff" />
                      <line x1={sc(x.metrics.burnedHa.ci[1])} x2={sc(x.metrics.burnedHa.ci[1])} y1={y + 3} y2={y + 11} stroke="#fff" />
                    </g>
                  );
                })}
                <text x={130} y={s.strategies.length * 22 + 14} fontSize={9} fill="#94a3b8">mean burned hectares with 95 % bootstrap CI (lower is better)</text>
              </svg>
            </div>
            <details className="mt-2">
              <summary className="cursor-pointer text-xs text-slate-300">Paired tests on burned area, incl. ablations (vs MPC)</summary>
              <table className="mt-1 w-full text-xs">
                <thead><tr><th className={th}>Method</th><th className={th}>vs</th><th className={th}>mean diff ha [95% CI]</th><th className={th}>improvement</th><th className={th}>win rate</th><th className={th}>p</th></tr></thead>
                <tbody>
                  {s.comparisons.filter((c) => c.metric === "burnedHa").map((c, i) => (
                    <tr key={i} className="border-t border-slate-800"><td className={td}>{LABEL[c.strategy]}</td><td className={td}>{LABEL[c.vs]}</td>
                      <td className={td}>{c.meanDiff.toFixed(0)} [{c.ci[0].toFixed(0)}, {c.ci[1].toFixed(0)}]</td><td className={td}>{c.pctImprovement.toFixed(0)} %</td><td className={td}>{(100 * c.winRate).toFixed(0)} %</td><td className={td}>{fmtP(c.p)}</td></tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 text-[11px] text-slate-500">Positive diff = method burned fewer hectares than the reference. Ablation rows (“vs Optimised MPC”) with negative diffs mean removing the component made things worse.</p>
            </details>
          </div>
        );
      })}
    </div>
  );
}
