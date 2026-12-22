import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  loadCalibratedBlackoutConfig,
  loadThermalPackets,
  loadWeatherPackets,
} from "../src/lib/fireline/blackout/dataLoader";
import { forecastPhysicsOnly } from "../src/lib/fireline/blackout/forecaster";
import { computeBinaryMetrics, computeBrierSkill, extractCandidatePairs } from "../src/lib/fireline/blackout/metrics";
import { loadObservationModel } from "../src/lib/fireline/blackout/observationModel";
import { forecastAssimilated } from "../src/lib/fireline/blackout/particleFilter";
import { applyForecastRecalibration, loadRecalibrationDoc } from "../src/lib/fireline/blackout/recalibrator";
import { loadSmoothObservationModel } from "../src/lib/fireline/blackout/smoothObsModel";
import { loadSpreadModel } from "../src/lib/fireline/blackout/spreadLogistic";
import {
  BLACKOUT_CUTOFFS,
  BLACKOUT_SCENARIOS,
  type CutoffForecast,
  dataToEngineRow,
  engineToDataRow,
} from "../src/lib/fireline/blackout/types";
import { estimateWindUpToCutoff } from "../src/lib/fireline/blackout/windEstimator";
import { GRID, N } from "../src/lib/fireline/config";
import { loadWorld } from "../src/lib/fireline/worldLoader";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  console.log(`  ok   ${name}`);
  passed++;
}

function assertArraysEqual(a: Float32Array, b: Float32Array, label: string) {
  assert.equal(a.length, b.length, `${label} length`);
  for (let i = 0; i < a.length; i++) {
    assert.equal(Object.is(a[i], b[i]), true, `${label}[${i}] mismatch: ${a[i]} vs ${b[i]}`);
  }
}

function checkSanity(world: ReturnType<typeof loadWorld>, fc: CutoffForecast, label: string) {
  for (let i = 0; i < N; i++) {
    const pb = fc.pBurningNow[i];
    const pa = fc.pAffectedNow[i];
    const n3 = fc.pNewAffected3[i];
    const n6 = fc.pNewAffected6[i];
    assert.ok(Number.isFinite(pb) && pb >= 0 && pb <= 1, `${label} pBurningNow[${i}]=${pb}`);
    assert.ok(Number.isFinite(pa) && pa >= 0 && pa <= 1, `${label} pAffectedNow[${i}]=${pa}`);
    assert.ok(Number.isFinite(n3) && n3 >= 0 && n3 <= 1, `${label} pNewAffected3[${i}]=${n3}`);
    assert.ok(Number.isFinite(n6) && n6 >= 0 && n6 <= 1, `${label} pNewAffected6[${i}]=${n6}`);
    assert.ok(pa + 1e-7 >= pb, `${label} pAffected < pBurning at ${i}`);
    assert.ok(n6 + 1e-7 >= n3, `${label} pNew6 < pNew3 at ${i}`);
    if (world.fuel[i] === 0 || world.flam[i] <= 0) {
      assert.equal(pb, 0, `${label} non-burnable pBurning != 0 at ${i}`);
      assert.equal(pa, 0, `${label} non-burnable pAffected != 0 at ${i}`);
      assert.equal(n3, 0, `${label} non-burnable pNew3 != 0 at ${i}`);
      assert.equal(n6, 0, `${label} non-burnable pNew6 != 0 at ${i}`);
    }
  }
}

function main() {
  console.log("blackout required tests");
  const world = loadWorld();
  const model = loadSpreadModel();
  const obs = loadObservationModel();
  const cfg = loadCalibratedBlackoutConfig();
  const weather = loadWeatherPackets("CAL01");
  const thermal = loadThermalPackets("CAL01");

  test("row-flip bijection: dataToEngineRow <-> engineToDataRow", () => {
    for (let r = 0; r < GRID; r++) {
      assert.equal(engineToDataRow(dataToEngineRow(r, GRID), GRID), r);
    }
    assert.equal(dataToEngineRow(31, GRID), 32);
  });

  test("static check: blackout_predict.ts never imports truthLoader or opens truth CSV", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "scripts", "blackout_predict.ts"), "utf-8");
    assert.ok(!src.includes("truthLoader"), "blackout_predict.ts must not reference truthLoader");
    assert.ok(!src.includes("calibration_truth"), "blackout_predict.ts must not reference calibration_truth");
    const pfSrc = fs.readFileSync(path.join(process.cwd(), "src", "lib", "fireline", "blackout", "particleFilter.ts"), "utf-8");
    assert.ok(!pfSrc.includes("truthLoader") && !pfSrc.includes("calibration_truth"), "particleFilter.ts must not touch truth");
  });

  test("no-leakage test: mutating/deleting available_step > c gives byte-identical wind & forecast", () => {
    const c = 30;
    const wMutated = weather.map((p) =>
      p.available_step > c ? { ...p, wind_speed_ms: 99, wind_from_deg: 270, event_step: 5 } : p,
    );
    const wDeleted = weather.filter((p) => p.available_step <= c);
    const tMutated = thermal.map((p) =>
      p.available_step > c ? { ...p, thermal_norm: 1.0, event_step: 5 } : p,
    );
    const tDeleted = thermal.filter((p) => p.available_step <= c);

    const estBase = estimateWindUpToCutoff(weather, c);
    const estMut = estimateWindUpToCutoff(wMutated, c);
    const estDel = estimateWindUpToCutoff(wDeleted, c);
    assert.deepEqual(estMut, estBase);
    assert.deepEqual(estDel, estBase);

    const physBase = forecastPhysicsOnly(world, model, weather, "CAL01", c, cfg, { ensembleSize: 20 });
    const physMut = forecastPhysicsOnly(world, model, wMutated, "CAL01", c, cfg, { ensembleSize: 20 });
    assertArraysEqual(physMut.pAffectedNow, physBase.pAffectedNow, "phys mut aff");

    const pfBase = forecastAssimilated(world, model, obs, weather, thermal, "CAL01", c, cfg, { numParticles: 40 });
    const pfMut = forecastAssimilated(world, model, obs, wMutated, tMutated, "CAL01", c, cfg, { numParticles: 40 });
    const pfDel = forecastAssimilated(world, model, obs, wDeleted, tDeleted, "CAL01", c, cfg, { numParticles: 40 });
    assertArraysEqual(pfMut.pBurningNow, pfBase.pBurningNow, "pf mut burn");
    assertArraysEqual(pfMut.pAffectedNow, pfBase.pAffectedNow, "pf mut aff");
    assertArraysEqual(pfMut.pNewAffected3, pfBase.pNewAffected3, "pf mut new3");
    assertArraysEqual(pfMut.pNewAffected6, pfBase.pNewAffected6, "pf mut new6");
    assertArraysEqual(pfDel.pBurningNow, pfBase.pBurningNow, "pf del burn");
    assertArraysEqual(pfDel.pNewAffected6, pfBase.pNewAffected6, "pf del new6");

    // Verify no-leakage also holds for the Phase C hybrid local+global path with smooth obs model
    const smooth = loadSmoothObservationModel();
    const hybOpts = {
      numParticles: 40,
      assimMode: "local" as const,
      hybridGlobalTemp: 0.05,
      localTempering: 0.2,
      priorInflation: 0,
      isolatedInflation: 0,
      coherentSelect: true,
      noReignite: true,
      smoothObsModel: smooth,
    };
    const hybBase = forecastAssimilated(world, model, obs, weather, thermal, "CAL01", c, cfg, hybOpts);
    const hybMut = forecastAssimilated(world, model, obs, wMutated, tMutated, "CAL01", c, cfg, hybOpts);
    assertArraysEqual(hybMut.pBurningNow, hybBase.pBurningNow, "hyb mut burn");
    assertArraysEqual(hybMut.pNewAffected6, hybBase.pNewAffected6, "hyb mut new6");
    checkSanity(world, hybBase, "HYB@30");
  });

  test("candidate-set metric correctness on hand-made fixture", () => {
    // 6 cells: 0 non-burnable, 1 already affected, 2..5 valid candidates
    const burnable = new Uint8Array([0, 1, 1, 1, 1, 1]);
    const affectedNow = new Uint8Array([0, 1, 0, 0, 0, 0]);
    const yTrue = new Uint8Array([1, 1, 0, 1, 0, 1]);
    const yProb = new Float32Array([0.99, 0.99, 0.1, 0.8, 0.2, 0.9]);
    const cand = extractCandidatePairs(yTrue, yProb, affectedNow, burnable);
    assert.deepEqual(cand.indices, [2, 3, 4, 5]);
    assert.deepEqual(cand.y, [0, 1, 0, 1]);
    const m = computeBinaryMetrics(cand.y, cand.p, 0.5);
    assert.equal(m.n, 4);
    assert.equal(m.baseRate, 0.5);
    assert.equal(m.rocAuc, 1);
    assert.equal(m.prAuc, 1);
    // Brier = ((0.1)^2 + (0.2)^2 + (0.2)^2 + (0.1)^2) / 4 = 0.025; BSS = 1 - 0.025/0.25 = 0.9
    assert.ok(Math.abs(m.brier - 0.025) < 1e-3, `got brier=${m.brier}`);
    assert.ok(Math.abs(computeBrierSkill(m.brier, m.baseRate) - 0.9) < 1e-3);
  });

  test("recalibrator preserves all probability axioms and never touches truth", () => {
    const recSrc = fs.readFileSync(path.join(process.cwd(), "src", "lib", "fireline", "blackout", "recalibrator.ts"), "utf-8");
    assert.ok(!recSrc.includes("truthLoader") && !recSrc.includes("calibration_truth"));
    const doc = loadRecalibrationDoc();
    assert.ok(doc !== null, "configs/blackout_recal.json missing");
    // Adversarial raw forecast violating bounds and joint inequalities
    const adv: CutoffForecast = {
      scenarioId: "CAL01",
      cutoffStep: 42,
      pBurningNow: new Float32Array(N).fill(0.9),
      pAffectedNow: new Float32Array(N).fill(0.75),
      pNewAffected3: new Float32Array(N).fill(0.95),
      pNewAffected6: new Float32Array(N).fill(0.99),
    };
    const out = applyForecastRecalibration(world, adv, doc);
    checkSanity(world, out, "recal_adv");
    for (let i = 0; i < N; i++) {
      assert.ok(out.pAffectedNow[i] + out.pNewAffected6[i] <= 1 + 1e-6, `pAff+pNew6>1 at ${i}`);
    }
  });

  test("diagnostics true-state ceiling matches Section 2 within tolerance", () => {
    const diagPath = path.join(process.cwd(), "reports", "blackout", "diagnostics.json");
    if (!fs.existsSync(diagPath)) return;
    const diag = JSON.parse(fs.readFileSync(diagPath, "utf-8")) as {
      experiments: Array<{ label: string; new3: { rocAuc: number; prAuc: number }; new6: { rocAuc: number; prAuc: number } }>;
    };
    const tsRow = diag.experiments.find((e) => e.label.includes("TRUE state") && e.label.includes("oracle wind") && e.label.includes("calibrated"));
    assert.ok(tsRow, "missing TRUE state calibrated row");
    assert.ok(tsRow.new3.rocAuc >= 0.975 && tsRow.new3.prAuc >= 0.79, `unexpected n3 ceiling: ${JSON.stringify(tsRow.new3)}`);
    assert.ok(tsRow.new6.rocAuc >= 0.975 && tsRow.new6.prAuc >= 0.88, `unexpected n6 ceiling: ${JSON.stringify(tsRow.new6)}`);
  });

  test("explicit world provenance aligns Results summary with active world.json", () => {
    const sumPath = path.join(process.cwd(), "reports", "summary.json");
    if (!fs.existsSync(sumPath)) return;
    const sum = JSON.parse(fs.readFileSync(sumPath, "utf-8")) as {
      source: string;
      provenance?: { dataLabel: string; worldSource: string; gitCommit: string };
    };
    assert.equal(sum.source, world.meta?.source, "summary.json source must match active world.json");
    if (sum.provenance) {
      assert.equal(sum.provenance.worldSource, world.meta?.source);
      assert.ok(sum.provenance.dataLabel.length > 0 && sum.provenance.gitCommit.length > 0);
    }
  });

  test("determinism & probability sanity: same seed yields identical valid arrays", () => {
    const a = forecastAssimilated(world, model, obs, weather, thermal, "BLIND01", 42, cfg, { numParticles: 40 });
    const b = forecastAssimilated(world, model, obs, weather, thermal, "BLIND01", 42, cfg, { numParticles: 40 });
    assertArraysEqual(a.pBurningNow, b.pBurningNow, "det burn");
    assertArraysEqual(a.pAffectedNow, b.pAffectedNow, "det aff");
    assertArraysEqual(a.pNewAffected3, b.pNewAffected3, "det n3");
    assertArraysEqual(a.pNewAffected6, b.pNewAffected6, "det n6");
    checkSanity(world, a, "BLIND01@42");
  });

  if (fs.existsSync(path.join(process.cwd(), "submission", "predictions_all.csv"))) {
    test("submission CSV schema, row counts, bounds, non-burnable zeros", () => {
      const expectedHeader = "scenario_id,cutoff_step,cell_id,p_burning_now,p_affected_now,p_new_affected_3,p_new_affected_6";
      for (const scen of BLACKOUT_SCENARIOS) {
        const p = path.join(process.cwd(), "submission", `predictions_${scen}.csv`);
        assert.ok(fs.existsSync(p), `Missing ${p}`);
        const lines = fs.readFileSync(p, "utf-8").trim().split(/\r?\n/);
        assert.equal(lines[0], expectedHeader, `${scen} header`);
        assert.equal(lines.length - 1, BLACKOUT_CUTOFFS.length * N, `${scen} row count`);
        for (let i = 1; i < lines.length; i++) {
          const cols = lines[i].split(",");
          assert.equal(cols.length, 7);
          const pb = Number(cols[3]), pa = Number(cols[4]), n3 = Number(cols[5]), n6 = Number(cols[6]);
          assert.ok(pb >= 0 && pb <= 1 && pa >= 0 && pa <= 1 && n3 >= 0 && n3 <= 1 && n6 >= 0 && n6 <= 1);
          assert.ok(pa + 1e-6 >= pb);
          assert.ok(n6 + 1e-6 >= n3);
          const cid = Number(cols[2].slice(1));
          const dr = Math.floor(cid / GRID);
          const dc = cid % GRID;
          const engIdx = dataToEngineRow(dr, GRID) * GRID + dc;
          if (world.fuel[engIdx] === 0) {
            assert.equal(pb, 0);
            assert.equal(pa, 0);
            assert.equal(n3, 0);
            assert.equal(n6, 0);
          }
        }
      }
      const allLines = fs.readFileSync(path.join(process.cwd(), "submission", "predictions_all.csv"), "utf-8").trim().split(/\r?\n/);
      assert.equal(allLines[0], expectedHeader);
      assert.equal(allLines.length - 1, BLACKOUT_SCENARIOS.length * BLACKOUT_CUTOFFS.length * N);
    });
  }

  console.log(`\n${passed} blackout tests passed`);
}

main();
