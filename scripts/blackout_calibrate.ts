import fs from "node:fs";
import path from "node:path";
import { loadWeatherPackets } from "../src/lib/fireline/blackout/dataLoader";
import { forecastPhysicsOnly } from "../src/lib/fireline/blackout/forecaster";
import { computeBinaryMetrics } from "../src/lib/fireline/blackout/metrics";
import { loadSpreadModel } from "../src/lib/fireline/blackout/spreadLogistic";
import { loadCal01Truth, type CutoffTruth } from "../src/lib/fireline/blackout/truthLoader";
import { BLACKOUT_CUTOFFS, type BlackoutCalibratedConfig, type CutoffForecast } from "../src/lib/fireline/blackout/types";
import { estimateCal01WindVol } from "../src/lib/fireline/blackout/windEstimator";
import { N } from "../src/lib/fireline/config";
import { loadWorld } from "../src/lib/fireline/worldLoader";

interface ComboMetrics {
  burnDuration: number;
  speedScale: number;
  windUncertaintyScale: number;
  byCutoff: Record<number, {
    llBurn: number;
    llAff: number;
    llNew3: number;
    llNew6: number;
    llMean: number;
    brierMean: number;
    aucAff: number;
    aucBurn: number;
    aucNew3: number;
    aucNew6: number;
    areaPredAff: number;
    areaTrueAff: number;
    areaPredBurn: number;
    areaTrueBurn: number;
    burntPred: number;
    burntTrue: number;
  }>;
}

function scoreCutoff(fc: CutoffForecast, tr: CutoffTruth) {
  const mBurn = computeBinaryMetrics(tr.burningNow, fc.pBurningNow, 0.5);
  const mAff = computeBinaryMetrics(tr.affectedNow, fc.pAffectedNow, 0.5);
  const mN3 = computeBinaryMetrics(tr.newAffected3, fc.pNewAffected3, 0.3);
  const mN6 = computeBinaryMetrics(tr.newAffected6, fc.pNewAffected6, 0.3);
  let pa = 0, ta = 0, pb = 0, tb = 0;
  for (let i = 0; i < N; i++) {
    pa += fc.pAffectedNow[i];
    ta += tr.affectedNow[i];
    pb += fc.pBurningNow[i];
    tb += tr.burningNow[i];
  }
  return {
    llBurn: mBurn.logLoss,
    llAff: mAff.logLoss,
    llNew3: mN3.logLoss,
    llNew6: mN6.logLoss,
    llMean: Number(((mBurn.logLoss + mAff.logLoss + mN3.logLoss + mN6.logLoss) / 4).toFixed(4)),
    brierMean: Number(((mBurn.brier + mAff.brier + mN3.brier + mN6.brier) / 4).toFixed(4)),
    aucAff: mAff.rocAuc,
    aucBurn: mBurn.rocAuc,
    aucNew3: mN3.rocAuc,
    aucNew6: mN6.rocAuc,
    areaPredAff: Math.round(pa),
    areaTrueAff: ta,
    areaPredBurn: Math.round(pb),
    areaTrueBurn: tb,
    burntPred: Math.round(pa - pb),
    burntTrue: ta - tb,
  };
}

function main() {
  const tStart = performance.now();
  const world = loadWorld();
  const model = loadSpreadModel();
  const weather = loadWeatherPackets("CAL01");
  const truth = loadCal01Truth();
  const windVol = estimateCal01WindVol(weather);

  console.log(`Estimated CAL01 wind step volatility: dir=${windVol.stepStdDirDeg} deg/sqrt(step), speed=${windVol.stepStdSpeed} m/s/sqrt(step)`);

  // Stage 1: grid over (burnDuration, speedScale) at windUncertaintyScale = 1.0
  const burnDurs = [5, 6, 7, 8, 9, 10, 11];
  const speedScales = [-0.6, -0.45, -0.3, -0.2, -0.1, 0.0, 0.1];
  const stage1: ComboMetrics[] = [];

  for (const bd of burnDurs) {
    for (const ss of speedScales) {
      const cfg: BlackoutCalibratedConfig = {
        burnDuration: bd,
        speedScale: ss,
        windUncertaintyScale: 1.0,
        obsTempering: 0.25,
        windStepStdDeg: windVol.stepStdDirDeg,
        windStepStdSpeed: windVol.stepStdSpeed,
        calibratedOn: "CAL01",
        note: "grid search",
      };
      const byCutoff: ComboMetrics["byCutoff"] = {};
      for (const c of BLACKOUT_CUTOFFS) {
        const fc = forecastPhysicsOnly(world, model, weather, "CAL01", c, cfg, { ensembleSize: 16 });
        byCutoff[c] = scoreCutoff(fc, truth.get(c)!);
      }
      stage1.push({ burnDuration: bd, speedScale: ss, windUncertaintyScale: 1.0, byCutoff });
    }
  }

  const meanLl = (cm: ComboMetrics, cutoffs: readonly number[]) =>
    cutoffs.reduce((s, c) => s + cm.byCutoff[c].llMean, 0) / cutoffs.length;
  const meanBrier = (cm: ComboMetrics, cutoffs: readonly number[]) =>
    cutoffs.reduce((s, c) => s + cm.byCutoff[c].brierMean, 0) / cutoffs.length;

  stage1.sort((a, b) => meanLl(a, BLACKOUT_CUTOFFS) - meanLl(b, BLACKOUT_CUTOFFS));
  const topStage1 = stage1[0];
  console.log(
    `Stage 1 best (in-sample, 16 members): burnDuration=${topStage1.burnDuration}, speedScale=${topStage1.speedScale}, meanLL=${meanLl(topStage1, BLACKOUT_CUTOFFS).toFixed(4)}, meanBrier=${meanBrier(topStage1, BLACKOUT_CUTOFFS).toFixed(4)}`,
  );

  // Stage 2: refine windUncertaintyScale around top 3 (burnDuration, speedScale) pairs
  const candidates: Array<{ bd: number; ss: number }> = [];
  for (const c of stage1.slice(0, 4)) candidates.push({ bd: c.burnDuration, ss: c.speedScale });
  const windUncts = [0.0, 0.35, 0.65, 1.0, 1.35];
  const stage2: ComboMetrics[] = [];
  for (const cand of candidates) {
    for (const wu of windUncts) {
      const cfg: BlackoutCalibratedConfig = {
        burnDuration: cand.bd,
        speedScale: cand.ss,
        windUncertaintyScale: wu,
        obsTempering: 0.25,
        windStepStdDeg: windVol.stepStdDirDeg,
        windStepStdSpeed: windVol.stepStdSpeed,
        calibratedOn: "CAL01",
        note: "stage 2 refinement",
      };
      const byCutoff: ComboMetrics["byCutoff"] = {};
      for (const c of BLACKOUT_CUTOFFS) {
        const fc = forecastPhysicsOnly(world, model, weather, "CAL01", c, cfg, { ensembleSize: 32 });
        byCutoff[c] = scoreCutoff(fc, truth.get(c)!);
      }
      stage2.push({ burnDuration: cand.bd, speedScale: cand.ss, windUncertaintyScale: wu, byCutoff });
    }
  }

  // In-sample best across stage 2
  stage2.sort((a, b) => meanLl(a, BLACKOUT_CUTOFFS) - meanLl(b, BLACKOUT_CUTOFFS));
  const bestInSample = stage2[0];

  // Leave-one-cutoff-out CV across the combined stage-1 + stage-2 physics grid
  const locoFolds: Array<{
    heldOutCutoff: number;
    chosen: { burnDuration: number; speedScale: number; windUncertaintyScale: number };
    trainMeanLl: number;
    heldOut: ComboMetrics["byCutoff"][number];
  }> = [];

  for (const heldOut of BLACKOUT_CUTOFFS) {
    const trainCuts = BLACKOUT_CUTOFFS.filter((c) => c !== heldOut);
    let best = stage2[0];
    let bestScore = Infinity;
    for (const cm of stage2) {
      const s = meanLl(cm, trainCuts);
      if (s < bestScore) {
        bestScore = s;
        best = cm;
      }
    }
    locoFolds.push({
      heldOutCutoff: heldOut,
      chosen: {
        burnDuration: best.burnDuration,
        speedScale: best.speedScale,
        windUncertaintyScale: best.windUncertaintyScale,
      },
      trainMeanLl: Number(bestScore.toFixed(4)),
      heldOut: best.byCutoff[heldOut],
    });
  }

  const locoMeanLl = Number((locoFolds.reduce((s, f) => s + f.heldOut.llMean, 0) / locoFolds.length).toFixed(4));
  const locoMeanBrier = Number((locoFolds.reduce((s, f) => s + f.heldOut.brierMean, 0) / locoFolds.length).toFixed(4));
  const locoMeanAucAff = Number((locoFolds.reduce((s, f) => s + f.heldOut.aucAff, 0) / locoFolds.length).toFixed(4));
  const locoMeanAucBurn = Number((locoFolds.reduce((s, f) => s + f.heldOut.aucBurn, 0) / locoFolds.length).toFixed(4));
  const locoMeanAucN3 = Number((locoFolds.reduce((s, f) => s + f.heldOut.aucNew3, 0) / locoFolds.length).toFixed(4));
  const locoMeanAucN6 = Number((locoFolds.reduce((s, f) => s + f.heldOut.aucNew6, 0) / locoFolds.length).toFixed(4));

  const inSampleMeanLl = Number(meanLl(bestInSample, BLACKOUT_CUTOFFS).toFixed(4));
  const inSampleMeanBrier = Number(meanBrier(bestInSample, BLACKOUT_CUTOFFS).toFixed(4));
  const inSampleMeanAucAff = Number((BLACKOUT_CUTOFFS.reduce((s, c) => s + bestInSample.byCutoff[c].aucAff, 0) / BLACKOUT_CUTOFFS.length).toFixed(4));
  const inSampleMeanAucBurn = Number((BLACKOUT_CUTOFFS.reduce((s, c) => s + bestInSample.byCutoff[c].aucBurn, 0) / BLACKOUT_CUTOFFS.length).toFixed(4));
  const inSampleMeanAucN3 = Number((BLACKOUT_CUTOFFS.reduce((s, c) => s + bestInSample.byCutoff[c].aucNew3, 0) / BLACKOUT_CUTOFFS.length).toFixed(4));
  const inSampleMeanAucN6 = Number((BLACKOUT_CUTOFFS.reduce((s, c) => s + bestInSample.byCutoff[c].aucNew6, 0) / BLACKOUT_CUTOFFS.length).toFixed(4));

  // Report burn-duration constraint from affected_now - burning_now (burnt-out cell counts)
  const burnDurConstraint = burnDurs.map((bd) => {
    const row = stage1.filter((r) => r.burnDuration === bd && r.speedScale === bestInSample.speedScale)[0]
      ?? stage1.find((r) => r.burnDuration === bd)!;
    const maeBurnt = BLACKOUT_CUTOFFS.reduce((s, c) => s + Math.abs(row.byCutoff[c].burntPred - row.byCutoff[c].burntTrue), 0) / BLACKOUT_CUTOFFS.length;
    return {
      burnDuration: bd,
      speedScaleUsed: row.speedScale,
      meanAbsBurntCountErr: Math.round(maeBurnt),
      cutoffs: BLACKOUT_CUTOFFS.map((c) => ({
        cutoff: c,
        burntPred: row.byCutoff[c].burntPred,
        burntTrue: row.byCutoff[c].burntTrue,
      })),
    };
  });

  const outCfg: BlackoutCalibratedConfig = {
    burnDuration: bestInSample.burnDuration,
    speedScale: bestInSample.speedScale,
    windUncertaintyScale: bestInSample.windUncertaintyScale,
    obsTempering: 0.25,
    windStepStdDeg: windVol.stepStdDirDeg,
    windStepStdSpeed: windVol.stepStdSpeed,
    calibratedOn: "CAL01 (single scenario; PS 01 synthetic benchmark)",
    note:
      "Parameters tuned on CAL01 only (1 scenario, 5 cutoffs). This is a small calibration set; LOCO-CV scores are reported separately from in-sample scores. obsTempering is provisional in bo-5 and tuned against the particle filter in bo-6.",
    inSampleScore: {
      meanLogLoss: inSampleMeanLl,
      meanBrier: inSampleMeanBrier,
      meanRocAucAff: inSampleMeanAucAff,
      meanRocAucBurn: inSampleMeanAucBurn,
      meanRocAucNew3: inSampleMeanAucN3,
      meanRocAucNew6: inSampleMeanAucN6,
      byCutoff: bestInSample.byCutoff,
    },
    locoCvScore: {
      meanLogLoss: locoMeanLl,
      meanBrier: locoMeanBrier,
      meanRocAucAff: locoMeanAucAff,
      meanRocAucBurn: locoMeanAucBurn,
      meanRocAucNew3: locoMeanAucN3,
      meanRocAucNew6: locoMeanAucN6,
      folds: locoFolds,
    },
  };

  fs.mkdirSync(path.join(process.cwd(), "configs"), { recursive: true });
  fs.writeFileSync(
    path.join(process.cwd(), "configs", "blackout_calibrated.json"),
    `${JSON.stringify(outCfg, null, 2)}\n`,
    "utf-8",
  );
  fs.mkdirSync(path.join(process.cwd(), "reports", "blackout"), { recursive: true });
  fs.writeFileSync(
    path.join(process.cwd(), "reports", "blackout", "calibration.json"),
    `${JSON.stringify({
      generatedAt: "2026-12-21T00:00:00Z",
      runtimeMs: Math.round(performance.now() - tStart),
      note: outCfg.note,
      chosen: {
        burnDuration: outCfg.burnDuration,
        speedScale: outCfg.speedScale,
        windUncertaintyScale: outCfg.windUncertaintyScale,
        windStepStdDeg: outCfg.windStepStdDeg,
        windStepStdSpeed: outCfg.windStepStdSpeed,
        obsTemperingProvisional: outCfg.obsTempering,
      },
      inSampleScore: outCfg.inSampleScore,
      locoCvScore: outCfg.locoCvScore,
      burnDurationConstraint: burnDurConstraint,
      stage1Top5: stage1.slice(0, 5).map((r) => ({
        burnDuration: r.burnDuration,
        speedScale: r.speedScale,
        meanLogLoss: Number(meanLl(r, BLACKOUT_CUTOFFS).toFixed(4)),
        meanBrier: Number(meanBrier(r, BLACKOUT_CUTOFFS).toFixed(4)),
      })),
    }, null, 2)}\n`,
    "utf-8",
  );

  console.log("=== CAL01 Calibration Summary (bo-5) ===");
  console.log(`Runtime: ${((performance.now() - tStart) / 1000).toFixed(1)} s`);
  console.log(`Chosen: burnDuration=${outCfg.burnDuration}, speedScale=${outCfg.speedScale}, windUncertaintyScale=${outCfg.windUncertaintyScale}`);
  console.log(`In-sample : meanLL=${inSampleMeanLl} meanBrier=${inSampleMeanBrier} AUC(aff/burn/n3/n6)=${inSampleMeanAucAff}/${inSampleMeanAucBurn}/${inSampleMeanAucN3}/${inSampleMeanAucN6}`);
  console.log(`LOCO-CV   : meanLL=${locoMeanLl} meanBrier=${locoMeanBrier} AUC(aff/burn/n3/n6)=${locoMeanAucAff}/${locoMeanAucBurn}/${locoMeanAucN3}/${locoMeanAucN6}`);
  console.log("Note: Single calibration scenario (CAL01) is a small calibration set; blind performance may differ.");
  for (const c of BLACKOUT_CUTOFFS) {
    const r = bestInSample.byCutoff[c];
    console.log(`  t=${c}: aff=${r.areaPredAff}/${r.areaTrueAff} burn=${r.areaPredBurn}/${r.areaTrueBurn} burnt=${r.burntPred}/${r.burntTrue} LL=${r.llMean} AUC(aff/b/n3/n6)=${r.aucAff}/${r.aucBurn}/${r.aucNew3}/${r.aucNew6}`);
  }
}

main();
