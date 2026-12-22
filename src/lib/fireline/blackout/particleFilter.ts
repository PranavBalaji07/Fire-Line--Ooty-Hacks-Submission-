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
import { type SmoothObsModelDoc, smoothPacketLLRs } from "./smoothObsModel";
import type { SpreadModelDoc } from "./spreadLogistic";
import type {
  BlackoutCalibratedConfig,
  BlackoutScenarioId,
  CutoffForecast,
  ThermalPacket,
  WeatherPacket,
} from "./types";
import { estimateWindUpToCutoff, sampleWindTrajectory, type WindEstimatorOptions } from "./windEstimator";

export interface ParticleFilterOptions {
  numParticles?: number;
  assimMode?: "global" | "local";
  windUncertainty?: boolean;
  windUncertaintyScale?: number;
  obsMode?: "learned" | "quality_hint";
  obsTempering?: number;
  smoothObsModel?: SmoothObsModelDoc;
  localTempering?: number;
  localLlrClamp?: number;
  priorInflation?: number; // neighbor-adjacent inflation for local Bayes update
  isolatedInflation?: number; // isolated-cell inflation (suppresses distant 5% spikes)
  coherentSelect?: boolean; // prefer particles with most/fewest burning neighbours when nudging
  noReignite?: boolean; // prevent BURNT -> BURNING flips during local nudging
  localWindowSteps?: number; // if set, apply local nudging only for event_step >= cutoff - W
  hybridGlobalTemp?: number; // optional global PF log-weight tempering combined with local nudging
  localSourceWeights?: Record<string, number>; // optional per-source tempering multiplier
  windBiasWalk?: boolean; // Phase C4: per-particle slowly drifting speed/dir bias
  windEstimatorOpts?: Pick<WindEstimatorOptions, "stationBiasCorrect" | "separateObsNoise" | "regimeSwitching">;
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

function largestRemainderCounts(q0: number, q1: number, q2: number, M: number): [number, number, number] {
  const qs = [q0, q1, q2];
  const raw = [q0 * M, q1 * M, q2 * M];
  const fl = [Math.floor(raw[0]), Math.floor(raw[1]), Math.floor(raw[2])];
  let rem = M - (fl[0] + fl[1] + fl[2]);
  const fracs = [0, 1, 2].map((i) => ({ i, f: raw[i] - fl[i] })).sort((a, b) => b.f - a.f);
  for (let k = 0; k < rem; k++) {
    fl[fracs[k % 3].i]++;
  }
  // Defensive clamp if numerical drift occurred
  while (fl[0] + fl[1] + fl[2] > M) {
    const mx = qs[0] >= qs[1] && qs[0] >= qs[2] ? 0 : qs[1] >= qs[2] ? 1 : 2;
    if (fl[mx] > 0) fl[mx]--;
    else break;
  }
  return [fl[0], fl[1], fl[2]];
}

function partialShuffle(arr: number[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

/**
 * Bootstrap Particle Filter OR Local Cell-Wise Marginal-Matching Assimilation.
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
  const assimMode = opts?.assimMode ?? "global";
  const useWindUnc = opts?.windUncertainty ?? true;
  const uncScale = useWindUnc ? (opts?.windUncertaintyScale ?? cfg.windUncertaintyScale) : 0;
  const obsMode = opts?.obsMode ?? "learned";
  const tempering = opts?.obsTempering ?? cfg.obsTempering;
  const smoothModel = opts?.smoothObsModel;
  const localTemp = opts?.localTempering ?? 1.0;
  const localClamp = opts?.localLlrClamp ?? 5.0;
  const nbrInflation = opts?.priorInflation ?? 0.02;
  const isoInflation = opts?.isolatedInflation ?? 0.0005;
  const coherentSelect = Boolean(opts?.coherentSelect);
  const noReignite = Boolean(opts?.noReignite);
  const localWindow = opts?.localWindowSteps;
  const hybridGlobalTemp = opts?.hybridGlobalTemp ?? 0;
  const srcWeights = opts?.localSourceWeights;
  const windBiasWalk = Boolean(opts?.windBiasWalk);
  const burnDur = Math.max(1, Math.round(opts?.burnDurationOverride ?? cfg.burnDuration));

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
    ...opts?.windEstimatorOpts,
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
  const speedBias = windBiasWalk ? new Float32Array(M) : null;
  const dirBias = windBiasWalk ? new Float32Array(M) : null;
  const biasRng = windBiasWalk ? mulberry32(hash32(baseSeed, 0xbb, 0xcc)) : null;
  const nudgeRng = assimMode === "local" ? mulberry32(hash32(baseSeed, 0x42, 0x19)) : null;
  const gauss = (r: () => number) => {
    const u1 = Math.max(1e-7, r());
    const u2 = r();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
  let essSum = 0;
  let essSteps = 0;
  let essMin = M;
  let resampleCount = 0;
  let fallbackUsed = false;

  // Replay steps 0..cutoff strictly in event order
  for (let t = 0; t <= cutoff; t++) {
    if (t > 0) {
      for (let m = 0; m < M; m++) {
        let wStep = trajs[m][t - 1];
        if (speedBias && dirBias && biasRng) {
          // Slowly drifting per-particle wind bias state (Phase C4)
          speedBias[m] = Math.max(-2.5, Math.min(2.5, 0.96 * speedBias[m] + 0.25 * gauss(biasRng)));
          dirBias[m] = Math.max(-35, Math.min(35, 0.96 * dirBias[m] + 4.0 * gauss(biasRng)));
          wStep = {
            ...wStep,
            speed: Math.max(0, wStep.speed + speedBias[m]),
            dir: (wStep.dir + dirBias[m] + 360) % 360,
          };
        }
        particles[m].setWeather(wStep);
        particles[m].step();
      }
    }

    const pkts = byEventStep.get(t);
    if (!pkts || pkts.length === 0) continue;

    if (assimMode === "local" && nudgeRng && localTemp > 0) {
      const inLocalWindow = localWindow === undefined || t >= cutoff - localWindow;
      // Optional hybrid global log-weighting step (before local nudging)
      if (hybridGlobalTemp > 0) {
        for (let k = 0; k < pkts.length; k++) {
          const pkt = pkts[k];
          const idx = pkt.engine_row * GRID + pkt.engine_col;
          if (world.fuel[idx] === 0 || world.flam[idx] <= 0) continue;
          let dB = 0;
          let dX = 0;
          if (smoothModel) {
            const r = smoothPacketLLRs(smoothModel, pkt, hybridGlobalTemp);
            dB = r.llrB;
            dX = r.llrX;
          } else {
            dB = packetLogLR(obsModel, pkt, STATE.BURNING, hybridGlobalTemp, obsMode);
            dX = packetLogLR(obsModel, pkt, STATE.BURNT, hybridGlobalTemp, obsMode);
          }
          if (dB === 0 && dX === 0) continue;
          for (let m = 0; m < M; m++) {
            const st = particles[m].state[idx];
            if (st === STATE.BURNING) logW[m] += dB;
            else if (st === STATE.BURNT) logW[m] += dX;
          }
        }
        const { weights, ess } = normalizeWeights(logW);
        essSum += ess;
        essSteps++;
        if (ess < essMin) essMin = ess;
        if (!Number.isFinite(ess) || ess < Math.max(4, 0.02 * M)) {
          logW.fill(0);
          fallbackUsed = true;
        } else if (ess < 0.5 * M && t < cutoff) {
          const ancestors = systematicResample(weights, resampleRng);
          const nextParticles: Simulator[] = new Array(M);
          const nextTrajs: Weather[][] = new Array(M);
          for (let m = 0; m < M; m++) {
            const srcIdx = ancestors[m];
            const cloneSeed = hash32(baseSeed, t * 4096 + m, 0xc2b2ae35);
            nextParticles[m] = copySimState(particles[srcIdx], cloneSeed);
            nextTrajs[m] = pointTraj ?? trajs[srcIdx];
          }
          particles = nextParticles;
          trajs = nextTrajs;
          logW.fill(0);
          resampleCount++;
        }
      }
      if (!inLocalWindow) continue;
      // Group valid burnable packets at step t by cell index
      const byCell = new Map<number, { llrB: number; llrX: number }>();
      for (let k = 0; k < pkts.length; k++) {
        const pkt = pkts[k];
        const idx = pkt.engine_row * GRID + pkt.engine_col;
        if (world.fuel[idx] === 0 || world.flam[idx] <= 0) continue;
        if (t === 0 && idx === IGNITION_ENGINE_INDEX) continue;
        const sw = srcWeights ? (srcWeights[pkt.source_id] ?? 1.0) : 1.0;
        const mult = localTemp * sw;
        if (mult <= 0) continue;
        let dB = 0;
        let dX = 0;
        if (smoothModel) {
          const r = smoothPacketLLRs(smoothModel, pkt, mult);
          dB = r.llrB;
          dX = r.llrX;
        } else {
          dB = packetLogLR(obsModel, pkt, STATE.BURNING, mult, obsMode);
          dX = packetLogLR(obsModel, pkt, STATE.BURNT, mult, obsMode);
        }
        if (dB === 0 && dX === 0) continue;
        const cur = byCell.get(idx);
        if (cur) {
          cur.llrB += dB;
          cur.llrX += dX;
        } else {
          byCell.set(idx, { llrB: dB, llrX: dX });
        }
      }

      const dirty = new Uint8Array(M);
      const stride = Math.max(1, Math.floor(M / 64));
      const countNbrBurn = (mIdx: number, cy: number, cx: number): number => {
        const stArr = particles[mIdx].state;
        let c = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= GRID) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dy === 0 && dx === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= GRID) continue;
            const s = stArr[ny * GRID + nx];
            if (s === STATE.BURNING) c += 2;
            else if (s !== STATE.UNBURNED) c += 1;
          }
        }
        return c;
      };

      for (const [idx, llr] of byCell.entries()) {
        const llrB = Math.max(-localClamp, Math.min(localClamp, llr.llrB));
        const llrX = Math.max(-localClamp, Math.min(localClamp, llr.llrX));

        const idxU: number[] = [];
        const idxB: number[] = [];
        const idxX: number[] = [];
        for (let m = 0; m < M; m++) {
          const st = particles[m].state[idx];
          if (st === STATE.BURNING) idxB.push(m);
          else if (st === STATE.BURNT || st === STATE.SUPPRESSED) idxX.push(m);
          else idxU.push(m);
        }

        // Fast skip if rho==0 and cell is unanimous across all particles
        if (nbrInflation === 0 && isoInflation === 0) {
          const nonZero = (idxU.length > 0 ? 1 : 0) + (idxB.length > 0 ? 1 : 0) + (idxX.length > 0 ? 1 : 0);
          if (nonZero <= 1) continue;
        }

        // Check whether any 8-neighbour is affected across a fast sample of particles
        const cy = (idx / GRID) | 0;
        const cx = idx - cy * GRID;
        let rho = 0;
        let nbrFrac = 0;
        if (nbrInflation > 0 || isoInflation > 0) {
          let nbrHits = 0;
          let nbrSamples = 0;
          for (let m = 0; m < M; m += stride) {
            nbrSamples++;
            const stArr = particles[m].state;
            let found = false;
            for (let dy = -1; dy <= 1 && !found; dy++) {
              const ny = cy + dy;
              if (ny < 0 || ny >= GRID) continue;
              for (let dx = -1; dx <= 1; dx++) {
                if (dy === 0 && dx === 0) continue;
                const nx = cx + dx;
                if (nx < 0 || nx >= GRID) continue;
                if (stArr[ny * GRID + nx] !== STATE.UNBURNED) {
                  found = true;
                  break;
                }
              }
            }
            if (found) nbrHits++;
          }
          nbrFrac = nbrSamples > 0 ? nbrHits / nbrSamples : 0;
          rho = nbrFrac > 0 ? nbrInflation * (0.25 + 0.75 * nbrFrac) : isoInflation;
        }

        const p0U = idxU.length / M;
        const p0B = idxB.length / M;
        const p0X = idxX.length / M;
        const pU = rho > 0 ? Math.max(0, (1 - rho) * p0U + rho * (nbrFrac > 0 ? 0.5 : 0.96)) : p0U;
        const pB = rho > 0 ? Math.max(0, (1 - rho) * p0B + rho * (nbrFrac > 0 ? 0.3 : 0.02)) : p0B;
        const pX = rho > 0 ? Math.max(0, (1 - rho) * p0X + rho * (nbrFrac > 0 ? 0.2 : 0.02)) : p0X;

        const aU = pU > 0 ? Math.log(pU) : -1e9;
        const aB = pB > 0 ? Math.log(pB) + llrB : -1e9;
        const aX = pX > 0 ? Math.log(pX) + llrX : -1e9;
        const am = Math.max(aU, aB, aX);
        if (am < -1e8) continue;
        const eU = pU > 0 ? Math.exp(aU - am) : 0;
        const eB = pB > 0 ? Math.exp(aB - am) : 0;
        const eX = pX > 0 ? Math.exp(aX - am) : 0;
        const sumE = eU + eB + eX;
        const [tU, tB, tX] = largestRemainderCounts(eU / sumE, eB / sumE, eX / sumE, M);

        const dU = tU - idxU.length;
        const dB = tB - idxB.length;
        const dX = tX - idxX.length;
        if (dU === 0 && dB === 0 && dX === 0) continue;

        if (coherentSelect) {
          // Spatially coherent flipping: pick particles whose neighbours best support the new state
          const rankDesc = (arr: number[]) =>
            arr
              .map((m) => ({ m, s: countNbrBurn(m, cy, cx) + 0.01 * nudgeRng() }))
              .sort((a, b) => b.s - a.s)
              .map((x) => x.m);
          const rankAsc = (arr: number[]) =>
            arr
              .map((m) => ({ m, s: countNbrBurn(m, cy, cx) + 0.01 * nudgeRng() }))
              .sort((a, b) => a.s - b.s)
              .map((x) => x.m);

          let takeU = dU < 0 ? rankDesc(idxU).slice(0, -dU) : [];
          let takeB = dB < 0 ? rankAsc(idxB).slice(0, -dB) : [];
          let takeX = dX < 0 ? rankAsc(idxX).slice(0, -dX) : [];
          let needU = Math.max(0, dU);
          let needB = Math.max(0, dB);
          let needX = Math.max(0, dX);

          // Move burning/burnt -> unburned from lowest-neighbour-support particles
          const srcToU = [...takeB, ...takeX];
          let cToU = 0;
          while (needU > 0 && cToU < srcToU.length) {
            const pmIdx = srcToU[cToU++];
            const pm = particles[pmIdx];
            pm.state[idx] = STATE.UNBURNED;
            pm.timer[idx] = 0;
            dirty[pmIdx] = 1;
            needU--;
          }
          // Remaining takeB go to X; remaining takeU go to B (preferring highest neighbour support) then X
          const remB = srcToU.slice(cToU).filter((m) => particles[m].state[idx] === STATE.BURNING);
          const remX = srcToU.slice(cToU).filter((m) => particles[m].state[idx] !== STATE.BURNING);
          for (const pmIdx of takeU) {
            if (needB > 0) {
              const pm = particles[pmIdx];
              pm.state[idx] = STATE.BURNING;
              pm.timer[idx] = 1 + Math.floor(nudgeRng() * burnDur);
              dirty[pmIdx] = 1;
              needB--;
            } else if (needX > 0) {
              const pm = particles[pmIdx];
              pm.state[idx] = STATE.BURNT;
              pm.timer[idx] = 0;
              dirty[pmIdx] = 1;
              needX--;
            }
          }
          for (const pmIdx of remB) {
            if (needX > 0) {
              const pm = particles[pmIdx];
              pm.state[idx] = STATE.BURNT;
              pm.timer[idx] = 0;
              dirty[pmIdx] = 1;
              needX--;
            }
          }
          if (!noReignite) {
            for (const pmIdx of remX) {
              if (needB > 0) {
                const pm = particles[pmIdx];
                pm.state[idx] = STATE.BURNING;
                pm.timer[idx] = 1 + Math.floor(nudgeRng() * burnDur);
                dirty[pmIdx] = 1;
                needB--;
              }
            }
          }
          takeU = []; takeB = []; takeX = [];
        } else {
          const pool: number[] = [];
          if (dU < 0) {
            partialShuffle(idxU, nudgeRng);
            for (let k = 0; k < -dU; k++) pool.push(idxU[k]);
          }
          if (dB < 0) {
            partialShuffle(idxB, nudgeRng);
            for (let k = 0; k < -dB; k++) pool.push(idxB[k]);
          }
          if (dX < 0) {
            partialShuffle(idxX, nudgeRng);
            for (let k = 0; k < -dX; k++) pool.push(idxX[k]);
          }
          let cursor = 0;
          if (dU > 0) {
            for (let k = 0; k < dU && cursor < pool.length; k++) {
              const pm = particles[pool[cursor]];
              pm.state[idx] = STATE.UNBURNED;
              pm.timer[idx] = 0;
              dirty[pool[cursor]] = 1;
              cursor++;
            }
          }
          if (dB > 0) {
            for (let k = 0; k < dB && cursor < pool.length; k++) {
              if (noReignite && particles[pool[cursor]].state[idx] === STATE.BURNT) {
                cursor++;
                continue;
              }
              const pm = particles[pool[cursor]];
              pm.state[idx] = STATE.BURNING;
              pm.timer[idx] = 1 + Math.floor(nudgeRng() * burnDur);
              dirty[pool[cursor]] = 1;
              cursor++;
            }
          }
          if (dX > 0) {
            for (let k = 0; k < dX && cursor < pool.length; k++) {
              const pm = particles[pool[cursor]];
              pm.state[idx] = STATE.BURNT;
              pm.timer[idx] = 0;
              dirty[pool[cursor]] = 1;
              cursor++;
            }
          }
        }
      }

      for (let m = 0; m < M; m++) {
        if (dirty[m]) particles[m].syncFromState();
      }
      if (hybridGlobalTemp <= 0) {
        essSum += M;
        essSteps++;
      }
    } else if (assimMode === "global" && tempering > 0) {
      for (let k = 0; k < pkts.length; k++) {
        const pkt = pkts[k];
        const idx = pkt.engine_row * GRID + pkt.engine_col;
        if (world.fuel[idx] === 0 || world.flam[idx] <= 0) continue;
        // Fast path: skip if packet yields zero LLR for all states
        const llrB = smoothModel
          ? smoothPacketLLRs(smoothModel, pkt, tempering).llrB
          : packetLogLR(obsModel, pkt, STATE.BURNING, tempering, obsMode);
        const llrX = smoothModel
          ? smoothPacketLLRs(smoothModel, pkt, tempering).llrX
          : packetLogLR(obsModel, pkt, STATE.BURNT, tempering, obsMode);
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
