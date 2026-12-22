import fs from "node:fs";
import path from "node:path";
import {
  loadCalibratedBlackoutConfig,
  loadThermalPackets,
  loadWeatherPackets,
} from "../src/lib/fireline/blackout/dataLoader";
import {
  forecastPersistence,
  forecastPhysicsOnly,
  forecastThermalOnly,
} from "../src/lib/fireline/blackout/forecaster";
import {
  type BinaryMetrics,
  computeBinaryMetrics,
  computeDistToAffected,
  extractCandidatePairs,
} from "../src/lib/fireline/blackout/metrics";
import { loadObservationModel } from "../src/lib/fireline/blackout/observationModel";
import { forecastAssimilated } from "../src/lib/fireline/blackout/particleFilter";
import { applyForecastRecalibration, loadRecalibrationDoc } from "../src/lib/fireline/blackout/recalibrator";
import type { SmoothObsModelDoc } from "../src/lib/fireline/blackout/smoothObsModel";
import { loadSpreadModel } from "../src/lib/fireline/blackout/spreadLogistic";
import { loadCal01Truth } from "../src/lib/fireline/blackout/truthLoader";
import { BLACKOUT_CUTOFFS, type CutoffForecast } from "../src/lib/fireline/blackout/types";
import { N } from "../src/lib/fireline/config";
import { loadWorld } from "../src/lib/fireline/worldLoader";

type HorizonKey = "burning_now" | "affected_now" | "new_affected_3" | "new_affected_6";
type ForecastHorizonKey = "new_affected_3" | "new_affected_6";
const HORIZONS: readonly HorizonKey[] = ["burning_now", "affected_now", "new_affected_3", "new_affected_6"];
const FORECAST_HORIZONS: readonly ForecastHorizonKey[] = ["new_affected_3", "new_affected_6"];
const THRESHOLDS: Record<HorizonKey, number> = {
  burning_now: 0.5,
  affected_now: 0.5,
  new_affected_3: 0.3,
  new_affected_6: 0.3,
};

interface DistanceBucketRow {
  bucket: string;
  count: number;
  observedNew6: number;
  meanPredNew6: number;
  missedLt01Share: number;
}

interface MethodResult {
  id: string;
  label: string;
  candidatePooled: Record<ForecastHorizonKey, BinaryMetrics & { expectedSum: number; observedSum: number }>;
  candidateByCutoff: Record<
    number,
    Record<ForecastHorizonKey, BinaryMetrics & { expectedSum: number; observedSum: number }>
  >;
  candidateNearFrontNew6: BinaryMetrics & { expectedSum: number; observedSum: number };
  distanceToFrontNew6: DistanceBucketRow[];
  pooled: Record<HorizonKey, BinaryMetrics>;
  meanAcrossHorizons: { rocAuc: number; prAuc: number; brier: number; logLoss: number };
  byCutoff: Record<
    number,
    Record<HorizonKey, BinaryMetrics> & {
      essMean?: number;
      essMin?: number;
      resampleCount?: number;
      fallbackUsed?: boolean;
    }
  >;
}

function getArrays(fc: CutoffForecast, h: HorizonKey): Float32Array {
  if (h === "burning_now") return fc.pBurningNow;
  if (h === "affected_now") return fc.pAffectedNow;
  if (h === "new_affected_3") return fc.pNewAffected3;
  return fc.pNewAffected6;
}

function withSums(m: BinaryMetrics, y: number[], p: number[]) {
  let expectedSum = 0;
  let observedSum = 0;
  for (let i = 0; i < y.length; i++) {
    expectedSum += p[i];
    observedSum += y[i];
  }
  return {
    ...m,
    expectedSum: Number(expectedSum.toFixed(1)),
    observedSum,
  };
}

function scoreMethod(
  id: string,
  label: string,
  forecasts: Map<number, CutoffForecast>,
  truth: ReturnType<typeof loadCal01Truth>,
): MethodResult {
  const byCutoff: MethodResult["byCutoff"] = {};
  const candidateByCutoff: MethodResult["candidateByCutoff"] = {};
  const pooledY: Record<HorizonKey, number[]> = { burning_now: [], affected_now: [], new_affected_3: [], new_affected_6: [] };
  const pooledP: Record<HorizonKey, number[]> = { burning_now: [], affected_now: [], new_affected_3: [], new_affected_6: [] };
  const candY: Record<ForecastHorizonKey, number[]> = { new_affected_3: [], new_affected_6: [] };
  const candP: Record<ForecastHorizonKey, number[]> = { new_affected_3: [], new_affected_6: [] };
  const nearY6: number[] = [];
  const nearP6: number[] = [];
  const distBuckets = [
    { label: "d=1", count: 0, obs: 0, pred: 0, missedObs: 0 },
    { label: "d=2", count: 0, obs: 0, pred: 0, missedObs: 0 },
    { label: "d=3", count: 0, obs: 0, pred: 0, missedObs: 0 },
    { label: "d>=4", count: 0, obs: 0, pred: 0, missedObs: 0 },
  ];

  for (const c of BLACKOUT_CUTOFFS) {
    const fc = forecasts.get(c)!;
    const tr = truth.get(c)!;
    const dist = computeDistToAffected(tr.affectedNow);
    const entry: Record<string, unknown> = {};
    const cEntry = {} as Record<ForecastHorizonKey, BinaryMetrics & { expectedSum: number; observedSum: number }>;

    for (const h of HORIZONS) {
      const yArr =
        h === "burning_now"
          ? tr.burningNow
          : h === "affected_now"
            ? tr.affectedNow
            : h === "new_affected_3"
              ? tr.newAffected3
              : tr.newAffected6;
      const pArr = getArrays(fc, h);
      entry[h] = computeBinaryMetrics(yArr, pArr, THRESHOLDS[h]);
      for (let i = 0; i < N; i++) {
        pooledY[h].push(yArr[i]);
        pooledP[h].push(pArr[i]);
      }

      if (h === "new_affected_3" || h === "new_affected_6") {
        const cand = extractCandidatePairs(yArr, pArr, tr.affectedNow, tr.burnable);
        cEntry[h] = withSums(computeBinaryMetrics(cand.y, cand.p, THRESHOLDS[h]), cand.y, cand.p);
        for (let k = 0; k < cand.y.length; k++) {
          candY[h].push(cand.y[k]);
          candP[h].push(cand.p[k]);
        }
        if (h === "new_affected_6") {
          for (let k = 0; k < cand.indices.length; k++) {
            const idx = cand.indices[k];
            const d = dist[idx];
            const y = cand.y[k];
            const p = cand.p[k];
            if (d <= 2) {
              nearY6.push(y);
              nearP6.push(p);
            }
            const bi = d === 1 ? 0 : d === 2 ? 1 : d === 3 ? 2 : 3;
            distBuckets[bi].count++;
            distBuckets[bi].obs += y;
            distBuckets[bi].pred += p;
            if (y === 1 && p < 0.1) distBuckets[bi].missedObs++;
          }
        }
      }
    }

    if (fc.essMean !== undefined) entry.essMean = fc.essMean;
    if (fc.essMin !== undefined) entry.essMin = fc.essMin;
    if (fc.resampleCount !== undefined) entry.resampleCount = fc.resampleCount;
    if (fc.fallbackUsed !== undefined) entry.fallbackUsed = fc.fallbackUsed;
    byCutoff[c] = entry as MethodResult["byCutoff"][number];
    candidateByCutoff[c] = cEntry;
  }

  const pooled = {} as Record<HorizonKey, BinaryMetrics>;
  for (const h of HORIZONS) {
    pooled[h] = computeBinaryMetrics(pooledY[h], pooledP[h], THRESHOLDS[h]);
  }
  const candidatePooled = {} as MethodResult["candidatePooled"];
  for (const h of FORECAST_HORIZONS) {
    candidatePooled[h] = withSums(computeBinaryMetrics(candY[h], candP[h], THRESHOLDS[h]), candY[h], candP[h]);
  }
  const candidateNearFrontNew6 = withSums(
    computeBinaryMetrics(nearY6, nearP6, THRESHOLDS.new_affected_6),
    nearY6,
    nearP6,
  );
  const distanceToFrontNew6: DistanceBucketRow[] = distBuckets.map((b) => ({
    bucket: b.label,
    count: b.count,
    observedNew6: b.obs,
    meanPredNew6: b.count > 0 ? Number((b.pred / b.count).toFixed(4)) : 0,
    missedLt01Share: b.obs > 0 ? Number((b.missedObs / b.obs).toFixed(4)) : 0,
  }));
  const avg = (k: "rocAuc" | "prAuc" | "brier" | "logLoss") =>
    Number((HORIZONS.reduce((s, h) => s + pooled[h][k], 0) / HORIZONS.length).toFixed(4));

  return {
    id,
    label,
    candidatePooled,
    candidateByCutoff,
    candidateNearFrontNew6,
    distanceToFrontNew6,
    pooled,
    meanAcrossHorizons: { rocAuc: avg("rocAuc"), prAuc: avg("prAuc"), brier: avg("brier"), logLoss: avg("logLoss") },
    byCutoff,
  };
}

function main() {
  const args = process.argv.slice(2);
  const particlesArg = args.find((a) => a.startsWith("--particles="));
  const numParticles = particlesArg ? Math.max(20, Number(particlesArg.split("=")[1])) : 300;
  const assimModeArg = args.find((a) => a.startsWith("--assim-mode="))?.split("=")[1];
  const world = loadWorld();
  const spreadModel = loadSpreadModel();
  const obsModel = loadObservationModel();
  const cfg = loadCalibratedBlackoutConfig();
  const assimMode = assimModeArg === "global" ? "global" : assimModeArg === "local" ? "local" : (cfg.assimMode ?? "local");
  const locoObsPath = path.join(process.cwd(), "reports", "blackout", "obs_smooth_loco.json");
  const locoObs = fs.existsSync(locoObsPath)
    ? (JSON.parse(fs.readFileSync(locoObsPath, "utf-8")) as { folds: Record<string, SmoothObsModelDoc> })
    : null;
  const recalDoc = loadRecalibrationDoc();
  const weather = loadWeatherPackets("CAL01");
  const thermal = loadThermalPackets("CAL01");
  const truth = loadCal01Truth();

  const run = (id: string, label: string, fn: (cutoff: number) => CutoffForecast): MethodResult => {
    const t0 = performance.now();
    const map = new Map<number, CutoffForecast>();
    for (const c of BLACKOUT_CUTOFFS) map.set(c, fn(c));
    const dtSec = (performance.now() - t0) / 1000;
    const res = scoreMethod(id, label, map, truth);
    const c3 = res.candidatePooled.new_affected_3;
    const c6 = res.candidatePooled.new_affected_6;
    console.log(
      `${id.padEnd(20)} candN3=${c3.rocAuc.toFixed(3)}/${c3.prAuc.toFixed(3)}/${c3.logLoss.toFixed(3)} (BSS=${c3.brierSkill.toFixed(3)}) | candN6=${c6.rocAuc.toFixed(3)}/${c6.prAuc.toFixed(3)}/${c6.logLoss.toFixed(3)} (BSS=${c6.brierSkill.toFixed(3)}) | allMeanAUC=${res.meanAcrossHorizons.rocAuc.toFixed(4)} (${dtSec.toFixed(1)}s)`,
    );
    return res;
  };

  console.log(`=== CAL01 Evaluation (source=benchmark, particles=${numParticles}, assimMode=${assimMode}, calibrated in-sample) ===`);
  const hybridCache = new Map<number, CutoffForecast>();
  const runHybrid = (c: number, windUnc = true, mode: "learned" | "quality_hint" = "learned") => {
    if (windUnc && mode === "learned" && hybridCache.has(c)) return hybridCache.get(c)!;
    const out = forecastAssimilated(world, spreadModel, obsModel, weather, thermal, "CAL01", c, cfg, {
      numParticles,
      assimMode,
      hybridGlobalTemp: assimMode === "local" ? (cfg.hybridGlobalTemp ?? 0.05) : undefined,
      localTempering: assimMode === "local" ? (cfg.localTempering ?? 0.2) : undefined,
      priorInflation: cfg.priorInflation ?? 0,
      isolatedInflation: cfg.isolatedInflation ?? 0,
      coherentSelect: cfg.coherentSelect ?? true,
      noReignite: cfg.noReignite ?? true,
      localSourceWeights: cfg.localSourceWeights,
      smoothObsModel: cfg.useSmoothObs && locoObs ? locoObs.folds[String(c)] : undefined,
      windUncertainty: windUnc,
      obsMode: mode,
    });
    if (windUnc && mode === "learned") hybridCache.set(c, out);
    return out;
  };

  const methods: MethodResult[] = [
    run("persistence", "1. Persistence baseline (no physics)", (c) =>
      forecastPersistence(world, thermal, "CAL01", c)),
    run("thermal_only", "2. Thermal-only spatial smoothing (no physics)", (c) =>
      forecastThermalOnly(world, thermal, "CAL01", c)),
    run("physics_only", "3. Physics-only ensemble", (c) =>
      forecastPhysicsOnly(world, spreadModel, weather, "CAL01", c, cfg, { ensembleSize: numParticles })),
    run("assim_legacy_global", "4. Legacy global PF (s=-0.20, 5-bin)", (c) =>
      forecastAssimilated(world, spreadModel, obsModel, weather, thermal, "CAL01", c, cfg, {
        numParticles,
        assimMode: "global",
        speedScaleOverride: -0.2,
        windUncertainty: true,
        obsMode: "learned",
      })),
    run("assim_hybrid_raw", `5. Hybrid assimilation (${assimMode}, LOCO obs, raw)`, (c) => runHybrid(c, true, "learned")),
    run("assim_full", `6. Hybrid assimilation + gated recal (${assimMode})`, (c) => {
      const fc = runHybrid(c, true, "learned");
      return recalDoc && recalDoc.method !== "none" ? applyForecastRecalibration(world, fc, recalDoc) : fc;
    }),
    run("assim_no_wind_unc", "7. Hybrid assimilation (wind uncertainty OFF)", (c) => runHybrid(c, false, "learned")),
    run("assim_quality_hint", "8. Global PF (quality_hint weighting)", (c) =>
      forecastAssimilated(world, spreadModel, obsModel, weather, thermal, "CAL01", c, cfg, {
        numParticles,
        assimMode: "global",
        windUncertainty: true,
        obsMode: "quality_hint",
      })),
  ];

  // Tempering sensitivity check (honest check whether stronger/weaker obs weight helps)
  const tempSweep = [0.015, 0.03, 0.05, 0.08, 0.15, 0.25].map((temp) => {
    const map = new Map<number, CutoffForecast>();
    for (const c of BLACKOUT_CUTOFFS) {
      map.set(c, forecastAssimilated(world, spreadModel, obsModel, weather, thermal, "CAL01", c, cfg, {
        numParticles: 150,
        windUncertainty: true,
        obsMode: "learned",
        obsTempering: temp,
      }));
    }
    const r = scoreMethod(`temp_${temp}`, `Tempering ${temp}`, map, truth);
    return {
      tempering: temp,
      ...r.meanAcrossHorizons,
      candNew3LogLoss: r.candidatePooled.new_affected_3.logLoss,
      candNew6LogLoss: r.candidatePooled.new_affected_6.logLoss,
      candNew6PrAuc: r.candidatePooled.new_affected_6.prAuc,
      affAuc: r.pooled.affected_now.rocAuc,
      burnAuc: r.pooled.burning_now.rocAuc,
    };
  });

  const phys = methods.find((m) => m.id === "physics_only")!;
  const assim = methods.find((m) => m.id === "assim_full")!;
  const noWind = methods.find((m) => m.id === "assim_no_wind_unc")!;
  const qh = methods.find((m) => m.id === "assim_quality_hint")!;

  const llDelta = Number((assim.meanAcrossHorizons.logLoss - phys.meanAcrossHorizons.logLoss).toFixed(4));
  const aucDelta = Number((assim.meanAcrossHorizons.rocAuc - phys.meanAcrossHorizons.rocAuc).toFixed(4));
  const c6LlDelta = Number((assim.candidatePooled.new_affected_6.logLoss - phys.candidatePooled.new_affected_6.logLoss).toFixed(4));
  const c6PrDelta = Number((assim.candidatePooled.new_affected_6.prAuc - phys.candidatePooled.new_affected_6.prAuc).toFixed(4));

  const honestSummary =
    assim.candidatePooled.new_affected_6.logLoss < phys.candidatePooled.new_affected_6.logLoss
      ? `On CAL01 candidate set (in-sample calibration, n=${assim.candidatePooled.new_affected_6.n} cell-cutoffs), full assimilation (${assimMode}) improves new_affected_6 log loss by ${Math.abs(c6LlDelta).toFixed(4)} (${phys.candidatePooled.new_affected_6.logLoss} -> ${assim.candidatePooled.new_affected_6.logLoss}) and PR-AUC by ${c6PrDelta >= 0 ? "+" : ""}${c6PrDelta.toFixed(4)} (${phys.candidatePooled.new_affected_6.prAuc} -> ${assim.candidatePooled.new_affected_6.prAuc}) over physics-only. Because CAL01 is the sole truth scenario, these scores are in-sample and blind performance may differ.`
      : `On CAL01 candidate set (in-sample calibration), full assimilation (${assimMode}) does NOT beat physics-only on new_affected_6 log loss (${assim.candidatePooled.new_affected_6.logLoss} vs ${phys.candidatePooled.new_affected_6.logLoss}).`;

  const doc = {
    source: "benchmark",
    dataLabel: "ORGANISER BENCHMARK (synthetic)",
    generatedAt: "2026-12-22T00:00:00Z",
    scenario: "CAL01",
    benchmarkNote:
      "PS 01 The Blackout: Wind Shift (official brief states Synthetic benchmark only). CAL01 is the sole calibration scenario; metrics use LOCO smooth observation folds per cutoff and the Phase D per-horizon gated recalibrator (n6 logit_shrunk, affected_now logit; n3/burning raw). Primary denominator for new_affected_3/6 is the candidate set (burnable && !affected_now, n=12,520 cell-cutoffs); pooled all-4,096 metrics are kept as secondary.",
    numParticles,
    assimMode,
    recalibrationMethod: recalDoc?.method ?? "none",
    thresholds: THRESHOLDS,
    calibratedConfig: {
      burnDuration: cfg.burnDuration,
      speedScale: cfg.speedScale,
      windUncertaintyScale: cfg.windUncertaintyScale,
      obsTempering: cfg.obsTempering,
      windStepStdDeg: cfg.windStepStdDeg,
      windStepStdSpeed: cfg.windStepStdSpeed,
    },
    honestSummary,
    comparisons: {
      candNew6LlDeltaVsPhysics: c6LlDelta,
      candNew6PrDeltaVsPhysics: c6PrDelta,
      assimVsPhysicsMeanLlDelta: llDelta,
      assimVsPhysicsMeanAucDelta: aucDelta,
      assimVsNoWindUncMeanLlDelta: Number((assim.meanAcrossHorizons.logLoss - noWind.meanAcrossHorizons.logLoss).toFixed(4)),
      assimVsQualityHintMeanLlDelta: Number((assim.meanAcrossHorizons.logLoss - qh.meanAcrossHorizons.logLoss).toFixed(4)),
    },
    methods,
    temperingSweep: tempSweep,
    perSourceExactAuc: obsModel.perSourceExactAuc,
    qualityHintDiagnostic: obsModel.qualityHintDiagnostic,
  };

  const repDir = path.join(process.cwd(), "reports", "blackout");
  fs.mkdirSync(repDir, { recursive: true });
  fs.writeFileSync(path.join(repDir, "evaluation.json"), `${JSON.stringify(doc, null, 2)}\n`, "utf-8");

  // Write human-readable evaluation.md (candidate-set primary, all-4,096 secondary)
  const lines: string[] = [
    "# PS1 The Blackout: Wind Shift - CAL01 Evaluation",
    "",
    "Data source: `benchmark` - **ORGANISER BENCHMARK (synthetic)** (brief states \"Synthetic benchmark only\").",
    `Particles: ${numParticles}. Assimilation mode: \`${assimMode}\`. Calibrated parameters (in-sample on CAL01): burnDuration=${cfg.burnDuration}, speedScale=${cfg.speedScale}, windUncertaintyScale=${cfg.windUncertaintyScale}, obsTempering=${cfg.obsTempering}.`,
    "",
    "> Note: CAL01 is the sole scenario with ground truth. Primary forecast metrics use the **candidate set** (`burnable && !affected_now`, pooled n=12,520 cell-cutoffs). Pooled all-4,096 metrics are included below as a secondary table. Volatile timings are omitted from committed JSON.",
    "",
    "## Primary Table: Candidate-Set Forecast Metrics (`burnable && !affected_now`)",
    "",
    "| Method | n3 AUC | n3 PR | n3 Brier | n3 BSS | n3 LL | E[n3]/Obs | n6 AUC | n6 PR | n6 Brier | n6 BSS | n6 LL | E[n6]/Obs |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ...methods.map((m) => {
      const a = m.candidatePooled.new_affected_3;
      const b = m.candidatePooled.new_affected_6;
      return `| ${m.label} | ${a.rocAuc.toFixed(4)} | ${a.prAuc.toFixed(4)} | ${a.brier.toFixed(4)} | ${a.brierSkill.toFixed(4)} | ${a.logLoss.toFixed(4)} | ${a.expectedSum.toFixed(0)}/${a.observedSum} | ${b.rocAuc.toFixed(4)} | ${b.prAuc.toFixed(4)} | ${b.brier.toFixed(4)} | ${b.brierSkill.toFixed(4)} | ${b.logLoss.toFixed(4)} | ${b.expectedSum.toFixed(0)}/${b.observedSum} |`;
    }),
    "",
    `Assessment: ${honestSummary}`,
    "",
    "## Candidate-Set Per-Cutoff Metrics (Full Assimilation vs Physics-Only)",
    "",
    "| Cutoff | Method | n3 AUC | n3 PR | n3 LL | n3 BSS | E[n3]/Obs | n6 AUC | n6 PR | n6 LL | n6 BSS | E[n6]/Obs |",
    "|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
  ];
  for (const c of BLACKOUT_CUTOFFS) {
    for (const m of [phys, assim, noWind, qh]) {
      const a = m.candidateByCutoff[c].new_affected_3;
      const b = m.candidateByCutoff[c].new_affected_6;
      lines.push(
        `| ${c} | ${m.id} | ${a.rocAuc.toFixed(4)} | ${a.prAuc.toFixed(4)} | ${a.logLoss.toFixed(4)} | ${a.brierSkill.toFixed(4)} | ${a.expectedSum.toFixed(0)}/${a.observedSum} | ${b.rocAuc.toFixed(4)} | ${b.prAuc.toFixed(4)} | ${b.logLoss.toFixed(4)} | ${b.brierSkill.toFixed(4)} | ${b.expectedSum.toFixed(0)}/${b.observedSum} |`,
      );
    }
  }
  lines.push(
    "",
    "## Reliability Table: `assim_full` Candidate-Set `new_affected_6`",
    "",
    "| Mean Pred | Obs Freq | Count |",
    "|---:|---:|---:|",
    ...assim.candidatePooled.new_affected_6.reliabilityBins.map(
      (b) => `| ${b.pred.toFixed(4)} | ${b.obs.toFixed(4)} | ${b.count} |`,
    ),
    "",
    `Near-front (distance <= 2 cells, n=${assim.candidateNearFrontNew6.n}): baseRate=${assim.candidateNearFrontNew6.baseRate.toFixed(4)}, E[n6]=${assim.candidateNearFrontNew6.expectedSum.toFixed(0)}/${assim.candidateNearFrontNew6.observedSum}, LL=${assim.candidateNearFrontNew6.logLoss.toFixed(4)}, Brier=${assim.candidateNearFrontNew6.brier.toFixed(4)}, BSS=${assim.candidateNearFrontNew6.brierSkill.toFixed(4)}.`,
    "",
    "## Distance-to-Front Breakdown (`assim_full`, `new_affected_6`)",
    "",
    "| Distance | Candidate Count | Observed New6 | Mean Pred | Missed (p < 0.1) Share |",
    "|---|---:|---:|---:|---:|",
    ...assim.distanceToFrontNew6.map(
      (d) => `| ${d.bucket} | ${d.count} | ${d.observedNew6} | ${d.meanPredNew6.toFixed(4)} | ${(100 * d.missedLt01Share).toFixed(1)}% |`,
    ),
    "",
    "## Secondary Table: All-4,096 Pooled Metrics (5 cutoffs x 4,096 = 20,480 rows)",
    "",
    "| Method | Mean ROC-AUC | Mean PR-AUC | Mean Brier | Mean Log Loss |",
    "|---|---:|---:|---:|---:|",
    ...methods.map(
      (m) => `| ${m.label} | ${m.meanAcrossHorizons.rocAuc.toFixed(4)} | ${m.meanAcrossHorizons.prAuc.toFixed(4)} | ${m.meanAcrossHorizons.brier.toFixed(4)} | ${m.meanAcrossHorizons.logLoss.toFixed(4)} |`,
    ),
    "",
    "## Per-Horizon All-4,096 Metrics",
    "",
    "| Method | Horizon | ROC-AUC | PR-AUC | Brier | BSS | Log Loss | Thr | F1 | Prec | Rec |",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
  );
  for (const m of methods) {
    for (const h of HORIZONS) {
      const bm = m.pooled[h];
      lines.push(
        `| ${m.id} | ${h} | ${bm.rocAuc.toFixed(4)} | ${bm.prAuc.toFixed(4)} | ${bm.brier.toFixed(4)} | ${bm.brierSkill.toFixed(4)} | ${bm.logLoss.toFixed(4)} | ${bm.threshold} | ${bm.f1.toFixed(4)} | ${bm.precision.toFixed(4)} | ${bm.recall.toFixed(4)} |`,
      );
    }
  }
  lines.push(
    "",
    "## Per-Source Sensor Reliability (Exact event_step == cutoff_step)",
    "",
    "| Source | Matched n | ROC-AUC | PR-AUC |",
    "|---|---:|---:|---:|",
    ...Object.entries(obsModel.perSourceExactAuc).map(([k, v]) => `| ${k} | ${v.n} | ${v.rocAuc.toFixed(4)} | ${v.prAuc.toFixed(4)} |`),
    "",
    "## quality_hint Diagnostic",
    "",
    "| Hint Bin | Count | MAE vs burning_now | Burning Rate |",
    "|---|---:|---:|---:|",
    ...obsModel.qualityHintDiagnostic.map((q) => `| ${q.label} | ${q.count} | ${q.maeVsBurning.toFixed(4)} | ${q.burningRate.toFixed(4)} |`),
    "",
    "## Observation Tempering Sweep (150 particles)",
    "",
    "| Tempering | Mean AUC | cand n3 LL | cand n6 LL | cand n6 PR | aff AUC | burn AUC |",
    "|---:|---:|---:|---:|---:|---:|---:|",
    ...tempSweep.map((t) => `| ${t.tempering} | ${t.rocAuc.toFixed(4)} | ${t.candNew3LogLoss.toFixed(4)} | ${t.candNew6LogLoss.toFixed(4)} | ${t.candNew6PrAuc.toFixed(4)} | ${t.affAuc.toFixed(4)} | ${t.burnAuc.toFixed(4)} |`),
    "",
  );

  fs.writeFileSync(path.join(repDir, "evaluation.md"), lines.join("\n"), "utf-8");
  console.log(`\n${honestSummary}`);
  console.log(`Wrote ${path.join(repDir, "evaluation.json")} and evaluation.md`);
}

main();
