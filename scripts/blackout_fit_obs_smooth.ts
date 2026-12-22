/**
 * Phase C3: Fit & cross-validate smooth per-source observation likelihood models on CAL01.
 * Compares strictly OUT-OF-FOLD (leave-one-cutoff-out across [18,30,42,54,66]):
 *   1. Legacy 5-bin Laplace table (blackout_fit_obs.ts)
 *   2. Smooth monotone logistic (P(burning | z))
 *   3. Contaminated truncated-Gaussian density mixture (1-eps)*truncN(z;mu,sd) + eps*U(0,1)
 *      modeling BOTH post-burnout residual heat (BURNT peaked in [0.2, 0.6]) AND ~5% spikes/dropouts.
 *
 * Also checks latency (available_step - event_step) reliability effect.
 * Writes configs/blackout_obs_smooth.json (full 5-cutoff fit for blind scenarios)
 * and reports/blackout/obs_smooth_loco.json (5 strict LOCO fold models for CAL01 eval).
 */
import fs from "node:fs";
import path from "node:path";
import { loadThermalPackets } from "../src/lib/fireline/blackout/dataLoader";
import { computeBinaryMetrics } from "../src/lib/fireline/blackout/metrics";
import { OBS_BINS, thermalBin } from "../src/lib/fireline/blackout/observationModel";
import {
  mixDensity,
  type MixtureGaussianParams,
  type SmoothObsModelDoc,
  type SmoothSourceModel,
  truncNormNormConst,
} from "../src/lib/fireline/blackout/smoothObsModel";
import { loadCal01Truth } from "../src/lib/fireline/blackout/truthLoader";
import { BLACKOUT_CUTOFFS } from "../src/lib/fireline/blackout/types";
import { GRID } from "../src/lib/fireline/config";

interface MatchedObs {
  cutoff: number;
  sourceId: string;
  z: number;
  latency: number;
  cls: 0 | 1 | 2; // 0=U, 1=B, 2=X
}

function fitMixtureEM(obs: MatchedObs[]): MixtureGaussianParams {
  const byCls: number[][] = [[], [], []];
  for (const o of obs) byCls[o.cls].push(o.z);

  const robustStats = (vals: number[], fallbackMu: number, fallbackSd: number) => {
    if (vals.length < 4) return { mu: fallbackMu, sd: fallbackSd };
    const s = [...vals].sort((a, b) => a - b);
    // Trim extreme 10% tails for clean initial EM seeds
    const lo = Math.floor(s.length * 0.1);
    const hi = Math.max(lo + 1, Math.ceil(s.length * 0.9));
    const sub = s.slice(lo, hi);
    const mu = sub.reduce((a, b) => a + b, 0) / sub.length;
    const v = sub.reduce((a, b) => a + (b - mu) ** 2, 0) / Math.max(1, sub.length);
    return { mu, sd: Math.max(0.05, Math.min(0.35, Math.sqrt(v) * 1.1)) };
  };

  let sU = robustStats(byCls[0], 0.18, 0.12);
  let sB = robustStats(byCls[1], 0.82, 0.10);
  let sX = robustStats(byCls[2], 0.30, 0.14);
  let eps = 0.08;

  // Grid-assisted EM (fast, deterministic, avoids local minima)
  for (let iter = 0; iter < 15; iter++) {
    const zU = truncNormNormConst(sU.mu, sU.sd);
    const zB = truncNormNormConst(sB.mu, sB.sd);
    const zX = truncNormNormConst(sX.mu, sX.sd);
    const wSum = [0, 0, 0];
    const mSum = [0, 0, 0];
    const vSum = [0, 0, 0];
    let epsSum = 0;
    const mus = [sU.mu, sB.mu, sX.mu];
    const sds = [sU.sd, sB.sd, sX.sd];
    const zNs = [zU, zB, zX];

    for (const o of obs) {
      const c = o.cls;
      const dSig = (1 - eps) * Math.exp(-0.5 * ((o.z - mus[c]) / sds[c]) ** 2) / (sds[c] * Math.sqrt(2 * Math.PI) * zNs[c]);
      const dUni = eps;
      const rSig = dSig / Math.max(1e-12, dSig + dUni);
      wSum[c] += rSig;
      mSum[c] += rSig * o.z;
      epsSum += 1 - rSig;
    }
    const nextMu = mus.map((m, c) => (wSum[c] > 2 ? Math.max(0.02, Math.min(0.98, mSum[c] / wSum[c])) : m));
    for (const o of obs) {
      const c = o.cls;
      const dSig = (1 - eps) * Math.exp(-0.5 * ((o.z - mus[c]) / sds[c]) ** 2) / (sds[c] * Math.sqrt(2 * Math.PI) * zNs[c]);
      const rSig = dSig / Math.max(1e-12, dSig + eps);
      vSum[c] += rSig * (o.z - nextMu[c]) ** 2;
    }
    // Enforce light shrinkage on variance so small sources (GROUND_A burning n~20) don't collapse
    const nextSd = sds.map((s, c) =>
      wSum[c] > 2 ? Math.max(0.06, Math.min(0.32, Math.sqrt((vSum[c] + 2 * 0.12 * 0.12) / (wSum[c] + 2)))) : s,
    );
    sU = { mu: nextMu[0], sd: nextSd[0] };
    sB = { mu: nextMu[1], sd: nextSd[1] };
    sX = { mu: nextMu[2], sd: nextSd[2] };
    eps = Math.max(0.02, Math.min(0.22, epsSum / Math.max(1, obs.length)));
  }

  return {
    muU: Number(sU.mu.toFixed(4)),
    sdU: Number(sU.sd.toFixed(4)),
    muB: Number(sB.mu.toFixed(4)),
    sdB: Number(sB.sd.toFixed(4)),
    muX: Number(sX.mu.toFixed(4)),
    sdX: Number(sX.sd.toFixed(4)),
    eps: Number(eps.toFixed(4)),
    zNormU: Number(truncNormNormConst(sU.mu, sU.sd).toFixed(6)),
    zNormB: Number(truncNormNormConst(sB.mu, sB.sd).toFixed(6)),
    zNormX: Number(truncNormNormConst(sX.mu, sX.sd).toFixed(6)),
    nU: byCls[0].length,
    nB: byCls[1].length,
    nX: byCls[2].length,
  };
}

function fitLogisticBU(obs: MatchedObs[]): { b0: number; b1: number } {
  // Fit L2-regularised logistic regression on class B (1) vs U (0) for likelihood ratio logit(p) - logit(prior)
  const sub = obs.filter((o) => o.cls !== 2);
  if (sub.length < 10) return { b0: -3, b1: 6 };
  const nB = sub.filter((o) => o.cls === 1).length;
  const nU = sub.length - nB;
  const logPriorOdds = Math.log(Math.max(1e-4, nB) / Math.max(1e-4, nU));
  let b0 = logPriorOdds - 3;
  let b1 = 6;
  const lr = 0.08;
  const reg = 0.02;
  for (let it = 0; it < 600; it++) {
    let g0 = 0;
    let g1 = 0;
    for (const o of sub) {
      const y = o.cls === 1 ? 1 : 0;
      const x = o.z;
      const p = 1 / (1 + Math.exp(-(b0 + b1 * x)));
      const err = p - y;
      g0 += err;
      g1 += err * x;
    }
    b0 -= (lr * g0) / sub.length;
    b1 = Math.max(0, b1 - lr * (g1 / sub.length + reg * b1));
  }
  return {
    b0: Number((b0 - logPriorOdds).toFixed(4)),
    b1: Number(b1.toFixed(4)),
  };
}

function buildSourceModel(id: string, obs: MatchedObs[], pooledMix: MixtureGaussianParams): SmoothSourceModel {
  const nB = obs.filter((o) => o.cls === 1).length;
  const mixRaw = fitMixtureEM(obs);
  // Shrink sparse burning parameters slightly toward pooled when nB < 30 (GROUND_A has ~24 exact)
  const shrink = nB < 30 ? (30 - nB) / 45 : 0;
  const muB = mixRaw.muB * (1 - shrink) + pooledMix.muB * shrink;
  const sdB = mixRaw.sdB * (1 - shrink) + pooledMix.sdB * shrink;
  const mix: MixtureGaussianParams = {
    ...mixRaw,
    muB: Number(muB.toFixed(4)),
    sdB: Number(sdB.toFixed(4)),
    zNormB: Number(truncNormNormConst(muB, sdB).toFixed(6)),
  };
  const log = fitLogisticBU(obs);
  const bm = computeBinaryMetrics(
    obs.map((o) => (o.cls === 1 ? 1 : 0)),
    obs.map((o) => o.z),
    0.5,
  );
  return {
    id,
    mix,
    logB0: log.b0,
    logB1: log.b1,
    exactRocAuc: bm.rocAuc,
    exactN: obs.length,
    exactBurning: nB,
  };
}

function fitFullDoc(obs: MatchedObs[], label: string, modelType: SmoothObsModelDoc["modelType"], llrClamp = 4.0): SmoothObsModelDoc {
  const pooledMix = fitMixtureEM(obs);
  const pooled = buildSourceModel("POOLED", obs, pooledMix);
  const sources: Record<string, SmoothSourceModel> = {};
  const sids = Array.from(new Set(obs.map((o) => o.sourceId))).sort();
  for (const sid of sids) {
    sources[sid] = buildSourceModel(sid, obs.filter((o) => o.sourceId === sid), pooled.mix);
  }
  return {
    schemaVersion: 2,
    modelType,
    calibratedOn: label,
    llrClamp,
    sources,
    pooled,
    note: "Smooth per-source likelihood model fitted on CAL01 exact cutoff observations (event_step == cutoff_step). Contaminated truncated-Gaussian mixture models both post-burnout residual heat (BURNT) and ~5% spike/dropout noise without hard bin discontinuities.",
  };
}

function fit5BinLLR(obs: MatchedObs[], alpha = 1.0, clamp = 2.5) {
  const B = OBS_BINS.length;
  const map = new Map<string, { llrB: number[]; llrX: number[] }>();
  const sids = Array.from(new Set(obs.map((o) => o.sourceId)));
  for (const sid of sids) {
    const sub = obs.filter((o) => o.sourceId === sid);
    const c = [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]];
    for (const o of sub) c[o.cls][thermalBin(o.z)]++;
    const n = c.map((r) => r.reduce((a, b) => a + b, 0));
    const p = c.map((r, cls) => r.map((v) => (v + alpha) / (n[cls] + B * alpha)));
    const cl = (v: number) => Math.max(-clamp, Math.min(clamp, v));
    map.set(sid, {
      llrB: p[1].map((v, i) => cl(Math.log(v / p[0][i]))),
      llrX: p[2].map((v, i) => cl(Math.log(v / p[0][i]))),
    });
  }
  return map;
}

function evalThreeClassLogLoss(
  obs: MatchedObs[],
  prior: [number, number, number],
  llrFn: (o: MatchedObs) => [number, number],
): number {
  let sum = 0;
  for (const o of obs) {
    const [lB, lX] = llrFn(o);
    const a = [Math.log(prior[0]), Math.log(prior[1]) + lB, Math.log(prior[2]) + lX];
    const m = Math.max(a[0], a[1], a[2]);
    const lse = m + Math.log(Math.exp(a[0] - m) + Math.exp(a[1] - m) + Math.exp(a[2] - m));
    sum -= a[o.cls] - lse;
  }
  return Number((sum / Math.max(1, obs.length)).toFixed(4));
}

function main() {
  const packets = loadThermalPackets("CAL01");
  const truth = loadCal01Truth();

  const matched: MatchedObs[] = [];
  for (const p of packets) {
    const ct = truth.get(p.event_step);
    if (!ct) continue;
    if (!Number.isFinite(p.thermal_norm) || p.thermal_norm < 0 || p.thermal_norm > 1) continue;
    const idx = p.engine_row * GRID + p.engine_col;
    if (!ct.burnable[idx]) continue;
    const cls: 0 | 1 | 2 = ct.burningNow[idx] ? 1 : ct.affectedNow[idx] ? 2 : 0;
    matched.push({
      cutoff: p.event_step,
      sourceId: p.source_id,
      z: p.thermal_norm,
      latency: Math.max(0, p.available_step - p.event_step),
      cls,
    });
  }

  console.log(`=== Phase C3: Smooth Cross-Fitted Per-Source Observation Models (n=${matched.length} exact packets) ===`);

  const locoModels: Record<number, SmoothObsModelDoc> = {};
  const foldRows: Array<{ cutoff: number; n: number; bin5LL: number; logisticLL: number; mixtureLL: number }> = [];
  let bin5WinsVsLog = 0;
  let mixWinsVsBin5 = 0;
  let mixWinsVsLog = 0;

  for (const held of BLACKOUT_CUTOFFS) {
    const tr = matched.filter((m) => m.cutoff !== held);
    const va = matched.filter((m) => m.cutoff === held);
    const cnt = [0, 0, 0];
    for (const o of tr) cnt[o.cls]++;
    const tot = Math.max(1, tr.length);
    const prior: [number, number, number] = [
      Math.max(1e-4, cnt[0] / tot),
      Math.max(1e-4, cnt[1] / tot),
      Math.max(1e-4, cnt[2] / tot),
    ];

    const bin5 = fit5BinLLR(tr, 1.0, 2.5);
    const docMix = fitFullDoc(tr, `CAL01 LOCO fold (held out ${held})`, "contaminated_gaussian_mixture", 4.0);
    const docLog = fitFullDoc(tr, `CAL01 LOCO fold (held out ${held})`, "logistic_monotone", 4.0);
    locoModels[held] = docMix;

    const llBin5 = evalThreeClassLogLoss(va, prior, (o) => {
      const s = bin5.get(o.sourceId);
      if (!s) return [0, 0];
      const b = thermalBin(o.z);
      return [s.llrB[b], s.llrX[b]];
    });
    const llLog = evalThreeClassLogLoss(va, prior, (o) => {
      const s = docLog.sources[o.sourceId] ?? docLog.pooled;
      const logit = Math.max(-4, Math.min(4, s.logB0 + s.logB1 * o.z));
      return [logit, 0];
    });
    const llMix = evalThreeClassLogLoss(va, prior, (o) => {
      const s = docMix.sources[o.sourceId] ?? docMix.pooled;
      const p = s.mix;
      const dU = mixDensity(o.z, p.muU, p.sdU, p.zNormU, p.eps);
      const dB = mixDensity(o.z, p.muB, p.sdB, p.zNormB, p.eps);
      const dX = mixDensity(o.z, p.muX, p.sdX, p.zNormX, p.eps);
      return [
        Math.max(-4, Math.min(4, Math.log(dB / dU))),
        Math.max(-4, Math.min(4, Math.log(dX / dU))),
      ];
    });

    if (llBin5 < llLog) bin5WinsVsLog++;
    if (llMix < llBin5) mixWinsVsBin5++;
    if (llMix < llLog) mixWinsVsLog++;
    foldRows.push({ cutoff: held, n: va.length, bin5LL: llBin5, logisticLL: llLog, mixtureLL: llMix });
    console.log(`  held ${held} (n=${String(va.length).padStart(3)}): bin5=${llBin5.toFixed(4)} | logistic=${llLog.toFixed(4)} | mixture=${llMix.toFixed(4)}`);
  }

  const avg = (k: "bin5LL" | "logisticLL" | "mixtureLL") =>
    Number((foldRows.reduce((s, r) => s + r[k], 0) / foldRows.length).toFixed(4));
  const summary = {
    bin5LL: avg("bin5LL"),
    logisticLL: avg("logisticLL"),
    mixtureLL: avg("mixtureLL"),
    bin5WinsVsLog,
    mixtureWinsVsBin5: mixWinsVsBin5,
    mixtureWinsVsLog: mixWinsVsLog,
  };
  console.log(`  MEAN OOF 3-class LL: bin5=${summary.bin5LL} | logistic=${summary.logisticLL} | mixture=${summary.mixtureLL} (mix wins ${mixWinsVsBin5}/5 vs bin5, ${mixWinsVsLog}/5 vs logistic)`);

  // Latency diagnostic: does delivery delay affect reading reliability at fixed event_step?
  const latBuckets = [
    { label: "0-1 steps", lo: 0, hi: 1 },
    { label: "2-4 steps", lo: 2, hi: 4 },
    { label: "5+ steps", lo: 5, hi: 99 },
  ];
  const latencyDiagnostic = latBuckets.map((b) => {
    const sub = matched.filter((m) => m.latency >= b.lo && m.latency <= b.hi);
    const bm = computeBinaryMetrics(
      sub.map((o) => (o.cls === 1 ? 1 : 0)),
      sub.map((o) => o.z),
      0.5,
    );
    const mae = sub.length ? sub.reduce((s, o) => s + Math.abs(o.z - (o.cls === 1 ? 1 : 0)), 0) / sub.length : 0;
    return { bucket: b.label, n: sub.length, rocAucBurn: bm.rocAuc, maeVsBurning: Number(mae.toFixed(4)) };
  });
  console.log("Latency diagnostic (event_step == cutoff):");
  for (const l of latencyDiagnostic) {
    console.log(`  ${l.bucket.padEnd(10)} n=${String(l.n).padStart(4)} ROC-AUC(burn)=${l.rocAucBurn.toFixed(4)} MAE=${l.maeVsBurning.toFixed(4)}`);
  }

  // Save full 5-cutoff model (for blind scenarios BLIND01/BLIND02) and LOCO fold models (for honest CAL01 eval)
  const fullDoc = fitFullDoc(matched, `CAL01 exact cutoffs [${BLACKOUT_CUTOFFS.join(", ")}]`, "contaminated_gaussian_mixture", 4.0);
  fullDoc.latencyDiagnostic = latencyDiagnostic;
  fullDoc.crossFitSummary = summary;

  console.log("\nFitted contaminated Gaussian mixture parameters (full 5-cutoff):");
  for (const [sid, s] of Object.entries(fullDoc.sources)) {
    const p = s.mix;
    console.log(`  ${sid.padEnd(9)} U=(${p.muU.toFixed(2)},${p.sdU.toFixed(2)}) B=(${p.muB.toFixed(2)},${p.sdB.toFixed(2)}) X=(${p.muX.toFixed(2)},${p.sdX.toFixed(2)}) eps=${p.eps.toFixed(3)} AUC=${s.exactRocAuc.toFixed(3)}`);
  }

  fs.mkdirSync(path.join(process.cwd(), "configs"), { recursive: true });
  fs.writeFileSync(path.join(process.cwd(), "configs", "blackout_obs_smooth.json"), `${JSON.stringify(fullDoc, null, 2)}\n`, "utf-8");

  const repDir = path.join(process.cwd(), "reports", "blackout");
  fs.mkdirSync(repDir, { recursive: true });
  fs.writeFileSync(path.join(repDir, "obs_smooth_loco.json"), `${JSON.stringify({ folds: locoModels, foldRows, summary, latencyDiagnostic }, null, 2)}\n`, "utf-8");

  const lines = [
    "# Phase C3: Smooth Cross-Fitted Per-Source Observation Model (CAL01)",
    "",
    "Data source: `benchmark` (ORGANISER BENCHMARK - synthetic). Strictly leave-one-cutoff-out across `[18, 30, 42, 54, 66]`.",
    "",
    "## Out-of-Fold 3-Class Log Loss (U / B / X)",
    "",
    "| Held Cutoff | n | 5-bin Laplace | Monotone Logistic (B vs U) | Contaminated Gaussian Mixture (U/B/X) |",
    "|---:|---:|---:|---:|---:|",
    ...foldRows.map((r) => `| ${r.cutoff} | ${r.n} | ${r.bin5LL.toFixed(4)} | ${r.logisticLL.toFixed(4)} | ${r.mixtureLL.toFixed(4)} |`),
    `| **Mean** | ${matched.length} | **${summary.bin5LL.toFixed(4)}** | **${summary.logisticLL.toFixed(4)}** | **${summary.mixtureLL.toFixed(4)}** |`,
    "",
    `Gate: Mixture beats 5-bin on **${mixWinsVsBin5}/5** cutoffs and beats monotone logistic on **${mixWinsVsLog}/5** cutoffs.`,
    "",
    "## Latency Diagnostic (fixed event_step == cutoff)",
    "",
    "| Latency | n | ROC-AUC (burning) | MAE vs burning |",
    "|---|---:|---:|---:|",
    ...latencyDiagnostic.map((l) => `| ${l.bucket} | ${l.n} | ${l.rocAucBurn.toFixed(4)} | ${l.maeVsBurning.toFixed(4)} |`),
    "",
    "## Fitted Contaminated Gaussian Parameters (full 5-cutoff fit for blind scenarios)",
    "",
    "| Source | U (mu, sd) | B (mu, sd) | X residual heat (mu, sd) | Outlier eps | Exact AUC |",
    "|---|---|---|---|---:|---:|",
    ...Object.entries(fullDoc.sources).map(([sid, s]) => {
      const p = s.mix;
      return `| ${sid} | (${p.muU}, ${p.sdU}) | (${p.muB}, ${p.sdB}) | (${p.muX}, ${p.sdX}) | ${p.eps} | ${s.exactRocAuc.toFixed(4)} |`;
    }),
    "",
  ];
  fs.writeFileSync(path.join(repDir, "obs_smooth_report.md"), lines.join("\n"), "utf-8");
  console.log("Wrote configs/blackout_obs_smooth.json and reports/blackout/obs_smooth_{loco.json,report.md}");
}

main();
