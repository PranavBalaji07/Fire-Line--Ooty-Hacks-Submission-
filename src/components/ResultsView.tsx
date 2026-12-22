"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { StoredSummary } from "@/lib/fireline/store";
import { crossHighlightBus } from "./fx/hoverBus";
import { BarChart, exportCsv, ForestPlot, Heatmap, type ForestRow } from "./charts";
import type { ResultsApiResponse } from "./types";
import {
  Badge,
  Card,
  EmptyState,
  fmtP,
  IconChart,
  IconCheck,
  SegmentedControl,
  Skeleton,
  STRATEGY_COLORS,
  STRATEGY_LABELS,
  SyntheticMark,
  Tooltip,
} from "./ui";

const SCN = ["default", "wind_shift", "reduced_fleet", "dry_extreme", "multi_ignition"] as const;
const ABLATION_IDS = ["mpc", "mpc_noens", "mpc_noreplan_live", "mpc_noreplan", "mpc_fb", "cf"] as const;
const BASELINES = ["front", "greedy", "front_prio"] as const;

interface AblationReport {
  ensemble?: {
    source: string;
    results: Array<{
      scenario: string;
      mode: string;
      mpcMean: number;
      noensMean: number;
      meanDiff: number;
      ci: [number, number];
      winRate: number;
      p: number;
    }>;
  };
  firebreak?: Array<{
    scenario: string;
    noProt: number;
    cutTooBig: number;
    activated: number;
    maxBurnProbAtSettlement: number;
    totalChecks: number;
  }>;
  defaultMpcFbNonzero?: number;
  nSeeds?: number;
}

function HolmBadge({ p }: { p: number | undefined }) {
  if (p === undefined || Number.isNaN(p)) return <Badge tone="neutral">p adj –</Badge>;
  const sig = p <= 0.05;
  return (
    <Tooltip content="Holm-Bonferroni step-down adjusts raw p-values across multiple comparisons to control the family-wise false-positive rate (α = 0.05).">
      <Badge
        tone={sig ? "good" : "neutral"}
        className={`tnum cursor-help ${sig ? "" : "opacity-65"}`}
      >
        p adj {fmtP(p)} {sig ? <IconCheck size={10} /> : null}
      </Badge>
    </Tooltip>
  );
}

export default function ResultsView() {
  const [resp, setResp] = useState<ResultsApiResponse | null>(null);
  const [ablations, setAblations] = useState<AblationReport | null>(null);
  const [nSeeds, setNSeeds] = useState(20);
  const [progress, setProgress] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [baseline, setBaseline] = useState<(typeof BASELINES)[number]>("front");
  const [forestMode, setForestMode] = useState<"scenarios" | "methods">("methods");
  const [activeScn, setActiveScn] = useState<string>("default");
  const [heatMethod, setHeatMethod] = useState<"mpc" | "front" | "greedy" | "cf">("mpc");
  const [linkedId, setLinkedId] = useState<string | null>(null);

  useEffect(() => {
    return crossHighlightBus.subscribe(() => setLinkedId(crossHighlightBus.getState().linkedId));
  }, []);

  const load = useCallback(async () => {
    const r = await fetch("/api/results");
    if (!r.ok) throw new Error(`results failed: ${r.status}`);
    const j = (await r.json()) as ResultsApiResponse;
    setResp(j);
  }, []);

  useEffect(() => {
    let alive = true;
    fetch("/api/results")
      .then((r) => r.json())
      .then((j: ResultsApiResponse) => {
        if (alive) setResp(j);
      })
      .catch((e) => {
        if (alive) setErr(String(e));
      });
    fetch("/api/reports/ablations.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: AblationReport | null) => {
        if (alive) setAblations(j);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const runAll = async () => {
    setErr(null);
    try {
      const updated: StoredSummary[] = [];
      for (let i = 0; i < SCN.length; i++) {
        setProgress(`Evaluating ${SCN[i]} (${i + 1}/${SCN.length}) · ${nSeeds} seeds × all strategies…`);
        const r = await fetch("/api/evaluate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ scenario: SCN[i], nSeeds }),
        });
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
      if (resp?.storage === "postgres") await load();
      else setResp((prev) => ({ ...(prev ?? { summaries: [] }), summaries: updated }));
    } catch (e) {
      setErr(String(e));
    } finally {
      setProgress(null);
    }
  };

  const data = resp?.summaries ?? null;
  const source = resp?.source ?? "synthetic";
  const selectedSummary = useMemo(
    () => data?.find((s) => s.scenario === activeScn) ?? data?.[0] ?? null,
    [data, activeScn],
  );

  // Forest plot rows: either all methods vs baseline on activeScn, or MPC vs baseline across scenarios
  const forestRows = useMemo<ForestRow[]>(() => {
    if (!data?.length) return [];
    if (forestMode === "scenarios") {
      return data
        .map((s) => {
          const c = s.comparisons.find(
            (x) => x.strategy === "mpc" && x.vs === baseline && x.metric === "burnedHa",
          );
          if (!c) return null;
          return {
            id: s.scenario,
            label: `${s.scenario} (n=${s.nSeeds})`,
            meanDiff: c.meanDiff,
            ci: c.ci,
            pAdj: c.pAdj ?? c.p,
            winRate: c.winRate,
          } as ForestRow;
        })
        .filter((x): x is ForestRow => x !== null);
    }
    if (!selectedSummary) return [];
    return selectedSummary.comparisons
      .filter((x) => x.vs === baseline && x.metric === "burnedHa")
      .map((c) => ({
        id: c.strategy,
        label: STRATEGY_LABELS[c.strategy] ?? c.strategy,
        meanDiff: c.meanDiff,
        ci: c.ci,
        pAdj: c.pAdj ?? c.p,
        winRate: c.winRate,
      }))
      .sort((a, b) => b.meanDiff - a.meanDiff);
  }, [data, forestMode, selectedSummary, baseline]);

  // Copy headline summary as Markdown
  const copyMarkdown = async () => {
    if (!data?.length) return;
    const lines = [
      `> DATA SOURCE: ${source.toUpperCase()} (risk: ${resp?.riskSource ?? "heuristic"})`,
      "",
      `| Scenario | n | ${STRATEGY_LABELS[baseline] ?? baseline} ha | MPC ha | CF ha | MPC Δ vs ${baseline} | p_adj | Win rate |`,
      "|---|---:|---:|---:|---:|---:|---:|---:|",
    ];
    for (const s of data) {
      const b = s.strategies.find((x) => x.strategy === baseline);
      const m = s.strategies.find((x) => x.strategy === "mpc");
      const cf = s.strategies.find((x) => x.strategy === "cf");
      const c = s.comparisons.find((x) => x.strategy === "mpc" && x.vs === baseline && x.metric === "burnedHa");
      if (!b || !m || !c) continue;
      lines.push(
        `| ${s.scenario} | ${s.nSeeds} | ${b.metrics.burnedHa.mean.toFixed(0)} | ${m.metrics.burnedHa.mean.toFixed(0)} | ${cf ? cf.metrics.burnedHa.mean.toFixed(0) : "–"} | ${c.meanDiff.toFixed(0)} ha (${c.pctImprovement.toFixed(0)}%) | ${fmtP(c.pAdj ?? c.p)} | ${(100 * c.winRate).toFixed(0)}% |`,
      );
    }
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setErr("Clipboard permission unavailable in this browser context.");
    }
  };

  const exportHeadlineCsv = () => {
    if (!data?.length) return;
    const rows = data
      .map((s) => {
        const b = s.strategies.find((x) => x.strategy === baseline);
        const m = s.strategies.find((x) => x.strategy === "mpc");
        const cf = s.strategies.find((x) => x.strategy === "cf");
        const c = s.comparisons.find((x) => x.strategy === "mpc" && x.vs === baseline && x.metric === "burnedHa");
        if (!b || !m || !c) return null;
        return [
          s.scenario,
          s.nSeeds,
          Number(b.metrics.burnedHa.mean.toFixed(1)),
          Number(m.metrics.burnedHa.mean.toFixed(1)),
          cf ? Number(cf.metrics.burnedHa.mean.toFixed(1)) : "",
          Number(c.meanDiff.toFixed(1)),
          Number(c.pctImprovement.toFixed(1)),
          Number((c.pAdj ?? c.p).toFixed(5)),
          Number((c.winRate * 100).toFixed(1)),
        ];
      })
      .filter((r): r is Array<string | number> => r !== null);
    exportCsv(
      `headline-mpc-vs-${baseline}`,
      ["scenario", "n", `${baseline}_ha`, "mpc_ha", "cf_ha", "mean_diff_ha", "pct_improvement", "p_adj", "win_rate_pct"],
      rows,
      source,
    );
  };

  // Multi-terrain heatmap matrix
  const heatmapData = useMemo(() => {
    const mt = resp?.multiTerrain;
    const seeds = resp?.terrainSeeds ?? [7, 11, 21, 42, 99];
    if (!mt) return null;
    const scns = Object.keys(mt);
    const values = scns.map((sc) =>
      mt[sc].perTerrain.map((pt) => {
        if (heatMethod === "mpc") return pt.mpcHa;
        if (heatMethod === "front") return pt.frontHa;
        if (heatMethod === "greedy") return pt.greedyHa;
        return pt.cfHa;
      }),
    );
    const notes = scns.map(
      (sc) => `MPC vs front: ${mt[sc].pooledMpcVsFrontPct.toFixed(0)}% (p=${fmtP(mt[sc].pooledMpcVsFrontPAdj)})`,
    );
    return {
      rowLabels: scns,
      colLabels: seeds.map((sd) => `T${sd}`),
      values,
      notes,
    };
  }, [resp, heatMethod]);

  if (!resp) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-72 w-full" />
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }

  return (
    <div className="ea-enter space-y-5">
      {/* Control header */}
      <Card className="space-y-3">
        {resp.provenance && (
          <div className="flex flex-wrap items-center gap-2 rounded-[7px] border border-white/10 bg-[#0d111a]/80 px-3 py-2 text-[11px] text-slate-300">
            <Badge tone={resp.provenance.worldSource === "real" ? "real" : resp.provenance.worldSource === "benchmark" ? "benchmark" : "synthetic"}>
              {resp.provenance.dataLabel}
            </Badge>
            <span className="font-mono text-slate-400">world: {resp.provenance.worldOrigin}</span>
            <span className="font-mono text-slate-400">risk: {resp.provenance.riskSource}</span>
            <span className="font-mono text-slate-400">weather: {resp.provenance.weatherSource}</span>
            <span className="font-mono text-slate-400">commit: {resp.provenance.gitCommit}</span>
            {resp.provenance.inputHashes.length > 0 && (
              <span className="font-mono text-slate-400">
                inputs: {resp.provenance.inputHashes.slice(0, 2).map((h) => `${h.name}:${h.sha256.slice(0, 8)}`).join(", ")}
              </span>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="no-print flex flex-wrap items-end gap-3">
            <label className="block">
              <span className="mb-1 block text-[12px] text-slate-400">Seeds / scenario (5–100)</span>
              <input
                className="tnum w-24 rounded-[7px] border border-slate-600 bg-slate-900 px-2.5 py-1.5 text-[13px]"
                type="number"
                min={5}
                max={100}
                value={nSeeds}
                onChange={(e) => setNSeeds(Number(e.target.value))}
              />
            </label>
            <button
              type="button"
              className="rounded-[7px] bg-teal-500 px-3.5 py-1.5 text-[13px] font-semibold text-slate-950 transition hover:bg-teal-400 disabled:opacity-40"
              disabled={Boolean(progress)}
              onClick={runAll}
            >
              Re-run evaluation (all scenarios)
            </button>
            <label className="block">
              <span className="mb-1 block text-[12px] text-slate-400">Reference baseline</span>
              <select
                aria-label="Reference baseline strategy"
                value={baseline}
                onChange={(e) => setBaseline(e.target.value as (typeof BASELINES)[number])}
                className="rounded-[7px] border border-slate-600 bg-slate-900 px-2.5 py-1.5 text-[13px]"
              >
                {BASELINES.map((b) => (
                  <option key={b} value={b}>
                    {STRATEGY_LABELS[b] ?? b}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="no-print flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={exportHeadlineCsv}
              className="rounded-[7px] border border-slate-600 bg-slate-800 px-2.5 py-1.5 text-[12px] font-medium text-slate-200 hover:bg-slate-700"
            >
              Export headline CSV
            </button>
            <button
              type="button"
              onClick={copyMarkdown}
              className="rounded-[7px] border border-slate-600 bg-slate-800 px-2.5 py-1.5 text-[12px] font-medium text-slate-200 hover:bg-slate-700"
            >
              {copied ? <span className="inline-flex items-center gap-1">Copied <IconCheck size={12} /></span> : "Copy as Markdown"}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="rounded-[7px] border border-slate-600 bg-slate-800 px-2.5 py-1.5 text-[12px] font-medium text-slate-200 hover:bg-slate-700"
            >
              Print / PDF
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-400">
          <span>
            Source: <b className="uppercase text-slate-200">{source}</b> · risk:{" "}
            <b className="text-slate-200">{resp.riskSource ?? "heuristic"}</b> · backend:{" "}
            <b className="text-slate-200">{resp.storage ?? "file"}</b>
            {resp.runtimeSec !== undefined && (
              <> · eval runtime <b className="tnum text-slate-200">{resp.runtimeSec}s</b></>
            )}
          </span>
          <SyntheticMark source={source} />
        </div>
        <p className="text-[12px] text-slate-400">
          Every strategy runs on identical paired seeds ({resp.seedStart ?? 101}…), weather, and per-cell CRN dice. CIs: 95% percentile bootstrap of the mean (2000 resamples). Tests: two-sided paired Wilcoxon signed-rank with <b>Holm-Bonferroni</b> adjustment.
        </p>
        {progress && <div className="text-[13px] font-medium text-amber-300">{progress}</div>}
        {err && <div className="rounded border border-pink-500/50 bg-pink-950/50 p-2 text-[12px] text-pink-200">{err}</div>}
      </Card>

      {!data?.length && (
        <EmptyState
          icon={<IconChart size={22} />}
          title="No evaluation stored yet"
          description="Run npm run evaluate -- 50 or press Re-run evaluation above to generate paired statistics."
        />
      )}

      {data && data.length > 0 && (
        <>
          {/* Headline summary strip with Holm-adjusted badges */}
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[16px] font-semibold text-slate-100">
                Headline: Optimised MPC vs {STRATEGY_LABELS[baseline] ?? baseline}
              </h3>
              <SyntheticMark source={source} variant="pill" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12px]">
                <thead className="border-b border-slate-700 text-slate-400">
                  <tr>
                    <th className="py-1.5 pr-3">Scenario</th>
                    <th className="px-2 py-1.5 text-right">n</th>
                    <th className="px-2 py-1.5 text-right">{baseline} ha</th>
                    <th className="px-2 py-1.5 text-right">MPC ha</th>
                    <th className="px-2 py-1.5 text-right">CF ha</th>
                    <th className="px-2 py-1.5 text-right">MPC Δ vs {baseline}</th>
                    <th className="px-2 py-1.5 text-right">Win rate</th>
                    <th className="py-1.5 pl-2">Significance</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((s) => {
                    const b = s.strategies.find((x) => x.strategy === baseline);
                    const m = s.strategies.find((x) => x.strategy === "mpc");
                    const cf = s.strategies.find((x) => x.strategy === "cf");
                    const c = s.comparisons.find(
                      (x) => x.strategy === "mpc" && x.vs === baseline && x.metric === "burnedHa",
                    );
                    if (!b || !m || !c) return null;
                    return (
                      <tr
                        key={s.scenario}
                        data-linked={linkedId === s.scenario ? "true" : undefined}
                        onMouseEnter={() => crossHighlightBus.setLinkedId(s.scenario)}
                        onMouseLeave={() => crossHighlightBus.setLinkedId(null)}
                        onClick={() => setActiveScn(s.scenario)}
                        className={`ea-row tnum cursor-pointer border-b border-slate-800/80 transition hover:bg-slate-800/50 ${
                          s.scenario === selectedSummary?.scenario ? "bg-slate-800/40" : ""
                        }`}
                      >
                        <td className="py-2 pr-3 font-semibold text-slate-100">{s.scenario}</td>
                        <td className="px-2 py-2 text-right">{s.nSeeds}</td>
                        <td className="px-2 py-2 text-right text-sky-300">{b.metrics.burnedHa.mean.toFixed(0)}</td>
                        <td className="px-2 py-2 text-right font-bold text-orange-300">{m.metrics.burnedHa.mean.toFixed(0)}</td>
                        <td className="px-2 py-2 text-right text-violet-300">{cf ? cf.metrics.burnedHa.mean.toFixed(0) : "–"}</td>
                        <td className="px-2 py-2 text-right font-medium text-teal-300">
                          {c.meanDiff >= 0 ? "+" : ""}
                          {c.meanDiff.toFixed(0)} ha ({c.pctImprovement.toFixed(0)}%)
                        </td>
                        <td className="px-2 py-2 text-right">{(100 * c.winRate).toFixed(0)}%</td>
                        <td className="py-2 pl-2">
                          <HolmBadge p={c.pAdj ?? c.p} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Forest plot */}
          <ForestPlot
            title={
              forestMode === "scenarios"
                ? `Forest plot: Optimised MPC vs ${STRATEGY_LABELS[baseline] ?? baseline} across scenarios`
                : `Forest plot: All methods vs ${STRATEGY_LABELS[baseline] ?? baseline} (${selectedSummary?.scenario})`
            }
            subtitle="Mean burned-area difference (baseline − method) with 95% bootstrap CI · Holm-Bonferroni p_adj shown at right"
            source={source}
            rows={forestRows}
            controls={
              <div className="flex flex-wrap items-center gap-2">
                <SegmentedControl
                  ariaLabel="Forest plot view"
                  size="xs"
                  value={forestMode}
                  onChange={setForestMode}
                  options={[
                    { value: "methods", label: "By method" },
                    { value: "scenarios", label: "By scenario" },
                  ]}
                />
                {forestMode === "methods" && (
                  <select
                    aria-label="Scenario for forest plot"
                    value={selectedSummary?.scenario ?? "default"}
                    onChange={(e) => setActiveScn(e.target.value)}
                    className="rounded-[6px] border border-slate-700 bg-slate-900 px-2 py-0.5 text-[12px] text-slate-200"
                  >
                    {data.map((s) => (
                      <option key={s.scenario} value={s.scenario}>
                        {s.scenario}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            }
          />

          {/* Per-scenario small-multiple bar charts */}
          <section className="space-y-3">
            <h3 className="px-1 text-[16px] font-semibold text-slate-100">
              Per-scenario burned area (mean ha with 95% bootstrap CI)
            </h3>
            <div className="ea-spotlight-grid grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
              {data.map((s) => (
                <BarChart
                  key={s.scenario}
                  title={s.scenario}
                  subtitle={`${s.nSeeds} paired seeds · lower burned area is better`}
                  source={source}
                  unit=" ha"
                  highlightId="mpc"
                  data={s.strategies.map((x) => ({
                    id: x.strategy,
                    label: STRATEGY_LABELS[x.strategy] ?? x.strategy,
                    value: x.metrics.burnedHa.mean,
                    ci: x.metrics.burnedHa.ci,
                    color:
                      x.strategy === "mpc"
                        ? STRATEGY_COLORS.B
                        : x.strategy === "cf"
                          ? STRATEGY_COLORS.purple
                          : x.strategy === baseline
                            ? STRATEGY_COLORS.A
                            : x.strategy.startsWith("mpc")
                              ? "#fb923c99"
                              : "#64748b",
                  }))}
                />
              ))}
            </div>
          </section>

          {/* Ablation view + honest null-result callouts */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <h3 className="text-[16px] font-semibold text-slate-100">
                Ablations: what each component contributes
              </h3>
              <select
                aria-label="Scenario for ablations"
                value={selectedSummary?.scenario ?? "default"}
                onChange={(e) => setActiveScn(e.target.value)}
                className="rounded-[7px] border border-slate-700 bg-slate-900 px-2 py-1 text-[12px] text-slate-200"
              >
                {data.map((s) => (
                  <option key={s.scenario} value={s.scenario}>
                    {s.scenario}
                  </option>
                ))}
              </select>
            </div>

            {selectedSummary && (
              <div className="ea-spotlight-grid grid gap-4 xl:grid-cols-2">
                <BarChart
                  title={`Component ablation (${selectedSummary.scenario})`}
                  subtitle="Burned area (ha) removing ensemble, replanning, or adding firebreaks / counterfactual dispatch"
                  source={source}
                  unit=" ha"
                  highlightId="mpc"
                  data={selectedSummary.strategies
                    .filter((x) => (ABLATION_IDS as readonly string[]).includes(x.strategy))
                    .map((x) => ({
                      id: x.strategy,
                      label: STRATEGY_LABELS[x.strategy] ?? x.strategy,
                      value: x.metrics.burnedHa.mean,
                      ci: x.metrics.burnedHa.ci,
                      color:
                        x.strategy === "mpc"
                          ? STRATEGY_COLORS.B
                          : x.strategy === "cf"
                            ? STRATEGY_COLORS.purple
                            : x.strategy === "mpc_noreplan"
                              ? "#f472b6"
                              : "#64748b",
                    }))}
                />

                {/* Honest null-result callouts from reports/ablations.json */}
                <Card className="space-y-3 border-amber-500/40">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-[14px] font-semibold text-amber-200">
                      Null &amp; negative findings (reported candidly)
                    </h4>
                    <Badge tone="warn">Honesty check</Badge>
                  </div>

                  {ablations?.ensemble ? (
                    <div className="fl-card-subtle space-y-1.5 p-2.5 text-[12px]">
                      <div className="font-semibold text-slate-100">
                        1. Ensemble forecaster vs static risk (<code>mpc</code> vs <code>mpc_noens</code>)
                      </div>
                      <p className="text-slate-400">
                        Across {ablations.nSeeds ?? 50} paired seeds in <code>reports/ablations.json</code>, the Monte-Carlo ensemble did <b>not</b> statistically outperform static risk on <code>wind_shift</code> or <code>dry_extreme</code> (negative/near-zero diffs):
                      </p>
                      <div className="overflow-x-auto">
                        <table className="tnum w-full text-left text-[11px]">
                          <thead className="text-slate-400">
                            <tr>
                              <th className="py-0.5">Scenario</th>
                              <th className="py-0.5">Weather</th>
                              <th className="py-0.5 text-right">Diff (noens−mpc)</th>
                              <th className="py-0.5 text-right">p raw</th>
                            </tr>
                          </thead>
                          <tbody>
                            {ablations.ensemble.results.map((r, idx) => (
                              <tr key={idx} className="border-t border-slate-800">
                                <td className="py-0.5">{r.scenario}</td>
                                <td className="py-0.5">{r.mode}</td>
                                <td className="py-0.5 text-right">{r.meanDiff.toFixed(1)} ha</td>
                                <td className="py-0.5 text-right">{fmtP(r.p)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : null}

                  {ablations?.firebreak ? (
                    <div className="fl-card-subtle space-y-1.5 p-2.5 text-[12px]">
                      <div className="font-semibold text-slate-100">
                        2. Firebreak min-cut planner (<code>mpc_fb</code>)
                      </div>
                      <p className="text-slate-400">
                        Non-zero firebreaks built in <code>default</code>: <b>{ablations.defaultMpcFbNonzero ?? 0}/{ablations.nSeeds ?? 50}</b> runs. Active suppression contains the fire before settlements hit <code>burnProb ≥ 0.03</code>; kept behind a flag.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {ablations.firebreak.map((f) => (
                          <Badge key={f.scenario} tone="neutral" className="tnum">
                            {f.scenario}: {f.activated}/{f.totalChecks} active
                          </Badge>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="text-[12px] text-slate-400">
                      Run <code>npx tsx scripts/ablations.ts 50</code> to populate <code>reports/ablations.json</code>.
                    </p>
                  )}
                </Card>
              </div>
            )}
          </section>

          {/* Multi-terrain robustness heat-map */}
          {heatmapData && (
            <Heatmap
              title={`Multi-terrain robustness (${STRATEGY_LABELS[heatMethod] ?? heatMethod}, mean ha burned)`}
              subtitle="Mean burned area across procedural terrain seeds (lower/teal is better)"
              source={source}
              rowLabels={heatmapData.rowLabels}
              colLabels={heatmapData.colLabels}
              values={heatmapData.values}
              rowNotes={heatmapData.notes}
              unit=" ha"
              invertColor
              formatCell={(v) => v.toFixed(0)}
              controls={
                <SegmentedControl
                  ariaLabel="Multi-terrain heatmap strategy"
                  size="xs"
                  value={heatMethod}
                  onChange={setHeatMethod}
                  options={[
                    { value: "mpc", label: "MPC", color: STRATEGY_COLORS.B },
                    { value: "front", label: "Front", color: STRATEGY_COLORS.A },
                    { value: "greedy", label: "Greedy" },
                    { value: "cf", label: "CF", color: STRATEGY_COLORS.purple },
                  ]}
                />
              }
            />
          )}

          {/* Collapsible detailed tables */}
          <Card className="space-y-2">
            <h3 className="text-[15px] font-semibold text-slate-100">
              Detailed per-scenario tables &amp; paired tests
            </h3>
            <div className="space-y-2">
              {data.map((s) => (
                <details key={s.scenario} className="fl-card-subtle p-3">
                  <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-[13px] font-semibold text-slate-100">
                    <span>
                      {s.scenario} <span className="font-normal text-slate-400">· {s.nSeeds} seeds</span>
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        exportCsv(
                          `${s.scenario}-metrics`,
                          ["strategy", "burned_mean_ha", "ci_low", "ci_high", "containment_step", "contained_pct", "travel_km", "value_lost", "cells_treated"],
                          s.strategies.map((x) => [
                            x.strategy,
                            Number(x.metrics.burnedHa.mean.toFixed(2)),
                            Number(x.metrics.burnedHa.ci[0].toFixed(2)),
                            Number(x.metrics.burnedHa.ci[1].toFixed(2)),
                            Number(x.metrics.containmentStep.mean.toFixed(2)),
                            Number((100 * x.containedRate).toFixed(1)),
                            Number(x.metrics.travelKm.mean.toFixed(2)),
                            Number(x.metrics.valueLost.mean.toFixed(2)),
                            Number(x.metrics.cellsTreated.mean.toFixed(2)),
                          ]),
                          source,
                        );
                      }}
                      className="no-print rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                    >
                      CSV
                    </button>
                  </summary>
                  <div className="mt-3 space-y-3 overflow-x-auto">
                    <table className="w-full text-left text-[12px]">
                      <thead className="border-b border-slate-700 text-slate-400">
                        <tr>
                          <th className="py-1 pr-2">Strategy</th>
                          <th className="px-2 py-1 text-right">Burned ha [95% CI]</th>
                          <th className="px-2 py-1 text-right">Contain.</th>
                          <th className="px-2 py-1 text-right">Contained %</th>
                          <th className="px-2 py-1 text-right">Travel km</th>
                          <th className="px-2 py-1 text-right">Value lost</th>
                          <th className="py-1 pl-2 text-right">Treated</th>
                        </tr>
                      </thead>
                      <tbody>
                        {s.strategies.map((x) => (
                          <tr
                            key={x.strategy}
                            className={`tnum border-t border-slate-800 ${
                              x.strategy === "mpc" ? "bg-orange-950/35" : x.strategy === "cf" ? "bg-violet-950/25" : ""
                            }`}
                          >
                            <td className="py-1 pr-2">{STRATEGY_LABELS[x.strategy] ?? x.strategy}</td>
                            <td className="px-2 py-1 text-right">
                              {x.metrics.burnedHa.mean.toFixed(0)} [{x.metrics.burnedHa.ci[0].toFixed(0)}, {x.metrics.burnedHa.ci[1].toFixed(0)}]
                            </td>
                            <td className="px-2 py-1 text-right">{x.metrics.containmentStep.mean.toFixed(0)}</td>
                            <td className="px-2 py-1 text-right">{(100 * x.containedRate).toFixed(0)}%</td>
                            <td className="px-2 py-1 text-right">{x.metrics.travelKm.mean.toFixed(1)}</td>
                            <td className="px-2 py-1 text-right">{x.metrics.valueLost.mean.toFixed(0)}</td>
                            <td className="py-1 pl-2 text-right">{x.metrics.cellsTreated.mean.toFixed(0)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    <table className="w-full text-left text-[11px]">
                      <thead className="border-b border-slate-700 text-slate-400">
                        <tr>
                          <th className="py-1 pr-2">Method</th>
                          <th className="px-2 py-1">vs</th>
                          <th className="px-2 py-1 text-right">Mean diff ha [95% CI]</th>
                          <th className="px-2 py-1 text-right">Improvement</th>
                          <th className="px-2 py-1 text-right">Win rate</th>
                          <th className="px-2 py-1 text-right">p raw</th>
                          <th className="py-1 pl-2">p_adj (Holm)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {s.comparisons
                          .filter((c) => c.metric === "burnedHa")
                          .map((c, i) => (
                            <tr key={i} className="tnum border-t border-slate-800/70">
                              <td className="py-1 pr-2">{STRATEGY_LABELS[c.strategy] ?? c.strategy}</td>
                              <td className="px-2 py-1">{STRATEGY_LABELS[c.vs] ?? c.vs}</td>
                              <td className="px-2 py-1 text-right">
                                {c.meanDiff.toFixed(0)} [{c.ci[0].toFixed(0)}, {c.ci[1].toFixed(0)}]
                              </td>
                              <td className="px-2 py-1 text-right">{c.pctImprovement.toFixed(0)}%</td>
                              <td className="px-2 py-1 text-right">{(100 * c.winRate).toFixed(0)}%</td>
                              <td className="px-2 py-1 text-right">{fmtP(c.p)}</td>
                              <td className="py-1 pl-2">
                                <HolmBadge p={c.pAdj} />
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
