/**
 * EVALUATION & DIAGNOSTICS ONLY (reads CAL01 truth).
 * Never imported by blackout_predict.ts.
 * Produces reports/blackout/diagnostics.json and reports/blackout/diagnostics.md.
 */
import fs from "node:fs";
import path from "node:path";
import {
  loadCalibratedBlackoutConfig,
  loadThermalPackets,
  loadWeatherPackets,
} from "../src/lib/fireline/blackout/dataLoader";
import { buildLogisticPhysics, forecastPhysicsOnly } from "../src/lib/fireline/blackout/forecaster";
import { type BinaryMetrics, computeBinaryMetrics } from "../src/lib/fireline/blackout/metrics";
import { loadCal01Truth, type CutoffTruth } from "../src/lib/fireline/blackout/truthLoader";
import {
  BLACKOUT_CUTOFFS,
  dataToEngineRow,
  type CutoffForecast,
  type ThermalPacket,
} from "../src/lib/fireline/blackout/types";
import { estimateWindUpToCutoff } from "../src/lib/fireline/blackout/windEstimator";
import { FUEL_NAMES, GRID, N, STATE } from "../src/lib/fireline/config";
import { mulberry32 } from "../src/lib/fireline/rng";
import { Simulator } from "../src/lib/fireline/sim";
import { fuelMoisture, type Weather } from "../src/lib/fireline/weather";
import { loadWorld } from "../src/lib/fireline/worldLoader";
import type { World } from "../src/lib/fireline/world";

function computeBrierSkill(brier: number, baseRate: number): number {
  const ref = baseRate * (1 - baseRate);
  if (ref <= 1e-12) return 0;
  return Number((1 - brier / ref).toFixed(4));
}

export interface CandidateScore {
  n: number;
  baseRate: number;
  rocAuc: number;
  prAuc: number;
  brier: number;
  brierSkill: number;
  logLoss: number;
  f1: number;
  precision: number;
  recall: number;
  expectedSum: number;
  observedSum: number;
  reliabilityBins: BinaryMetrics["reliabilityBins"];
}

function scoreArrays(y: number[], p: number[], thr: number): CandidateScore {
  const m = computeBinaryMetrics(Float32Array.from(y), Float32Array.from(p), thr);
  let es = 0;
  let os = 0;
  for (let i = 0; i < y.length; i++) {
    es += p[i];
    os += y[i];
  }
  return {
    n: m.n,
    baseRate: m.baseRate,
    rocAuc: m.rocAuc,
    prAuc: m.prAuc,
    brier: m.brier,
    brierSkill: computeBrierSkill(m.brier, m.baseRate),
    logLoss: m.logLoss,
    f1: m.f1,
    precision: m.precision,
    recall: m.recall,
    expectedSum: Number(es.toFixed(1)),
    observedSum: os,
    reliabilityBins: m.reliabilityBins,
  };
}

function computeDistToAffected(tr: CutoffTruth): Int16Array {
  // Exact 8-neighbour (Chebyshev) BFS distance to true affected_now
  const dist = new Int16Array(N).fill(999);
  const q = new Int32Array(N);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < N; i++) {
    if (tr.affectedNow[i] === 1) {
      dist[i] = 0;
      q[tail++] = i;
    }
  }
  while (head < tail) {
    const cur = q[head++];
    const cy = (cur / GRID) | 0;
    const cx = cur % GRID;
    const nd = dist[cur] + 1;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= GRID) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx;
        if (nx < 0 || nx >= GRID) continue;
        const ni = ny * GRID + nx;
        if (dist[ni] > nd) {
          dist[ni] = nd;
          q[tail++] = ni;
        }
      }
    }
  }
  return dist;
}

function loadSubmissionForecasts(scenario: string): Map<number, CutoffForecast> | null {
  const abs = path.resolve("submission", `predictions_${scenario}.csv`);
  if (!fs.existsSync(abs)) return null;
  const lines = fs.readFileSync(abs, "utf-8").split(/\r?\n/);
  const map = new Map<number, CutoffForecast>();
  for (const c of BLACKOUT_CUTOFFS) {
    map.set(c, {
      scenarioId: scenario as CutoffForecast["scenarioId"],
      cutoffStep: c,
      pBurningNow: new Float32Array(N),
      pAffectedNow: new Float32Array(N),
      pNewAffected3: new Float32Array(N),
      pNewAffected6: new Float32Array(N),
    });
  }
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const cols = line.split(",");
    const cut = Number(cols[1]);
    const fc = map.get(cut);
    if (!fc) continue;
    const cid = Number(cols[2].slice(1));
    const dr = Math.floor(cid / GRID);
    const dc = cid % GRID;
    const idx = dataToEngineRow(dr, GRID) * GRID + dc;
    fc.pBurningNow[idx] = Number(cols[3]);
    fc.pAffectedNow[idx] = Number(cols[4]);
    fc.pNewAffected3[idx] = Number(cols[5]);
    fc.pNewAffected6[idx] = Number(cols[6]);
  }
  return map;
}

function evalCandidateSet(
  label: string,
  world: World,
  forecasts: Map<number, CutoffForecast>,
  truth: Map<number, CutoffTruth>,
) {
  const y3: number[] = [];
  const p3: number[] = [];
  const y6: number[] = [];
  const p6: number[] = [];
  const perCutoff: Record<number, { new3: CandidateScore; new6: CandidateScore }> = {};
  for (const c of BLACKOUT_CUTOFFS) {
    const tr = truth.get(c)!;
    const fc = forecasts.get(c)!;
    const a3: number[] = [];
    const b3: number[] = [];
    const a6: number[] = [];
    const b6: number[] = [];
    for (let i = 0; i < N; i++) {
      if (tr.affectedNow[i] === 0 && world.flam[i] > 0) {
        a3.push(tr.newAffected3[i]);
        b3.push(fc.pNewAffected3[i]);
        a6.push(tr.newAffected6[i]);
        b6.push(fc.pNewAffected6[i]);
      }
    }
    y3.push(...a3);
    p3.push(...b3);
    y6.push(...a6);
    p6.push(...b6);
    perCutoff[c] = { new3: scoreArrays(a3, b3, 0.3), new6: scoreArrays(a6, b6, 0.3) };
  }
  return {
    label,
    new3: scoreArrays(y3, p3, 0.3),
    new6: scoreArrays(y6, p6, 0.3),
    perCutoff,
  };
}

function runTrueState(
  label: string,
  world: World,
  sm: ReturnType<typeof import("../src/lib/fireline/blackout/spreadLogistic").loadSpreadModel>,
  cfg: ReturnType<typeof loadCalibratedBlackoutConfig>,
  truth: Map<number, CutoffTruth>,
  oracle: Weather[],
  speedScale: number,
  dur: number,
  windMode: "oracle" | "persist",
  M = 80,
) {
  const params = buildLogisticPhysics(sm, cfg, { speedScaleOverride: speedScale, burnDurationOverride: dur });
  const map = new Map<number, CutoffForecast>();
  for (const c of BLACKOUT_CUTOFFS) {
    const tr = truth.get(c)!;
    const c3 = new Float32Array(N);
    const c6 = new Float32Array(N);
    for (let m = 0; m < M; m++) {
      const rng = mulberry32(1234 + 31 * m + c);
      const sim = new Simulator(world, params, 777 + m * 13 + c, oracle[c]);
      sim.record = false;
      for (let i = 0; i < N; i++) {
        if (tr.burningNow[i] === 1) {
          sim.ignite(i);
          sim.timer[i] = 1 + Math.floor(rng() * dur);
        } else if (tr.affectedNow[i] === 1) {
          sim.state[i] = STATE.BURNT;
        }
      }
      for (let h = 1; h <= 6; h++) {
        sim.setWeather(windMode === "oracle" ? oracle[c + h - 1] : oracle[c - 1]);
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
    map.set(c, {
      scenarioId: "CAL01",
      cutoffStep: c,
      pBurningNow: Float32Array.from(tr.burningNow),
      pAffectedNow: Float32Array.from(tr.affectedNow),
      pNewAffected3: c3,
      pNewAffected6: c6,
    });
  }
  return evalCandidateSet(label, world, map, truth);
}

/** Phase C1: Oracle-observation bound (same cell coverage & timing as real sensors, true state observed). */
function runOracleObservationBound(
  world: World,
  sm: ReturnType<typeof import("../src/lib/fireline/blackout/spreadLogistic").loadSpreadModel>,
  cfg: ReturnType<typeof loadCalibratedBlackoutConfig>,
  thermalPackets: readonly ThermalPacket[],
  truth: Map<number, CutoffTruth>,
  oracle: Weather[],
  M = 80,
) {
  const params = buildLogisticPhysics(sm, cfg);
  const map = new Map<number, CutoffForecast>();
  for (const c of BLACKOUT_CUTOFFS) {
    const tr = truth.get(c)!;
    // Collect unique cells observed in [c-6, c] strictly with available_step <= c
    const obsCells = new Set<number>();
    for (const p of thermalPackets) {
      if (p.available_step <= c && p.event_step <= c && p.event_step >= c - 6) {
        obsCells.add(p.engine_row * GRID + p.engine_col);
      }
    }
    const c3 = new Float32Array(N);
    const c6 = new Float32Array(N);
    for (let m = 0; m < M; m++) {
      const rng = mulberry32(4321 + 19 * m + c);
      const sim = new Simulator(world, params, 991 + m * 17 + c, oracle[0]);
      sim.record = false;
      sim.ignite(dataToEngineRow(31, GRID) * GRID + 31);
      for (let t = 0; t < c; t++) {
        sim.setWeather(oracle[t]);
        sim.step();
      }
      // Insert EXACT true state only at observed sensor cells (upper bound for sensor coverage)
      sim.burnList = [];
      for (const idx of obsCells) {
        if (tr.burningNow[idx] === 1) {
          sim.state[idx] = STATE.BURNING;
          sim.timer[idx] = 1 + Math.floor(rng() * cfg.burnDuration);
        } else if (tr.affectedNow[idx] === 1) {
          sim.state[idx] = STATE.BURNT;
          sim.timer[idx] = 0;
        } else {
          sim.state[idx] = STATE.UNBURNED;
          sim.timer[idx] = 0;
        }
      }
      for (let i = 0; i < N; i++) {
        if (sim.state[i] === STATE.BURNING) sim.burnList.push(i);
      }
      const affNow = new Uint8Array(N);
      for (let i = 0; i < N; i++) {
        if (sim.state[i] === STATE.BURNING || sim.state[i] === STATE.BURNT) affNow[i] = 1;
      }
      for (let h = 1; h <= 6; h++) {
        sim.setWeather(oracle[c + h - 1]);
        sim.step();
        if (h === 3 || h === 6) {
          for (let i = 0; i < N; i++) {
            if (!affNow[i] && (sim.state[i] === STATE.BURNING || sim.state[i] === STATE.BURNT)) {
              (h === 3 ? c3 : c6)[i] += 1 / M;
            }
          }
        }
      }
    }
    map.set(c, {
      scenarioId: "CAL01",
      cutoffStep: c,
      pBurningNow: new Float32Array(N),
      pAffectedNow: new Float32Array(N),
      pNewAffected3: c3,
      pNewAffected6: c6,
    });
  }
  return evalCandidateSet("Oracle-obs bound (real sensor mask, oracle wind)", world, map, truth);
}

/** Simple LOCO logit recalibration (intercept + slope) on candidate-set logits. */
function logit(p: number): number {
  const c = Math.max(1e-5, Math.min(1 - 1e-5, p));
  return Math.log(c / (1 - c));
}
function sigmoid(x: number): number {
  if (x >= 35) return 1;
  if (x <= -35) return 0;
  return 1 / (1 + Math.exp(-x));
}
function fitPlatt(x: number[], y: number[]): { a: number; b: number } {
  // Newton-Raphson for 2-param logistic regression (a*x + b)
  let a = 1.0;
  let b = 0.0;
  for (let it = 0; it < 20; it++) {
    let g0 = 0;
    let g1 = 0;
    let h00 = 1e-6;
    let h01 = 0;
    let h11 = 1e-6;
    for (let i = 0; i < x.length; i++) {
      const p = sigmoid(a * x[i] + b);
      const w = p * (1 - p);
      const d = p - y[i];
      g0 += d * x[i];
      g1 += d;
      h00 += w * x[i] * x[i];
      h01 += w * x[i];
      h11 += w;
    }
    const det = h00 * h11 - h01 * h01;
    if (Math.abs(det) < 1e-12) break;
    const da = (h11 * g0 - h01 * g1) / det;
    const db = (-h01 * g0 + h00 * g1) / det;
    a -= da;
    b -= db;
    if (Math.abs(da) < 1e-6 && Math.abs(db) < 1e-6) break;
  }
  return { a, b };
}

function locoRecalibrate(
  world: World,
  forecasts: Map<number, CutoffForecast>,
  truth: Map<number, CutoffTruth>,
) {
  const recMap = new Map<number, CutoffForecast>();
  const folds: Record<number, { h3: { a: number; b: number }; h6: { a: number; b: number } }> = {};
  for (const held of BLACKOUT_CUTOFFS) {
    const x3: number[] = [];
    const y3: number[] = [];
    const x6: number[] = [];
    const y6: number[] = [];
    for (const c of BLACKOUT_CUTOFFS) {
      if (c === held) continue;
      const tr = truth.get(c)!;
      const fc = forecasts.get(c)!;
      for (let i = 0; i < N; i++) {
        if (tr.affectedNow[i] === 0 && world.flam[i] > 0) {
          x3.push(logit(fc.pNewAffected3[i]));
          y3.push(tr.newAffected3[i]);
          x6.push(logit(fc.pNewAffected6[i]));
          y6.push(tr.newAffected6[i]);
        }
      }
    }
    const f3 = fitPlatt(x3, y3);
    const f6 = fitPlatt(x6, y6);
    folds[held] = { h3: f3, h6: f6 };
    const src = forecasts.get(held)!;
    const pn3 = new Float32Array(N);
    const pn6 = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if (world.flam[i] <= 0) continue;
      pn3[i] = sigmoid(f3.a * logit(src.pNewAffected3[i]) + f3.b);
      pn6[i] = Math.max(pn3[i], sigmoid(f6.a * logit(src.pNewAffected6[i]) + f6.b));
    }
    recMap.set(held, {
      ...src,
      pNewAffected3: pn3,
      pNewAffected6: pn6,
    });
  }
  return { res: evalCandidateSet("Current assimilation + LOCO logit recalibration", world, recMap, truth), folds };
}

async function main() {
  const { loadSpreadModel } = await import("../src/lib/fireline/blackout/spreadLogistic");
  const world = loadWorld();
  const sm = loadSpreadModel();
  const cfg = loadCalibratedBlackoutConfig();
  const pk = loadWeatherPackets("CAL01");
  const tp = loadThermalPackets("CAL01");
  const truth = loadCal01Truth();

  const full = estimateWindUpToCutoff(pk, 72, {
    defaultStepStdDirDeg: cfg.windStepStdDeg,
    defaultStepStdSpeed: cfg.windStepStdSpeed,
  });
  const oracle: Weather[] = full.steps.map((s) => ({
    speed: s.speedMs,
    dir: s.towardDeg,
    temp: s.tempC,
    rh: s.rhPct,
    moisture: fuelMoisture(s.rhPct, s.tempC),
  }));

  const rows: Array<ReturnType<typeof evalCandidateSet>> = [];

  // 1. Current submitted predictions (if present)
  const sub = loadSubmissionForecasts("CAL01");
  if (sub) rows.push(evalCandidateSet("Current full assimilation (submitted)", world, sub, truth));

  // 2. Physics-only from ignition: estimated vs oracle wind (60 members)
  const physEst = new Map<number, CutoffForecast>();
  const physOra = new Map<number, CutoffForecast>();
  for (const c of BLACKOUT_CUTOFFS) {
    physEst.set(c, forecastPhysicsOnly(world, sm, pk, "CAL01", c, cfg, { ensembleSize: 60 }));
    physOra.set(c, forecastPhysicsOnly(world, sm, pk, "CAL01", c, cfg, { ensembleSize: 60, oracleWind: oracle }));
  }
  rows.push(evalCandidateSet("Physics-only from ignition (est wind, M=60)", world, physEst, truth));
  rows.push(evalCandidateSet("Physics-only from ignition (oracle wind, M=60)", world, physOra, truth));

  // 3. True-state initialised runs (Section 5 reference implementation)
  rows.push(runTrueState("TRUE state, oracle wind, calibrated", world, sm, cfg, truth, oracle, cfg.speedScale, cfg.burnDuration, "oracle", 80));
  rows.push(runTrueState("TRUE state, persistent wind", world, sm, cfg, truth, oracle, cfg.speedScale, cfg.burnDuration, "persist", 80));
  rows.push(runTrueState("TRUE state, oracle wind, speedScale=0", world, sm, cfg, truth, oracle, 0, cfg.burnDuration, "oracle", 80));
  rows.push(runTrueState("TRUE state, oracle wind, speedScale=-0.1", world, sm, cfg, truth, oracle, -0.1, cfg.burnDuration, "oracle", 80));
  rows.push(runTrueState("TRUE state, oracle wind, speedScale=+0.3", world, sm, cfg, truth, oracle, 0.3, cfg.burnDuration, "oracle", 80));

  // 4. LOCO logit recalibration on submitted forecasts
  let recalFolds: unknown = null;
  if (sub) {
    const rec = locoRecalibrate(world, sub, truth);
    rows.push(rec.res);
    recalFolds = rec.folds;
  }

  // 5. Phase C1: Oracle-observation bound
  rows.push(runOracleObservationBound(world, sm, cfg, tp, truth, oracle, 80));

  // 6. Near-front (<=2 cells) reliability by land cover at cutoffs 54 & 66 + distance-to-front breakdown
  const nearFront: Record<string, Record<number, { n: number; obsRate6: number; predMean6: number }>> = {};
  const distMix: Record<string, { d1: number; d2: number; d3p: number; total: number; missedP10: number }> = {};
  const countCheck: Array<{ cutoff: number; expNew3: number; obsNew3: number; expNew6: number; obsNew6: number; fpOver03: number }> = [];

  if (sub) {
    for (const c of BLACKOUT_CUTOFFS) {
      const tr = truth.get(c)!;
      const fc = sub.get(c)!;
      const dist = computeDistToAffected(tr);
      let d1 = 0, d2 = 0, d3p = 0, missed = 0, e3 = 0, o3 = 0, e6 = 0, o6 = 0, fp03 = 0;
      for (let i = 0; i < N; i++) {
        if (tr.affectedNow[i] !== 0 || world.flam[i] <= 0) continue;
        e3 += fc.pNewAffected3[i];
        o3 += tr.newAffected3[i];
        e6 += fc.pNewAffected6[i];
        o6 += tr.newAffected6[i];
        if (tr.newAffected6[i] === 0 && fc.pNewAffected6[i] > 0.3) fp03++;
        if (tr.newAffected6[i] === 1) {
          if (dist[i] === 1) d1++;
          else if (dist[i] === 2) d2++;
          else d3p++;
          if (fc.pNewAffected6[i] < 0.1) missed++;
        }
        if ((c === 54 || c === 66) && dist[i] <= 2) {
          const fn = FUEL_NAMES[world.fuel[i]];
          nearFront[fn] ??= {};
          const slot = (nearFront[fn][c] ??= { n: 0, obsRate6: 0, predMean6: 0 });
          slot.n++;
          slot.obsRate6 += tr.newAffected6[i];
          slot.predMean6 += fc.pNewAffected6[i];
        }
      }
      for (const fn of Object.keys(nearFront)) {
        const s = nearFront[fn][c];
        if (s && s.n > 0 && (c === 54 || c === 66)) {
          s.obsRate6 = Number((s.obsRate6 / s.n).toFixed(3));
          s.predMean6 = Number((s.predMean6 / s.n).toFixed(3));
        }
      }
      const tot = d1 + d2 + d3p;
      distMix[String(c)] = {
        d1: Number((d1 / Math.max(1, tot)).toFixed(3)),
        d2: Number((d2 / Math.max(1, tot)).toFixed(3)),
        d3p: Number((d3p / Math.max(1, tot)).toFixed(3)),
        total: tot,
        missedP10: Number((missed / Math.max(1, tot)).toFixed(3)),
      };
      countCheck.push({ cutoff: c, expNew3: Math.round(e3), obsNew3: o3, expNew6: Math.round(e6), obsNew6: o6, fpOver03: fp03 });
    }
  }

  const candTotal = rows[0]?.new6.n ?? 12520;
  console.log(`=== CAL01 Candidate-Set Diagnostics (${candTotal.toLocaleString()} cell-cutoffs, burnable && !affected_now) ===`);
  for (const r of rows) {
    const byCut = BLACKOUT_CUTOFFS.map((c) => `${c}:${r.perCutoff[c].new6.rocAuc.toFixed(3)}`).join(" ");
    console.log(
      `${r.label.padEnd(48)} | n3 ${r.new3.rocAuc.toFixed(3)}/${r.new3.prAuc.toFixed(3)}/${r.new3.logLoss.toFixed(3)} | n6 ${r.new6.rocAuc.toFixed(3)}/${r.new6.prAuc.toFixed(3)}/${r.new6.logLoss.toFixed(3)} | E[n6] ${r.new6.expectedSum.toFixed(0)}/${r.new6.observedSum} | ${byCut}`,
    );
  }

  const outDir = path.resolve("reports", "blackout");
  fs.mkdirSync(outDir, { recursive: true });
  const doc = {
    definition: "Candidate set = burnable (flam > 0) AND unaffected at cutoff (affected_now == 0), pooled over CAL01 cutoffs [18,30,42,54,66].",
    note: "In-sample for CAL01 calibrated parameters; evaluation only. No timings stored for deterministic diffs.",
    experiments: rows,
    recalibrationFolds: recalFolds,
    nearFrontByLandCover: nearFront,
    distanceToFrontMix: distMix,
    expectedVsObservedCounts: countCheck,
  };
  fs.writeFileSync(path.join(outDir, "diagnostics.json"), `${JSON.stringify(doc, null, 2)}\n`, "utf-8");

  const md: string[] = [
    "# PS1 Blackout Diagnostics - Candidate-Set Decomposition (CAL01)",
    "",
    `Candidate set = cells burnable and unaffected at cutoff (pooled \`${candTotal.toLocaleString()}\` cell-cutoffs across \`[18, 30, 42, 54, 66]\`). All numbers are evaluation-only on \`CAL01\` (in-sample for calibrated dynamics).`,
    "",
    "## Experiment Comparison",
    "",
    "| Experiment | new_3 AUC | new_3 PR | new_3 LL | new_3 BSS | new_6 AUC | new_6 PR | new_6 LL | new_6 BSS | E[new_6] / Obs | new_6 AUC (18/30/42/54/66) |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|",
    ...rows.map((r) => {
      const bc = BLACKOUT_CUTOFFS.map((c) => r.perCutoff[c].new6.rocAuc.toFixed(3)).join("/");
      return `| ${r.label} | ${r.new3.rocAuc.toFixed(3)} | ${r.new3.prAuc.toFixed(3)} | ${r.new3.logLoss.toFixed(3)} | ${r.new3.brierSkill.toFixed(3)} | ${r.new6.rocAuc.toFixed(3)} | ${r.new6.prAuc.toFixed(3)} | ${r.new6.logLoss.toFixed(3)} | ${r.new6.brierSkill.toFixed(3)} | ${r.new6.expectedSum.toFixed(0)}/${r.new6.observedSum} | ${bc} |`;
    }),
    "",
    "## Expected vs Observed New Cells & False Alarms (submitted predictions)",
    "",
    "| Cutoff | E[new_3] | Obs new_3 | E[new_6] | Obs new_6 | False alarms (p_new6 > 0.3) |",
    "|---:|---:|---:|---:|---:|---:|",
    ...countCheck.map((c) => `| ${c.cutoff} | ${c.expNew3} | ${c.obsNew3} | ${c.expNew6} | ${c.obsNew6} | ${c.fpOver03} |`),
    "",
    "## Distance-to-Front Mix of True New Cells (new_affected_6)",
    "",
    "| Cutoff | Total | Dist 1 | Dist 2 | Dist >= 3 | Missed (p < 0.1) |",
    "|---:|---:|---:|---:|---:|---:|",
    ...Object.entries(distMix).map(([k, v]) => `| ${k} | ${v.total} | ${(v.d1 * 100).toFixed(1)}% | ${(v.d2 * 100).toFixed(1)}% | ${(v.d3p * 100).toFixed(1)}% | ${(v.missedP10 * 100).toFixed(1)}% |`),
    "",
    "## Near-Front (<= 2 cells) Reliability by Land Cover (new_affected_6, cutoffs 54 & 66)",
    "",
    "| Land cover | Cutoff | n | Observed rate | Mean predicted |",
    "|---|---:|---:|---:|---:|",
    ...Object.entries(nearFront).flatMap(([fn, byC]) =>
      Object.entries(byC).map(([c, s]) => `| ${fn} | ${c} | ${s.n} | ${s.obsRate6.toFixed(3)} | ${s.predMean6.toFixed(3)} |`),
    ),
    "",
  ];
  fs.writeFileSync(path.join(outDir, "diagnostics.md"), md.join("\n"), "utf-8");
  console.log(`Wrote ${path.join(outDir, "diagnostics.json")} and diagnostics.md`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
