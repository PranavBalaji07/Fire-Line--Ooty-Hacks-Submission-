import fs from "node:fs";
import path from "node:path";
import { loadThermalPackets } from "../src/lib/fireline/blackout/dataLoader";
import { computeBinaryMetrics } from "../src/lib/fireline/blackout/metrics";
import {
  OBS_BINS,
  type ObservationModelDoc,
  type QualityHintBin,
  type SourceBinStats,
  thermalBin,
  wilson95,
} from "../src/lib/fireline/blackout/observationModel";
import { loadCal01Truth } from "../src/lib/fireline/blackout/truthLoader";
import { BLACKOUT_CUTOFFS } from "../src/lib/fireline/blackout/types";
import { GRID } from "../src/lib/fireline/config";

interface MatchedObs {
  sourceId: string;
  thermalNorm: number;
  qualityHint: number | null;
  burning: number;
  affected: number;
}

function buildStats(obs: MatchedObs[], alpha = 1.0, llrClamp = 2.5): SourceBinStats {
  const B = OBS_BINS.length;
  const cU = new Array<number>(B).fill(0);
  const cB = new Array<number>(B).fill(0);
  const cX = new Array<number>(B).fill(0);
  let totalB = 0;
  for (const o of obs) {
    const b = thermalBin(o.thermalNorm);
    if (o.burning) {
      cB[b]++;
      totalB++;
    } else if (o.affected) {
      cX[b]++;
    } else {
      cU[b]++;
    }
  }
  const nU = cU.reduce((a, b) => a + b, 0);
  const nB = cB.reduce((a, b) => a + b, 0);
  const nX = cX.reduce((a, b) => a + b, 0);

  const pU = cU.map((c) => Number(((c + alpha) / (nU + B * alpha)).toFixed(6)));
  const pB = cB.map((c) => Number(((c + alpha) / (nB + B * alpha)).toFixed(6)));
  const pX = cX.map((c) => Number(((c + alpha) / (nX + B * alpha)).toFixed(6)));

  const r4 = (v: number) => Number(Math.max(-llrClamp, Math.min(llrClamp, v)).toFixed(4));
  const llrB = pB.map((p, i) => r4(Math.log(p / pU[i])));
  const llrX = pX.map((p, i) => r4(Math.log(p / pU[i])));

  const pBurnGivenBin: number[] = [];
  const ci95: Array<[number, number]> = [];
  for (let i = 0; i < B; i++) {
    const tot = cU[i] + cB[i] + cX[i];
    pBurnGivenBin.push(tot > 0 ? Number((cB[i] / tot).toFixed(4)) : 0);
    ci95.push(wilson95(cB[i], tot));
  }

  return {
    countUnburned: cU,
    countBurning: cB,
    countBurnt: cX,
    pBinGivenUnburned: pU,
    pBinGivenBurning: pB,
    pBinGivenBurnt: pX,
    llrBurningVsUnburned: llrB,
    llrBurntVsUnburned: llrX,
    pBurningGivenBin: pBurnGivenBin,
    ci95BurningGivenBin: ci95,
    totalPackets: obs.length,
    burningPackets: totalB,
  };
}

function main() {
  const packets = loadThermalPackets("CAL01");
  const truth = loadCal01Truth();

  // Exact match: event_step === cutoff_step (no temporal mismatch)
  const matched: MatchedObs[] = [];
  for (const p of packets) {
    const ct = truth.get(p.event_step);
    if (!ct) continue;
    if (!Number.isFinite(p.thermal_norm) || p.thermal_norm < 0 || p.thermal_norm > 1) continue;
    const idx = p.engine_row * GRID + p.engine_col;
    if (!ct.burnable[idx]) continue;
    matched.push({
      sourceId: p.source_id,
      thermalNorm: p.thermal_norm,
      qualityHint: p.quality_hint,
      burning: ct.burningNow[idx],
      affected: ct.affectedNow[idx],
    });
  }

  const sources: Record<string, SourceBinStats> = {};
  const perSourceExactAuc: ObservationModelDoc["perSourceExactAuc"] = {};
  const sourceIds = Array.from(new Set(matched.map((m) => m.sourceId))).sort();

  for (const sid of sourceIds) {
    const sub = matched.filter((m) => m.sourceId === sid);
    sources[sid] = buildStats(sub, 1.0, 2.5);
    const bm = computeBinaryMetrics(
      sub.map((x) => x.burning),
      sub.map((x) => x.thermalNorm),
      0.5,
    );
    perSourceExactAuc[sid] = { n: sub.length, rocAuc: bm.rocAuc, prAuc: bm.prAuc };
  }

  const pooled = buildStats(matched, 1.0, 2.5);

  // Quality hint diagnostic (check whether quality_hint predicts reliability)
  const qBins = [
    { label: "[0.0, 0.25)", lo: 0, hi: 0.25 },
    { label: "[0.25, 0.50)", lo: 0.25, hi: 0.5 },
    { label: "[0.50, 0.75)", lo: 0.5, hi: 0.75 },
    { label: "[0.75, 1.00]", lo: 0.75, hi: 1.01 },
  ];
  const qualityHintDiagnostic: QualityHintBin[] = qBins.map((b) => {
    const sub = matched.filter((m) => m.qualityHint !== null && m.qualityHint >= b.lo && m.qualityHint < b.hi);
    const mae = sub.length ? sub.reduce((s, x) => s + Math.abs(x.thermalNorm - x.burning), 0) / sub.length : 0;
    const br = sub.length ? sub.reduce((s, x) => s + x.burning, 0) / sub.length : 0;
    return {
      label: b.label,
      count: sub.length,
      maeVsBurning: Number(mae.toFixed(4)),
      burningRate: Number(br.toFixed(4)),
    };
  });

  const doc: ObservationModelDoc = {
    schemaVersion: 1,
    calibratedOn: `CAL01 exact cutoff steps [${BLACKOUT_CUTOFFS.join(", ")}]`,
    matchWindowSteps: 0,
    laplaceAlpha: 1.0,
    bins: [...OBS_BINS],
    llrClamp: 2.5,
    sources,
    pooled,
    qualityHintDiagnostic,
    perSourceExactAuc,
    note:
      "Binned likelihood ratios learned STRICTLY from CAL01 truth at exact event_step == cutoff_step (no temporal smearing). Saved to configs/blackout_obs_model.json so blackout_predict.ts never touches calibration_truth.csv.",
  };

  fs.mkdirSync(path.join(process.cwd(), "configs"), { recursive: true });
  fs.writeFileSync(
    path.join(process.cwd(), "configs", "blackout_obs_model.json"),
    `${JSON.stringify(doc, null, 2)}\n`,
    "utf-8",
  );
  fs.mkdirSync(path.join(process.cwd(), "reports", "blackout"), { recursive: true });
  fs.writeFileSync(
    path.join(process.cwd(), "reports", "blackout", "observation_model.json"),
    `${JSON.stringify(doc, null, 2)}\n`,
    "utf-8",
  );

  console.log("=== CAL01 Observation Model (exact event_step in [18,30,42,54,66]) ===");
  console.log(`Matched burnable packets: ${matched.length}`);
  for (const sid of sourceIds) {
    const s = sources[sid];
    const auc = perSourceExactAuc[sid];
    console.log(`  ${sid.padEnd(9)} n=${String(auc.n).padStart(4)} burn=${String(s.burningPackets).padStart(3)} ROC-AUC=${auc.rocAuc.toFixed(4)} PR-AUC=${auc.prAuc.toFixed(4)} LLR(burn)=[${s.llrBurningVsUnburned.join(", ")}]`);
  }
  console.log("Quality-hint diagnostic (MAE vs burning_now):");
  for (const qb of qualityHintDiagnostic) {
    console.log(`  ${qb.label.padEnd(13)} n=${String(qb.count).padStart(4)} MAE=${qb.maeVsBurning.toFixed(4)} burnRate=${qb.burningRate.toFixed(4)}`);
  }
}

main();
