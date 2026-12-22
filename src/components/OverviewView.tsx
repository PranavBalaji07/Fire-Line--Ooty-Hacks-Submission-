"use client";
import { useMemo } from "react";
import { EmberTrail, useFx } from "./fx";
import type { LastRunSnapshot, ResultsApiResponse, TabId, WorldData } from "./types";
import {
  Badge,
  Card,
  ContourBackdrop,
  EmptyState,
  IconInfo,
  IconLayout,
  IconPlay,
  KpiCard,
  Skeleton,
  STRATEGY_COLORS,
  STRATEGY_LABELS,
  SyntheticMark,
  hhmm,
  shortHash,
  type KpiDelta,
} from "./ui";

interface Props {
  world: WorldData | null;
  results: ResultsApiResponse | null;
  lastRun: LastRunSnapshot | null;
  loadingWorld: boolean;
  loadingResults: boolean;
  hasMetrics: boolean;
  hasDataQuality: boolean;
  onRunDemo: () => void;
  onNavigate: (tab: TabId) => void;
}

function makeDelta(
  baseVal: number,
  optVal: number,
  unit: string,
  lowerIsBetter: boolean,
  decimals = 0,
  labelVs = "vs baseline",
): KpiDelta {
  const diff = optVal - baseVal;
  const eps = 10 ** -decimals * 0.5;
  if (Math.abs(diff) <= eps) {
    return { text: `0 ${unit} ${labelVs}`, direction: "flat", semantic: "neutral" };
  }
  const direction = diff < 0 ? "down" : "up";
  const improved = lowerIsBetter ? diff < 0 : diff > 0;
  const sign = diff > 0 ? "+" : "";
  const pct = baseVal > 0 ? ` (${sign}${((diff / baseVal) * 100).toFixed(0)}%)` : "";
  return {
    text: `${sign}${diff.toFixed(decimals)} ${unit}${pct} ${labelVs}`,
    direction,
    semantic: improved ? "good" : "bad",
  };
}

function TinySpark({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const w = 64;
  const h = 20;
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - 2 - (v / max) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" className="overflow-visible">
      <polyline fill="none" stroke={color} strokeWidth={1.75} points={pts} />
    </svg>
  );
}

export default function OverviewView({
  world,
  results,
  lastRun,
  loadingWorld,
  loadingResults,
  hasMetrics,
  hasDataQuality,
  onRunDemo,
  onNavigate,
}: Props) {
  const { reduceEffects, quality } = useFx();
  const source = lastRun?.source ?? world?.source ?? results?.source ?? "synthetic";
  const isReal = source === "real";
  const isBenchmark = source === "benchmark";

  // Derive KPI pair either from the live interactive run or from the stored default scenario summary
  const summaryPair = useMemo(() => {
    if (lastRun) {
      return {
        origin: "live" as const,
        title: `Last live run · ${lastRun.scenarioName} (seed ${lastRun.seed})`,
        baseId: lastRun.stratA,
        optId: lastRun.stratB,
        baseLabel: STRATEGY_LABELS[lastRun.stratA] ?? lastRun.stratA,
        optLabel: STRATEGY_LABELS[lastRun.stratB] ?? lastRun.stratB,
        burnedBase: lastRun.metricsA.burnedHa,
        burnedOpt: lastRun.metricsB.burnedHa,
        containBase: lastRun.metricsA.containmentStep,
        containOpt: lastRun.metricsB.containmentStep,
        containedOpt: lastRun.metricsB.contained,
        unitsOpt: lastRun.metricsB.unitsDeployed,
        unitsBase: lastRun.metricsA.unitsDeployed,
        treatedBase: lastRun.metricsA.cellsTreated,
        treatedOpt: lastRun.metricsB.cellsTreated,
        travelBase: lastRun.metricsA.travelKm,
        travelOpt: lastRun.metricsB.travelKm,
        valueBase: lastRun.metricsA.valueLost,
        valueOpt: lastRun.metricsB.valueLost,
        sparkBurnedOpt: lastRun.burnedB,
        sparkBurnedBase: lastRun.burnedA,
        metaNote: `Completed ${new Date(lastRun.completedAt).toLocaleTimeString()}`,
      };
    }
    const def = results?.summaries.find((s) => s.scenario === "default") ?? results?.summaries[0];
    if (!def) return null;
    const base =
      def.strategies.find((x) => x.strategy === "front") ??
      def.strategies.find((x) => x.strategy === "greedy");
    const opt = def.strategies.find((x) => x.strategy === "mpc");
    if (!base || !opt) return null;
    const fleetSum = world
      ? Object.values(world.scenario.fleet).reduce((a, b) => a + b, 0)
      : null;
    return {
      origin: "stored" as const,
      title: `Stored evaluation · ${def.scenario} (n=${def.nSeeds} paired seeds)`,
      baseId: base.strategy,
      optId: opt.strategy,
      baseLabel: STRATEGY_LABELS[base.strategy] ?? base.strategy,
      optLabel: STRATEGY_LABELS[opt.strategy] ?? opt.strategy,
      burnedBase: base.metrics.burnedHa.mean,
      burnedOpt: opt.metrics.burnedHa.mean,
      containBase: base.metrics.containmentStep.mean,
      containOpt: opt.metrics.containmentStep.mean,
      containedOpt: opt.containedRate >= 0.5,
      unitsOpt: fleetSum,
      unitsBase: fleetSum,
      treatedBase: base.metrics.cellsTreated.mean,
      treatedOpt: opt.metrics.cellsTreated.mean,
      travelBase: base.metrics.travelKm.mean,
      travelOpt: opt.metrics.travelKm.mean,
      valueBase: base.metrics.valueLost.mean,
      valueOpt: opt.metrics.valueLost.mean,
      sparkBurnedOpt: [] as number[],
      sparkBurnedBase: [] as number[],
      metaNote: `Mean of ${def.nSeeds} seeds · ${(100 * opt.containedRate).toFixed(0)}% contained`,
    };
  }, [lastRun, results, world]);

  const pipelineStages = useMemo(() => {
    const qcOk = world?.quality.checks.every((c) => c.ok) ?? false;
    return [
      {
        name: "Data",
        status: loadingWorld ? "loading" : hasDataQuality ? "ready" : "partial",
        detail: isReal ? "real world contract" : "synthetic dry-run",
        tab: "method" as TabId,
      },
      {
        name: "Risk model",
        status: world?.riskSource === "model" && hasMetrics ? "ready" : world ? "fallback" : "loading",
        detail: world?.riskSource === "model" ? "LightGBM calibrated" : "heuristic prior",
        tab: "method" as TabId,
      },
      {
        name: "Physics CA",
        status: qcOk ? "ready" : world ? "warn" : "loading",
        detail: world ? `${world.meta?.grid ?? 64}×${world.meta?.grid ?? 64} · ${world.meta?.cell_m ?? 100} m` : "loading",
        tab: "sim" as TabId,
      },
      {
        name: "Ensemble forecast",
        status: results?.mpcConfig ? "ready" : "ready",
        detail: "Monte-Carlo burn prob",
        tab: "sim" as TabId,
      },
      {
        name: "Dispatch",
        status: lastRun ? "active" : "ready",
        detail: "Hungarian MPC & CRN CF",
        tab: "sim" as TabId,
      },
      {
        name: "Evaluation",
        status: results && results.summaries.length > 0 ? "ready" : loadingResults ? "loading" : "empty",
        detail: results?.summaries.length ? `${results.summaries.length} scenarios · Holm` : "no report yet",
        tab: "results" as TabId,
      },
    ];
  }, [world, results, lastRun, loadingWorld, loadingResults, hasMetrics, hasDataQuality, isReal]);

  const barMax = summaryPair
    ? Math.max(summaryPair.burnedBase, summaryPair.burnedOpt, 1)
    : 1;

  return (
    <div className="ea-enter space-y-4">
      {/* Hero with real elevation contours + pooled ember drift */}
      <Card
        spotlight={false}
        className="relative flex flex-col gap-4 overflow-hidden border-white/15 p-5 lg:flex-row lg:items-center lg:justify-between lg:p-6"
      >
        <ContourBackdrop
          elevation={world?.layers.elevation}
          opacity={0.28}
          parallaxStrength={10}
          reduceEffects={reduceEffects || quality === "low"}
          className="pointer-events-none absolute inset-0 h-full w-full"
        />
        <EmberTrail
          windDirDeg={world?.scenario.weather.dir ?? 90}
          windSpeed={world?.scenario.weather.speed ?? 6}
          className="pointer-events-none absolute inset-0 h-full w-full"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#080a0f]/82 via-[#080a0f]/58 to-[#080a0f]/75"
        />
        <div className="relative z-10 max-w-2xl space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="ea-label text-[#ff8c42]">Ember Atlas Observatory</span>
            <Badge tone={isReal ? "real" : "synthetic"}>
              {isReal ? "REAL WORLD CONTRACT" : "SYNTHETIC DRY-RUN"}
            </Badge>
            {summaryPair && (
              <Badge tone={summaryPair.origin === "live" ? "b" : "neutral"}>
                {summaryPair.origin === "live" ? "Live run" : "Stored report"}
              </Badge>
            )}
          </div>
          <h2 className="text-[24px] font-semibold tracking-tight text-[var(--ea-text)] lg:text-[28px]">
            Wildfire Containment Intelligence
          </h2>
          <p className="text-[13px] text-slate-300">
            Compare baseline dispatch against rolling-horizon ensemble MPC and counterfactual CRN
            allocation on identical seeds, weather and per-cell random numbers. Every metric below
            is read directly from the API or <code className="text-slate-100">reports/</code>.
          </p>
        </div>
        <div className="relative z-10 flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-magnetic="true"
            onClick={onRunDemo}
            className="inline-flex items-center gap-2 rounded-[8px] bg-[#f26a2e] px-4 py-2.5 text-[13px] font-semibold text-[#080a0f] shadow-[0_0_24px_-6px_rgba(242,106,46,0.55)] transition hover:brightness-110"
          >
            <IconPlay size={13} /> Run demo
          </button>
          <button
            type="button"
            data-magnetic="true"
            onClick={() => onNavigate("sim")}
            className="rounded-[8px] border border-white/15 bg-white/8 px-3.5 py-2.5 text-[13px] font-medium text-slate-100 backdrop-blur-sm transition hover:bg-white/14"
          >
            Open Simulation
          </button>
          <button
            type="button"
            data-magnetic="true"
            onClick={() => onNavigate("results")}
            className="rounded-[8px] border border-white/12 bg-black/35 px-3.5 py-2.5 text-[13px] font-medium text-slate-200 transition hover:bg-white/10 hover:text-white"
          >
            View Results
          </button>
        </div>
      </Card>

      {/* KPI cards */}
      <section aria-label="Key run metrics" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="text-[13px] font-medium text-slate-300">
            {summaryPair ? (
              <>
                <span className="font-semibold text-orange-300">{summaryPair.optLabel}</span> vs{" "}
                <span className="font-semibold text-sky-300">{summaryPair.baseLabel}</span>{" "}
                <span className="text-slate-400">· {summaryPair.title}</span>
              </>
            ) : (
              "Key metrics"
            )}
          </div>
          <SyntheticMark source={source} />
        </div>

        {loadingResults && !summaryPair ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <Card key={i} className="space-y-2">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-7 w-20" />
                <Skeleton className="h-4 w-32" />
              </Card>
            ))}
          </div>
        ) : summaryPair ? (
          <div className="ea-spotlight-grid grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <KpiCard
              label="Burned area"
              value={summaryPair.burnedOpt.toFixed(0)}
              unit="ha"
              accent="b"
              sparkline={<TinySpark values={summaryPair.sparkBurnedOpt} color={STRATEGY_COLORS.B} />}
              delta={makeDelta(summaryPair.burnedBase, summaryPair.burnedOpt, "ha", true, 0, "vs A")}
            />
            <KpiCard
              label="Containment"
              value={hhmm(summaryPair.containOpt)}
              unit={`step ${summaryPair.containOpt.toFixed(0)}`}
              accent="good"
              delta={makeDelta(summaryPair.containBase, summaryPair.containOpt, "steps", true, 0, "vs A")}
            />
            <KpiCard
              label={summaryPair.origin === "live" ? "Units deployed" : "Fleet size"}
              value={summaryPair.unitsOpt !== null ? String(summaryPair.unitsOpt) : "–"}
              unit="units"
              accent="a"
              note={summaryPair.origin === "stored" ? "scenario default fleet" : undefined}
              delta={
                summaryPair.unitsOpt !== null && summaryPair.unitsBase !== null && summaryPair.origin === "live"
                  ? makeDelta(summaryPair.unitsBase, summaryPair.unitsOpt, "units", false, 0, "vs A")
                  : { text: "identical fleet", direction: "flat", semantic: "neutral" }
              }
            />
            <KpiCard
              label="Cells treated"
              value={summaryPair.treatedOpt.toFixed(0)}
              unit="cells"
              accent="neutral"
              delta={makeDelta(summaryPair.treatedBase, summaryPair.treatedOpt, "cells", false, 0, "vs A")}
            />
            <KpiCard
              label="Travel"
              value={summaryPair.travelOpt.toFixed(1)}
              unit="km"
              accent="neutral"
              delta={makeDelta(summaryPair.travelBase, summaryPair.travelOpt, "km", true, 1, "vs A")}
            />
            <KpiCard
              label="Value lost"
              value={summaryPair.valueOpt.toFixed(0)}
              unit="pts"
              accent="b"
              delta={makeDelta(summaryPair.valueBase, summaryPair.valueOpt, "pts", true, 0, "vs A")}
            />
          </div>
        ) : (
          <EmptyState
            icon={<IconLayout size={22} />}
            title="No run or stored evaluation loaded"
            description="Launch the Simulation tab to run strategies A and B, or generate reports/summary.json with npm run evaluate."
            action={
              <button
                type="button"
                onClick={onRunDemo}
                className="rounded-[8px] bg-orange-500 px-3 py-1.5 text-[13px] font-semibold text-slate-950 hover:bg-orange-400"
              >
                Run default scenario
              </button>
            }
          />
        )}
      </section>

      {/* Baseline vs Optimised mini bar chart + Data provenance */}
      <div className="ea-spotlight-grid grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col justify-between space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-[16px] font-semibold text-slate-100">Baseline vs Optimised</h3>
              <p className="text-[12px] text-slate-400">
                {summaryPair
                  ? `${summaryPair.title} · lower burned area is better`
                  : "Run a simulation or load reports/summary.json"}
              </p>
            </div>
            <Badge tone="neutral">{source.toUpperCase()}</Badge>
          </div>

          {summaryPair ? (
            <div className="space-y-3">
              <svg
                viewBox="0 0 460 132"
                className="w-full"
                role="img"
                aria-label={`Bar chart comparing burned area: ${summaryPair.baseLabel} ${summaryPair.burnedBase.toFixed(0)} hectares versus ${summaryPair.optLabel} ${summaryPair.burnedOpt.toFixed(0)} hectares`}
              >
                {/* Gridlines */}
                {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                  const x = 148 + t * 255;
                  return (
                    <g key={t}>
                      <line x1={x} y1={14} x2={x} y2={98} stroke="#263248" strokeDasharray="3 3" />
                      <text x={x} y={114} fontSize={10} fill="#94a3b8" textAnchor="middle" className="tnum">
                        {Math.round(t * barMax)}
                      </text>
                    </g>
                  );
                })}
                {/* Baseline A */}
                <text x={4} y={40} fontSize={12} fill="#e2e8f0" fontWeight={500}>
                  {summaryPair.baseLabel}
                </text>
                <rect
                  x={148}
                  y={24}
                  width={Math.max(2, (summaryPair.burnedBase / barMax) * 255)}
                  height={24}
                  rx={4}
                  fill={STRATEGY_COLORS.A}
                />
                <text
                  x={Math.min(452, 154 + (summaryPair.burnedBase / barMax) * 255)}
                  y={40}
                  fontSize={12}
                  fill="#e0f2fe"
                  fontWeight={700}
                  className="tnum"
                >
                  {summaryPair.burnedBase.toFixed(0)} ha
                </text>
                {/* Optimised B */}
                <text x={4} y={78} fontSize={12} fill="#e2e8f0" fontWeight={600}>
                  {summaryPair.optLabel}
                </text>
                <rect
                  x={148}
                  y={62}
                  width={Math.max(2, (summaryPair.burnedOpt / barMax) * 255)}
                  height={24}
                  rx={4}
                  fill={STRATEGY_COLORS.B}
                />
                <text
                  x={Math.min(452, 154 + (summaryPair.burnedOpt / barMax) * 255)}
                  y={78}
                  fontSize={12}
                  fill="#ffedd5"
                  fontWeight={700}
                  className="tnum"
                >
                  {summaryPair.burnedOpt.toFixed(0)} ha
                </text>
                <text x={275} y={128} fontSize={10} fill="#94a3b8" textAnchor="middle">
                  Burned area (ha)
                </text>
              </svg>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2 text-[12px] text-slate-400">
                <span>{summaryPair.metaNote}</span>
                {!isReal && <SyntheticMark source={source} />}
              </div>
            </div>
          ) : (
            <Skeleton className="h-32 w-full" />
          )}
        </Card>

        {/* Data provenance card */}
        <Card className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-[16px] font-semibold text-slate-100">Data provenance</h3>
              <p className="text-[12px] text-slate-400">
                Active world contract metadata from <code className="text-slate-300">/api/world</code>
              </p>
            </div>
            <Badge tone={isReal ? "real" : isBenchmark ? "benchmark" : "synthetic"}>
              {isReal ? "REAL DATA" : isBenchmark ? "ORGANISER BENCHMARK (synthetic)" : "SYNTHETIC DATA"}
            </Badge>
          </div>
          {loadingWorld && !world ? (
            <div className="space-y-2">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : world?.meta ? (
            <div className="space-y-2 text-[13px]">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                <div>
                  <dt className="text-[12px] text-slate-400">Source</dt>
                  <dd className="font-semibold uppercase text-slate-100">{world.meta.source}</dd>
                </div>
                <div>
                  <dt className="text-[12px] text-slate-400">Risk layer</dt>
                  <dd className="font-semibold text-slate-100">
                    {world.meta.risk_source === "model" ? "ML model (calibrated)" : "Heuristic prior"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[12px] text-slate-400">Region</dt>
                  <dd className="text-slate-200">{world.meta.region ?? "Unspecified"}</dd>
                </div>
                <div>
                  <dt className="text-[12px] text-slate-400">Generated at</dt>
                  <dd className="tnum font-mono text-[12px] text-slate-200">
                    {world.meta.generated_at}
                  </dd>
                </div>
              </dl>
              <div className="border-t border-slate-800 pt-2">
                <div className="mb-1 text-[12px] font-medium text-slate-400">
                  Input artifact hashes (SHA-256)
                </div>
                {world.meta.inputs.length > 0 ? (
                  <ul className="space-y-1 font-mono text-[12px]">
                    {world.meta.inputs.map((inp) => (
                      <li
                        key={inp.name}
                        className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-950/70 px-2 py-1"
                      >
                        <span className="text-slate-200">{inp.name}</span>
                        <span className="text-slate-400" title={inp.sha256}>
                          {shortHash(inp.sha256, 16)}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span className="text-[12px] text-slate-400">No input hashes recorded.</span>
                )}
              </div>
            </div>
          ) : (
            <EmptyState
              icon={<IconInfo size={20} />}
              title="Procedural fallback world"
              description="No exported world.json metadata was returned; using seeded procedural terrain."
            />
          )}
        </Card>
      </div>

      {/* How it works strip */}
      <Card as="section" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[16px] font-semibold text-slate-100">How Fireline works</h3>
          <span className="text-[12px] text-slate-400">Click any stage to inspect it</span>
        </div>
        <div className="grid gap-2 md:grid-cols-2 lg:grid-cols-6">
          {pipelineStages.map((st, idx) => {
            const dotCls =
              st.status === "ready" || st.status === "active"
                ? "bg-teal-400"
                : st.status === "fallback" || st.status === "partial" || st.status === "warn"
                  ? "bg-amber-400"
                  : st.status === "loading"
                    ? "bg-sky-400 animate-pulse"
                    : "bg-slate-500";
            return (
              <button
                key={st.name}
                type="button"
                onClick={() => onNavigate(st.tab)}
                className="fl-card-subtle group relative flex flex-col justify-between p-3 text-left transition hover:border-orange-500/60 hover:bg-slate-900"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-slate-100">
                    {st.name}
                  </span>
                  <span className={`h-2 w-2 rounded-full ${dotCls}`} aria-label={st.status} />
                </div>
                <span className="mt-1.5 text-[12px] text-slate-400 group-hover:text-slate-300">
                  {st.detail}
                </span>
                {idx < pipelineStages.length - 1 && (
                  <span
                    className="pointer-events-none hidden text-slate-600 lg:absolute lg:top-1/2 lg:-right-2 lg:block lg:-translate-y-1/2"
                    aria-hidden="true"
                  >
                    →
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
