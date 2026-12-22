/**
 * Phase C v2: Fast, rigorous ablation of coherent zero-inflation local assimilation,
 * hybrid (global PF + coherent local), windowed local, and global PF tempering/source weighting.
 * Strictly LOCO cross-fitted smooth contaminated-Gaussian observation model!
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
import { forecastAssimilated, type ParticleFilterOptions } from "../src/lib/fireline/blackout/particleFilter";
import type { SmoothObsModelDoc } from "../src/lib/fireline/blackout/smoothObsModel";
import { loadSpreadModel } from "../src/lib/fireline/blackout/spreadLogistic";
import { loadCal01Truth } from "../src/lib/fireline/blackout/truthLoader";
import { BLACKOUT_CUTOFFS, type CutoffForecast } from "../src/lib/fireline/blackout/types";
import { estimateWindUpToCutoff } from "../src/lib/fireline/blackout/windEstimator";
import { N, STATE } from "../src/lib/fireline/config";
import { mulberry32 } from "../src/lib/fireline/rng";
import { Simulator } from "../src/lib/fireline/sim";
import { fuelMoisture, type Weather } from "../src/lib/fireline/weather";
import { loadWorld } from "../src/lib/fireline/worldLoader";

interface EvalRow {
  id: string;
  label: string;
  numParticles: number;
  n3: { auc: number; pr: number; ll: number; brier: number; bss: number; exp: number; obs: number };
  n6: { auc: number; pr: number; ll: number; brier: number; bss: number; exp: number; obs: number };
  n6AucByCutoff: Record<number, number>;
  n6LlByCutoff: Record<number, number>;
  n3LlByCutoff: Record<number, number>;
  essMean: number;
  essMin: number;
  fallbacks: number;
  winsVsBaseN6LL: number;
  winsVsBaseN3LL: number;
  winsVsBaseN6AUC: number;
  gapClosedN6PR: number;
  gapClosedN6LL: number;
}

function scoreForecasts(forecasts: Map<number, CutoffForecast>, truth: ReturnType<typeof loadCal01Truth>) {
  const y3: number[] = [];
  const p3: number[] = [];
  const y6: number[] = [];
  const p6: number[] = [];
  const n6AucByCutoff: Record<number, number> = {};
  const n6LlByCutoff: Record<number, number> = {};
  const n3LlByCutoff: Record<number, number> = {};
  let essSum = 0;
  let essMin = Infinity;
  let fallbacks = 0;
  for (const c of BLACKOUT_CUTOFFS) {
    const fc = forecasts.get(c)!;
    const tr = truth.get(c)!;
    const c3 = extractCandidatePairs(tr.newAffected3, fc.pNewAffected3, tr.affectedNow, tr.burnable);
    const c6 = extractCandidatePairs(tr.newAffected6, fc.pNewAffected6, tr.affectedNow, tr.burnable);
    y3.push(...c3.y);
    p3.push(...c3.p);
    y6.push(...c6.y);
    p6.push(...c6.p);
    const m3c = computeBinaryMetrics(c3.y, c3.p, 0.3);
    const m6c = computeBinaryMetrics(c6.y, c6.p, 0.3);
    n3LlByCutoff[c] = m3c.logLoss;
    n6AucByCutoff[c] = m6c.rocAuc;
    n6LlByCutoff[c] = m6c.logLoss;
    essSum += fc.essMean ?? 0;
    if ((fc.essMin ?? Infinity) < essMin) essMin = fc.essMin ?? Infinity;
    if (fc.fallbackUsed) fallbacks++;
  }
  const m3 = computeBinaryMetrics(y3, p3, 0.3);
  const m6 = computeBinaryMetrics(y6, p6, 0.3);
  return {
    n3: { auc: m3.rocAuc, pr: m3.prAuc, ll: m3.logLoss, brier: m3.brier, bss: m3.brierSkill, exp: Number(p3.reduce((a, b) => a + b, 0).toFixed(0)), obs: y3.reduce((a, b) => a + b, 0) },
    n6: { auc: m6.rocAuc, pr: m6.prAuc, ll: m6.logLoss, brier: m6.brier, bss: m6.brierSkill, exp: Number(p6.reduce((a, b) => a + b, 0).toFixed(0)), obs: y6.reduce((a, b) => a + b, 0) },
    n6AucByCutoff,
    n6LlByCutoff,
    n3LlByCutoff,
    essMean: Number((essSum / BLACKOUT_CUTOFFS.length).toFixed(1)),
    essMin: Number((Number.isFinite(essMin) ? essMin : 0).toFixed(1)),
    fallbacks,
  };
}

function trueStateCeiling(
  world: ReturnType<typeof loadWorld>,
  sm: ReturnType<typeof loadSpreadModel>,
  cfg: ReturnType<typeof loadCalibratedBlackoutConfig>,
  oracleWind: Weather[],
  truth: ReturnType<typeof loadCal01Truth>,
) {
  const params = buildLogisticPhysics(sm, cfg, { speedScaleOverride: cfg.speedScale, burnDurationOverride: cfg.burnDuration });
  const forecasts = new Map<number, CutoffForecast>();
  const M = 80;
  for (const c of BLACKOUT_CUTOFFS) {
    const tr = truth.get(c)!;
    const c3 = new Float32Array(N);
    const c6 = new Float32Array(N);
    for (let m = 0; m < M; m++) {
      const rng = mulberry32(1234 + 31 * m + c);
      const sim = new Simulator(world, params, 777 + m * 13 + c, oracleWind[c]);
      sim.record = false;
      for (let i = 0; i < N; i++) {
        if (tr.burningNow[i]) {
          sim.ignite(i);
          sim.timer[i] = 1 + Math.floor(rng() * cfg.burnDuration);
        } else if (tr.affectedNow[i]) {
          sim.state[i] = STATE.BURNT;
        }
      }
      for (let h = 1; h <= 6; h++) {
        sim.setWeather(oracleWind[c + h - 1]);
        sim.step();
        if (h === 3 || h === 6) {
          for (let i = 0; i < N; i++) {
            if (!tr.affectedNow[i] && (sim.state[i] === STATE.BURNING || sim.state[i] === STATE.BURNT)) {
              (h === 3 ? c3 : c6)[i] += 1 / M;
            }
          }
        }
      }
    }
    forecasts.set(c, {
      scenarioId: "CAL01",
      cutoffStep: c,
      pBurningNow: Float32Array.from(tr.burningNow),
      pAffectedNow: Float32Array.from(tr.affectedNow),
      pNewAffected3: c3,
      pNewAffected6: c6,
    });
  }
  return scoreForecasts(forecasts, truth);
}

function main() {
  const world = loadWorld();
  const sm = loadSpreadModel();
  const obsBin = loadObservationModel();
  const locoDoc = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "reports", "blackout", "obs_smooth_loco.json"), "utf-8"),
  ) as { folds: Record<string, SmoothObsModelDoc> };
  const cfg = loadCalibratedBlackoutConfig();
  const weather = loadWeatherPackets("CAL01");
  const thermal = loadThermalPackets("CAL01");
  const truth = loadCal01Truth();

  const fullWind = estimateWindUpToCutoff(weather, 72, {
    defaultStepStdDirDeg: cfg.windStepStdDeg,
    defaultStepStdSpeed: cfg.windStepStdSpeed,
  });
  const oracleWind: Weather[] = fullWind.steps.map((s) => ({
    speed: s.speedMs,
    dir: s.towardDeg,
    temp: s.tempC,
    rh: s.rhPct,
    moisture: fuelMoisture(s.rhPct, s.tempC),
  }));

  const ceil = trueStateCeiling(world, sm, cfg, oracleWind, truth);
  console.log(`TRUE-state ceiling (s=${cfg.speedScale}, oracle wind): n3=${ceil.n3.auc.toFixed(3)}/${ceil.n3.pr.toFixed(3)}/${ceil.n3.ll.toFixed(3)} | n6=${ceil.n6.auc.toFixed(3)}/${ceil.n6.pr.toFixed(3)}/${ceil.n6.ll.toFixed(3)}`);

  const rows: EvalRow[] = [];
  let baseScore: ReturnType<typeof scoreForecasts> | null = null;
  const runtimes = new Map<string, number>();

  const runExp = (id: string, label: string, numParticles: number, optFn: (c: number) => ParticleFilterOptions) => {
    const t0 = performance.now();
    const forecasts = new Map<number, CutoffForecast>();
    for (const c of BLACKOUT_CUTOFFS) {
      forecasts.set(c, forecastAssimilated(world, sm, obsBin, weather, thermal, "CAL01", c, cfg, { numParticles, ...optFn(c) }));
    }
    const dtSec = Number(((performance.now() - t0) / 1000).toFixed(1));
    runtimes.set(id, dtSec);
    const sc = scoreForecasts(forecasts, truth);
    if (!baseScore) baseScore = sc;
    const w6 = BLACKOUT_CUTOFFS.filter((c) => sc.n6LlByCutoff[c] < baseScore!.n6LlByCutoff[c]).length;
    const w3 = BLACKOUT_CUTOFFS.filter((c) => sc.n3LlByCutoff[c] < baseScore!.n3LlByCutoff[c]).length;
    const w6a = BLACKOUT_CUTOFFS.filter((c) => sc.n6AucByCutoff[c] > baseScore!.n6AucByCutoff[c]).length;
    const gapPR = (sc.n6.pr - baseScore.n6.pr) / Math.max(1e-6, ceil.n6.pr - baseScore.n6.pr);
    const gapLL = (baseScore.n6.ll - sc.n6.ll) / Math.max(1e-6, baseScore.n6.ll - ceil.n6.ll);
    const row: EvalRow = {
      id,
      label,
      numParticles,
      ...sc,
      winsVsBaseN6LL: w6,
      winsVsBaseN3LL: w3,
      winsVsBaseN6AUC: w6a,
      gapClosedN6PR: Number((100 * gapPR).toFixed(1)),
      gapClosedN6LL: Number((100 * gapLL).toFixed(1)),
    };
    rows.push(row);
    const per = BLACKOUT_CUTOFFS.map((c) => `${c}:${sc.n6AucByCutoff[c].toFixed(3)}`).join(" ");
    console.log(
      `${id.padEnd(28)} N=${String(numParticles).padStart(4)} | n3 ${sc.n3.auc.toFixed(3)}/${sc.n3.pr.toFixed(3)}/${sc.n3.ll.toFixed(3)} | n6 ${sc.n6.auc.toFixed(3)}/${sc.n6.pr.toFixed(3)}/${sc.n6.ll.toFixed(3)} BSS=${sc.n6.bss.toFixed(3)} | w6=${w6}/5 wA=${w6a}/5 gapPR=${row.gapClosedN6PR}% gapLL=${row.gapClosedN6LL}% | E=${sc.n6.exp}/${sc.n6.obs} | ${per} (${dtSec}s)`,
    );
    return row;
  };

  console.log("\n=== Phase C v2: Coherent Zero-Inflation Local & Hybrid Assimilation (STRICT LOCO obs model) ===");
  // Reference baselines
  runExp("global_old_s020", "Legacy global PF (s=-0.20, 5-bin, t=0.05)", 300, () => ({
    assimMode: "global", windUncertainty: true, obsTempering: 0.05, speedScaleOverride: -0.2,
  }));
  runExp("global_b_s015", "Global PF (s=-0.15, 5-bin, t=0.05)", 300, () => ({
    assimMode: "global", windUncertainty: true, obsTempering: 0.05,
  }));

  // Screen coherent local assimilation with rho=0 (ZERO phantom corner spikes!), noReignite=true
  const M_SCR = 240;
  for (const temp of [0.15, 0.3, 0.5, 0.8, 1.0]) {
    runExp(`loc0_coh_t${temp}`, `Local rho=0 coherent noReig (mix, t=${temp})`, M_SCR, (c) => ({
      assimMode: "local",
      windUncertainty: true,
      localTempering: temp,
      priorInflation: 0,
      isolatedInflation: 0,
      coherentSelect: true,
      noReignite: true,
      smoothObsModel: locoDoc.folds[String(c)],
    }));
  }
  // Compare random vs coherent at t=0.5 rho=0 to isolate spatial coherence value
  runExp("loc0_rand_t0.5", "Local rho=0 random noReig (mix, t=0.5)", M_SCR, (c) => ({
    assimMode: "local",
    windUncertainty: true,
    localTempering: 0.5,
    priorInflation: 0,
    isolatedInflation: 0,
    coherentSelect: false,
    noReignite: true,
    smoothObsModel: locoDoc.folds[String(c)],
  }));
  // Compare windowed local (last 6 / last 12 steps only, rho=0, coherent)
  for (const w of [6, 12]) {
    runExp(`loc0_coh_w${w}_t0.8`, `Local rho=0 coherent W=${w} (mix, t=0.8)`, M_SCR, (c) => ({
      assimMode: "local",
      windUncertainty: true,
      localTempering: 0.8,
      priorInflation: 0,
      isolatedInflation: 0,
      coherentSelect: true,
      noReignite: true,
      localWindowSteps: w,
      smoothObsModel: locoDoc.folds[String(c)],
    }));
  }
  // Compare hybrid: global PF (t=0.05) + coherent local (rho=0, noReig)
  for (const lt of [0.25, 0.5, 0.8, 1.0]) {
    runExp(`hyb_g005_l${lt}`, `Hybrid global(0.05)+local(${lt}) rho=0 coh`, M_SCR, (c) => ({
      assimMode: "local",
      windUncertainty: true,
      hybridGlobalTemp: 0.05,
      localTempering: lt,
      priorInflation: 0,
      isolatedInflation: 0,
      coherentSelect: true,
      noReignite: true,
      smoothObsModel: locoDoc.folds[String(c)],
    }));
  }
  // Compare global smooth PF with higher tempering & windBiasWalk & windUnc=false
  runExp("global_mix_t0.05", "Global PF (mix, t=0.05)", M_SCR, (c) => ({
    assimMode: "global", windUncertainty: true, obsTempering: 0.05, smoothObsModel: locoDoc.folds[String(c)],
  }));
  runExp("global_mix_t0.08", "Global PF (mix, t=0.08)", M_SCR, (c) => ({
    assimMode: "global", windUncertainty: true, obsTempering: 0.08, smoothObsModel: locoDoc.folds[String(c)],
  }));
  runExp("global_mix_t0.05_nw", "Global PF (mix, t=0.05, windUnc=OFF)", M_SCR, (c) => ({
    assimMode: "global", windUncertainty: false, obsTempering: 0.05, smoothObsModel: locoDoc.folds[String(c)],
  }));
  runExp("global_mix_t0.05_bw", "Global PF (mix, t=0.05, windBiasWalk)", M_SCR, (c) => ({
    assimMode: "global", windUncertainty: true, windBiasWalk: true, obsTempering: 0.05, smoothObsModel: locoDoc.folds[String(c)],
  }));
  // Compare coherent local with windUnc=OFF and windBiasWalk
  const bestLocalOnly = [...rows.filter((r) => r.id.startsWith("loc0_coh_"))].sort((a, b) => a.n6.ll - b.n6.ll)[0];
  console.log(`\nBest local-only = ${bestLocalOnly.id} (n6 LL=${bestLocalOnly.n6.ll}, PR=${bestLocalOnly.n6.pr})`);
  runExp("loc0_best_nw", "Best local (windUnc=OFF)", M_SCR, (c) => ({
    assimMode: "local",
    windUncertainty: false,
    localTempering: bestLocalOnly.id.includes("w6") || bestLocalOnly.id.includes("w12") ? 0.8 : Number(bestLocalOnly.id.split("_t")[1]),
    localWindowSteps: bestLocalOnly.id.includes("w6") ? 6 : bestLocalOnly.id.includes("w12") ? 12 : undefined,
    priorInflation: 0,
    isolatedInflation: 0,
    coherentSelect: true,
    noReignite: true,
    smoothObsModel: locoDoc.folds[String(c)],
  }));
  runExp("loc0_best_bw", "Best local (windBiasWalk=ON)", M_SCR, (c) => ({
    assimMode: "local",
    windUncertainty: true,
    windBiasWalk: true,
    localTempering: bestLocalOnly.id.includes("w6") || bestLocalOnly.id.includes("w12") ? 0.8 : Number(bestLocalOnly.id.split("_t")[1]),
    localWindowSteps: bestLocalOnly.id.includes("w6") ? 6 : bestLocalOnly.id.includes("w12") ? 12 : undefined,
    priorInflation: 0,
    isolatedInflation: 0,
    coherentSelect: true,
    noReignite: true,
    smoothObsModel: locoDoc.folds[String(c)],
  }));

  // Evaluate overall best at N=600 and N=1000
  const bestOverall = [...rows].sort((a, b) => a.n6.ll - b.n6.ll)[0];
  console.log(`\nOverall winner on screening: ${bestOverall.id} (n6 AUC=${bestOverall.n6.auc} PR=${bestOverall.n6.pr} LL=${bestOverall.n6.ll}, w6=${bestOverall.winsVsBaseN6LL}/5, gapPR=${bestOverall.gapClosedN6PR}%)`);

  const winnerOpts = (c: number): ParticleFilterOptions => {
    const id = bestOverall.id;
    const smooth = locoDoc.folds[String(c)];
    if (id.startsWith("global_mix_")) {
      return {
        assimMode: "global",
        windUncertainty: !id.endsWith("_nw"),
        windBiasWalk: id.endsWith("_bw"),
        obsTempering: id.includes("t0.08") ? 0.08 : 0.05,
        smoothObsModel: smooth,
      };
    }
    if (id.startsWith("hyb_")) {
      return {
        assimMode: "local",
        hybridGlobalTemp: 0.05,
        windUncertainty: true,
        localTempering: Number(id.split("_l")[1]),
        priorInflation: 0,
        isolatedInflation: 0,
        coherentSelect: true,
        noReignite: true,
        smoothObsModel: smooth,
      };
    }
    const lt = id.includes("w6") || id.includes("w12") ? 0.8 : id.startsWith("loc0_best") ? (bestLocalOnly.id.includes("w") ? 0.8 : Number(bestLocalOnly.id.split("_t")[1])) : Number(id.split("_t")[1]);
    return {
      assimMode: "local",
      windUncertainty: !id.endsWith("_nw"),
      windBiasWalk: id.endsWith("_bw"),
      localTempering: lt,
      localWindowSteps: id.includes("w6") ? 6 : id.includes("w12") ? 12 : undefined,
      priorInflation: 0,
      isolatedInflation: 0,
      coherentSelect: true,
      noReignite: true,
      smoothObsModel: smooth,
    };
  };

  runExp("winner_N600", `Winner (${bestOverall.id}) N=600`, 600, winnerOpts);
  runExp("winner_N1000", `Winner (${bestOverall.id}) N=1000`, 1000, winnerOpts);

  const outDir = path.join(process.cwd(), "reports", "blackout");
  fs.mkdirSync(outDir, { recursive: true });
  const doc = {
    source: "benchmark",
    calibratedOn: "CAL01 (STRICT LOCO cross-fitted smooth obs model; Phase B speedScale=-0.15, dur=6)",
    ceiling: ceil,
    winnerId: bestOverall.id,
    rows,
  };
  fs.writeFileSync(path.join(outDir, "assim_ablation.json"), `${JSON.stringify(doc, null, 2)}\n`, "utf-8");

  const lines = [
    "# Phase C: Coherent Local & Hybrid Assimilation Ablation (CAL01, Cross-Fitted Obs Model)",
    "",
    "Data source: `benchmark` (ORGANISER BENCHMARK - synthetic). Smooth observation model is **strictly leave-one-cutoff-out cross-fitted**.",
    "",
    `TRUE-state ceiling (oracle wind, s=${cfg.speedScale}): new_3 AUC=${ceil.n3.auc.toFixed(3)} PR=${ceil.n3.pr.toFixed(3)} LL=${ceil.n3.ll.toFixed(3)} | new_6 AUC=${ceil.n6.auc.toFixed(3)} PR=${ceil.n6.pr.toFixed(3)} LL=${ceil.n6.ll.toFixed(3)}.`,
    "",
    "| Experiment | N | n3 AUC/PR/LL | n6 AUC/PR/LL | BSS | E[n6]/Obs | Wins LL (/5) | Wins AUC (/5) | Gap PR / LL | n6 AUC (18/30/42/54/66) | s |",
    "|---|---:|---|---|---:|---:|---:|---:|---|---|---:|",
    ...rows.map((r) => {
      const per = BLACKOUT_CUTOFFS.map((c) => r.n6AucByCutoff[c].toFixed(3)).join("/");
      return `| ${r.label} | ${r.numParticles} | ${r.n3.auc.toFixed(3)}/${r.n3.pr.toFixed(3)}/${r.n3.ll.toFixed(3)} | ${r.n6.auc.toFixed(3)}/${r.n6.pr.toFixed(3)}/${r.n6.ll.toFixed(3)} | ${r.n6.bss.toFixed(3)} | ${r.n6.exp}/${r.n6.obs} | ${r.winsVsBaseN6LL}/5 | ${r.winsVsBaseN6AUC}/5 | ${r.gapClosedN6PR}% / ${r.gapClosedN6LL}% | ${per} | ${(runtimes.get(r.id) ?? 0).toFixed(1)} |`;
    }),
    "",
  ];
  fs.writeFileSync(path.join(outDir, "assim_ablation.md"), lines.join("\n"), "utf-8");
  console.log(`\nWrote reports/blackout/assim_ablation.{json,md}`);
}

main();
