import fs from "node:fs";
import path from "node:path";
import {
  loadCalibratedBlackoutConfig,
  loadFleetDoc,
  loadWeatherPackets,
} from "../src/lib/fireline/blackout/dataLoader";
import { buildLogisticPhysics, IGNITION_ENGINE_INDEX } from "../src/lib/fireline/blackout/forecaster";
import { loadSpreadModel } from "../src/lib/fireline/blackout/spreadLogistic";
import { estimateWindUpToCutoff } from "../src/lib/fireline/blackout/windEstimator";
import { CELL_HA, STATE } from "../src/lib/fireline/config";
import { Simulator } from "../src/lib/fireline/sim";
import { makeStrategy, STRATEGY_LABELS } from "../src/lib/fireline/strategies";
import { makeFleetFromOverrides, setTarget, stepUnits } from "../src/lib/fireline/units";
import { fuelMoisture, type Weather } from "../src/lib/fireline/weather";
import { loadWorld } from "../src/lib/fireline/worldLoader";

const STEPS = 72;
const SEEDS = [101, 102, 103, 104, 105, 106, 107, 108, 109, 110];
const STRATEGIES = ["none", "front", "mpc", "cf"] as const;

function buildCal01Weather(weatherPackets: ReturnType<typeof loadWeatherPackets>): Weather[] {
  const est = estimateWindUpToCutoff(weatherPackets, STEPS);
  return est.steps.map((s) => ({
    speed: s.speedMs,
    dir: s.towardDeg,
    temp: s.tempC,
    rh: s.rhPct,
    moisture: fuelMoisture(s.rhPct, s.tempC),
  }));
}

function runEpisode(
  world: ReturnType<typeof loadWorld>,
  params: ReturnType<typeof buildLogisticPhysics>,
  weather: Weather[],
  fleetDoc: ReturnType<typeof loadFleetDoc>,
  strategyId: string,
  seed: number,
  responseDelay: number,
) {
  const sim = new Simulator(world, params, seed, weather[0]);
  sim.record = false;
  sim.ignite(IGNITION_ENGINE_INDEX);

  const units = makeFleetFromOverrides(
    fleetDoc.units.map((u, idx) => ({
      id: idx,
      label: u.unit_id,
      type: "engine",
      y: u.engine_row,
      x: u.engine_col,
      speed: u.cells_per_step,
      capacity: u.capacity_cells,
      reach: 2,
      cooldownSteps: u.cooldown_steps,
      breakFactor: 0.5,
    })),
  );

  const strat = makeStrategy(strategyId, { replanEvery: 6, horizon: 8, ensemble: 16 });
  strat.reset(seed);

  let suppressedCells = 0;
  let containmentStep: number | null = null;
  for (let t = 0; t < STEPS; t++) {
    sim.setWeather(weather[t]);
    if (t >= responseDelay && strategyId !== "none") {
      const decisions = strat.decide({
        t,
        sim,
        world,
        units,
        weather: weather[t],
        seed,
      });
      for (const d of decisions) {
        const u = units.find((uu) => uu.id === d.unitId);
        if (!u) continue;
        if (d.kind === "hold") setTarget(u, null, d.reason);
        else setTarget(u, { y: d.y, x: d.x, kind: d.kind, cells: d.cells }, d.reason);
      }
      const actions = stepUnits(units, sim, world, strat.priority);
      if (actions.length > 0) sim.applyActions(actions);
      for (const a of actions) {
        if (a.kind === "suppress") suppressedCells += a.cells.length;
      }
    }
    sim.step();
    if (containmentStep === null && t >= responseDelay && sim.burning === 0) {
      containmentStep = t + 1;
    }
  }

  let affected = 0;
  for (let i = 0; i < sim.state.length; i++) {
    if (sim.state[i] === STATE.BURNING || sim.state[i] === STATE.BURNT) affected++;
  }
  const distanceCells = units.reduce((s, u) => s + u.distance, 0);
  const actions = units.reduce((s, u) => s + u.actions, 0);

  return {
    burnedHa: affected * CELL_HA,
    suppressedCells,
    distanceCells,
    actions,
    contained: sim.burning === 0,
    containmentStep,
  };
}

function main() {
  const t0 = performance.now();
  const world = loadWorld();
  const model = loadSpreadModel();
  const cfg = loadCalibratedBlackoutConfig();
  const fleetDoc = loadFleetDoc();
  const weatherPackets = loadWeatherPackets("CAL01");
  const weather = buildCal01Weather(weatherPackets);
  const params = buildLogisticPhysics(model, cfg);

  console.log("=== bo-7: SIMULATED 6-Unit Containment Dispatch on CAL01 ===");
  console.log("Units (from resources.csv; fractional cooldowns rounded up via Math.ceil):");
  for (const u of fleetDoc.units) {
    console.log(
      `  ${u.unit_id} start=${u.start_cell}->engine(${u.engine_row},${u.engine_col}) speed=${u.cells_per_step} cells/step cap=${u.capacity_cells} cooldown=${u.cooldown_steps}->${Math.ceil(u.cooldown_steps)} steps`,
    );
  }

  const delayVariants = [6, 18].map((responseDelay) => {
    console.log(`\nResponse delay = ${responseDelay} steps (${responseDelay * 10} min), ${SEEDS.length} seeds, horizon=${STEPS} steps:`);
    const rows = STRATEGIES.map((strategy) => {
      const eps = SEEDS.map((seed) => runEpisode(world, params, weather, fleetDoc, strategy, seed, responseDelay));
      const mean = (k: "burnedHa" | "suppressedCells" | "distanceCells" | "actions") =>
        Number((eps.reduce((s, e) => s + e[k], 0) / eps.length).toFixed(2));
      const containedCount = eps.filter((e) => e.contained).length;
      const row = {
        strategy,
        label: STRATEGY_LABELS[strategy] ?? strategy,
        meanBurnedHa: mean("burnedHa"),
        meanSuppressedCells: mean("suppressedCells"),
        meanDistanceCells: mean("distanceCells"),
        meanActions: mean("actions"),
        containedCount,
        nSeeds: SEEDS.length,
      };
      console.log(
        `  ${strategy.padEnd(6)} burned=${row.meanBurnedHa.toFixed(1).padStart(6)} ha | supp=${row.meanSuppressedCells.toFixed(1).padStart(5)} | dist=${row.meanDistanceCells.toFixed(1).padStart(5)} | actions=${row.meanActions.toFixed(1).padStart(4)} | contained=${containedCount}/${SEEDS.length}`,
      );
      return row;
    });
    const noneHa = rows.find((r) => r.strategy === "none")!.meanBurnedHa;
    const withReduction = rows.map((r) => ({
      ...r,
      reductionVsNonePct: noneHa > 0 ? Number((((noneHa - r.meanBurnedHa) / noneHa) * 100).toFixed(1)) : 0,
    }));
    return { responseDelay, rows: withReduction };
  });

  const doc = {
    generatedAt: "2026-12-21T00:00:00Z",
    simulated: true,
    scenario: "CAL01",
    benchmarkNote: "PS 01 The Blackout: Wind Shift (official brief notes Synthetic benchmark only).",
    note:
      "SIMULATED counterfactual containment exercise using resources.csv (U1..U6), fitted logistic spread model, calibrated CAL01 parameters (burnDuration, speedScale), and cleaned CAL01 station-consensus weather. Ground truth calibration_truth.csv does not include firefighting actions, so these burned-area reductions are strictly simulated outputs under persistence weather forecasts inside MPC/CF.",
    fleetRoundingNote: "Fractional cooldown_steps (U4=2.5, U6=3.5, U3=4.5) are rounded up with Math.ceil to integer 10-minute simulator steps.",
    seeds: SEEDS,
    steps: STEPS,
    calibratedConfig: {
      burnDuration: cfg.burnDuration,
      speedScale: cfg.speedScale,
    },
    fleet: fleetDoc.units.map((u) => ({
      ...u,
      effective_cooldown_steps: Math.ceil(u.cooldown_steps),
    })),
    delayVariants,
    runtimeMs: Math.round(performance.now() - t0),
  };

  fs.mkdirSync(path.join(process.cwd(), "reports", "blackout"), { recursive: true });
  fs.writeFileSync(
    path.join(process.cwd(), "reports", "blackout", "dispatch.json"),
    `${JSON.stringify(doc, null, 2)}\n`,
    "utf-8",
  );
  console.log(`\nWrote reports/blackout/dispatch.json in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}

main();
