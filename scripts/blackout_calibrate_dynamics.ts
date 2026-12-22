/**
 * Phase B: State-initialised dynamics calibration (CAL01 evaluation/calibration ONLY).
 * Never imported by blackout_predict.ts.
 *
 * Uses consecutive cutoff pairs (18->30, 30->42, 42->54, 54->66) started from the
 * TRUE fire state at c0, stepped 12 steps with cleaned full-scenario wind (historical
 * calibration, not a forecast), and scored against the TRUE affected & burning sets at c1.
 */
import fs from "node:fs";
import path from "node:path";
import { loadCalibratedBlackoutConfig, loadWeatherPackets } from "../src/lib/fireline/blackout/dataLoader";
import { buildLogisticPhysics } from "../src/lib/fireline/blackout/forecaster";
import { computeBinaryMetrics, extractCandidatePairs } from "../src/lib/fireline/blackout/metrics";
import { loadSpreadModel } from "../src/lib/fireline/blackout/spreadLogistic";
import { loadCal01Truth, type CutoffTruth } from "../src/lib/fireline/blackout/truthLoader";
import { BLACKOUT_CUTOFFS } from "../src/lib/fireline/blackout/types";
import { estimateWindUpToCutoff } from "../src/lib/fireline/blackout/windEstimator";
import { N, STATE } from "../src/lib/fireline/config";
import { mulberry32 } from "../src/lib/fireline/rng";
import { Simulator } from "../src/lib/fireline/sim";
import { fuelMoisture, type Weather } from "../src/lib/fireline/weather";
import { loadWorld } from "../src/lib/fireline/worldLoader";

const TRANSITIONS: ReadonlyArray<readonly [number, number]> = [
  [18, 30],
  [30, 42],
  [42, 54],
  [54, 66],
];

interface DynVariant {
  id: string;
  label: string;
  speedScale: number;
  burnDuration: number;
  burnDist?: "fixed" | "uniform" | "geometric";
  neighbourCombine?: "noisy_or" | "max" | "damped";
  neighbourDamp?: number;
  moistureScale?: number;
}

interface TransitionScore {
  from: number;
  to: number;
  candNew12LL: number;
  candNew12Auc: number;
  candNew12Pr: number;
  candNew12Brier: number;
  candNew12BSS: number;
  expNew12: number;
  obsNew12: number;
  burnLL: number;
  burnAuc: number;
  expBurn: number;
  obsBurn: number;
  combinedLL: number;
}

function initSimFromTruth(
  sim: Simulator,
  tr: CutoffTruth,
  burnDuration: number,
  burnDist: "fixed" | "uniform" | "geometric",
  rng: () => number,
) {
  for (let i = 0; i < N; i++) {
    if (tr.burningNow[i] === 1) {
      sim.ignite(i);
      if (burnDist !== "geometric") {
        sim.timer[i] = 1 + Math.floor(rng() * Math.max(1, burnDuration));
      }
    } else if (tr.affectedNow[i] === 1) {
      sim.state[i] = STATE.BURNT;
    }
  }
}

function evalVariantOnTransitions(
  world: ReturnType<typeof loadWorld>,
  sm: ReturnType<typeof loadSpreadModel>,
  cfg: ReturnType<typeof loadCalibratedBlackoutConfig>,
  oracleWind: Weather[],
  truth: Map<number, CutoffTruth>,
  v: DynVariant,
  M = 60,
): TransitionScore[] {
  const params = buildLogisticPhysics(sm, cfg, {
    speedScaleOverride: v.speedScale,
    burnDurationOverride: v.burnDuration,
    burnDist: v.burnDist ?? "fixed",
    neighbourCombine: v.neighbourCombine ?? "noisy_or",
    neighbourDamp: v.neighbourDamp ?? 1,
    moistureScale: v.moistureScale ?? 0,
  });
  const scores: TransitionScore[] = [];
  for (const [c0, c1] of TRANSITIONS) {
    const t0 = truth.get(c0)!;
    const t1 = truth.get(c1)!;
    const pAff = new Float32Array(N);
    const pBurn = new Float32Array(N);
    for (let m = 0; m < M; m++) {
      const rng = mulberry32(4100 + m * 53 + c0 * 17);
      const sim = new Simulator(world, params, 8100 + m * 29 + c0 * 7, oracleWind[c0]);
      sim.record = false;
      initSimFromTruth(sim, t0, v.burnDuration, v.burnDist ?? "fixed", rng);
      for (let step = c0; step < c1; step++) {
        sim.setWeather(oracleWind[step]);
        sim.step();
      }
      for (let i = 0; i < N; i++) {
        const s = sim.state[i];
        if (s === STATE.BURNING) {
          pBurn[i] += 1 / M;
          pAff[i] += 1 / M;
        } else if (s === STATE.BURNT || s === STATE.SUPPRESSED) {
          pAff[i] += 1 / M;
        }
      }
    }
    const cand = extractCandidatePairs(t1.affectedNow, pAff, t0.affectedNow, t0.burnable);
    const mNew = computeBinaryMetrics(cand.y, cand.p, 0.3);
    let expNew = 0;
    let obsNew = 0;
    for (let k = 0; k < cand.y.length; k++) {
      expNew += cand.p[k];
      obsNew += cand.y[k];
    }
    const byY: number[] = [];
    const byP: number[] = [];
    let expBurn = 0;
    let obsBurn = 0;
    for (let i = 0; i < N; i++) {
      if (t1.burnable[i] > 0) {
        byY.push(t1.burningNow[i]);
        byP.push(pBurn[i]);
        expBurn += pBurn[i];
        obsBurn += t1.burningNow[i];
      }
    }
    const mBurn = computeBinaryMetrics(byY, byP, 0.3);
    scores.push({
      from: c0,
      to: c1,
      candNew12LL: mNew.logLoss,
      candNew12Auc: mNew.rocAuc,
      candNew12Pr: mNew.prAuc,
      candNew12Brier: mNew.brier,
      candNew12BSS: mNew.brierSkill,
      expNew12: Number(expNew.toFixed(1)),
      obsNew12: obsNew,
      burnLL: mBurn.logLoss,
      burnAuc: mBurn.rocAuc,
      expBurn: Number(expBurn.toFixed(1)),
      obsBurn,
      combinedLL: Number((mNew.logLoss + 0.5 * mBurn.logLoss).toFixed(4)),
    });
  }
  return scores;
}

function evalVariantOn6StepCutoffs(
  world: ReturnType<typeof loadWorld>,
  sm: ReturnType<typeof loadSpreadModel>,
  cfg: ReturnType<typeof loadCalibratedBlackoutConfig>,
  oracleWind: Weather[],
  truth: Map<number, CutoffTruth>,
  v: DynVariant,
  M = 80,
) {
  const params = buildLogisticPhysics(sm, cfg, {
    speedScaleOverride: v.speedScale,
    burnDurationOverride: v.burnDuration,
    burnDist: v.burnDist ?? "fixed",
    neighbourCombine: v.neighbourCombine ?? "noisy_or",
    neighbourDamp: v.neighbourDamp ?? 1,
    moistureScale: v.moistureScale ?? 0,
  });
  const byCutoff: Record<number, { n3LL: number; n6LL: number; n6Auc: number; n6Pr: number; exp6: number; obs6: number }> = {};
  const y3: number[] = [];
  const p3: number[] = [];
  const y6: number[] = [];
  const p6: number[] = [];
  for (const c of BLACKOUT_CUTOFFS) {
    const tr = truth.get(c)!;
    const c3 = new Float32Array(N);
    const c6 = new Float32Array(N);
    for (let m = 0; m < M; m++) {
      const rng = mulberry32(1234 + 31 * m + c);
      const sim = new Simulator(world, params, 777 + m * 13 + c, oracleWind[c]);
      sim.record = false;
      initSimFromTruth(sim, tr, v.burnDuration, v.burnDist ?? "fixed", rng);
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
    const ca3 = extractCandidatePairs(tr.newAffected3, c3, tr.affectedNow, tr.burnable);
    const ca6 = extractCandidatePairs(tr.newAffected6, c6, tr.affectedNow, tr.burnable);
    y3.push(...ca3.y);
    p3.push(...ca3.p);
    y6.push(...ca6.y);
    p6.push(...ca6.p);
    const m3 = computeBinaryMetrics(ca3.y, ca3.p, 0.3);
    const m6 = computeBinaryMetrics(ca6.y, ca6.p, 0.3);
    byCutoff[c] = {
      n3LL: m3.logLoss,
      n6LL: m6.logLoss,
      n6Auc: m6.rocAuc,
      n6Pr: m6.prAuc,
      exp6: Number(ca6.p.reduce((a, b) => a + b, 0).toFixed(1)),
      obs6: ca6.y.reduce((a, b) => a + b, 0),
    };
  }
  const m3 = computeBinaryMetrics(y3, p3, 0.3);
  const m6 = computeBinaryMetrics(y6, p6, 0.3);
  return {
    new3: { auc: m3.rocAuc, pr: m3.prAuc, ll: m3.logLoss, bss: m3.brierSkill },
    new6: {
      auc: m6.rocAuc,
      pr: m6.prAuc,
      ll: m6.logLoss,
      bss: m6.brierSkill,
      exp: Number(p6.reduce((a, b) => a + b, 0).toFixed(1)),
      obs: y6.reduce((a, b) => a + b, 0),
    },
    byCutoff,
  };
}

const avg = (xs: number[]) => Number((xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(4));

function main() {
  const world = loadWorld();
  const sm = loadSpreadModel();
  const cfg = loadCalibratedBlackoutConfig();
  const pk = loadWeatherPackets("CAL01");
  const truth = loadCal01Truth();
  const full = estimateWindUpToCutoff(pk, 72, {
    defaultStepStdDirDeg: cfg.windStepStdDeg,
    defaultStepStdSpeed: cfg.windStepStdSpeed,
  });
  const oracleWind: Weather[] = full.steps.map((s) => ({
    speed: s.speedMs,
    dir: s.towardDeg,
    temp: s.tempC,
    rh: s.rhPct,
    moisture: fuelMoisture(s.rhPct, s.tempC),
  }));

  console.log("=== Phase B1: State-Initialised 12-Step Dynamics Grid (CAL01, M=50/cell) ===");
  const speeds = [-0.25, -0.2, -0.15, -0.1, -0.05, 0.0, 0.05, 0.1];
  const durs = [4, 5, 6, 7, 8];
  const grid: Array<{ speedScale: number; burnDuration: number; scores: TransitionScore[]; meanNew12LL: number; meanBurnLL: number; meanCombinedLL: number }> = [];

  for (const dur of durs) {
    for (const sp of speeds) {
      const scores = evalVariantOnTransitions(
        world, sm, cfg, oracleWind, truth,
        { id: `s${sp}_d${dur}`, label: `s=${sp},d=${dur}`, speedScale: sp, burnDuration: dur },
        50,
      );
      const meanNew12LL = avg(scores.map((s) => s.candNew12LL));
      const meanBurnLL = avg(scores.map((s) => s.burnLL));
      const meanCombinedLL = avg(scores.map((s) => s.combinedLL));
      grid.push({ speedScale: sp, burnDuration: dur, scores, meanNew12LL, meanBurnLL, meanCombinedLL });
    }
  }

  // LOCO selection over the 4 transitions
  const locoFolds = TRANSITIONS.map(([c0, c1], heldIdx) => {
    let best = grid[0];
    let bestTrain = Infinity;
    for (const g of grid) {
      const trMean = avg(g.scores.filter((_, i) => i !== heldIdx).map((s) => s.combinedLL));
      if (trMean < bestTrain) {
        bestTrain = trMean;
        best = g;
      }
    }
    return {
      transition: `${c0}->${c1}`,
      chosenSpeed: best.speedScale,
      chosenDur: best.burnDuration,
      trainCombinedLL: bestTrain,
      heldOut: best.scores[heldIdx],
    };
  });

  const bestGlobal = [...grid].sort((a, b) => a.meanCombinedLL - b.meanCombinedLL)[0];
  const bestNew12Only = [...grid].sort((a, b) => a.meanNew12LL - b.meanNew12LL)[0];
  console.log(`Best combined (new12 + 0.5*burn): speedScale=${bestGlobal.speedScale}, burnDuration=${bestGlobal.burnDuration}, new12LL=${bestGlobal.meanNew12LL}, burnLL=${bestGlobal.meanBurnLL}, combined=${bestGlobal.meanCombinedLL}`);
  console.log(`Best new12 only:                  speedScale=${bestNew12Only.speedScale}, burnDuration=${bestNew12Only.burnDuration}, new12LL=${bestNew12Only.meanNew12LL}`);
  console.log("LOCO folds:");
  for (const f of locoFolds) {
    console.log(`  held ${f.transition}: chosen s=${f.chosenSpeed}, d=${f.chosenDur} | held new12LL=${f.heldOut.candNew12LL} burnLL=${f.heldOut.burnLL} exp/obs=${f.heldOut.expNew12}/${f.heldOut.obsNew12}`);
  }

  // Compare old (-0.2, 6) vs new LOCO optimum
  const oldRef = { id: "old_calibrated", label: "Old from-ignition (s=-0.20, d=6)", speedScale: -0.2, burnDuration: 6 };
  const newRef = { id: "new_dynamics", label: `New state-init (s=${bestGlobal.speedScale}, d=${bestGlobal.burnDuration})`, speedScale: bestGlobal.speedScale, burnDuration: bestGlobal.burnDuration };

  const old12 = evalVariantOnTransitions(world, sm, cfg, oracleWind, truth, oldRef, 80);
  const new12 = evalVariantOnTransitions(world, sm, cfg, oracleWind, truth, newRef, 80);
  const old6 = evalVariantOn6StepCutoffs(world, sm, cfg, oracleWind, truth, oldRef, 80);
  const new6 = evalVariantOn6StepCutoffs(world, sm, cfg, oracleWind, truth, newRef, 80);
  const wins12 = new12.filter((s, i) => s.candNew12LL < old12[i].candNew12LL).length;
  const wins12Comb = new12.filter((s, i) => s.combinedLL < old12[i].combinedLL).length;
  const wins6 = BLACKOUT_CUTOFFS.filter((c) => new6.byCutoff[c].n6LL < old6.byCutoff[c].n6LL).length;
  console.log(`\nSide-by-side Old (-0.2,6) vs New (${bestGlobal.speedScale},${bestGlobal.burnDuration}):`);
  console.log(`  12-step new12LL: old=${avg(old12.map((x) => x.candNew12LL))} -> new=${avg(new12.map((x) => x.candNew12LL))} (wins=${wins12}/4, combined wins=${wins12Comb}/4)`);
  console.log(`  6-step true-state: old n6 LL=${old6.new6.ll} E=${old6.new6.exp}/${old6.new6.obs} -> new n6 LL=${new6.new6.ll} E=${new6.new6.exp}/${new6.new6.obs} (wins=${wins6}/5)`);

  // Phase B2: alternative neighbour-combination rules, burn distributions, and dynamic moisture test
  console.log("\n=== Phase B2: Neighbour-Combination, Burn-Distribution, Moisture Tests (M=80) ===");
  const baseSpeed = bestGlobal.speedScale;
  const baseDur = bestGlobal.burnDuration;
  const candidates: DynVariant[] = [
    { id: "baseline_noisy_or_fixed", label: "Baseline: noisy-OR + fixed dur", speedScale: baseSpeed, burnDuration: baseDur, neighbourCombine: "noisy_or", burnDist: "fixed" },
    { id: "nb_max", label: "Neighbour rule: max", speedScale: baseSpeed, burnDuration: baseDur, neighbourCombine: "max", burnDist: "fixed" },
    { id: "nb_damped_085", label: "Neighbour rule: damped (0.85)", speedScale: baseSpeed, burnDuration: baseDur, neighbourCombine: "damped", neighbourDamp: 0.85, burnDist: "fixed" },
    { id: "nb_damped_070", label: "Neighbour rule: damped (0.70)", speedScale: baseSpeed, burnDuration: baseDur, neighbourCombine: "damped", neighbourDamp: 0.7, burnDist: "fixed" },
    { id: "burn_uniform_4_8", label: "Burn dist: uniform [d-2, d+2]", speedScale: baseSpeed, burnDuration: baseDur, neighbourCombine: "noisy_or", burnDist: "uniform" },
    { id: "burn_geometric", label: "Burn dist: geometric (mean d)", speedScale: baseSpeed, burnDuration: baseDur, neighbourCombine: "noisy_or", burnDist: "geometric" },
    { id: "moist_scale_pos1", label: "Dynamic moisture +1.0 (unvalidated by transitions)", speedScale: baseSpeed, burnDuration: baseDur, moistureScale: 1.0 },
    { id: "moist_scale_pos2", label: "Dynamic moisture +2.0 (unvalidated by transitions)", speedScale: baseSpeed, burnDuration: baseDur, moistureScale: 2.0 },
    { id: "moist_scale_neg1", label: "Dynamic moisture -1.0 (unvalidated by transitions)", speedScale: baseSpeed, burnDuration: baseDur, moistureScale: -1.0 },
  ];

  const b2Results: Array<{
    id: string;
    label: string;
    meanNew12LL: number;
    meanBurnLL: number;
    meanCombinedLL: number;
    wins12NewVsBase: number;
    wins12CombVsBase: number;
    trueState6New3LL: number;
    trueState6New6LL: number;
    trueState6New6Auc: number;
    trueState6New6Pr: number;
    wins6VsBase: number;
    expNew6: number;
    obsNew6: number;
    accepted: boolean;
    scores12: TransitionScore[];
  }> = [];

  let baseRes12: TransitionScore[] | null = null;
  let baseRes6: ReturnType<typeof evalVariantOn6StepCutoffs> | null = null;
  for (const cand of candidates) {
    const s12 = evalVariantOnTransitions(world, sm, cfg, oracleWind, truth, cand, 80);
    const s6 = evalVariantOn6StepCutoffs(world, sm, cfg, oracleWind, truth, cand, 80);
    if (!baseRes12) {
      baseRes12 = s12;
      baseRes6 = s6;
    }
    const w12New = s12.filter((x, i) => x.candNew12LL < baseRes12![i].candNew12LL).length;
    const w12Comb = s12.filter((x, i) => x.combinedLL < baseRes12![i].combinedLL).length;
    const w6 = BLACKOUT_CUTOFFS.filter((c) => s6.byCutoff[c].n6LL < baseRes6!.byCutoff[c].n6LL).length;
    const accepted = cand.id !== "baseline_noisy_or_fixed" && w12Comb >= 3 && w6 >= 4;
    b2Results.push({
      id: cand.id,
      label: cand.label,
      meanNew12LL: avg(s12.map((x) => x.candNew12LL)),
      meanBurnLL: avg(s12.map((x) => x.burnLL)),
      meanCombinedLL: avg(s12.map((x) => x.combinedLL)),
      wins12NewVsBase: w12New,
      wins12CombVsBase: w12Comb,
      trueState6New3LL: s6.new3.ll,
      trueState6New6LL: s6.new6.ll,
      trueState6New6Auc: s6.new6.auc,
      trueState6New6Pr: s6.new6.pr,
      wins6VsBase: w6,
      expNew6: s6.new6.exp,
      obsNew6: s6.new6.obs,
      accepted,
      scores12: s12,
    });
    console.log(
      `  ${cand.id.padEnd(24)} 12-newLL=${avg(s12.map((x) => x.candNew12LL)).toFixed(4)} 12-burnLL=${avg(s12.map((x) => x.burnLL)).toFixed(4)} comb=${avg(s12.map((x) => x.combinedLL)).toFixed(4)} (w=${w12Comb}/4) | 6-n6LL=${s6.new6.ll.toFixed(4)} PR=${s6.new6.pr.toFixed(4)} (w=${w6}/5) E=${s6.new6.exp.toFixed(0)}/${s6.new6.obs} => ${cand.id === "baseline_noisy_or_fixed" ? "BASE" : accepted ? "ACCEPT" : "REJECT"}`,
    );
  }

  // Also test per-variant speedScale re-fit for max and damped_085 to check fairness
  console.log("\n=== Phase B2 fairness check: re-fit speedScale for max & damped_0.85 ===");
  const refitRows: Array<{ label: string; speedScale: number; meanNew12LL: number; meanBurnLL: number; meanCombinedLL: number; wins12CombVsBase: number; trueState6New6LL: number; wins6VsBase: number }> = [];
  for (const spec of [
    { id: "nb_max_refit", label: "max (re-fit speed)", neighbourCombine: "max" as const, neighbourDamp: 1, speeds: [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35] },
    { id: "nb_damped_085_refit", label: "damped 0.85 (re-fit speed)", neighbourCombine: "damped" as const, neighbourDamp: 0.85, speeds: [-0.05, 0.0, 0.05, 0.1, 0.15] },
  ]) {
    let bestRow: { sp: number; s12: TransitionScore[]; comb: number } | null = null;
    for (const sp of spec.speeds) {
      const s12 = evalVariantOnTransitions(
        world, sm, cfg, oracleWind, truth,
        { id: spec.id, label: spec.label, speedScale: sp, burnDuration: baseDur, neighbourCombine: spec.neighbourCombine, neighbourDamp: spec.neighbourDamp },
        60,
      );
      const comb = avg(s12.map((x) => x.combinedLL));
      if (!bestRow || comb < bestRow.comb) bestRow = { sp, s12, comb };
    }
    const s6 = evalVariantOn6StepCutoffs(
      world, sm, cfg, oracleWind, truth,
      { id: spec.id, label: spec.label, speedScale: bestRow!.sp, burnDuration: baseDur, neighbourCombine: spec.neighbourCombine, neighbourDamp: spec.neighbourDamp },
      80,
    );
    const w12 = bestRow!.s12.filter((x, i) => x.combinedLL < baseRes12![i].combinedLL).length;
    const w6 = BLACKOUT_CUTOFFS.filter((c) => s6.byCutoff[c].n6LL < baseRes6!.byCutoff[c].n6LL).length;
    refitRows.push({
      label: spec.label,
      speedScale: bestRow!.sp,
      meanNew12LL: avg(bestRow!.s12.map((x) => x.candNew12LL)),
      meanBurnLL: avg(bestRow!.s12.map((x) => x.burnLL)),
      meanCombinedLL: bestRow!.comb,
      wins12CombVsBase: w12,
      trueState6New6LL: s6.new6.ll,
      wins6VsBase: w6,
    });
    console.log(`  ${spec.label.padEnd(28)} best s=${bestRow!.sp} comb=${bestRow!.comb.toFixed(4)} (w=${w12}/4) | 6-n6LL=${s6.new6.ll.toFixed(4)} (w=${w6}/5)`);
  }

  const outDir = path.join(process.cwd(), "reports", "blackout");
  fs.mkdirSync(outDir, { recursive: true });
  const doc = {
    source: "benchmark",
    calibratedOn: "CAL01 (in-sample historical state-initialised transitions; 4 transitions 18->30, 30->42, 42->54, 54->66)",
    bestGlobal: { speedScale: bestGlobal.speedScale, burnDuration: bestGlobal.burnDuration, meanNew12LL: bestGlobal.meanNew12LL, meanBurnLL: bestGlobal.meanBurnLL, meanCombinedLL: bestGlobal.meanCombinedLL },
    bestNew12Only: { speedScale: bestNew12Only.speedScale, burnDuration: bestNew12Only.burnDuration, meanNew12LL: bestNew12Only.meanNew12LL },
    locoFolds,
    oldVsNew: {
      old: { speedScale: -0.2, burnDuration: 6, transitions: old12, sixStep: old6 },
      new: { speedScale: bestGlobal.speedScale, burnDuration: bestGlobal.burnDuration, transitions: new12, sixStep: new6 },
      wins12New: wins12,
      wins12Combined: wins12Comb,
      wins6Cutoff: wins6,
    },
    b2Variants: b2Results,
    b2RefitCheck: refitRows,
    gridSummary: grid.map((g) => ({
      speedScale: g.speedScale,
      burnDuration: g.burnDuration,
      meanNew12LL: g.meanNew12LL,
      meanBurnLL: g.meanBurnLL,
      meanCombinedLL: g.meanCombinedLL,
    })),
  };
  fs.writeFileSync(path.join(outDir, "dynamics_calibration.json"), `${JSON.stringify(doc, null, 2)}\n`, "utf-8");

  const lines = [
    "# Phase B: State-Initialised Dynamics Calibration (CAL01)",
    "",
    "Data source: `benchmark` (ORGANISER BENCHMARK - synthetic). Historical calibration using all cleaned weather packets up to step 72 (not a forecast).",
    "",
    "## B1: LOCO Folds (Consecutive 12-step Transitions)",
    "",
    "| Held Transition | Chosen speedScale | Chosen burnDuration | Train Combined LL | Held new12 LL | Held burn LL | E[new12]/Obs | E[burn]/Obs |",
    "|---|---:|---:|---:|---:|---:|---:|---:|",
    ...locoFolds.map(
      (f) => `| ${f.transition} | ${f.chosenSpeed} | ${f.chosenDur} | ${f.trainCombinedLL.toFixed(4)} | ${f.heldOut.candNew12LL.toFixed(4)} | ${f.heldOut.burnLL.toFixed(4)} | ${f.heldOut.expNew12}/${f.heldOut.obsNew12} | ${f.heldOut.expBurn}/${f.heldOut.obsBurn} |`,
    ),
    "",
    "## B3: Old (from-ignition) vs New (state-initialised) Side-by-Side",
    "",
    `- Old: \`speedScale=-0.2, burnDuration=6\` | 12-step new12 LL=${avg(old12.map((x) => x.candNew12LL)).toFixed(4)}, burn LL=${avg(old12.map((x) => x.burnLL)).toFixed(4)} | 6-step true-state new6 LL=${old6.new6.ll.toFixed(4)}, PR=${old6.new6.pr.toFixed(4)}, E[n6]=${old6.new6.exp}/${old6.new6.obs}`,
    `- New: \`speedScale=${bestGlobal.speedScale}, burnDuration=${bestGlobal.burnDuration}\` | 12-step new12 LL=${avg(new12.map((x) => x.candNew12LL)).toFixed(4)}, burn LL=${avg(new12.map((x) => x.burnLL)).toFixed(4)} | 6-step true-state new6 LL=${new6.new6.ll.toFixed(4)}, PR=${new6.new6.pr.toFixed(4)}, E[n6]=${new6.new6.exp}/${new6.new6.obs}`,
    `- Gate: wins ${wins12}/4 transitions on new12 LL, ${wins12Comb}/4 on combined LL, ${wins6}/5 cutoffs on 6-step true-state new6 LL.`,
    "",
    "## B2: Neighbour-Combination, Burn-Distribution, and Moisture Variants",
    "",
    "| Variant | 12-step new12 LL | 12-step burn LL | Combined LL | Wins (/4) | 6-step n3 LL | 6-step n6 LL | 6-step n6 PR | Wins (/5) | Verdict |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---|",
    ...b2Results.map(
      (r) => `| ${r.label} | ${r.meanNew12LL.toFixed(4)} | ${r.meanBurnLL.toFixed(4)} | ${r.meanCombinedLL.toFixed(4)} | ${r.wins12CombVsBase}/4 | ${r.trueState6New3LL.toFixed(4)} | ${r.trueState6New6LL.toFixed(4)} | ${r.trueState6New6Pr.toFixed(4)} | ${r.wins6VsBase}/5 | ${r.id === "baseline_noisy_or_fixed" ? "BASE" : r.accepted ? "ACCEPT" : "REJECT"} |`,
    ),
    "",
    "### Re-fit speedScale fairness check",
    "",
    "| Variant | Best speedScale | 12-step new12 LL | 12-step burn LL | Combined LL | Wins (/4) | 6-step n6 LL | Wins (/5) |",
    "|---|---:|---:|---:|---:|---:|---:|---:|",
    ...refitRows.map(
      (r) => `| ${r.label} | ${r.speedScale} | ${r.meanNew12LL.toFixed(4)} | ${r.meanBurnLL.toFixed(4)} | ${r.meanCombinedLL.toFixed(4)} | ${r.wins12CombVsBase}/4 | ${r.trueState6New6LL.toFixed(4)} | ${r.wins6VsBase}/5 |`,
    ),
    "",
  ];
  fs.writeFileSync(path.join(outDir, "dynamics_calibration.md"), lines.join("\n"), "utf-8");
  console.log(`\nWrote reports/blackout/dynamics_calibration.{json,md}`);
}

main();
