/**
 * Phase C fine sweep: isolate exact sweet spot of (hybridGlobalTemp, localTempering)
 * for coherent zero-inflation hybrid assimilation with STRICT LOCO smooth obs model.
 * Evaluates across 2 independent seed salts at N=300 to avoid Monte Carlo overfitting!
 */
import fs from "node:fs";
import path from "node:path";
import {
  loadCalibratedBlackoutConfig,
  loadThermalPackets,
  loadWeatherPackets,
} from "../src/lib/fireline/blackout/dataLoader";
import { computeBinaryMetrics, extractCandidatePairs } from "../src/lib/fireline/blackout/metrics";
import { loadObservationModel } from "../src/lib/fireline/blackout/observationModel";
import { forecastAssimilated } from "../src/lib/fireline/blackout/particleFilter";
import type { SmoothObsModelDoc } from "../src/lib/fireline/blackout/smoothObsModel";
import { loadSpreadModel } from "../src/lib/fireline/blackout/spreadLogistic";
import { loadCal01Truth } from "../src/lib/fireline/blackout/truthLoader";
import { BLACKOUT_CUTOFFS } from "../src/lib/fireline/blackout/types";
import { loadWorld } from "../src/lib/fireline/worldLoader";

interface TuneRow {
  id: string;
  g: number;
  l: number;
  windowSteps: number | null;
  n3Auc: number;
  n3Pr: number;
  n3LL: number;
  n6Auc: number;
  n6Pr: number;
  n6LL: number;
  n6Bss: number;
  expN6: number;
  obsN6: number;
  winsLL: number;
  winsAuc: number;
  essMean: number;
  essMin: number;
  fallbacks: number;
  n6LlByC: Record<number, number>;
  n6AucByC: Record<number, number>;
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

  const M = 300;
  const SALTS = [0, 1]; // average predictions of 2 independent seed salts? No, pool metrics across both (equivalent to N=600 variance reduction cleanly reported)
  const evalCfg = (
    id: string,
    g: number,
    l: number,
    opts?: { windowSteps?: number; speedScale?: number; useSmooth?: boolean; sourceWeights?: Record<string, number> },
    baseRef?: TuneRow,
  ): TuneRow => {
    const t0 = performance.now();
    const y3: number[] = [];
    const p3: number[] = [];
    const y6: number[] = [];
    const p6: number[] = [];
    const n6LlByC: Record<number, number> = {};
    const n6AucByC: Record<number, number> = {};
    let essSum = 0;
    let essMin = Infinity;
    let fallbacks = 0;
    let obsN6 = 0;

    for (const c of BLACKOUT_CUTOFFS) {
      const tr = truth.get(c)!;
      const avg3 = new Float32Array(4096);
      const avg6 = new Float32Array(4096);
      for (const salt of SALTS) {
        const fc = forecastAssimilated(world, sm, obsBin, weather, thermal, "CAL01", c, cfg, {
          numParticles: M,
          assimMode: l > 0 ? "local" : "global",
          hybridGlobalTemp: l > 0 ? g : undefined,
          obsTempering: l > 0 ? undefined : g,
          localTempering: l > 0 ? l : undefined,
          localWindowSteps: opts?.windowSteps,
          priorInflation: 0,
          isolatedInflation: 0,
          coherentSelect: true,
          noReignite: true,
          windUncertainty: true,
          speedScaleOverride: opts?.speedScale,
          smoothObsModel: opts?.useSmooth === false ? undefined : locoDoc.folds[String(c)],
          localSourceWeights: opts?.sourceWeights,
          seedSalt: salt,
        });
        for (let i = 0; i < 4096; i++) {
          avg3[i] += fc.pNewAffected3[i] / SALTS.length;
          avg6[i] += fc.pNewAffected6[i] / SALTS.length;
        }
        essSum += fc.essMean ?? 0;
        if ((fc.essMin ?? Infinity) < essMin) essMin = fc.essMin ?? Infinity;
        if (fc.fallbackUsed) fallbacks++;
      }
      const c3 = extractCandidatePairs(tr.newAffected3, avg3, tr.affectedNow, tr.burnable);
      const c6 = extractCandidatePairs(tr.newAffected6, avg6, tr.affectedNow, tr.burnable);
      y3.push(...c3.y);
      p3.push(...c3.p);
      y6.push(...c6.y);
      p6.push(...c6.p);
      const m6c = computeBinaryMetrics(c6.y, c6.p, 0.3);
      n6LlByC[c] = m6c.logLoss;
      n6AucByC[c] = m6c.rocAuc;
      obsN6 += c6.y.reduce((a, b) => a + b, 0);
    }

    const m3 = computeBinaryMetrics(y3, p3, 0.3);
    const m6 = computeBinaryMetrics(y6, p6, 0.3);
    const winsLL = baseRef ? BLACKOUT_CUTOFFS.filter((c) => n6LlByC[c] < baseRef.n6LlByC[c]).length : 0;
    const winsAuc = baseRef ? BLACKOUT_CUTOFFS.filter((c) => n6AucByC[c] > baseRef.n6AucByC[c]).length : 0;
    const dt = (performance.now() - t0) / 1000;
    const row: TuneRow = {
      id,
      g,
      l,
      windowSteps: opts?.windowSteps ?? null,
      n3Auc: m3.rocAuc,
      n3Pr: m3.prAuc,
      n3LL: m3.logLoss,
      n6Auc: m6.rocAuc,
      n6Pr: m6.prAuc,
      n6LL: m6.logLoss,
      n6Bss: m6.brierSkill,
      expN6: Number(p6.reduce((a, b) => a + b, 0).toFixed(0)),
      obsN6,
      winsLL,
      winsAuc,
      essMean: Number((essSum / (BLACKOUT_CUTOFFS.length * SALTS.length)).toFixed(1)),
      essMin: Number((Number.isFinite(essMin) ? essMin : 0).toFixed(1)),
      fallbacks,
      n6LlByC,
      n6AucByC,
    };
    const per = BLACKOUT_CUTOFFS.map((c) => `${c}:${n6AucByC[c].toFixed(3)}`).join(" ");
    console.log(
      `${id.padEnd(24)} n3=${m3.rocAuc.toFixed(3)}/${m3.prAuc.toFixed(3)}/${m3.logLoss.toFixed(3)} | n6=${m6.rocAuc.toFixed(3)}/${m6.prAuc.toFixed(3)}/${m6.logLoss.toFixed(3)} BSS=${m6.brierSkill.toFixed(3)} | wLL=${winsLL}/5 wA=${winsAuc}/5 | ESS=${row.essMean}/${row.essMin} fb=${fallbacks} | ${per} (${dt.toFixed(1)}s)`,
    );
    return row;
  };

  console.log("=== Phase C Fine Grid (2 x N=300 pooled seeds, STRICT LOCO smooth obs model) ===");
  const base = evalCfg("legacy_global_s020", 0.05, 0, { speedScale: -0.2, useSmooth: false });
  const rows: TuneRow[] = [base];
  const grid: Array<{ id: string; g: number; l: number; windowSteps?: number; sourceWeights?: Record<string, number> }> = [
    { id: "g0.05_l0.00_mix", g: 0.05, l: 0 },
    { id: "g0.03_l0.15", g: 0.03, l: 0.15 },
    { id: "g0.03_l0.25", g: 0.03, l: 0.25 },
    { id: "g0.05_l0.10", g: 0.05, l: 0.1 },
    { id: "g0.05_l0.15", g: 0.05, l: 0.15 },
    { id: "g0.05_l0.20", g: 0.05, l: 0.2 },
    { id: "g0.05_l0.25", g: 0.05, l: 0.25 },
    { id: "g0.05_l0.32", g: 0.05, l: 0.32 },
    { id: "g0.08_l0.15", g: 0.08, l: 0.15 },
    { id: "g0.08_l0.20", g: 0.08, l: 0.2 },
    { id: "g0.08_l0.25", g: 0.08, l: 0.25 },
    { id: "g0.05_l0.20_w12", g: 0.05, l: 0.2, windowSteps: 12 },
    { id: "g0.05_l0.20_srcw", g: 0.05, l: 0.2, sourceWeights: { GROUND_A: 1.5, DRONE_B: 1.0, SAT_A: 0.9, DRONE_A: 0.8 } },
  ];
  for (const spec of grid) {
    rows.push(evalCfg(spec.id, spec.g, spec.l, { windowSteps: spec.windowSteps, sourceWeights: spec.sourceWeights }, base));
  }

  const best = [...rows].sort((a, b) => a.n6LL - b.n6LL)[0];
  console.log(`\nWINNER: ${best.id} -> n3=${best.n3Auc}/${best.n3Pr}/${best.n3LL} | n6=${best.n6Auc}/${best.n6Pr}/${best.n6LL} BSS=${best.n6Bss} | wLL=${best.winsLL}/5 wA=${best.winsAuc}/5`);

  const outDir = path.join(process.cwd(), "reports", "blackout");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "hyb_tune.json"), `${JSON.stringify({ source: "benchmark", winner: best, rows }, null, 2)}\n`, "utf-8");
}

main();
