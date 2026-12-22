/**
 * Phase E:
 *  - E1: Wind noise separation, per-station speed bias removal, and regime-switching drift
 *        tested both on direct 6-step wind forecast RMSE vs oracle AND on Phase C hybrid forecasts
 *        under the strict >= 4/5 cutoffs LOCO gate.
 *  - E2: Thermal reading vs burning age (t - ignitedAt) + source-stratified latency check.
 *
 * Writes reports/blackout/wind_age_ablation.{json,md}.
 */
import fs from "node:fs";
import path from "node:path";
import {
  loadCalibratedBlackoutConfig,
  loadThermalPackets,
  loadWeatherPackets,
} from "../src/lib/fireline/blackout/dataLoader";
import { buildLogisticPhysics } from "../src/lib/fireline/blackout/forecaster";
import { computeBinaryMetrics, extractCandidatePairs } from "../src/lib/fireline/blackout/metrics";
import { loadObservationModel } from "../src/lib/fireline/blackout/observationModel";
import { forecastAssimilated } from "../src/lib/fireline/blackout/particleFilter";
import type { SmoothObsModelDoc } from "../src/lib/fireline/blackout/smoothObsModel";
import { loadSpreadModel } from "../src/lib/fireline/blackout/spreadLogistic";
import { loadCal01Truth } from "../src/lib/fireline/blackout/truthLoader";
import { BLACKOUT_CUTOFFS } from "../src/lib/fireline/blackout/types";
import { estimateWindUpToCutoff, type WindEstimatorOptions } from "../src/lib/fireline/blackout/windEstimator";
import { GRID, N, STATE } from "../src/lib/fireline/config";
import { Simulator } from "../src/lib/fireline/sim";
import { loadWorld } from "../src/lib/fireline/worldLoader";

function circDiff(a: number, b: number): number {
  return ((a - b + 540) % 360) - 180;
}

function main() {
  const world = loadWorld();
  const sm = loadSpreadModel();
  const obsBin = loadObservationModel();
  const locoObs = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "reports", "blackout", "obs_smooth_loco.json"), "utf-8"),
  ) as { folds: Record<string, SmoothObsModelDoc> };
  const cfg = loadCalibratedBlackoutConfig();
  const weather = loadWeatherPackets("CAL01");
  const thermal = loadThermalPackets("CAL01");
  const truth = loadCal01Truth();

  // Reference oracle wind (diagnostics only)
  const oracle = estimateWindUpToCutoff(weather, 72, {
    defaultStepStdDirDeg: cfg.windStepStdDeg,
    defaultStepStdSpeed: cfg.windStepStdSpeed,
  });

  console.log("=== Phase E1: Wind Refinements (Direct Wind RMSE + Phase C Hybrid Forecasts, N=300) ===");
  const specs: Array<{ id: string; label: string; wOpts: Pick<WindEstimatorOptions, "stationBiasCorrect" | "separateObsNoise" | "regimeSwitching"> }> = [
    { id: "wind_base", label: "Baseline wind estimator", wOpts: {} },
    { id: "wind_bias", label: "+ per-station speed bias removal", wOpts: { stationBiasCorrect: true } },
    { id: "wind_sep", label: "+ obs/process noise separation", wOpts: { separateObsNoise: true } },
    { id: "wind_regime", label: "+ regime-switching drift cone", wOpts: { regimeSwitching: true } },
    { id: "wind_all", label: "+ all three combined", wOpts: { stationBiasCorrect: true, separateObsNoise: true, regimeSwitching: true } },
  ];

  const rows: Array<{
    id: string;
    label: string;
    speedRmse6: number;
    dirRmse6: number;
    n3Auc: number;
    n3Pr: number;
    n3LL: number;
    n6Auc: number;
    n6Pr: number;
    n6LL: number;
    n6Bss: number;
    winsLL: number;
    winsAuc: number;
    accepted: boolean;
  }> = [];

  let baseByC: Record<number, number> = {};
  let baseAucByC: Record<number, number> = {};

  for (const sp of specs) {
    const t0 = performance.now();
    // Direct 6-step deterministic wind RMSE vs oracle wind
    let spdSq = 0;
    let dirSq = 0;
    let cnt = 0;
    for (const c of BLACKOUT_CUTOFFS) {
      const est = estimateWindUpToCutoff(weather, c, {
        defaultStepStdDirDeg: cfg.windStepStdDeg,
        defaultStepStdSpeed: cfg.windStepStdSpeed,
        ...sp.wOpts,
      });
      for (let h = 1; h <= 6; h++) {
        const predSpd = Math.max(0.5, Math.min(20, est.steps[c].speedMs + est.driftSpeedPerStep * h));
        const predFrom = (est.steps[c].fromDeg + est.driftDirPerStep * h + 360) % 360;
        spdSq += (predSpd - oracle.steps[c + h].speedMs) ** 2;
        dirSq += circDiff(predFrom, oracle.steps[c + h].fromDeg) ** 2;
        cnt++;
      }
    }
    const speedRmse6 = Number(Math.sqrt(spdSq / cnt).toFixed(3));
    const dirRmse6 = Number(Math.sqrt(dirSq / cnt).toFixed(2));

    const y3: number[] = [], p3: number[] = [], y6: number[] = [], p6: number[] = [];
    const byC: Record<number, number> = {};
    const aucByC: Record<number, number> = {};
    for (const c of BLACKOUT_CUTOFFS) {
      const tr = truth.get(c)!;
      const fc = forecastAssimilated(world, sm, obsBin, weather, thermal, "CAL01", c, cfg, {
        numParticles: 300,
        assimMode: cfg.assimMode ?? "local",
        hybridGlobalTemp: cfg.hybridGlobalTemp ?? 0.05,
        localTempering: cfg.localTempering ?? 0.2,
        priorInflation: 0,
        isolatedInflation: 0,
        coherentSelect: true,
        noReignite: true,
        windUncertainty: true,
        smoothObsModel: locoObs.folds[String(c)],
        localSourceWeights: cfg.localSourceWeights,
        windEstimatorOpts: sp.wOpts,
      });
      const c3 = extractCandidatePairs(tr.newAffected3, fc.pNewAffected3, tr.affectedNow, tr.burnable);
      const c6 = extractCandidatePairs(tr.newAffected6, fc.pNewAffected6, tr.affectedNow, tr.burnable);
      y3.push(...c3.y); p3.push(...c3.p);
      y6.push(...c6.y); p6.push(...c6.p);
      const m6c = computeBinaryMetrics(c6.y, c6.p, 0.3);
      byC[c] = m6c.logLoss;
      aucByC[c] = m6c.rocAuc;
    }
    if (sp.id === "wind_base") {
      baseByC = byC;
      baseAucByC = aucByC;
    }
    const m3 = computeBinaryMetrics(y3, p3, 0.3);
    const m6 = computeBinaryMetrics(y6, p6, 0.3);
    const winsLL = BLACKOUT_CUTOFFS.filter((c) => byC[c] < baseByC[c]).length;
    const winsAuc = BLACKOUT_CUTOFFS.filter((c) => aucByC[c] > baseAucByC[c]).length;
    const accepted = sp.id !== "wind_base" && winsLL >= 4;
    rows.push({
      id: sp.id,
      label: sp.label,
      speedRmse6,
      dirRmse6,
      n3Auc: m3.rocAuc,
      n3Pr: m3.prAuc,
      n3LL: m3.logLoss,
      n6Auc: m6.rocAuc,
      n6Pr: m6.prAuc,
      n6LL: m6.logLoss,
      n6Bss: m6.brierSkill,
      winsLL,
      winsAuc,
      accepted,
    });
    console.log(
      `  ${sp.id.padEnd(14)} spdRMSE=${speedRmse6.toFixed(3)} dirRMSE=${dirRmse6.toFixed(1)} | n3=${m3.rocAuc.toFixed(3)}/${m3.prAuc.toFixed(3)}/${m3.logLoss.toFixed(3)} | n6=${m6.rocAuc.toFixed(3)}/${m6.prAuc.toFixed(3)}/${m6.logLoss.toFixed(3)} BSS=${m6.brierSkill.toFixed(3)} | wLL=${winsLL}/5 wA=${winsAuc}/5 => ${sp.id === "wind_base" ? "BASE" : accepted ? "ACCEPT" : "REJECT"} (${((performance.now() - t0) / 1000).toFixed(1)}s)`,
    );
  }

  // E2: Thermal reading vs burning age (using physics-ensemble mean age at exact cutoffs)
  console.log("\n=== Phase E2: Thermal Reading vs Filtered Burning Age (CAL01 exact burning cells) ===");
  const params = buildLogisticPhysics(sm, cfg, { speedScaleOverride: cfg.speedScale, burnDurationOverride: cfg.burnDuration });
  const ageSum = new Map<number, Float64Array>();
  const ageCnt = new Map<number, Float64Array>();
  const M_AGE = 40;
  for (const c of BLACKOUT_CUTOFFS) {
    ageSum.set(c, new Float64Array(N));
    ageCnt.set(c, new Float64Array(N));
  }
  for (let m = 0; m < M_AGE; m++) {
    const sim = new Simulator(world, params, 3300 + m * 17, { speed: oracle.steps[0].speedMs, dir: oracle.steps[0].towardDeg, temp: 25, rh: 45, moisture: 0.2 });
    sim.record = false;
    sim.ignite(32 * GRID + 31); // C2015
    for (let t = 0; t <= 66; t++) {
      if (t > 0) {
        const ws = oracle.steps[t - 1];
        sim.setWeather({ speed: ws.speedMs, dir: ws.towardDeg, temp: ws.tempC, rh: ws.rhPct, moisture: 0.2 });
        sim.step();
      }
      if ((BLACKOUT_CUTOFFS as readonly number[]).includes(t)) {
        const sArr = ageSum.get(t)!;
        const cArr = ageCnt.get(t)!;
        for (let i = 0; i < N; i++) {
          if (sim.state[i] === STATE.BURNING && sim.ignitedAt[i] >= 0) {
            sArr[i] += t - sim.ignitedAt[i];
            cArr[i] += 1;
          }
        }
      }
    }
  }
  const agePairs: Array<{ age: number; z: number; src: string }> = [];
  for (const p of thermal) {
    const tr = truth.get(p.event_step);
    if (!tr || !Number.isFinite(p.thermal_norm) || p.thermal_norm < 0 || p.thermal_norm > 1) continue;
    const idx = p.engine_row * GRID + p.engine_col;
    if (!tr.burningNow[idx]) continue;
    const cnt = ageCnt.get(p.event_step)![idx];
    if (cnt < 3) continue;
    agePairs.push({ age: ageSum.get(p.event_step)![idx] / cnt, z: p.thermal_norm, src: p.source_id });
  }
  const buckets = [
    { label: "age [0, 1.5)", lo: 0, hi: 1.5 },
    { label: "age [1.5, 3.0)", lo: 1.5, hi: 3.0 },
    { label: "age [3.0, 4.5)", lo: 3.0, hi: 4.5 },
    { label: "age [4.5, 6.5]", lo: 4.5, hi: 6.5 },
  ].map((b) => {
    const sub = agePairs.filter((x) => x.age >= b.lo && x.age < b.hi);
    const meanZ = sub.length ? sub.reduce((s, x) => s + x.z, 0) / sub.length : 0;
    const sdZ = sub.length > 1 ? Math.sqrt(sub.reduce((s, x) => s + (x.z - meanZ) ** 2, 0) / (sub.length - 1)) : 0;
    return { label: b.label, n: sub.length, meanThermal: Number(meanZ.toFixed(4)), sdThermal: Number(sdZ.toFixed(4)) };
  });
  let corrR = 0;
  if (agePairs.length > 3) {
    const ma = agePairs.reduce((s, x) => s + x.age, 0) / agePairs.length;
    const mz = agePairs.reduce((s, x) => s + x.z, 0) / agePairs.length;
    let num = 0, da = 0, dz = 0;
    for (const x of agePairs) {
      num += (x.age - ma) * (x.z - mz);
      da += (x.age - ma) ** 2;
      dz += (x.z - mz) ** 2;
    }
    corrR = da > 0 && dz > 0 ? Number((num / Math.sqrt(da * dz)).toFixed(4)) : 0;
  }
  for (const b of buckets) {
    console.log(`  ${b.label.padEnd(16)} n=${String(b.n).padStart(3)} meanThermal=${b.meanThermal.toFixed(4)} sd=${b.sdThermal.toFixed(4)}`);
  }
  console.log(`  Linear correlation r=${corrR} (r^2=${(corrR * corrR).toFixed(4)}, n=${agePairs.length})`);

  // Source-stratified latency check (controlling for source_id!)
  console.log("\n=== Source-Stratified Latency Check (controlling for source_id) ===");
  const latBySrc: Array<{ source: string; latBucket: string; n: number; rocAuc: number }> = [];
  for (const sid of ["DRONE_A", "DRONE_B", "GROUND_A", "SAT_A"]) {
    for (const lb of [{ label: "0-1", lo: 0, hi: 1 }, { label: "2-4", lo: 2, hi: 4 }, { label: "5+", lo: 5, hi: 99 }]) {
      const y: number[] = [];
      const pr: number[] = [];
      for (const p of thermal) {
        if (p.source_id !== sid) continue;
        const tr = truth.get(p.event_step);
        if (!tr || !Number.isFinite(p.thermal_norm)) continue;
        const lat = p.available_step - p.event_step;
        if (lat < lb.lo || lat > lb.hi) continue;
        const idx = p.engine_row * GRID + p.engine_col;
        if (!tr.burnable[idx]) continue;
        y.push(tr.burningNow[idx]);
        pr.push(p.thermal_norm);
      }
      if (y.length >= 15 && y.some((v) => v === 1) && y.some((v) => v === 0)) {
        const auc = computeBinaryMetrics(y, pr, 0.5).rocAuc;
        latBySrc.push({ source: sid, latBucket: lb.label, n: y.length, rocAuc: auc });
        console.log(`  ${sid.padEnd(9)} lat=${lb.label.padEnd(4)} n=${String(y.length).padStart(3)} ROC-AUC=${auc.toFixed(4)}`);
      }
    }
  }

  const outDir = path.join(process.cwd(), "reports", "blackout");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, "wind_age_ablation.json"),
    `${JSON.stringify({ source: "benchmark", windRows: rows, thermalAge: { buckets, corrR, r2: Number((corrR * corrR).toFixed(4)), n: agePairs.length }, latencyBySource: latBySrc }, null, 2)}\n`,
    "utf-8",
  );
  const lines = [
    "# Phase E: Wind Model Refinements & Thermal Age Diagnostic (CAL01)",
    "",
    "Data source: `benchmark` (ORGANISER BENCHMARK - synthetic). Evaluated with Phase C hybrid config (`N=300`, LOCO smooth obs model).",
    "",
    "## E1: Wind Refinements (6-step RMSE vs Oracle + Candidate-Set Forecast Gate)",
    "",
    "| Variant | Speed RMSE (m/s) | Dir RMSE (deg) | n3 AUC/PR/LL | n6 AUC/PR/LL | BSS | Wins LL (/5) | Wins AUC (/5) | Verdict |",
    "|---|---:|---:|---|---|---:|---:|---:|---|",
    ...rows.map(
      (r) => `| ${r.label} | ${r.speedRmse6.toFixed(3)} | ${r.dirRmse6.toFixed(1)} | ${r.n3Auc.toFixed(3)}/${r.n3Pr.toFixed(3)}/${r.n3LL.toFixed(3)} | ${r.n6Auc.toFixed(3)}/${r.n6Pr.toFixed(3)}/${r.n6LL.toFixed(3)} | ${r.n6Bss.toFixed(3)} | ${r.winsLL}/5 | ${r.winsAuc}/5 | ${r.id === "wind_base" ? "BASE" : r.accepted ? "ACCEPT" : "REJECT"} |`,
    ),
    "",
    "## E2: Thermal Reading vs Filtered Burning Age",
    "",
    `Linear correlation across n=${agePairs.length} matched burning cells: r=${corrR}, r^2=${(corrR * corrR).toFixed(4)}.`,
    "",
    "| Age bucket (steps) | n | Mean thermal | Std |",
    "|---|---:|---:|---:|",
    ...buckets.map((b) => `| ${b.label} | ${b.n} | ${b.meanThermal.toFixed(4)} | ${b.sdThermal.toFixed(4)} |`),
    "",
    "## Source-Stratified Latency Check",
    "",
    "| Source | Latency (steps) | n | ROC-AUC |",
    "|---|---|---:|---:|",
    ...latBySrc.map((l) => `| ${l.source} | ${l.latBucket} | ${l.n} | ${l.rocAuc.toFixed(4)} |`),
    "",
  ];
  fs.writeFileSync(path.join(outDir, "wind_age_ablation.md"), lines.join("\n"), "utf-8");
  console.log("Wrote reports/blackout/wind_age_ablation.{json,md}");
}

main();
