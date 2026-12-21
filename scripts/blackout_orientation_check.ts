import { DEFAULT_BLACKOUT_CALIBRATED, loadWeatherPackets } from "../src/lib/fireline/blackout/dataLoader";
import { forecastPhysicsOnly } from "../src/lib/fireline/blackout/forecaster";
import { computeBinaryMetrics } from "../src/lib/fireline/blackout/metrics";
import { loadSpreadModel } from "../src/lib/fireline/blackout/spreadLogistic";
import { loadCal01Truth } from "../src/lib/fireline/blackout/truthLoader";
import { BLACKOUT_CUTOFFS } from "../src/lib/fireline/blackout/types";
import { N } from "../src/lib/fireline/config";
import { loadWorld } from "../src/lib/fireline/worldLoader";

function runVariant(flip: boolean) {
  const world = loadWorld();
  const model = loadSpreadModel();
  const weather = loadWeatherPackets("CAL01");
  const truth = loadCal01Truth();
  const cfg = { ...DEFAULT_BLACKOUT_CALIBRATED, speedScale: 0, burnDuration: 8 };

  const perCutoff: Record<number, { affAuc: number; burnAuc: number; new3Auc: number; new6Auc: number; affAreaPred: number; affAreaTrue: number }> = {};
  const yAffAll: number[] = [];
  const pAffAll: number[] = [];
  const yBurnAll: number[] = [];
  const pBurnAll: number[] = [];

  for (const c of BLACKOUT_CUTOFFS) {
    const fc = forecastPhysicsOnly(world, model, weather, "CAL01", c, cfg, {
      ensembleSize: 30,
      flipWindOrientation: flip,
    });
    const tr = truth.get(c)!;
    const mAff = computeBinaryMetrics(tr.affectedNow, fc.pAffectedNow, 0.5);
    const mBurn = computeBinaryMetrics(tr.burningNow, fc.pBurningNow, 0.5);
    const mNew3 = computeBinaryMetrics(tr.newAffected3, fc.pNewAffected3, 0.3);
    const mNew6 = computeBinaryMetrics(tr.newAffected6, fc.pNewAffected6, 0.3);
    let predSum = 0;
    let trueSum = 0;
    for (let i = 0; i < N; i++) {
      predSum += fc.pAffectedNow[i];
      trueSum += tr.affectedNow[i];
      yAffAll.push(tr.affectedNow[i]);
      pAffAll.push(fc.pAffectedNow[i]);
      yBurnAll.push(tr.burningNow[i]);
      pBurnAll.push(fc.pBurningNow[i]);
    }
    perCutoff[c] = {
      affAuc: mAff.rocAuc,
      burnAuc: mBurn.rocAuc,
      new3Auc: mNew3.rocAuc,
      new6Auc: mNew6.rocAuc,
      affAreaPred: Math.round(predSum),
      affAreaTrue: trueSum,
    };
  }
  return {
    perCutoff,
    pooledAff: computeBinaryMetrics(yAffAll, pAffAll, 0.5),
    pooledBurn: computeBinaryMetrics(yBurnAll, pBurnAll, 0.5),
  };
}

function main() {
  const ok = runVariant(false);
  const flipped = runVariant(true);

  console.log("=== CAL01 Orientation-Convention Regression Check (bo-4, uncalibrated speedScale=0, burnDur=8) ===");
  console.log("cutoff | north-up affAUC (pred/true) | flipped affAUC (pred/true) | north-up burn/n3/n6 AUC");
  for (const c of BLACKOUT_CUTOFFS) {
    const a = ok.perCutoff[c];
    const b = flipped.perCutoff[c];
    console.log(
      `${String(c).padStart(6)} | ${a.affAuc.toFixed(4)} (${String(a.affAreaPred).padStart(4)}/${String(a.affAreaTrue).padStart(4)})        | ${b.affAuc.toFixed(4)} (${String(b.affAreaPred).padStart(4)}/${String(b.affAreaTrue).padStart(4)})       | ${a.burnAuc.toFixed(4)} / ${a.new3Auc.toFixed(4)} / ${a.new6Auc.toFixed(4)}`,
    );
  }
  console.log(`POOLED affected_now: north-up ROC-AUC=${ok.pooledAff.rocAuc} PR-AUC=${ok.pooledAff.prAuc} Brier=${ok.pooledAff.brier} LL=${ok.pooledAff.logLoss}`);
  console.log(`POOLED affected_now: flipped  ROC-AUC=${flipped.pooledAff.rocAuc} PR-AUC=${flipped.pooledAff.prAuc} Brier=${flipped.pooledAff.brier} LL=${flipped.pooledAff.logLoss}`);
  console.log(`POOLED burning_now : north-up ROC-AUC=${ok.pooledBurn.rocAuc} PR-AUC=${ok.pooledBurn.prAuc} Brier=${ok.pooledBurn.brier} LL=${ok.pooledBurn.logLoss}`);

  const pass42 = ok.perCutoff[42].affAuc > flipped.perCutoff[42].affAuc + 0.03;
  const pass54 = ok.perCutoff[54].affAuc > flipped.perCutoff[54].affAuc + 0.03;
  if (!pass42 || !pass54) {
    console.error("FAIL: north-up orientation did not clearly beat flipped orientation at cutoffs 42 & 54.");
    process.exit(1);
  }
  console.log("PASS: north-up orientation (engine_row = 63 - data_row) clearly beats flipped orientation.");
}

main();
