"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Card, IconAlert, IconDot, IconFlame, IconLayers, IconWind } from "./ui";

function SectionHeader({ title, subtitle, icon }: { title: string; subtitle?: string; icon?: React.ReactNode }) {
  return (
    <div className="space-y-0.5">
      <div className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-100">
        {icon}
        <h2>{title}</h2>
      </div>
      {subtitle && <p className="text-[11px] text-[var(--ea-text-muted)]">{subtitle}</p>}
    </div>
  );
}

type ScenarioId = "CAL01" | "BLIND01" | "BLIND02";
type LayerKey = "p_burning_now" | "p_affected_now" | "p_new_affected_3" | "p_new_affected_6" | "truth_affected" | "truth_burning";

interface SummaryDoc {
  source: "real";
  benchmarkDisclosure: string;
  scenarios: ScenarioId[];
  cutoffs: number[];
  calibrated?: {
    burnDuration: number;
    speedScale: number;
    windUncertaintyScale: number;
    obsTempering: number;
    windStepStdDeg: number;
    windStepStdSpeed: number;
    note?: string;
  };
  spreadModel?: {
    selected_model: string;
    n_rows: number;
    n_scenarios: number;
    cv_metrics: Record<string, Record<string, number>>;
    features: string[];
    coef_std: number[];
    coef_std_ci95: Array<[number, number]>;
    intercept_std: number;
    p_at_mean: number;
  };
  calibration?: {
    inSampleScore?: { meanLogLoss: number; meanBrier: number; meanRocAucAff: number; meanRocAucBurn: number; meanRocAucNew3: number; meanRocAucNew6: number };
    locoCvScore?: { meanLogLoss: number; meanBrier: number; meanRocAucAff: number; meanRocAucBurn: number; meanRocAucNew3: number; meanRocAucNew6: number };
    note?: string;
  };
  observationModel?: {
    perSourceExactAuc: Record<string, { n: number; rocAuc: number; prAuc: number }>;
    qualityHintDiagnostic: Array<{ label: string; count: number; maeVsBurning: number; burningRate: number }>;
  };
  evaluation?: {
    honestSummary: string;
    numParticles: number;
    methods: Array<{
      id: string;
      label: string;
      runtimeMs: number;
      meanAcrossHorizons: { rocAuc: number; prAuc: number; brier: number; logLoss: number };
      pooled: Record<string, {
        rocAuc: number;
        prAuc: number;
        brier: number;
        logLoss: number;
        f1: number;
        precision: number;
        recall: number;
        threshold: number;
        reliabilityBins: Array<{ pred: number; obs: number; count: number }>;
      }>;
    }>;
  };
  dispatch?: {
    simulated: boolean;
    note: string;
    delayVariants: Array<{
      responseDelay: number;
      rows: Array<{
        strategy: string;
        label: string;
        meanBurnedHa: number;
        meanSuppressedCells: number;
        meanDistanceCells: number;
        meanActions: number;
      }>;
    }>;
  };
  predictDiagnostics?: {
    numParticles: number;
    totalRuntimeMs: number;
    cutoffs: Array<{ scenarioId: string; cutoffStep: number; essMean: number; essMin: number; resampleCount: number; fallbackUsed: boolean; runtimeMs: number }>;
  };
  fleet?: {
    units: Array<{ unit_id: string; start_cell: string; speed_m_per_min: number; cells_per_step: number; capacity_cells: number; cooldown_min: number; cooldown_steps: number }>;
  };
}

interface CutoffDoc {
  source: "real";
  benchmarkDisclosure: string;
  scenario: ScenarioId;
  cutoff: number;
  forecasts: {
    pBurningNow: number[];
    pAffectedNow: number[];
    pNewAffected3: number[];
    pNewAffected6: number[];
  } | null;
  recentThermalCount: number;
  totalAvailableThermalCount: number;
  sourceCounts: Record<string, number>;
  packets: Array<{ s: string; r: number; c: number; v: number; e: number; a: number }>;
  windHistory: Array<{ t: number; speedMs: number; towardDeg: number; fromDeg: number; dirDispDeg: number; observed: boolean }>;
  windFutureBand: Array<{ t: number; speedMean: number; speedStd: number; towardMeanDeg: number; towardStdDeg: number }>;
  truth: {
    burningNow: number[];
    affectedNow: number[];
    newAffected3: number[];
    newAffected6: number[];
  } | null;
}

const SOURCE_COLORS: Record<string, string> = {
  DRONE_A: "#4ea1d9",
  DRONE_B: "#38b8a6",
  SAT_A: "#9b82f3",
  GROUND_A: "#e5a93c",
};

const LAYER_LABELS: Record<LayerKey, string> = {
  p_burning_now: "P(burning now)",
  p_affected_now: "P(affected now)",
  p_new_affected_3: "P(new in 30 min)",
  p_new_affected_6: "P(new in 60 min)",
  truth_affected: "Truth affected (CAL01)",
  truth_burning: "Truth burning (CAL01)",
};

export default function BlackoutView({ elevation, fuel }: { elevation?: number[]; fuel?: number[] }) {
  const [summary, setSummary] = useState<SummaryDoc | null>(null);
  const [scenario, setScenario] = useState<ScenarioId>("CAL01");
  const [cutoff, setCutoff] = useState<number>(42);
  const [layer, setLayer] = useState<LayerKey>("p_burning_now");
  const [showSources, setShowSources] = useState<Record<string, boolean>>({
    DRONE_A: true,
    DRONE_B: true,
    SAT_A: true,
    GROUND_A: true,
  });
  const [cutoffDoc, setCutoffDoc] = useState<CutoffDoc | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/blackout?view=summary")
      .then((r) => r.json())
      .then((d: SummaryDoc) => { if (alive) setSummary(d); })
      .catch(() => { if (alive) setError("Could not load /api/blackout summary."); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      if (!alive) return;
      setLoading(true);
      setError(null);
      fetch(`/api/blackout?view=cutoff&scenario=${scenario}&cutoff=${cutoff}`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((d: CutoffDoc) => {
          if (!alive) return;
          setCutoffDoc(d);
          if (scenario !== "CAL01" && (layer === "truth_affected" || layer === "truth_burning")) {
            setLayer("p_burning_now");
          }
        })
        .catch((err) => { if (alive) setError(String(err)); })
        .finally(() => { if (alive) setLoading(false); });
    }, 0);
    return () => { alive = false; clearTimeout(t); };
  }, [scenario, cutoff, layer]);

  const activeField = useMemo<number[] | null>(() => {
    if (!cutoffDoc) return null;
    if (layer === "truth_affected") return cutoffDoc.truth?.affectedNow ?? null;
    if (layer === "truth_burning") return cutoffDoc.truth?.burningNow ?? null;
    if (!cutoffDoc.forecasts) return null;
    if (layer === "p_burning_now") return cutoffDoc.forecasts.pBurningNow;
    if (layer === "p_affected_now") return cutoffDoc.forecasts.pAffectedNow;
    if (layer === "p_new_affected_3") return cutoffDoc.forecasts.pNewAffected3;
    return cutoffDoc.forecasts.pNewAffected6;
  }, [cutoffDoc, layer]);

  // Draw 64x64 Blackout canvas (engine row order: y=0 north edge)
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const G = 64;
    const S = 512;
    const cs = S / G;
    cv.width = S;
    cv.height = S;

    let emin = Infinity;
    let emax = -Infinity;
    if (elevation && elevation.length === 4096) {
      for (let i = 0; i < 4096; i++) {
        if (elevation[i] < emin) emin = elevation[i];
        if (elevation[i] > emax) emax = elevation[i];
      }
    }
    const eRange = Math.max(1, emax - emin);

    for (let y = 0; y < G; y++) {
      for (let x = 0; x < G; x++) {
        const idx = y * G + x;
        const isRock = fuel ? fuel[idx] === 0 : false;
        if (isRock) {
          ctx.fillStyle = "#18202c";
        } else if (elevation && elevation.length === 4096) {
          const e = (elevation[idx] - emin) / eRange;
          const v = Math.round(24 + 42 * e);
          ctx.fillStyle = `rgb(${v}, ${v + 5}, ${v + 12})`;
        } else {
          ctx.fillStyle = "#141923";
        }
        ctx.fillRect(x * cs, y * cs, cs, cs);

        const p = activeField ? activeField[idx] : 0;
        if (p > 0.02 && !isRock) {
          if (layer.startsWith("p_new")) {
            ctx.fillStyle = `rgba(155, 130, 243, ${Math.min(0.92, 0.12 + 0.8 * p)})`;
          } else if (layer.startsWith("truth")) {
            ctx.fillStyle = `rgba(56, 184, 166, ${Math.min(0.9, 0.25 + 0.65 * p)})`;
          } else {
            const g = Math.round(180 - 115 * p);
            ctx.fillStyle = `rgba(242, ${g}, 46, ${Math.min(0.95, 0.14 + 0.82 * p)})`;
          }
          ctx.fillRect(x * cs, y * cs, cs, cs);
        }
      }
    }

    // Draw cleaned recent thermal packets filtered by source toggle
    if (cutoffDoc?.packets) {
      for (const pkt of cutoffDoc.packets) {
        if (!showSources[pkt.s]) continue;
        const cx = (pkt.c + 0.5) * cs;
        const cy = (pkt.r + 0.5) * cs;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(1.8, 1.5 + pkt.v * 2.3), 0, Math.PI * 2);
        ctx.fillStyle = SOURCE_COLORS[pkt.s] ?? "#e2e8f0";
        ctx.globalAlpha = 0.3 + 0.65 * pkt.v;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = "#080a0f";
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
    }

    // Ignition marker C2015 -> engine (32, 31)
    ctx.strokeStyle = "#fef08a";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(31.5 * cs, 32.5 * cs, 5.5, 0, Math.PI * 2);
    ctx.stroke();
  }, [activeField, cutoffDoc, elevation, fuel, layer, showSources]);

  // Wind SVG geometry
  const windSvg = useMemo(() => {
    if (!cutoffDoc) return null;
    const W = 540;
    const H = 170;
    const padL = 36;
    const padR = 14;
    const padT = 16;
    const padB = 24;
    const maxT = cutoff + 6;
    const sx = (t: number) => padL + (t / Math.max(1, maxT)) * (W - padL - padR);
    const sySpd = (v: number) => H - padB - (Math.min(18, Math.max(0, v)) / 18) * (H - padT - padB);
    const syDir = (d: number) => H - padB - ((d % 360) / 360) * (H - padT - padB);

    const histPath = cutoffDoc.windHistory.map((s, i) => `${i === 0 ? "M" : "L"}${sx(s.t).toFixed(1)},${sySpd(s.speedMs).toFixed(1)}`).join(" ");
    const dirDots = cutoffDoc.windHistory.map((s) => ({ x: sx(s.t), y: syDir(s.towardDeg), obs: s.observed }));
    const fTop = cutoffDoc.windFutureBand.map((b, i) => `${i === 0 ? "M" : "L"}${sx(b.t).toFixed(1)},${sySpd(b.speedMean + b.speedStd).toFixed(1)}`).join(" ");
    const fBot = cutoffDoc.windFutureBand.slice().reverse().map((b) => `L${sx(b.t).toFixed(1)},${sySpd(Math.max(0, b.speedMean - b.speedStd)).toFixed(1)}`).join(" ");
    const fMean = cutoffDoc.windFutureBand.map((b, i) => `${i === 0 ? "M" : "L"}${sx(b.t).toFixed(1)},${sySpd(b.speedMean).toFixed(1)}`).join(" ");
    return { W, H, padL, padB, cutX: sx(cutoff), histPath, fBand: `${fTop} ${fBot} Z`, fMean, dirDots, sx, sySpd };
  }, [cutoff, cutoffDoc]);

  const evalMethods = summary?.evaluation?.methods ?? [];
  const fullMethod = evalMethods.find((m) => m.id === "assim_full");
  const physMethod = evalMethods.find((m) => m.id === "physics_only");

  return (
    <div className="space-y-4">
      <Card className="space-y-2 border-[#38b8a6]/30 bg-[#0b1318]/80">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <IconFlame size={18} className="text-[#f26a2e]" />
            <h1 className="text-[18px] font-semibold text-slate-100">
              PS1 The Blackout: Wind Shift
            </h1>
            <Badge tone="real">
              <IconDot size={9} />
              REAL DATA
            </Badge>
            <Badge tone="warn">
              <IconAlert size={11} />
              Brief: synthetic benchmark only
            </Badge>
          </div>
          <span className="font-mono text-[11px] text-[var(--ea-text-muted)]">
            No-leakage gate: available_step &lt;= cutoff_step
          </span>
        </div>
        <p className="text-[12px] text-slate-300">
          {summary?.benchmarkDisclosure ??
            "Assimilates delayed, noisy multi-source thermal and weather packets with a calibrated logistic spread model and bootstrap particle filter."}
          {" "}Only <span className="font-mono text-slate-100">CAL01</span> has ground truth; blind scenario predictions contain zero truth lookups.
        </p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(320px,540px)_1fr]">
        <Card className="space-y-3">
          <SectionHeader
            title="Spatial probability field"
            icon={<IconLayers size={15} />}
            subtitle={`${scenario} · cutoff t=${cutoff} (${cutoff * 10} min) · engine north-up`}
          />
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <label className="flex items-center gap-1.5 text-slate-300">
              Scenario
              <select
                aria-label="Blackout scenario"
                value={scenario}
                onChange={(e) => setScenario(e.target.value as ScenarioId)}
                className="rounded border border-white/15 bg-[#0e1119] px-2 py-1 font-mono text-[11px] text-slate-100"
              >
                <option value="CAL01">CAL01 (truth)</option>
                <option value="BLIND01">BLIND01 (blind)</option>
                <option value="BLIND02">BLIND02 (blind)</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-slate-300">
              Cutoff
              <select
                aria-label="Blackout cutoff step"
                value={cutoff}
                onChange={(e) => setCutoff(Number(e.target.value))}
                className="rounded border border-white/15 bg-[#0e1119] px-2 py-1 font-mono text-[11px] text-slate-100"
              >
                {[18, 30, 42, 54, 66].map((c) => (
                  <option key={c} value={c}>t={c} ({c * 10}m)</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-slate-300">
              Layer
              <select
                aria-label="Blackout map layer"
                value={layer}
                onChange={(e) => setLayer(e.target.value as LayerKey)}
                className="rounded border border-white/15 bg-[#0e1119] px-2 py-1 font-mono text-[11px] text-slate-100"
              >
                {(Object.keys(LAYER_LABELS) as LayerKey[]).map((k) => {
                  const disabled = k.startsWith("truth") && scenario !== "CAL01";
                  return (
                    <option key={k} value={k} disabled={disabled}>
                      {LAYER_LABELS[k]}
                    </option>
                  );
                })}
              </select>
            </label>
          </div>

          <div className="relative overflow-hidden rounded-[8px] border border-white/15 bg-[#07090e]">
            <canvas ref={canvasRef} className="block aspect-square w-full" aria-label={`Blackout ${scenario} cutoff ${cutoff} ${LAYER_LABELS[layer]}`} />
            <div className="pointer-events-none absolute top-2 left-2 rounded border border-white/15 bg-[#080a0f]/82 px-2 py-0.5 font-mono text-[10px] text-slate-200">
              {loading ? "loading..." : `${LAYER_LABELS[layer]} · C2015 ring`}
            </div>
            <div className="pointer-events-none absolute right-2 bottom-2 rounded border border-white/15 bg-[#080a0f]/82 px-2 py-0.5 font-mono text-[10px] text-slate-300">
              REAL DATA · {scenario}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="text-[var(--ea-text-muted)]">Sensor packets (last 6 steps):</span>
            {Object.entries(SOURCE_COLORS).map(([sid, col]) => (
              <button
                key={sid}
                type="button"
                aria-pressed={Boolean(showSources[sid])}
                onClick={() => setShowSources((p) => ({ ...p, [sid]: !p[sid] }))}
                className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono transition ${
                  showSources[sid] ? "border-white/30 bg-white/10 text-slate-100" : "border-white/10 bg-transparent text-slate-500"
                }`}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: col }} />
                {sid} ({cutoffDoc?.sourceCounts?.[sid] ?? 0})
              </button>
            ))}
          </div>
          {error && <p className="text-[12px] text-pink-300">{error}</p>}
        </Card>

        <div className="space-y-4">
          <Card className="space-y-2">
            <SectionHeader
              title="Wind estimate and 6-step uncertainty band"
              icon={<IconWind size={15} />}
              subtitle="Solid steel-blue = station consensus speed (m/s); violet band = +/-1 sigma random-walk forecast; dots = bearing toward / 360"
            />
            {windSvg && (
              <svg viewBox={`0 0 ${windSvg.W} ${windSvg.H}`} className="w-full rounded border border-white/10 bg-[#070a10]" role="img" aria-label="Wind speed estimate and forecast uncertainty band">
                <line x1={windSvg.padL} y1={windSvg.H - windSvg.padB} x2={windSvg.W - 14} y2={windSvg.H - windSvg.padB} stroke="rgba(148,163,184,0.3)" />
                <line x1={windSvg.cutX} y1={12} x2={windSvg.cutX} y2={windSvg.H - windSvg.padB} stroke="#f26a2e" strokeDasharray="3 3" strokeWidth={1.2} />
                <path d={windSvg.fBand} fill="rgba(155,130,243,0.28)" stroke="none" />
                <path d={windSvg.histPath} fill="none" stroke="#4ea1d9" strokeWidth={2} />
                <path d={windSvg.fMean} fill="none" stroke="#9b82f3" strokeWidth={2} strokeDasharray="4 2" />
                {windSvg.dirDots.map((d, i) => (
                  <circle key={i} cx={d.x} cy={d.y} r={1.8} fill={d.obs ? "#e5a93c" : "#64748b"} opacity={0.7} />
                ))}
                <text x={windSvg.cutX + 4} y={20} fill="#ffd2bc" fontSize={9} fontFamily="ui-monospace, monospace">cutoff t={cutoff}</text>
                {[0, 6, 12, 18].map((v) => (
                  <text key={v} x={windSvg.padL - 5} y={windSvg.sySpd(v) + 3} textAnchor="end" fill="#94a3b8" fontSize={9} fontFamily="ui-monospace, monospace">{v}</text>
                ))}
                <text x={windSvg.padL} y={windSvg.H - 7} fill="#94a3b8" fontSize={9} fontFamily="ui-monospace, monospace">t=0</text>
                <text x={windSvg.W - 14} y={windSvg.H - 7} textAnchor="end" fill="#94a3b8" fontSize={9} fontFamily="ui-monospace, monospace">t={cutoff + 6}</text>
              </svg>
            )}
            <div className="grid gap-2 text-[11px] sm:grid-cols-3">
              <div className="rounded border border-white/10 bg-white/[0.03] px-2.5 py-1.5 font-mono">
                <div className="text-[var(--ea-text-muted)]">Available packets</div>
                <div className="text-[14px] text-slate-100">{cutoffDoc?.totalAvailableThermalCount ?? "-"}</div>
              </div>
              <div className="rounded border border-white/10 bg-white/[0.03] px-2.5 py-1.5 font-mono">
                <div className="text-[var(--ea-text-muted)]">Calibrated burnDur / offset</div>
                <div className="text-[14px] text-slate-100">{summary?.calibrated ? `${summary.calibrated.burnDuration} / ${summary.calibrated.speedScale}` : "-"}</div>
              </div>
              <div className="rounded border border-white/10 bg-white/[0.03] px-2.5 py-1.5 font-mono">
                <div className="text-[var(--ea-text-muted)]">Spread model (GroupCV AUC)</div>
                <div className="text-[14px] text-slate-100">
                  {summary?.spreadModel?.cv_metrics?.logistic_imputed_moisture?.roc_auc?.toFixed(4) ?? "-"}
                </div>
              </div>
            </div>
          </Card>

          <Card className="space-y-2">
            <SectionHeader
              title="CAL01 six-method evaluation (in-sample calibrated)"
              subtitle={summary?.evaluation ? `Particles: ${summary.evaluation.numParticles} · single truth scenario (LOCO-CV reported separately)` : "Run npm run blackout:evaluate to populate"}
            />
            {summary?.evaluation?.honestSummary && (
              <p className="rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-100">
                {summary.evaluation.honestSummary}
              </p>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-[11px]">
                <thead className="border-b border-white/10 text-[var(--ea-text-muted)]">
                  <tr>
                    <th className="py-1.5 pr-3 font-sans">Method</th>
                    <th className="px-2 py-1.5 text-right">Mean AUC</th>
                    <th className="px-2 py-1.5 text-right">Mean PR</th>
                    <th className="px-2 py-1.5 text-right">Brier</th>
                    <th className="px-2 py-1.5 text-right">Log loss</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {evalMethods.map((m) => (
                    <tr key={m.id} className={m.id === "assim_full" ? "bg-[#f26a2e]/10 text-slate-100" : "text-slate-300"}>
                      <td className="py-1.5 pr-3 font-sans">{m.label}</td>
                      <td className="px-2 py-1.5 text-right">{m.meanAcrossHorizons.rocAuc.toFixed(4)}</td>
                      <td className="px-2 py-1.5 text-right">{m.meanAcrossHorizons.prAuc.toFixed(4)}</td>
                      <td className="px-2 py-1.5 text-right">{m.meanAcrossHorizons.brier.toFixed(4)}</td>
                      <td className="px-2 py-1.5 text-right">{m.meanAcrossHorizons.logLoss.toFixed(4)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {fullMethod && physMethod && (
              <div className="grid gap-3 pt-1 sm:grid-cols-2">
                {([["affected_now", "Affected now"], ["burning_now", "Burning now"]] as const).map(([hk, label]) => {
                  const bins = fullMethod.pooled[hk]?.reliabilityBins ?? [];
                  return (
                    <div key={hk} className="rounded border border-white/10 bg-[#070a10] p-2">
                      <div className="mb-1 flex justify-between font-mono text-[10px] text-[var(--ea-text-muted)]">
                        <span>Reliability: {label}</span>
                        <span>AUC {fullMethod.pooled[hk]?.rocAuc.toFixed(3)} / Brier {fullMethod.pooled[hk]?.brier.toFixed(3)}</span>
                      </div>
                      <svg viewBox="0 0 180 100" className="w-full" role="img" aria-label={`Reliability curve for ${label}`}>
                        <line x1={18} y1={84} x2={170} y2={12} stroke="rgba(148,163,184,0.35)" strokeDasharray="3 3" />
                        <polyline
                          fill="none"
                          stroke="#f26a2e"
                          strokeWidth={1.8}
                          points={bins.map((b) => `${(18 + b.pred * 152).toFixed(1)},${(84 - b.obs * 72).toFixed(1)}`).join(" ")}
                        />
                        {bins.map((b, i) => (
                          <circle key={i} cx={18 + b.pred * 152} cy={84 - b.obs * 72} r={2.4} fill="#f26a2e" />
                        ))}
                      </svg>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-2">
          <SectionHeader
            title="Per-source sensor reliability & quality_hint check"
            subtitle="Matched strictly at event_step == cutoff_step on burnable CAL01 cells"
          />
          {summary?.observationModel && (
            <div className="grid gap-3 sm:grid-cols-2">
              <table className="w-full font-mono text-[11px]">
                <thead className="border-b border-white/10 text-[var(--ea-text-muted)]">
                  <tr><th className="py-1 text-left">Source</th><th className="text-right">n</th><th className="text-right">AUC</th><th className="text-right">PR</th></tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-slate-300">
                  {Object.entries(summary.observationModel.perSourceExactAuc).map(([k, v]) => (
                    <tr key={k}>
                      <td className="py-1"><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: SOURCE_COLORS[k] ?? "#94a3b8" }} />{k}</td>
                      <td className="text-right">{v.n}</td>
                      <td className="text-right">{v.rocAuc.toFixed(3)}</td>
                      <td className="text-right">{v.prAuc.toFixed(3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <table className="w-full font-mono text-[11px]">
                <thead className="border-b border-white/10 text-[var(--ea-text-muted)]">
                  <tr><th className="py-1 text-left">quality_hint</th><th className="text-right">n</th><th className="text-right">MAE</th></tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-slate-300">
                  {summary.observationModel.qualityHintDiagnostic.map((q) => (
                    <tr key={q.label}>
                      <td className="py-1">{q.label}</td>
                      <td className="text-right">{q.count}</td>
                      <td className="text-right">{q.maeVsBurning.toFixed(3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="space-y-2">
          <SectionHeader
            title="Simulated 6-unit dispatch on CAL01 (bo-7)"
            subtitle="SIMULATED using resources.csv U1..U6, logistic spread model, and calibrated parameters"
          />
          {summary?.dispatch ? (
            <div className="space-y-2">
              {summary.dispatch.delayVariants.map((dv) => (
                <div key={dv.responseDelay} className="overflow-x-auto">
                  <div className="mb-1 font-mono text-[10px] text-[var(--ea-text-muted)]">
                    Response delay: {dv.responseDelay} steps ({dv.responseDelay * 10} min)
                  </div>
                  <table className="w-full font-mono text-[11px]">
                    <thead className="border-b border-white/10 text-[var(--ea-text-muted)]">
                      <tr>
                        <th className="py-1 text-left font-sans">Strategy</th>
                        <th className="text-right">Burned ha</th>
                        <th className="text-right">Suppressed</th>
                        <th className="text-right">Distance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 text-slate-300">
                      {dv.rows.map((r) => (
                        <tr key={r.strategy}>
                          <td className="py-1 font-sans">{r.label}</td>
                          <td className="text-right">{r.meanBurnedHa.toFixed(1)}</td>
                          <td className="text-right">{r.meanSuppressedCells.toFixed(1)}</td>
                          <td className="text-right">{r.meanDistanceCells.toFixed(1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[12px] text-[var(--ea-text-muted)]">Run npm run blackout:dispatch to generate reports/blackout/dispatch.json.</p>
          )}
        </Card>
      </div>
    </div>
  );
}
