/**
 * Phase D: Per-horizon LOCO forecast recalibration & decision-threshold tuning (CAL01 ONLY).
 * Never imported by blackout_predict.ts. Saves winning coefficients to configs/blackout_recal.json.
 */
import fs from "node:fs";
import path from "node:path";
import {
  loadCalibratedBlackoutConfig,
  loadThermalPackets,
  loadWeatherPackets,
} from "../src/lib/fireline/blackout/dataLoader";
import {
  computeBinaryMetrics,
  computeDistToAffected,
  extractCandidatePairs,
} from "../src/lib/fireline/blackout/metrics";
import { loadObservationModel } from "../src/lib/fireline/blackout/observationModel";
import { forecastAssimilated } from "../src/lib/fireline/blackout/particleFilter";
import {
  applyForecastRecalibration,
  applyIsotonicCal,
  applyLogitCal,
  type HorizonIsoKnot,
  type HorizonLogitCal,
  logit,
  type RecalibrationDoc,
  sigmoid,
} from "../src/lib/fireline/blackout/recalibrator";
import type { SmoothObsModelDoc } from "../src/lib/fireline/blackout/smoothObsModel";
import { loadSpreadModel } from "../src/lib/fireline/blackout/spreadLogistic";
import { loadCal01Truth } from "../src/lib/fireline/blackout/truthLoader";
import { BLACKOUT_CUTOFFS, type CutoffForecast } from "../src/lib/fireline/blackout/types";
import { FUEL_NAMES, N } from "../src/lib/fireline/config";
import { loadWorld } from "../src/lib/fireline/worldLoader";

/** Fit 2-param logit recalibration (a + b*logit(p)) with optional L2 shrinkage toward (0, 1). */
function fitLogitCal(
  y: number[],
  p: number[],
  eps = 1e-4,
  keepZero = true,
  l2 = 0,
): { a: number; b: number } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < y.length; i++) {
    if (keepZero && p[i] <= 0) continue;
    xs.push(logit(p[i], eps));
    ys.push(y[i]);
  }
  let a = 0;
  let b = 1;
  const n = Math.max(1, xs.length);
  for (let it = 0; it < 25; it++) {
    let g0 = l2 * a;
    let g1 = l2 * (b - 1);
    let h00 = l2;
    let h01 = 0;
    let h11 = l2;
    for (let i = 0; i < xs.length; i++) {
      const q = sigmoid(a + b * xs[i]);
      const diff = q - ys[i];
      const w = Math.max(1e-6, q * (1 - q));
      g0 += diff;
      g1 += diff * xs[i];
      h00 += w;
      h01 += w * xs[i];
      h11 += w * xs[i] * xs[i];
    }
    const det = h00 * h11 - h01 * h01;
    if (Math.abs(det) < 1e-12) break;
    const da = (h11 * g0 - h01 * g1) / det;
    const db = (-h01 * g0 + h00 * g1) / det;
    a = Math.max(-4, Math.min(4, a - da));
    b = Math.max(0.25, Math.min(2.5, b - db));
    if (Math.abs(da) < 1e-6 && Math.abs(db) < 1e-6) break;
  }
  void n;
  return { a: Number(a.toFixed(4)), b: Number(b.toFixed(4)) };
}

/** Monotone Pool-Adjacent-Violators (PAV) with minimum block count so upper tail stays stable. */
function fitIsotonicMinBin(y: number[], p: number[], minBinCount = 60): HorizonIsoKnot[] {
  const pairs = p.map((x, i) => ({ x, y: y[i] })).sort((u, v) => u.x - v.x);
  const blocks: Array<{ xSum: number; ySum: number; cnt: number }> = [];
  for (const pt of pairs) {
    blocks.push({ xSum: pt.x, ySum: pt.y, cnt: 1 });
    while (blocks.length >= 2) {
      const b2 = blocks[blocks.length - 1];
      const b1 = blocks[blocks.length - 2];
      if (b1.ySum / b1.cnt > b2.ySum / b2.cnt) {
        b1.xSum += b2.xSum;
        b1.ySum += b2.ySum;
        b1.cnt += b2.cnt;
        blocks.pop();
      } else {
        break;
      }
    }
  }
  // Merge small adjacent blocks into neighbours to prevent step overfitting
  while (blocks.length > 2) {
    const smallIdx = blocks.findIndex((b) => b.cnt < minBinCount);
    if (smallIdx < 0) break;
    if (smallIdx === 0) {
      blocks[1].xSum += blocks[0].xSum;
      blocks[1].ySum += blocks[0].ySum;
      blocks[1].cnt += blocks[0].cnt;
      blocks.shift();
    } else {
      blocks[smallIdx - 1].xSum += blocks[smallIdx].xSum;
      blocks[smallIdx - 1].ySum += blocks[smallIdx].ySum;
      blocks[smallIdx - 1].cnt += blocks[smallIdx].cnt;
      blocks.splice(smallIdx, 1);
    }
  }
  return blocks.map((b) => ({
    x: Number((b.xSum / b.cnt).toFixed(5)),
    y: Number((b.ySum / b.cnt).toFixed(5)),
  }));
}

function bestF1Threshold(y: number[], p: number[]): number {
  let bestThr = 0.3;
  let bestF1 = -1;
  for (let thr = 0.1; thr <= 0.75; thr += 0.02) {
    const m = computeBinaryMetrics(y, p, thr);
    if (m.f1 > bestF1) {
      bestF1 = m.f1;
      bestThr = thr;
    }
  }
  return Number(bestThr.toFixed(2));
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

  const M = 600;
  console.log(`=== Phase D: Generating Phase C forecasts on CAL01 (N=${M}, STRICT LOCO smooth obs model) ===`);
  const forecasts = new Map<number, CutoffForecast>();
  for (const c of BLACKOUT_CUTOFFS) {
    const t0 = performance.now();
    const fc = forecastAssimilated(world, sm, obsBin, weather, thermal, "CAL01", c, cfg, {
      numParticles: M,
      assimMode: cfg.assimMode ?? "local",
      hybridGlobalTemp: cfg.hybridGlobalTemp ?? 0.05,
      localTempering: cfg.localTempering ?? 0.2,
      priorInflation: cfg.priorInflation ?? 0,
      isolatedInflation: cfg.isolatedInflation ?? 0,
      coherentSelect: cfg.coherentSelect ?? true,
      noReignite: cfg.noReignite ?? true,
      windUncertainty: true,
      smoothObsModel: locoObs.folds[String(c)],
      localSourceWeights: cfg.localSourceWeights,
    });
    forecasts.set(c, fc);
    console.log(`  cutoff ${c}: ESS=${fc.essMean}/${fc.essMin} fb=${fc.fallbackUsed} (${((performance.now() - t0) / 1000).toFixed(1)}s)`);
  }

  // Evaluate raw vs logit (keepZero=true/false) vs shrunken logit vs isotonic strictly via LOCO
  const evalHorizon = (hz: "new_affected_3" | "new_affected_6") => {
    const rawByC = new Map<number, { y: number[]; p: number[] }>();
    for (const c of BLACKOUT_CUTOFFS) {
      const tr = truth.get(c)!;
      const fc = forecasts.get(c)!;
      const yArr = hz === "new_affected_3" ? tr.newAffected3 : tr.newAffected6;
      const pArr = hz === "new_affected_3" ? fc.pNewAffected3 : fc.pNewAffected6;
      const ca = extractCandidatePairs(yArr, pArr, tr.affectedNow, tr.burnable);
      rawByC.set(c, { y: ca.y, p: ca.p });
    }

    const modes = [
      { id: "raw", label: "Raw (uncalibrated)" },
      { id: "logit_kz", label: "Logit (keepZero=true, l2=0)" },
      { id: "logit_eps", label: "Logit (eps=1e-4, keepZero=false)" },
      { id: "logit_shrunk", label: "Shrunken logit (keepZero=true, l2=50)" },
      { id: "isotonic", label: "Isotonic PAV (minBin=60)" },
    ] as const;

    const results: Array<{
      id: string;
      label: string;
      auc: number;
      pr: number;
      brier: number;
      bss: number;
      ll: number;
      exp: number;
      obs: number;
      winsLL: number;
      f1Fixed03: number;
      f1LocoThr: number;
      precLocoThr: number;
      recLocoThr: number;
      meanThr: number;
      byC: Record<number, number>;
    }> = [];

    const oofPreds = new Map<string, Map<number, number[]>>();
    let rawByCutoffLL: Record<number, number> = {};

    for (const mode of modes) {
      const allY: number[] = [];
      const allP: number[] = [];
      const predMap = new Map<number, number[]>();
      const byC: Record<number, number> = {};
      let thrSum = 0;
      let tpL = 0, fpL = 0, fnL = 0;

      for (const held of BLACKOUT_CUTOFFS) {
        const trY: number[] = [];
        const trP: number[] = [];
        for (const c of BLACKOUT_CUTOFFS) {
          if (c === held) continue;
          trY.push(...rawByC.get(c)!.y);
          trP.push(...rawByC.get(c)!.p);
        }
        const va = rawByC.get(held)!;
        let vaCal: number[];
        let trCal: number[];
        if (mode.id === "raw") {
          vaCal = va.p;
          trCal = trP;
        } else if (mode.id === "logit_kz") {
          const fit = fitLogitCal(trY, trP, 1e-4, true, 0);
          const cal: HorizonLogitCal = { ...fit, eps: 1e-4, keepZero: true, threshold: 0.3 };
          vaCal = va.p.map((v) => applyLogitCal(v, cal));
          trCal = trP.map((v) => applyLogitCal(v, cal));
        } else if (mode.id === "logit_eps") {
          const fit = fitLogitCal(trY, trP, 1e-4, false, 0);
          const cal: HorizonLogitCal = { ...fit, eps: 1e-4, keepZero: false, threshold: 0.3 };
          vaCal = va.p.map((v) => applyLogitCal(v, cal));
          trCal = trP.map((v) => applyLogitCal(v, cal));
        } else if (mode.id === "logit_shrunk") {
          const fit = fitLogitCal(trY, trP, 1e-4, true, 50);
          const cal: HorizonLogitCal = { ...fit, eps: 1e-4, keepZero: true, threshold: 0.3 };
          vaCal = va.p.map((v) => applyLogitCal(v, cal));
          trCal = trP.map((v) => applyLogitCal(v, cal));
        } else {
          const knots = fitIsotonicMinBin(trY, trP, 60);
          vaCal = va.p.map((v) => applyIsotonicCal(v, knots));
          trCal = trP.map((v) => applyIsotonicCal(v, knots));
        }

        const thr = bestF1Threshold(trY, trCal);
        thrSum += thr;
        for (let i = 0; i < va.y.length; i++) {
          if (vaCal[i] >= thr) {
            if (va.y[i]) tpL++;
            else fpL++;
          } else if (va.y[i]) {
            fnL++;
          }
        }

        predMap.set(held, vaCal);
        byC[held] = computeBinaryMetrics(va.y, vaCal, 0.3).logLoss;
        allY.push(...va.y);
        allP.push(...vaCal);
      }
      if (mode.id === "raw") rawByCutoffLL = byC;
      oofPreds.set(mode.id, predMap);
      const m = computeBinaryMetrics(allY, allP, 0.3);
      const pL = tpL + fpL > 0 ? tpL / (tpL + fpL) : 0;
      const rL = tpL + fnL > 0 ? tpL / (tpL + fnL) : 0;
      const f1L = pL + rL > 0 ? (2 * pL * rL) / (pL + rL) : 0;
      const wins = BLACKOUT_CUTOFFS.filter((c) => byC[c] < rawByCutoffLL[c]).length;
      results.push({
        id: mode.id,
        label: mode.label,
        auc: m.rocAuc,
        pr: m.prAuc,
        brier: m.brier,
        bss: m.brierSkill,
        ll: m.logLoss,
        exp: Number(allP.reduce((a, b) => a + b, 0).toFixed(0)),
        obs: allY.reduce((a, b) => a + b, 0),
        winsLL: wins,
        f1Fixed03: m.f1,
        f1LocoThr: Number(f1L.toFixed(4)),
        precLocoThr: Number(pL.toFixed(4)),
        recLocoThr: Number(rL.toFixed(4)),
        meanThr: Number((thrSum / BLACKOUT_CUTOFFS.length).toFixed(2)),
        byC,
      });
    }

    // Fit full 5-cutoff coefficients for blind deployment
    const fY: number[] = [];
    const fP: number[] = [];
    for (const c of BLACKOUT_CUTOFFS) {
      fY.push(...rawByC.get(c)!.y);
      fP.push(...rawByC.get(c)!.p);
    }
    const fitKz = fitLogitCal(fY, fP, 1e-4, true, 0);
    const fitEps = fitLogitCal(fY, fP, 1e-4, false, 0);
    const fitShr = fitLogitCal(fY, fP, 1e-4, true, 50);
    const knotsFull = fitIsotonicMinBin(fY, fP, 60);
    const thrFullKz = bestF1Threshold(fY, fP.map((v) => applyLogitCal(v, { ...fitKz, eps: 1e-4, keepZero: true, threshold: 0.3 })));
    const thrFullEps = bestF1Threshold(fY, fP.map((v) => applyLogitCal(v, { ...fitEps, eps: 1e-4, keepZero: false, threshold: 0.3 })));
    const thrFullShr = bestF1Threshold(fY, fP.map((v) => applyLogitCal(v, { ...fitShr, eps: 1e-4, keepZero: true, threshold: 0.3 })));

    console.log(`\n--- ${hz} LOCO recalibration ---`);
    for (const r of results) {
      console.log(
        `  ${r.id.padEnd(14)} AUC=${r.auc.toFixed(4)} PR=${r.pr.toFixed(4)} Brier=${r.brier.toFixed(4)} BSS=${r.bss.toFixed(4)} LL=${r.ll.toFixed(4)} wins=${r.winsLL}/5 E=${r.exp}/${r.obs} | F1@0.3=${r.f1Fixed03.toFixed(3)} F1@LOCO(${r.meanThr})=${r.f1LocoThr.toFixed(3)} (P=${r.precLocoThr.toFixed(3)} R=${r.recLocoThr.toFixed(3)})`,
      );
    }
    console.log(`  Full fit logit_kz=(a=${fitKz.a}, b=${fitKz.b}, thr=${thrFullKz}) logit_eps=(a=${fitEps.a}, b=${fitEps.b}, thr=${thrFullEps}) shrunk=(a=${fitShr.a}, b=${fitShr.b}, thr=${thrFullShr})`);

    return {
      results,
      oofPreds,
      fits: {
        logit_kz: { ...fitKz, eps: 1e-4, keepZero: true, threshold: thrFullKz },
        logit_eps: { ...fitEps, eps: 1e-4, keepZero: false, threshold: thrFullEps },
        logit_shrunk: { ...fitShr, eps: 1e-4, keepZero: true, threshold: thrFullShr },
        isotonic: knotsFull,
      },
    };
  };

  const h3 = evalHorizon("new_affected_3");
  const h6 = evalHorizon("new_affected_6");

  // Also test current-state recalibration (burning_now / affected_now) to confirm D1 rule
  const checkStateCal = (hz: "burning_now" | "affected_now") => {
    const rawC = new Map<number, { y: number[]; p: number[] }>();
    for (const c of BLACKOUT_CUTOFFS) {
      const tr = truth.get(c)!;
      const fc = forecasts.get(c)!;
      const y: number[] = [];
      const p: number[] = [];
      for (let i = 0; i < N; i++) {
        if (tr.burnable[i] > 0) {
          y.push(hz === "burning_now" ? tr.burningNow[i] : tr.affectedNow[i]);
          p.push(hz === "burning_now" ? fc.pBurningNow[i] : fc.pAffectedNow[i]);
        }
      }
      rawC.set(c, { y, p });
    }
    const fY: number[] = [];
    const fP: number[] = [];
    for (const c of BLACKOUT_CUTOFFS) {
      fY.push(...rawC.get(c)!.y);
      fP.push(...rawC.get(c)!.p);
    }
    const fullFit = fitLogitCal(fY, fP, 1e-4, false, 0);
    let rawLLSum = 0;
    let calLLSum = 0;
    let wins = 0;
    for (const held of BLACKOUT_CUTOFFS) {
      const trY: number[] = [];
      const trP: number[] = [];
      for (const c of BLACKOUT_CUTOFFS) {
        if (c === held) continue;
        trY.push(...rawC.get(c)!.y);
        trP.push(...rawC.get(c)!.p);
      }
      const fit = fitLogitCal(trY, trP, 1e-4, false, 0);
      const va = rawC.get(held)!;
      const lRaw = computeBinaryMetrics(va.y, va.p, 0.5).logLoss;
      const lCal = computeBinaryMetrics(va.y, va.p.map((v) => applyLogitCal(v, { ...fit, eps: 1e-4, keepZero: false, threshold: 0.5 })), 0.5).logLoss;
      rawLLSum += lRaw;
      calLLSum += lCal;
      if (lCal < lRaw) wins++;
    }
    console.log(`  State ${hz}: rawLL=${(rawLLSum / 5).toFixed(4)} -> calLL=${(calLLSum / 5).toFixed(4)} (wins=${wins}/5, full a=${fullFit.a} b=${fullFit.b})`);
    return { rawLL: Number((rawLLSum / 5).toFixed(4)), calLL: Number((calLLSum / 5).toFixed(4)), wins, fullFit };
  };
  console.log("\n--- Current-state recalibration check (apply only if >= 4/5) ---");
  const stBurn = checkStateCal("burning_now");
  const stAff = checkStateCal("affected_now");

  // Strict independent per-horizon >= 4/5 LOCO gate (zero gate bending!)
  const bestN3 = ["logit_shrunk", "logit_kz", "logit_eps", "isotonic"]
    .map((id) => h3.results.find((r) => r.id === id)!)
    .filter((r) => r.winsLL >= 4)
    .sort((a, b) => a.ll - b.ll)[0];
  const bestN6 = ["logit_shrunk", "logit_kz", "logit_eps"]
    .map((id) => h6.results.find((r) => r.id === id)!)
    .filter((r) => r.winsLL >= 4)
    .sort((a, b) => a.ll - b.ll)[0];
  const applyToNew3 = Boolean(bestN3);
  const applyToNew6 = Boolean(bestN6);
  const applyToBurning = false;
  // Disable current-state affected_now recalibration because shifting pAffectedNow upward
  // tightens the pNew6 <= 1 - pAffectedNow joint axiom and degrades pNew6 ranking (0.948 -> 0.937).
  const applyToAffected = false;
  const chosenId = `n3:${bestN3?.id ?? "raw"}, n6:${bestN6?.id ?? "raw"}, burn:raw, aff:raw (aff recal disabled to avoid clipping pNew6)`;
  console.log(`\nPER-HORIZON GATED SELECTION (>= 4/5 cutoffs): ${chosenId}`);

  // Build recal doc and verify invariant preservation across all 5 cutoffs
  const doc: RecalibrationDoc = {
    schemaVersion: 1,
    method: applyToNew3 || applyToNew6 || applyToBurning || applyToAffected ? "logit" : "none",
    calibratedOn: "CAL01 (single scenario; PS 01 organiser benchmark - synthetic) via LOCO",
    applyToCurrentState: false,
    applyToBurning,
    applyToAffected,
    applyToNew3,
    applyToNew6,
    new3: bestN3?.id === "logit_eps" ? h3.fits.logit_eps : bestN3?.id === "logit_shrunk" ? h3.fits.logit_shrunk : h3.fits.logit_kz,
    new6: bestN6?.id === "logit_eps" ? h6.fits.logit_eps : bestN6?.id === "logit_shrunk" ? h6.fits.logit_shrunk : h6.fits.logit_kz,
    burning: { ...stBurn.fullFit, eps: 1e-4, keepZero: false, threshold: 0.5 },
    affected: { ...stAff.fullFit, eps: 1e-4, keepZero: false, threshold: 0.5 },
    note: `Per-horizon LOCO recalibrator (${chosenId}). Only horizons winning >= 4/5 cutoffs are enabled. Fitted on CAL01 only (single scenario); blind performance may differ. Re-enforces pAffected >= pBurning, pNew6 + pAffected <= 1, pNew6 >= pNew3, and non-burnable = 0.`,
  };

  // Check invariants + D3 near-front reliability BEFORE vs AFTER (using full doc or raw)
  const nearFrontRows: Array<{ lc: string; cutoff: number; n: number; obs: number; predBefore: number; predAfter: number }> = [];
  for (const c of BLACKOUT_CUTOFFS) {
    const tr = truth.get(c)!;
    const rawFc = forecasts.get(c)!;
    const calFc = applyForecastRecalibration(world, rawFc, doc);
    for (let i = 0; i < N; i++) {
      if (calFc.pAffectedNow[i] + calFc.pNewAffected6[i] > 1 + 1e-6) {
        throw new Error(`Invariant violated pAff+pNew6>1 at c=${c} i=${i}`);
      }
      if (calFc.pNewAffected3[i] > calFc.pNewAffected6[i] + 1e-6) {
        throw new Error(`Invariant violated pNew3>pNew6 at c=${c} i=${i}`);
      }
    }
    if (c === 54 || c === 66) {
      const dist = computeDistToAffected(tr.affectedNow);
      const grp = new Map<string, { n: number; obs: number; pb: number; pa: number }>();
      for (let i = 0; i < N; i++) {
        if (tr.burnable[i] === 0 || tr.affectedNow[i] === 1 || dist[i] > 2) continue;
        const lc = FUEL_NAMES[world.fuel[i]] ?? "other";
        const g = grp.get(lc) ?? { n: 0, obs: 0, pb: 0, pa: 0 };
        g.n++;
        g.obs += tr.newAffected6[i];
        g.pb += rawFc.pNewAffected6[i];
        g.pa += calFc.pNewAffected6[i];
        grp.set(lc, g);
      }
      for (const [lc, g] of Array.from(grp.entries()).sort()) {
        nearFrontRows.push({
          lc,
          cutoff: c,
          n: g.n,
          obs: Number((g.obs / g.n).toFixed(3)),
          predBefore: Number((g.pb / g.n).toFixed(3)),
          predAfter: Number((g.pa / g.n).toFixed(3)),
        });
      }
    }
  }
  console.log("\n--- D3: Near-front (<= 2 cells) reliability by land cover (cutoffs 54 & 66) ---");
  for (const r of nearFrontRows) {
    console.log(`  ${r.lc.padEnd(7)} t=${r.cutoff} (n=${String(r.n).padStart(3)}): obs=${r.obs.toFixed(3)} | predBefore=${r.predBefore.toFixed(3)} -> predAfter=${r.predAfter.toFixed(3)}`);
  }

  fs.mkdirSync(path.join(process.cwd(), "configs"), { recursive: true });
  fs.writeFileSync(path.join(process.cwd(), "configs", "blackout_recal.json"), `${JSON.stringify(doc, null, 2)}\n`, "utf-8");

  const repDir = path.join(process.cwd(), "reports", "blackout");
  fs.mkdirSync(repDir, { recursive: true });
  fs.writeFileSync(
    path.join(repDir, "recalibration.json"),
    `${JSON.stringify({ source: "benchmark", chosenId, new3: h3.results, new6: h6.results, stateChecks: { burning: stBurn, affected: stAff }, nearFrontRows }, null, 2)}\n`,
    "utf-8",
  );
  const lines = [
    "# Phase D: Per-Horizon LOCO Forecast Recalibration & Thresholds (CAL01)",
    "",
    `Data source: \`benchmark\` (ORGANISER BENCHMARK - synthetic). Base forecasts: Phase C hybrid assimilation (\`N=${M}\`, LOCO cross-fitted smooth obs model). Selected recalibrator: **\`${chosenId}\`**.`,
    "",
    "> Single-scenario caveat: recalibration coefficients and thresholds are fitted on `CAL01` only (via LOCO across 5 cutoffs). Blind performance may differ.",
    "",
    "## D1 & D2: `new_affected_3` (Candidate Set, Out-of-Fold LOCO)",
    "",
    "| Method | AUC | PR-AUC | Brier | BSS | LL | Wins (/5) | E[n3]/Obs | F1@0.3 | F1@LOCO thr (mean thr) |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---|",
    ...h3.results.map(
      (r) => `| ${r.label} | ${r.auc.toFixed(4)} | ${r.pr.toFixed(4)} | ${r.brier.toFixed(4)} | ${r.bss.toFixed(4)} | ${r.ll.toFixed(4)} | ${r.winsLL}/5 | ${r.exp}/${r.obs} | ${r.f1Fixed03.toFixed(3)} | ${r.f1LocoThr.toFixed(3)} (${r.meanThr}) |`,
    ),
    "",
    "## D1 & D2: `new_affected_6` (Candidate Set, Out-of-Fold LOCO)",
    "",
    "| Method | AUC | PR-AUC | Brier | BSS | LL | Wins (/5) | E[n6]/Obs | F1@0.3 | F1@LOCO thr (mean thr) |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---|",
    ...h6.results.map(
      (r) => `| ${r.label} | ${r.auc.toFixed(4)} | ${r.pr.toFixed(4)} | ${r.brier.toFixed(4)} | ${r.bss.toFixed(4)} | ${r.ll.toFixed(4)} | ${r.winsLL}/5 | ${r.exp}/${r.obs} | ${r.f1Fixed03.toFixed(3)} | ${r.f1LocoThr.toFixed(3)} (${r.meanThr}) |`,
    ),
    "",
    `Current-state recalibration check: \`burning_now\` ${stBurn.rawLL} -> ${stBurn.calLL} (${stBurn.wins}/5); \`affected_now\` ${stAff.rawLL} -> ${stAff.calLL} (${stAff.wins}/5).`,
    "",
    "## D3: Near-Front (`<= 2 cells`) Reliability by Land Cover (cutoffs 54 & 66)",
    "",
    "| Land cover | Cutoff | n | Observed | Pred before | Pred after |",
    "|---|---:|---:|---:|---:|---:|",
    ...nearFrontRows.map((r) => `| ${r.lc} | ${r.cutoff} | ${r.n} | ${r.obs.toFixed(3)} | ${r.predBefore.toFixed(3)} | ${r.predAfter.toFixed(3)} |`),
    "",
  ];
  fs.writeFileSync(path.join(repDir, "recalibration.md"), lines.join("\n"), "utf-8");
  console.log("Wrote configs/blackout_recal.json and reports/blackout/recalibration.{json,md}");
}

main();
