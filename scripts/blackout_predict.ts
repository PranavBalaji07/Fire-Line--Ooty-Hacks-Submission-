import fs from "node:fs";
import path from "node:path";
import {
  loadCalibratedBlackoutConfig,
  loadThermalPackets,
  loadWeatherPackets,
} from "../src/lib/fireline/blackout/dataLoader";
import { loadObservationModel } from "../src/lib/fireline/blackout/observationModel";
import { forecastAssimilated } from "../src/lib/fireline/blackout/particleFilter";
import { applyForecastRecalibration, loadRecalibrationDoc } from "../src/lib/fireline/blackout/recalibrator";
import { loadSmoothObservationModel } from "../src/lib/fireline/blackout/smoothObsModel";
import { loadSpreadModel } from "../src/lib/fireline/blackout/spreadLogistic";
import {
  BLACKOUT_CUTOFFS,
  BLACKOUT_SCENARIOS,
  type BlackoutScenarioId,
  type CutoffForecast,
  engineToDataRow,
  formatCellId,
} from "../src/lib/fireline/blackout/types";
import { GRID, N } from "../src/lib/fireline/config";
import { loadWorld } from "../src/lib/fireline/worldLoader";

const CSV_HEADER = "scenario_id,cutoff_step,cell_id,p_burning_now,p_affected_now,p_new_affected_3,p_new_affected_6";

function formatForecastRows(fc: CutoffForecast): string[] {
  const rows: string[] = new Array(N);
  // Emit strictly in canonical data cell order C0000..C4095 (data_row = 0..63, col = 0..63)
  for (let dataRow = 0; dataRow < GRID; dataRow++) {
    const engRow = engineToDataRow(dataRow, GRID);
    for (let col = 0; col < GRID; col++) {
      const dataIdx = dataRow * GRID + col;
      const engIdx = engRow * GRID + col;
      rows[dataIdx] = `${fc.scenarioId},${fc.cutoffStep},${formatCellId(dataRow, col, GRID)},${fc.pBurningNow[engIdx].toFixed(6)},${fc.pAffectedNow[engIdx].toFixed(6)},${fc.pNewAffected3[engIdx].toFixed(6)},${fc.pNewAffected6[engIdx].toFixed(6)}`;
    }
  }
  return rows;
}

function main() {
  const args = process.argv.slice(2);
  const particlesArg = args.find((a) => a.startsWith("--particles="));
  const numParticles = particlesArg ? Math.max(20, Number(particlesArg.split("=")[1])) : 300;
  const scenarioArg = args.find((a) => a.startsWith("--scenario="));
  const scenarios: readonly BlackoutScenarioId[] = scenarioArg
    ? [scenarioArg.split("=")[1] as BlackoutScenarioId]
    : BLACKOUT_SCENARIOS;

  const tStart = performance.now();
  const world = loadWorld();
  const spreadModel = loadSpreadModel();
  const obsModel = loadObservationModel();
  const cfg = loadCalibratedBlackoutConfig();
  const smoothObsModel = cfg.useSmoothObs ? loadSmoothObservationModel() : undefined;
  const recalDoc = loadRecalibrationDoc();
  const assimMode = cfg.assimMode ?? "global";

  const outDir = path.join(process.cwd(), "submission");
  fs.mkdirSync(outDir, { recursive: true });
  const diagRows: Array<Record<string, unknown>> = [];
  const allLines: string[] = [CSV_HEADER];

  for (const scen of scenarios) {
    const ts = performance.now();
    const weather = loadWeatherPackets(scen);
    const thermal = loadThermalPackets(scen);
    const scenLines: string[] = [CSV_HEADER];

    for (const cutoff of BLACKOUT_CUTOFFS) {
      // Strictly independent per scenario and cutoff; packet filter enforces available_step <= cutoff
      let fc = forecastAssimilated(world, spreadModel, obsModel, weather, thermal, scen, cutoff, cfg, {
        numParticles,
        assimMode,
        hybridGlobalTemp: assimMode === "local" ? (cfg.hybridGlobalTemp ?? 0.05) : undefined,
        localTempering: assimMode === "local" ? (cfg.localTempering ?? 0.2) : undefined,
        priorInflation: cfg.priorInflation ?? 0,
        isolatedInflation: cfg.isolatedInflation ?? 0,
        coherentSelect: cfg.coherentSelect ?? true,
        noReignite: cfg.noReignite ?? true,
        localSourceWeights: cfg.localSourceWeights,
        smoothObsModel,
        windUncertainty: true,
        obsMode: "learned",
      });
      if (recalDoc && recalDoc.method !== "none") {
        fc = applyForecastRecalibration(world, fc, recalDoc);
      }
      const rows = formatForecastRows(fc);
      for (let i = 0; i < rows.length; i++) {
        scenLines.push(rows[i]);
        allLines.push(rows[i]);
      }
      diagRows.push({
        scenarioId: scen,
        cutoffStep: cutoff,
        numParticles,
        essMean: fc.essMean,
        essMin: fc.essMin,
        resampleCount: fc.resampleCount,
        fallbackUsed: fc.fallbackUsed,
        runtimeMs: fc.runtimeMs,
      });
      console.log(
        `  ${scen} t=${cutoff}: ESS mean=${fc.essMean} min=${fc.essMin} resamples=${fc.resampleCount} fallback=${fc.fallbackUsed} time=${fc.runtimeMs}ms`,
      );
    }

    const outPath = path.join(outDir, `predictions_${scen}.csv`);
    fs.writeFileSync(outPath, `${scenLines.join("\n")}\n`, "utf-8");
    console.log(`Wrote ${outPath} (${scenLines.length - 1} data rows) in ${((performance.now() - ts) / 1000).toFixed(1)} s`);
  }

  if (!scenarioArg) {
    const allPath = path.join(outDir, "predictions_all.csv");
    fs.writeFileSync(allPath, `${allLines.join("\n")}\n`, "utf-8");
    console.log(`Wrote ${allPath} (${allLines.length - 1} data rows)`);
  }

  fs.mkdirSync(path.join(process.cwd(), "reports", "blackout"), { recursive: true });
  fs.writeFileSync(
    path.join(process.cwd(), "reports", "blackout", "predict_diagnostics.json"),
    `${JSON.stringify({
      generatedAt: "2026-12-22T00:00:00Z",
      source: "benchmark",
      numParticles,
      assimMode,
      useSmoothObs: Boolean(smoothObsModel),
      recalibrationMethod: recalDoc?.method ?? "none",
      totalRuntimeMs: Math.round(performance.now() - tStart),
      calibratedConfig: {
        burnDuration: cfg.burnDuration,
        speedScale: cfg.speedScale,
        windUncertaintyScale: cfg.windUncertaintyScale,
        obsTempering: cfg.obsTempering,
        hybridGlobalTemp: cfg.hybridGlobalTemp,
        localTempering: cfg.localTempering,
        coherentSelect: cfg.coherentSelect,
        noReignite: cfg.noReignite,
      },
      cutoffs: diagRows,
    }, null, 2)}\n`,
    "utf-8",
  );
  console.log(`Total runtime: ${((performance.now() - tStart) / 1000).toFixed(1)} s`);
}

main();
