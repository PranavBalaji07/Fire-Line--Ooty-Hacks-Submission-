import { DEFAULT_PHYSICS, GRID, N, type PhysicsParams, STATE } from "../config";
import { hash32 } from "../rng";
import { Simulator } from "../sim";
import type { Weather } from "../weather";
import type { World } from "../world";
import type { SpreadModelDoc } from "./spreadLogistic";
import {
  type BlackoutCalibratedConfig,
  type BlackoutScenarioId,
  type CutoffForecast,
  dataToEngineRow,
  IGNITION_CELL_DATA_COL,
  IGNITION_CELL_DATA_ROW,
  type ThermalPacket,
  type WeatherPacket,
} from "./types";
import { estimateWindUpToCutoff, sampleWindTrajectory } from "./windEstimator";

export const IGNITION_ENGINE_INDEX = dataToEngineRow(IGNITION_CELL_DATA_ROW, GRID) * GRID + IGNITION_CELL_DATA_COL;

export function scenarioSeed(scenarioId: BlackoutScenarioId, tag = 1): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < scenarioId.length; i++) {
    h ^= scenarioId.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return hash32(h, tag, 0x9e3779b9);
}

export function buildLogisticPhysics(
  model: SpreadModelDoc,
  cfg: Pick<BlackoutCalibratedConfig, "burnDuration" | "speedScale">,
  opts?: {
    flipWindOrientation?: boolean;
    speedScaleOverride?: number;
    burnDurationOverride?: number;
    burnDist?: "fixed" | "uniform" | "geometric";
    neighbourCombine?: "noisy_or" | "max" | "damped";
    neighbourDamp?: number;
    moistureScale?: number;
  },
): PhysicsParams {
  return {
    ...DEFAULT_PHYSICS,
    spotting: false,
    riskPrior: { gamma: 0 },
    spreadModel: "logistic",
    logisticModel: {
      interceptRaw: model.intercept_raw,
      coefRaw: model.coef_raw as [number, number, number, number, number],
      speedScale: opts?.speedScaleOverride ?? cfg.speedScale,
      burnDuration: opts?.burnDurationOverride ?? cfg.burnDuration,
      burnDist: opts?.burnDist,
      neighbourCombine: opts?.neighbourCombine,
      neighbourDamp: opts?.neighbourDamp,
      moistureScale: opts?.moistureScale,
      flipWindOrientation: Boolean(opts?.flipWindOrientation),
    },
  };
}

/**
 * Enforce required probability invariants:
 *  - all values finite and in [0, 1]
 *  - non-burnable cells are strictly 0
 *  - pAffectedNow >= pBurningNow
 *  - pNewAffected6 >= pNewAffected3
 */
export function enforceForecastInvariants(world: World, fc: CutoffForecast): CutoffForecast {
  for (let i = 0; i < N; i++) {
    if (world.fuel[i] === 0 || world.flam[i] <= 0) {
      fc.pBurningNow[i] = 0;
      fc.pAffectedNow[i] = 0;
      fc.pNewAffected3[i] = 0;
      fc.pNewAffected6[i] = 0;
      continue;
    }
    const pb = Math.max(0, Math.min(1, Number.isFinite(fc.pBurningNow[i]) ? fc.pBurningNow[i] : 0));
    const pa = Math.max(pb, Math.min(1, Number.isFinite(fc.pAffectedNow[i]) ? fc.pAffectedNow[i] : 0));
    const pn3 = Math.max(0, Math.min(1 - 0, Number.isFinite(fc.pNewAffected3[i]) ? fc.pNewAffected3[i] : 0));
    const pn6 = Math.max(pn3, Math.min(1, Number.isFinite(fc.pNewAffected6[i]) ? fc.pNewAffected6[i] : 0));
    fc.pBurningNow[i] = pb;
    fc.pAffectedNow[i] = pa;
    fc.pNewAffected3[i] = pn3;
    fc.pNewAffected6[i] = pn6;
  }
  return fc;
}

export interface PhysicsForecastOptions {
  ensembleSize?: number;
  flipWindOrientation?: boolean;
  oracleWind?: Weather[]; // ONLY for diagnostic comparison; never pass oracle wind in predictions
  windUncertaintyScale?: number;
  speedScaleOverride?: number;
  burnDurationOverride?: number;
  seedSalt?: number;
}

/**
 * Physics-only ensemble forecast (bo-4 baseline).
 * Simulates from the known ignition C2015 up to cutoff + 6 using ONLY weather packets
 * with available_step <= cutoff (unless oracleWind is explicitly passed for diagnostics).
 */
export function forecastPhysicsOnly(
  world: World,
  spreadModel: SpreadModelDoc,
  weatherPackets: readonly WeatherPacket[],
  scenarioId: BlackoutScenarioId,
  cutoff: number,
  cfg: BlackoutCalibratedConfig,
  opts?: PhysicsForecastOptions,
): CutoffForecast {
  const t0 = performance.now();
  const M = opts?.ensembleSize ?? 40;
  const unc = opts?.windUncertaintyScale ?? cfg.windUncertaintyScale;
  const params = buildLogisticPhysics(spreadModel, cfg, {
    flipWindOrientation: opts?.flipWindOrientation,
    speedScaleOverride: opts?.speedScaleOverride,
    burnDurationOverride: opts?.burnDurationOverride,
  });

  const windEst = opts?.oracleWind
    ? null
    : estimateWindUpToCutoff(weatherPackets, cutoff, {
        defaultStepStdDirDeg: cfg.windStepStdDeg,
        defaultStepStdSpeed: cfg.windStepStdSpeed,
      });

  const cBurn = new Float32Array(N);
  const cAff = new Float32Array(N);
  const cNew3 = new Float32Array(N);
  const cNew6 = new Float32Array(N);
  const baseSeed = scenarioSeed(scenarioId, 1000 + (opts?.seedSalt ?? 0) * 97 + cutoff);

  for (let m = 0; m < M; m++) {
    const memberSeed = hash32(baseSeed, m, 0x27d4eb2f);
    const windSeed = hash32(baseSeed, m, 0x85ebca6b);
    const traj = opts?.oracleWind ?? sampleWindTrajectory(windEst!, 6, windSeed, unc);
    const sim = new Simulator(world, params, memberSeed, traj[0]);
    sim.record = false;
    sim.ignite(IGNITION_ENGINE_INDEX);

    for (let t = 0; t < cutoff; t++) {
      sim.setWeather(traj[t]);
      sim.step();
    }

    const affAtCutoff = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const s = sim.state[i];
      if (s === STATE.BURNING) {
        cBurn[i] += 1;
        cAff[i] += 1;
        affAtCutoff[i] = 1;
      } else if (s === STATE.BURNT || s === STATE.SUPPRESSED) {
        cAff[i] += 1;
        affAtCutoff[i] = 1;
      }
    }

    for (let h = 1; h <= 6; h++) {
      sim.setWeather(traj[cutoff + h - 1]);
      sim.step();
      if (h === 3) {
        for (let i = 0; i < N; i++) {
          if (!affAtCutoff[i] && (sim.state[i] === STATE.BURNING || sim.state[i] === STATE.BURNT)) {
            cNew3[i] += 1;
          }
        }
      } else if (h === 6) {
        for (let i = 0; i < N; i++) {
          if (!affAtCutoff[i] && (sim.state[i] === STATE.BURNING || sim.state[i] === STATE.BURNT)) {
            cNew6[i] += 1;
          }
        }
      }
    }
  }

  const inv = 1 / Math.max(1, M);
  const pBurningNow = new Float32Array(N);
  const pAffectedNow = new Float32Array(N);
  const pNewAffected3 = new Float32Array(N);
  const pNewAffected6 = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    pBurningNow[i] = cBurn[i] * inv;
    pAffectedNow[i] = cAff[i] * inv;
    pNewAffected3[i] = cNew3[i] * inv;
    pNewAffected6[i] = cNew6[i] * inv;
  }

  return enforceForecastInvariants(world, {
    scenarioId,
    cutoffStep: cutoff,
    pBurningNow,
    pAffectedNow,
    pNewAffected3,
    pNewAffected6,
    runtimeMs: Math.round(performance.now() - t0),
  });
}

/**
 * Persistence baseline (no physics):
 * Uses strictly the latest observed thermal packet per cell with available_step <= cutoff
 * and event_step <= cutoff. Cells never observed carry forward 0. Future newly-affected = 0.
 */
export function forecastPersistence(
  world: World,
  thermalPackets: readonly ThermalPacket[],
  scenarioId: BlackoutScenarioId,
  cutoff: number,
): CutoffForecast {
  const lastStep = new Int16Array(N).fill(-1);
  const lastVal = new Float32Array(N);
  const maxVal = new Float32Array(N);
  lastVal[IGNITION_ENGINE_INDEX] = 1;
  maxVal[IGNITION_ENGINE_INDEX] = 1;
  lastStep[IGNITION_ENGINE_INDEX] = 0;

  for (let i = 0; i < thermalPackets.length; i++) {
    const p = thermalPackets[i];
    if (p.available_step > cutoff || p.event_step > cutoff) continue;
    const idx = p.engine_row * GRID + p.engine_col;
    const v = Math.max(0, Math.min(1, p.thermal_norm));
    if (v > maxVal[idx]) maxVal[idx] = v;
    if (p.event_step >= lastStep[idx]) {
      lastStep[idx] = p.event_step;
      lastVal[idx] = v;
    }
  }

  return enforceForecastInvariants(world, {
    scenarioId,
    cutoffStep: cutoff,
    pBurningNow: lastVal,
    pAffectedNow: maxVal,
    pNewAffected3: new Float32Array(N),
    pNewAffected6: new Float32Array(N),
  });
}

/**
 * Thermal-only baseline (no physics):
 * Spatial Gaussian smoothing of recent valid thermal packets (available_step <= cutoff)
 * with exponential recency decay. Future newly-affected probabilities are approximated
 * purely by radial dilation of the smoothed hot mask (zero fire-spread physics).
 */
export function forecastThermalOnly(
  world: World,
  thermalPackets: readonly ThermalPacket[],
  scenarioId: BlackoutScenarioId,
  cutoff: number,
  halfLifeSteps = 8,
): CutoffForecast {
  const burnW = new Float32Array(N);
  const burnV = new Float32Array(N);
  const affV = new Float32Array(N);
  burnV[IGNITION_ENGINE_INDEX] = 0.01;
  burnW[IGNITION_ENGINE_INDEX] = 0.01;
  affV[IGNITION_ENGINE_INDEX] = 1;

  const decayK = Math.LN2 / Math.max(1, halfLifeSteps);
  for (let i = 0; i < thermalPackets.length; i++) {
    const p = thermalPackets[i];
    if (p.available_step > cutoff || p.event_step > cutoff) continue;
    const age = cutoff - p.event_step;
    const w = Math.exp(-decayK * age);
    const idx = p.engine_row * GRID + p.engine_col;
    burnW[idx] += w;
    burnV[idx] += w * Math.max(0, Math.min(1, p.thermal_norm));
    if (p.thermal_norm > affV[idx]) affV[idx] = p.thermal_norm;
  }

  // Smooth with a small Gaussian kernel (sigma = 2.0 cells, radius = 5)
  const r = 5;
  const sigma2 = 2 * 2.0 * 2.0;
  const pBurningNow = new Float32Array(N);
  const pAffectedNow = new Float32Array(N);
  const pNewAffected3 = new Float32Array(N);
  const pNewAffected6 = new Float32Array(N);

  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const idx = y * GRID + x;
      if (world.fuel[idx] === 0 || world.flam[idx] <= 0) continue;
      let bw = 0;
      let bv = 0;
      let aw = 0;
      let av = 0;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= GRID) continue;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= GRID) continue;
          const j = yy * GRID + xx;
          const d2 = dy * dy + dx * dx;
          if (d2 > r * r) continue;
          const k = Math.exp(-d2 / sigma2);
          if (burnW[j] > 0) {
            const kw = k * burnW[j];
            bw += kw;
            bv += k * burnV[j];
          }
          if (affV[j] > 0) {
            aw += k;
            av += k * affV[j];
          }
        }
      }
      const rawB = bw > 0 ? bv / bw : 0;
      // Scale sparse readings smoothly toward plausible probabilities
      const rawA = aw > 0 ? av / (aw + 2.5) : 0;
      pBurningNow[idx] = rawB * (bw / (bw + 0.6));
      pAffectedNow[idx] = Math.max(pBurningNow[idx], rawA);
    }
  }

  // Purely geometric ring approximation for newly-affected (no physics / wind)
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const idx = y * GRID + x;
      if (world.fuel[idx] === 0 || world.flam[idx] <= 0) continue;
      let m3 = 0;
      let m6 = 0;
      for (let dy = -3; dy <= 3; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= GRID) continue;
        for (let dx = -3; dx <= 3; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= GRID) continue;
          const d = Math.hypot(dy, dx);
          if (d > 3.2) continue;
          const v = pBurningNow[yy * GRID + xx];
          if (d <= 1.6 && v > m3) m3 = v;
          if (v > m6) m6 = v;
        }
      }
      pNewAffected3[idx] = (1 - pAffectedNow[idx]) * m3 * 0.6;
      pNewAffected6[idx] = (1 - pAffectedNow[idx]) * m6 * 0.7;
    }
  }

  return enforceForecastInvariants(world, {
    scenarioId,
    cutoffStep: cutoff,
    pBurningNow,
    pAffectedNow,
    pNewAffected3,
    pNewAffected6,
  });
}
