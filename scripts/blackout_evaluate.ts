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
import { type BinaryMetrics, computeBinaryMetrics } from "../src/lib/fireline/blackout/metrics";
import { loadObservationModel } from "../src/lib/fireline/blackout/observationModel";
import { forecastAssimilated } from "../src/lib/fireline/blackout/particleFilter";
import { loadSpreadModel } from "../src/lib/fireline/blackout/spreadLogistic";
import { loadCal01Truth } from "../src/lib/fireline/blackout/truthLoader";
import { BLACKOUT_CUTOFFS, type CutoffForecast } from "../src/lib/fireline/blackout/types";
import { N } from "../src/lib/fireline/config";
import { loadWorld } from "../src/lib/fireline/worldLoader";

type HorizonKey = "burning_now" | "affected_now" | "new_affected_3" | "new_affected_6";
const HORIZONS: readonly HorizonKey[] = ["burning_now", "affected_now", "new_affected_3", "new_affected_6"];
const THRESHOLDS: Record<HorizonKey, number> = {
  burning_now: 0.5,
  affected_now: 0.5,
  new_affected_3: 0.3,
  new_affected_6: 0.3,
};

interface MethodResult {
  id: string;
  label: string;
  runtimeMs: number;
  pooled: Record<HorizonKey, BinaryMetrics>;
  meanAcrossHorizons: { rocAuc: number; prAuc: number; brier: number; logLoss: number };
  byCutoff: Record<number, Record<HorizonKey, BinaryMetrics> & { essMean?: number; essMin?: number; resampleCount?: number; fallbackUsed?: boolean }>;
}

function getArrays(fc: CutoffForecast, h: HorizonKey): Float32Array {
  if (h === "burning_now") return fc.pBurningNow;
  if (h === "affected_now") return fc.pAffectedNow;
  if (h === "new_affected_3") return fc.pNewAffected3;
  return fc.pNewAffected6;
}

function scoreMethod(
  id: string,
  label: string,
  forecasts: Map<number, CutoffForecast>,
  truth: ReturnType<typeof loadCal01Truth>,
  runtimeMs: number,
): MethodResult {
  const byCutoff: MethodResult["byCutoff"] = {};
  const pooledY: Record<HorizonKey, number[]> = { burning_now: [], affected_now: [], new_affected_3: [], new_affected_6: [] };
  const pooledP: Record<HorizonKey, number[]> = { burning_now: [], affected_now: [], new_affected_3: [], new_affected_6: [] };

  for (const c of BLACKOUT_CUTOFFS) {
    const fc = forecasts.get(c)!;
    const tr = truth.get(c)!;
    const entry: Record<string, unknown> = {};
    for (const h of HORIZONS) {
      const yArr = h === "burning_now" ? tr.burningNow : h === "affected_now" ? tr.affectedNow : h === "new_affected_3" ? tr.newAffected3 : tr.newAffected6;
      const pArr = getArrays(fc, h);
      entry[h] = computeBinaryMetrics(yArr, pArr, THRESHOLDS[h]);
      for (let i = 0; i < N; i++) {
        pooledY[h].push(yArr[i]);
        pooledP[h].push(pArr[i]);
      }
    }
    if (fc.essMean !== undefined) entry.essMean = fc.essMean;
    if (fc.essMin !== undefined) entry.essMin = fc.essMin;
    if (fc.resampleCount !== undefined) entry.resampleCount = fc.resampleCount;
    if (fc.fallbackUsed !== undefined) entry.fallbackUsed = fc.fallbackUsed;
    byCutoff[c] = entry as MethodResult["byCutoff"][number];
  }

  const pooled = {} as Record<HorizonKey, BinaryMetrics>;
  for (const h of HORIZONS) {
    pooled[h] = computeBinaryMetrics(pooledY[h], pooledP[h], THRESHOLDS[h]);
  }
  const avg = (k: "rocAuc" | "prAuc" | "brier" | "logLoss") =>
    Number((HORIZONS.reduce((s, h) => s + pooled[h][k], 0) / HORIZONS.length).toFixed(4));

  return {
    id,
    label,
    runtimeMs,
    pooled,
    meanAcrossHorizons: { rocAuc: avg("rocAuc"), prAuc: avg("prAuc"), brier: avg("brier"), logLoss: avg("logLoss") },
    byCutoff,
  };
}

function main() {
  const args = process.argv.slice(2);
  const particlesArg = args.find((a) => a.startsWith("--particles="));
  const numParticles = particlesArg ? Math.max(20, Number(particlesArg.split("=")[1])) : 300;

  const world = loadWorld();
  const spreadModel = loadSpreadModel();
  const obsModel = loadObservationModel();
  const cfg = loadCalibratedBlackoutConfig();
  const weather = loadWeatherPackets("CAL01");
  const thermal = loadThermalPackets("CAL01");
  const truth = loadCal01Truth();

  const run = (id: string, label: string, fn: (cutoff: number) => CutoffForecast): MethodResult => {
    const t0 = performance.now();
    const map = new Map<number, CutoffForecast>();
    for (const c of BLACKOUT_CUTOFFS) map.set(c, fn(c));
    const dt = Math.round(performance.now() - t0);
    const res = scoreMethod(id, label, map, truth, dt);
    console.log(
      `${id.padEnd(20)} meanAUC=${res.meanAcrossHorizons.rocAuc.toFixed(4)} meanPR=${res.meanAcrossHorizons.prAuc.toFixed(4)} meanBrier=${res.meanAcrossHorizons.brier.toFixed(4)} meanLL=${res.meanAcrossHorizons.logLoss.toFixed(4)} (${(dt / 1000).toFixed(1)}s)`,
    );
    return res;
  };

  console.log(`=== CAL01 Six-Method Evaluation (bo-6, particles=${numParticles}, calibrated on CAL01 in-sample) ===`);
  const methods: MethodResult[] = [
    run("persistence", "1. Persistence baseline (no physics)", (c) =>
      forecastPersistence(world, thermal, "CAL01", c)),
    run("thermal_only", "2. Thermal-only spatial smoothing (no physics)", (c) =>
      forecastThermalOnly(world, thermal, "CAL01", c)),
    run("physics_only", "3. Physics-only ensemble (bo-4)", (c) =>
      forecastPhysicsOnly(world, spreadModel, weather, "CAL01", c, cfg, { ensembleSize: numParticles })),
    run("assim_full", "4. Full assimilation (bo-6 PF)", (c) =>
      forecastAssimilated(world, spreadModel, obsModel, weather, thermal, "CAL01", c, cfg, {
        numParticles,
        windUncertainty: true,
        obsMode: "learned",
      })),
    run("assim_no_wind_unc", "5. Full assimilation (wind uncertainty OFF)", (c) =>
      forecastAssimilated(world, spreadModel, obsModel, weather, thermal, "CAL01", c, cfg, {
        numParticles,
        windUncertainty: false,
        obsMode: "learned",
      })),
    run("assim_quality_hint", "6. Full assimilation (quality_hint weighting)", (c) =>
      forecastAssimilated(world, spreadModel, obsModel, weather, thermal, "CAL01", c, cfg, {
        numParticles,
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
    const r = scoreMethod(`temp_${temp}`, `Tempering ${temp}`, map, truth, 0);
    return { tempering: temp, ...r.meanAcrossHorizons, affAuc: r.pooled.affected_now.rocAuc, burnAuc: r.pooled.burning_now.rocAuc };
  });

  const phys = methods.find((m) => m.id === "physics_only")!;
  const assim = methods.find((m) => m.id === "assim_full")!;
  const noWind = methods.find((m) => m.id === "assim_no_wind_unc")!;
  const qh = methods.find((m) => m.id === "assim_quality_hint")!;

  const llDelta = Number((assim.meanAcrossHorizons.logLoss - phys.meanAcrossHorizons.logLoss).toFixed(4));
  const aucDelta = Number((assim.meanAcrossHorizons.rocAuc - phys.meanAcrossHorizons.rocAuc).toFixed(4));
  const honestSummary =
    assim.meanAcrossHorizons.logLoss < phys.meanAcrossHorizons.logLoss
      ? `On CAL01 (in-sample calibration), full assimilation improves mean log-loss by ${Math.abs(llDelta).toFixed(4)} (${phys.meanAcrossHorizons.logLoss} -> ${assim.meanAcrossHorizons.logLoss}) and mean ROC-AUC by ${aucDelta >= 0 ? "+" : ""}${aucDelta.toFixed(4)} over physics-only. Because CAL01 is the only truth scenario, these scores are in-sample and blind performance may differ.`
      : `On CAL01 (in-sample calibration), full assimilation does NOT beat physics-only on mean log-loss (${assim.meanAcrossHorizons.logLoss} vs ${phys.meanAcrossHorizons.logLoss}, delta ${llDelta >= 0 ? "+" : ""}${llDelta.toFixed(4)}; mean ROC-AUC ${assim.meanAcrossHorizons.rocAuc} vs ${phys.meanAcrossHorizons.rocAuc}). Sparse sensor coverage (about 5% per source) and weak single-reading reliability limit how much thermal assimilation improves over the calibrated logistic physics backbone.`;

  const doc = {
    generatedAt: "2026-12-21T00:00:00Z",
    scenario: "CAL01",
    benchmarkNote: "PS 01 The Blackout: Wind Shift (official brief states Synthetic benchmark only). CAL01 is the sole calibration scenario; metrics below are in-sample for calibrated global parameters (LOCO-CV reported separately in reports/blackout/calibration.json).",
    numParticles,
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

  // Write human-readable evaluation.md
  const lines: string[] = [
    "# PS1 The Blackout: Wind Shift - CAL01 Evaluation",
    "",
    "Data source: `real` (organiser-supplied PS 01 benchmark; brief states \"Synthetic benchmark only\").",
    `Particles: ${numParticles}. Calibrated parameters (in-sample on CAL01): burnDuration=${cfg.burnDuration}, speedScale=${cfg.speedScale}, windUncertaintyScale=${cfg.windUncertaintyScale}, obsTempering=${cfg.obsTempering}.`,
    "",
    "> Note: CAL01 is the single scenario with ground truth. Global parameter LOCO-CV scores are recorded in `reports/blackout/calibration.json`. In-sample scores must not be quoted as blind-scenario performance.",
    "",
    "## Summary Across Horizons (Pooled over 5 cutoffs x 4,096 cells = 20,480 rows)",
    "",
    "| Method | Mean ROC-AUC | Mean PR-AUC | Mean Brier | Mean Log Loss | Runtime (s) |",
    "|---|---:|---:|---:|---:|---:|",
    ...methods.map(
      (m) => `| ${m.label} | ${m.meanAcrossHorizons.rocAuc.toFixed(4)} | ${m.meanAcrossHorizons.prAuc.toFixed(4)} | ${m.meanAcrossHorizons.brier.toFixed(4)} | ${m.meanAcrossHorizons.logLoss.toFixed(4)} | ${(m.runtimeMs / 1000).toFixed(1)} |`,
    ),
    "",
    `Assessment: ${honestSummary}`,
    "",
    "## Pooled Per-Horizon Metrics",
    "",
    "| Method | Horizon | ROC-AUC | PR-AUC | Brier | Log Loss | Thr | F1 | Prec | Rec |",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|",
  ];
  for (const m of methods) {
    for (const h of HORIZONS) {
      const bm = m.pooled[h];
      lines.push(`| ${m.id} | ${h} | ${bm.rocAuc.toFixed(4)} | ${bm.prAuc.toFixed(4)} | ${bm.brier.toFixed(4)} | ${bm.logLoss.toFixed(4)} | ${bm.threshold} | ${bm.f1.toFixed(4)} | ${bm.precision.toFixed(4)} | ${bm.recall.toFixed(4)} |`);
    }
  }
  lines.push(
    "",
    "## Per-Cutoff ROC-AUC / Log Loss (Full Assimilation vs Physics-Only)",
    "",
    "| Cutoff | Method | aff AUC | burn AUC | new3 AUC | new6 AUC | aff LL | burn LL | new3 LL | new6 LL | ESS mean/min |",
    "|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
  );
  for (const c of BLACKOUT_CUTOFFS) {
    for (const m of [phys, assim, noWind, qh]) {
      const r = m.byCutoff[c];
      const essStr = r.essMean !== undefined ? `${r.essMean}/${r.essMin}` : "-";
      lines.push(`| ${c} | ${m.id} | ${r.affected_now.rocAuc.toFixed(4)} | ${r.burning_now.rocAuc.toFixed(4)} | ${r.new_affected_3.rocAuc.toFixed(4)} | ${r.new_affected_6.rocAuc.toFixed(4)} | ${r.affected_now.logLoss.toFixed(4)} | ${r.burning_now.logLoss.toFixed(4)} | ${r.new_affected_3.logLoss.toFixed(4)} | ${r.new_affected_6.logLoss.toFixed(4)} | ${essStr} |`);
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
    "| Tempering | Mean ROC-AUC | Mean PR-AUC | Mean Brier | Mean Log Loss | aff AUC | burn AUC |",
    "|---:|---:|---:|---:|---:|---:|---:|",
    ...tempSweep.map((t) => `| ${t.tempering} | ${t.rocAuc.toFixed(4)} | ${t.prAuc.toFixed(4)} | ${t.brier.toFixed(4)} | ${t.logLoss.toFixed(4)} | ${t.affAuc.toFixed(4)} | ${t.burnAuc.toFixed(4)} |`),
    "",
  );

  fs.writeFileSync(path.join(repDir, "evaluation.md"), lines.join("\n"), "utf-8");
  console.log(`\n${honestSummary}`);
  console.log(`Wrote ${path.join(repDir, "evaluation.json")} and evaluation.md`);
}

main();
