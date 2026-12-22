import { CELL_HA, DT_MIN, GRID, N, STATE } from "./config";
import { mulberry32 } from "./rng";
import type { Scenario } from "./scenarios";
import { Simulator } from "./sim";
import { makeStrategy, type Decision, type MPCConfig } from "./strategies";
import { makeFleet, setTarget, stepUnits } from "./units";
import { weatherSeries, type ShiftEvent, type Weather } from "./weather";
import { buildWorld, nearestBurnable, type World } from "./world";

export interface RunMetrics {
  burnedCells: number;
  burnedHa: number;
  peakFire: number;
  containmentStep: number;   // first step with zero burning cells; maxSteps if not contained
  contained: boolean;
  unitsDeployed: number;
  actions: number;
  cellsTreated: number;
  travelKm: number;
  valueLost: number;
  firebreakCells: number;
}
export interface DecisionLog { t: number; unitId: number; kind: string; y: number; x: number; reason: string }
export interface Recording {
  deltas: number[][];                 // deltas[f] = flat [cell, newState, ...] to go from frame f-1 to f (frame 0 = ignition)
  track: number[][];                  // track[f] = flat per unit [y, x, statusCode, targetY, targetX]
  decisions: DecisionLog[];
  forecasts: Array<{ t: number; b64: string; arrivalB64?: string; horizon?: number; meanNew?: number; uncertainty: number }>;
  weather: Weather[];
  units: Array<{ id: number; type: string }>;
  ignitions: number[];
}
export interface RunOptions {
  scenario: Scenario;
  strategy: string;
  seed: number;
  fleet?: Record<string, number>;
  shifts?: ShiftEvent[];              // extra wind events (what-if / live wind change)
  ignitions?: Array<[number, number]>;// user-picked ignitions (no jitter)
  record?: boolean;
  mpc?: Partial<MPCConfig>;
  world?: World;
  weatherOverride?: Weather[];
  weatherForecast?: "persistence" | "known";
}
export interface RunResult {
  metrics: RunMetrics;
  recording?: Recording;
  steps: number;
  dataSource: "real" | "benchmark" | "synthetic";
  riskSource: "model" | "heuristic";
}

const STATUS_CODE = { idle: 0, moving: 1, suppressing: 2, cooldown: 3 } as const;

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/** Seed-determined initial conditions: identical for every strategy. */
export function initialIgnitions(scn: Scenario, seed: number, user?: Array<[number, number]>, worldArg?: World): number[] {
  const world = worldArg ?? buildWorld(scn.terrainSeed);
  const rng = mulberry32(seed * 7919 + 13);
  const pts = user ?? scn.ignitions;
  return pts.map(([y, x]) => {
    if (user) return nearestBurnable(world, y, x);
    const jy = Math.round((rng() - 0.5) * 4), jx = Math.round((rng() - 0.5) * 4);
    return nearestBurnable(world, Math.min(GRID - 1, Math.max(0, y + jy)), Math.min(GRID - 1, Math.max(0, x + jx)));
  });
}

export function runEpisode(opt: RunOptions): RunResult {
  const { scenario: scn, seed } = opt;
  const world = opt.world ?? buildWorld(scn.terrainSeed);
  const spec = { ...scn.weather, shifts: [...scn.weather.shifts, ...(opt.shifts ?? [])] };
  const wx = opt.weatherOverride ?? weatherSeries(spec, scn.maxSteps + 1);
  const sim = new Simulator(world, scn.physics, seed, wx[0]);
  const ign = initialIgnitions(scn, seed, opt.ignitions, world);
  for (const c of ign) sim.ignite(c);

  const strategy = makeStrategy(opt.strategy, opt.weatherForecast ? { weatherForecast: opt.weatherForecast, ...opt.mpc } : opt.mpc);
  strategy.reset(seed);
  const fleetCounts = opt.strategy === "none" ? {} : (opt.fleet ?? scn.fleet);
  const units = makeFleet(fleetCounts, world.bases);

  const rec: Recording | null = opt.record
    ? { deltas: [], track: [], decisions: [], forecasts: [], weather: wx, units: units.map((u) => ({ id: u.id, type: u.type })), ignitions: ign }
    : null;
  const snapTrack = () => units.flatMap((u) => [u.y, u.x, STATUS_CODE[u.status], u.target?.y ?? -1, u.target?.x ?? -1]);
  if (rec) { rec.deltas.push(sim.drainChanges()); rec.track.push(snapTrack()); }

  let peak = sim.burning, containment = scn.maxSteps, contained = false, lastVersion = 0, steps = 0;
  for (let t = 0; t < scn.maxSteps; t++) {
    sim.setWeather(wx[t]);
    const decisions: Decision[] = t < scn.responseDelay ? [] : strategy.decide({
      t, sim, world, units, weather: wx[t], seed,
      weatherHorizon: opt.weatherForecast === "known" ? wx.slice(t) : undefined,
    });
    for (const d of decisions) {
      const u = units[d.unitId];
      if (d.kind === "hold") setTarget(u, null, d.reason);
      else setTarget(u, { y: d.y, x: d.x, kind: d.kind, cells: d.cells }, d.reason);
      if (rec) rec.decisions.push({ t, unitId: d.unitId, kind: d.kind, y: d.y, x: d.x, reason: d.reason });
    }
    if (rec && strategy.forecast && strategy.forecastVersion !== lastVersion) {
      lastVersion = strategy.forecastVersion;
      const q = new Uint8Array(N);
      const arr = new Uint8Array(N);
      const H = strategy.forecast.H;
      for (let i = 0; i < N; i++) {
        q[i] = Math.round(Math.min(1, strategy.forecast.burnProb[i]) * 255);
        const a = strategy.forecast.arrival[i];
        arr[i] = a > H ? 255 : Math.max(0, Math.min(254, Math.round(a * 10)));
      }
      rec.forecasts.push({
        t,
        b64: bytesToBase64(q),
        arrivalB64: bytesToBase64(arr),
        horizon: H,
        meanNew: strategy.forecast.meanNew,
        uncertainty: strategy.forecast.uncertainty,
      });
    }
    const actions = t < scn.responseDelay ? [] : stepUnits(units, sim, world, strategy.priority);
    sim.applyActions(actions);
    sim.step();
    steps = t + 1;
    peak = Math.max(peak, sim.burning);
    if (rec) { rec.deltas.push(sim.drainChanges()); rec.track.push(snapTrack()); }
    if (sim.burning === 0) { containment = t + 1; contained = true; break; }
  }

  let valueLost = 0, firebreakCells = 0;
  for (let i = 0; i < N; i++) {
    if (sim.ignitedAt[i] >= 0) valueLost += world.value[i];
    if (sim.state[i] === STATE.FIREBREAK) firebreakCells++;
  }
  const metrics: RunMetrics = {
    burnedCells: sim.burned,
    burnedHa: sim.burned * CELL_HA,
    peakFire: peak,
    containmentStep: containment,
    contained,
    unitsDeployed: units.filter((u) => u.distance > 0 || u.actions > 0).length,
    actions: units.reduce((a, u) => a + u.actions, 0),
    cellsTreated: units.reduce((a, u) => a + u.cellsTreated, 0),
    travelKm: units.reduce((a, u) => a + u.distance, 0) * 0.1,
    valueLost,
    firebreakCells,
  };
  void DT_MIN;
  const dataSource = world.meta?.source ?? "synthetic";
  const riskSource = world.meta?.risk_source ?? "heuristic";
  return { metrics, recording: rec ?? undefined, steps, dataSource, riskSource };
}
