import { GRID, N, STATE } from "../config";
import { hash32, mulberry32 } from "../rng";
import { Simulator } from "../sim";
import type { Weather } from "../weather";
import type { World } from "../world";
import {
  buildLogisticPhysics,
  enforceForecastInvariants,
  IGNITION_ENGINE_INDEX,
  scenarioSeed,
} from "./forecaster";
import { type ObservationModelDoc, packetLogLR } from "./observationModel";
import type { SpreadModelDoc } from "./spreadLogistic";
import type {
  BlackoutCalibratedConfig,
  BlackoutScenarioId,
  CutoffForecast,
  ThermalPacket,
  WeatherPacket,
} from "./types";
import { estimateWindUpToCutoff, sampleWindTrajectory } from "./windEstimator";

export interface ParticleFilterOptions {
  numParticles?: number;
  windUncertainty?: boolean;
  windUncertaintyScale?: number;
  obsMode?: "learned" | "quality_hint";
  obsTempering?: number;
  speedScaleOverride?: number;
  burnDurationOverride?: number;
  seedSalt?: number;
}

function copySimState(src: Simulator, seed: number): Simulator {
  const out = new Simulator(src.world, src.params, seed, src.weather);
  out.state.set(src.state);
  out.timer.set(src.timer);
  out.ignitedAt.set(src.ignitedAt);
  out.burnList = src.burnList.slice();
  out.t = src.t;
  out.burning = src.burning;
  out.burned = src.burned;
  out.record = false;
  return out;
}

function systematicResample(weights: Float64Array, rng: () => number): Int32Array {
  const M = weights.length;
  const idx = new Int32Array(M);
  const u0 = rng() / M;
  let cdf = weights[0];
  let j = 0;
  for (let i = 0; i < M; i++) {
    const u = u0 + i / M;
    while (u > cdf && j < M - 1) {
      j++;
      cdf += weights[j];
    }
    idx[i] = j;
  }
  return idx;
}

function normalizeWeights(logW: Float64Array): { weights: Float64Array; ess: number } {
  const M = logW.length;
  let maxLw = -Infinity;
  for (let i = 0; i < M; i++) {
    if (logW[i] > maxLw) maxLw = logW[i];
  }
  const weights = new Float64Array(M);
  if (!Number.isFinite(maxLw)) {
    weights.fill(1 / M);
    return { weights, ess: M };
  }
  let sum = 0;
  for (let i = 0; i < M; i++) {
    const w = Math.exp(logW[i] - maxLw);
    weights[i] = w;
    sum += w;
  }
  if (!Number.isFinite(sum) || sum <= 0) {
    weights.fill(1 / M);
    return { weights, ess: 0 };
  }
  let sumSq = 0;
  for (let i = 0; i < M; i++) {
    weights[i] /= sum;
    sumSq += weights[i] * weights[i];
  }
  const ess = sumSq > 0 ? 1 / sumSq : 0;
  return { weights, ess };
}

/**
 * Bootstrap Particle Filter assimilating delayed noisy thermal packets under wind-shift uncertainty.
 * STRICT NO-LEAKAGE: filters both weather and thermal packets to available_step <= cutoff
 * and event_step <= cutoff BEFORE running step 0..cutoff.
 * Evaluates each packet against particle states AT packet.event_step (stale-info rule).
 */
export function forecastAssimilated(
  world: World,
  spreadModel: SpreadModelDoc,
  obsModel: ObservationModelDoc,
  weatherPackets: readonly WeatherPacket[],
  thermalPackets: readonly ThermalPacket[],
  scenarioId: BlackoutScenarioId,
  cutoff: number,
  cfg: BlackoutCalibratedConfig,
  opts?: ParticleFilterOptions,
): CutoffForecast {
  const t0 = performance.now();
  const M = opts?.numParticles ?? 300;
  const useWindUnc = opts?.windUncertainty ?? true;
  const uncScale = useWindUnc ? (opts?.windUncertaintyScale ?? cfg.windUncertaintyScale) : 0;
  const obsMode = opts?.obsMode ?? "learned";
  const tempering = opts?.obsTempering ?? cfg.obsTempering;

  // Strict no-leakage gate
  const availWeather = weatherPackets.filter((p) => p.available_step <= cutoff && p.event_step <= cutoff);
  const availThermal = thermalPackets.filter((p) => p.available_step <= cutoff && p.event_step <= cutoff);

  const byEventStep = new Map<number, ThermalPacket[]>();
  for (let i = 0; i < availThermal.length; i++) {
    const p = availThermal[i];
    if (p.event_step < 0 || p.event_step > cutoff) continue;
    let arr = byEventStep.get(p.event_step);
    if (!arr) {
      arr = [];
      byEventStep.set(p.event_step, arr);
    }
    arr.push(p);
  }

  const windEst = estimateWindUpToCutoff(availWeather, cutoff, {
    defaultStepStdDirDeg: cfg.windStepStdDeg,
    defaultStepStdSpeed: cfg.windStepStdSpeed,
  });

  const params = buildLogisticPhysics(spreadModel, cfg, {
    speedScaleOverride: opts?.speedScaleOverride,
    burnDurationOverride: opts?.burnDurationOverride,
  });

  const baseSeed = scenarioSeed(scenarioId, 5000 + (opts?.seedSalt ?? 0) * 131 + cutoff);
  const resampleRng = mulberry32(hash32(baseSeed, 0x99, 0x77));

  let particles: Simulator[] = new Array(M);
  let trajs: Weather[][] = new Array(M);
  const pointTraj = useWindUnc ? null : sampleWindTrajectory(windEst, 6, hash32(baseSeed, 0, 1), 0);

  for (let m = 0; m < M; m++) {
    const pSeed = hash32(baseSeed, m, 0x27d4eb2f);
    const wSeed = hash32(baseSeed, m, 0x85ebca6b);
    const traj = pointTraj ?? sampleWindTrajectory(windEst, 6, wSeed, uncScale);
    trajs[m] = traj;
    const sim = new Simulator(world, params, pSeed, traj[0]);
    sim.record = false;
    sim.ignite(IGNITION_ENGINE_INDEX);
    particles[m] = sim;
  }

  const logW = new Float64Array(M);
  let essSum = 0;
  let essSteps = 0;
  let essMin = M;
  let resampleCount = 0;
  let fallbackUsed = false;

  // Replay steps 0..cutoff strictly in event order
  for (let t = 0; t <= cutoff; t++) {
    if (t > 0) {
      for (let m = 0; m < M; m++) {
        particles[m].setWeather(trajs[m][t - 1]);
        particles[m].step();
      }
    }

    const pkts = byEventStep.get(t);
    if (pkts && pkts.length > 0 && tempering > 0) {
      for (let k = 0; k < pkts.length; k++) {
        const pkt = pkts[k];
        const idx = pkt.engine_row * GRID + pkt.engine_col;
        if (world.fuel[idx] === 0 || world.flam[idx] <= 0) continue;
        // Fast path: skip if packet yields zero LLR for all states
        const llrB = packetLogLR(obsModel, pkt, STATE.BURNING, tempering, obsMode);
        const llrX = packetLogLR(obsModel, pkt, STATE.BURNT, tempering, obsMode);
        if (llrB === 0 && llrX === 0) continue;
        for (let m = 0; m < M; m++) {
          const st = particles[m].state[idx];
          if (st === STATE.BURNING) logW[m] += llrB;
          else if (st === STATE.BURNT) logW[m] += llrX;
        }
      }

      const { weights, ess } = normalizeWeights(logW);
      essSum += ess;
      essSteps++;
      if (ess < essMin) essMin = ess;

      if (!Number.isFinite(ess) || ess < Math.max(4, 0.02 * M)) {
        // Guard against total particle collapse -> soft reset to uniform (physics-only fallback)
        logW.fill(0);
        fallbackUsed = true;
      } else if (ess < 0.5 * M && t < cutoff) {
        const ancestors = systematicResample(weights, resampleRng);
        const nextParticles: Simulator[] = new Array(M);
        const nextTrajs: Weather[][] = new Array(M);
        for (let m = 0; m < M; m++) {
          const srcIdx = ancestors[m];
          // Give resampled clones distinct future seeds to maintain diversity (jitter)
          const cloneSeed = hash32(baseSeed, t * 4096 + m, 0xc2b2ae35);
          nextParticles[m] = copySimState(particles[srcIdx], cloneSeed);
          // Re-sample post-cutoff wind for jittered trajectory diversity if wind uncertainty is on
          nextTrajs[m] = pointTraj ?? trajs[srcIdx];
        }
        particles = nextParticles;
        trajs = nextTrajs;
        logW.fill(0);
        resampleCount++;
      }
    }
  }

  const { weights: finalW } = normalizeWeights(logW);

  // Posterior at cutoff + 6-step forward forecast with weighted particles
  const pBurningNow = new Float32Array(N);
  const pAffectedNow = new Float32Array(N);
  const pNewAffected3 = new Float32Array(N);
  const pNewAffected6 = new Float32Array(N);

  for (let m = 0; m < M; m++) {
    const w = finalW[m];
    if (w <= 0) continue;
    const sim = particles[m];
    const affAtCutoff = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const s = sim.state[i];
      if (s === STATE.BURNING) {
        pBurningNow[i] += w;
        pAffectedNow[i] += w;
        affAtCutoff[i] = 1;
      } else if (s === STATE.BURNT || s === STATE.SUPPRESSED) {
        pAffectedNow[i] += w;
        affAtCutoff[i] = 1;
      }
    }
    const traj = trajs[m];
    for (let h = 1; h <= 6; h++) {
      sim.setWeather(traj[cutoff + h - 1]);
      sim.step();
      if (h === 3) {
        for (let i = 0; i < N; i++) {
          if (!affAtCutoff[i] && (sim.state[i] === STATE.BURNING || sim.state[i] === STATE.BURNT)) {
            pNewAffected3[i] += w;
          }
        }
      } else if (h === 6) {
        for (let i = 0; i < N; i++) {
          if (!affAtCutoff[i] && (sim.state[i] === STATE.BURNING || sim.state[i] === STATE.BURNT)) {
            pNewAffected6[i] += w;
          }
        }
      }
    }
  }

  return enforceForecastInvariants(world, {
    scenarioId,
    cutoffStep: cutoff,
    pBurningNow,
    pAffectedNow,
    pNewAffected3,
    pNewAffected6,
    essMean: essSteps > 0 ? Number((essSum / essSteps).toFixed(1)) : M,
    essMin: Number(essMin.toFixed(1)),
    resampleCount,
    fallbackUsed,
    runtimeMs: Math.round(performance.now() - t0),
  });
}
