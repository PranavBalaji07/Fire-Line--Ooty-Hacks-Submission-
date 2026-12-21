import { mulberry32 } from "../rng";
import type { Weather } from "../weather";
import type { WeatherPacket } from "./types";

export interface StepWindEstimate {
  t: number;
  speedMs: number;
  fromDeg: number;
  towardDeg: number;
  tempC: number;
  rhPct: number;
  nSpeed: number;
  nDir: number;
  dirDispersionDeg: number;
  observed: boolean;
}

export interface WindSeriesEstimate {
  cutoff: number;
  steps: StepWindEstimate[]; // length cutoff + 1 (t = 0 .. cutoff)
  driftSpeedPerStep: number;
  driftDirPerStep: number;
  stepStdSpeed: number;
  stepStdDirDeg: number;
}

function median(vals: number[]): number {
  const s = vals.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

function circMeanDeg(degs: number[]): { mean: number; dispDeg: number } {
  let sx = 0;
  let cy = 0;
  for (const d of degs) {
    const r = (d * Math.PI) / 180;
    sx += Math.sin(r);
    cy += Math.cos(r);
  }
  const n = degs.length;
  const mean = ((Math.atan2(sx, cy) * 180) / Math.PI + 360) % 360;
  const R = Math.min(1, Math.hypot(sx, cy) / Math.max(1, n));
  const dispDeg = R >= 0.9999 ? 0 : Math.min(120, Math.sqrt(-2 * Math.log(Math.max(1e-6, R))) * (180 / Math.PI));
  return { mean, dispDeg };
}

function circDiffDeg(a: number, b: number): number {
  return ((a - b + 540) % 360) - 180;
}

function interpAngleDeg(a: number, b: number, f: number): number {
  return (a + circDiffDeg(b, a) * f + 360) % 360;
}

function gaussian(rng: () => number): number {
  const u1 = Math.max(1e-9, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Robust per-step wind estimator using STRICTLY packets with available_step <= cutoff.
 * Never reads packets with available_step > cutoff.
 * Corrupted directions/speeds were already masked to null during bo-2 cleaning.
 */
export function estimateWindUpToCutoff(
  allPackets: readonly WeatherPacket[],
  cutoff: number,
  opts?: {
    fallbackSpeed?: number;
    fallbackFromDeg?: number;
    fallbackTemp?: number;
    fallbackRh?: number;
    defaultStepStdDirDeg?: number;
    defaultStepStdSpeed?: number;
  },
): WindSeriesEstimate {
  const avail = allPackets.filter((p) => p.available_step <= cutoff && p.event_step <= cutoff);
  const byStep = new Map<number, WeatherPacket[]>();
  for (const p of avail) {
    let arr = byStep.get(p.event_step);
    if (!arr) {
      arr = [];
      byStep.set(p.event_step, arr);
    }
    arr.push(p);
  }

  const rawSteps: Array<StepWindEstimate | null> = new Array(cutoff + 1).fill(null);
  let lastSpd = opts?.fallbackSpeed ?? 6.8;
  let lastFrom = opts?.fallbackFromDeg ?? 75.0;
  let lastTmp = opts?.fallbackTemp ?? 25.0;
  let lastRh = opts?.fallbackRh ?? 45.0;

  for (let t = 0; t <= cutoff; t++) {
    const grp = byStep.get(t);
    if (!grp || grp.length === 0) continue;
    const spds = grp.map((p) => p.wind_speed_ms).filter((v): v is number => v !== null && Number.isFinite(v));
    const dirs = grp.map((p) => p.wind_from_deg).filter((v): v is number => v !== null && Number.isFinite(v));
    const tmps = grp.map((p) => p.temp_c).filter((v): v is number => v !== null && Number.isFinite(v));
    const rhs = grp.map((p) => p.humidity_pct).filter((v): v is number => v !== null && Number.isFinite(v));
    if (!spds.length && !dirs.length) continue;

    const spd = spds.length ? median(spds) : lastSpd;
    const cm = dirs.length ? circMeanDeg(dirs) : { mean: lastFrom, dispDeg: 25 };
    const tmp = tmps.length ? median(tmps) : lastTmp;
    const rh = rhs.length ? Math.max(0, Math.min(100, median(rhs))) : lastRh;
    lastSpd = spd;
    lastFrom = cm.mean;
    lastTmp = tmp;
    lastRh = rh;

    rawSteps[t] = {
      t,
      speedMs: spd,
      fromDeg: cm.mean,
      towardDeg: (cm.mean + 180) % 360,
      tempC: tmp,
      rhPct: rh,
      nSpeed: spds.length,
      nDir: dirs.length,
      dirDispersionDeg: cm.dispDeg,
      observed: true,
    };
  }

  // Fill unobserved steps (e.g. latency blackout near cutoff) via circular interpolation / carry-forward
  const steps: StepWindEstimate[] = new Array(cutoff + 1);
  const obsIdx = rawSteps.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);

  for (let t = 0; t <= cutoff; t++) {
    const cur = rawSteps[t];
    if (cur) {
      steps[t] = cur;
      continue;
    }
    if (!obsIdx.length) {
      steps[t] = {
        t,
        speedMs: lastSpd,
        fromDeg: lastFrom,
        towardDeg: (lastFrom + 180) % 360,
        tempC: lastTmp,
        rhPct: lastRh,
        nSpeed: 0,
        nDir: 0,
        dirDispersionDeg: 30,
        observed: false,
      };
      continue;
    }
    let prev = -1;
    let next = -1;
    for (const oi of obsIdx) {
      if (oi < t) prev = oi;
      else if (oi > t && next < 0) { next = oi; break; }
    }
    const sPrev = prev >= 0 ? rawSteps[prev]! : rawSteps[next]!;
    const sNext = next >= 0 ? rawSteps[next]! : sPrev;
    const f = prev >= 0 && next >= 0 && next > prev ? (t - prev) / (next - prev) : 0;
    const fromDeg = interpAngleDeg(sPrev.fromDeg, sNext.fromDeg, f);
    steps[t] = {
      t,
      speedMs: sPrev.speedMs + (sNext.speedMs - sPrev.speedMs) * f,
      fromDeg,
      towardDeg: (fromDeg + 180) % 360,
      tempC: sPrev.tempC + (sNext.tempC - sPrev.tempC) * f,
      rhPct: sPrev.rhPct + (sNext.rhPct - sPrev.rhPct) * f,
      nSpeed: 0,
      nDir: 0,
      dirDispersionDeg: Math.max(sPrev.dirDispersionDeg, sNext.dirDispersionDeg, 20),
      observed: false,
    };
  }

  // Short-term trend from the last 6 observed steps with >= 2 valid direction/speed packets
  const wellObs = steps.filter((s) => s.observed && s.nDir >= 2 && s.nSpeed >= 2).slice(-6);
  let driftDir = 0;
  let driftSpd = 0;
  if (wellObs.length >= 2) {
    const a = wellObs[0];
    const b = wellObs[wellObs.length - 1];
    const span = Math.max(1, b.t - a.t);
    // Damped drift prevents explosive extrapolation during temporary veers
    driftDir = Math.max(-10, Math.min(10, circDiffDeg(b.fromDeg, a.fromDeg) / span)) * 0.4;
    driftSpd = Math.max(-0.6, Math.min(0.6, (b.speedMs - a.speedMs) / span)) * 0.4;
  }

  // Empirical step-to-step variance from observed series (fallback to CAL01-estimated defaults)
  const dDirs: number[] = [];
  const dSpds: number[] = [];
  for (let i = 1; i < wellObs.length; i++) {
    const dt = Math.max(1, wellObs[i].t - wellObs[i - 1].t);
    dDirs.push(Math.abs(circDiffDeg(wellObs[i].fromDeg, wellObs[i - 1].fromDeg)) / Math.sqrt(dt));
    dSpds.push(Math.abs(wellObs[i].speedMs - wellObs[i - 1].speedMs) / Math.sqrt(dt));
  }
  const empDirStd = dDirs.length >= 2 ? median(dDirs) * 1.4826 : 0;
  const empSpdStd = dSpds.length >= 2 ? median(dSpds) * 1.4826 : 0;

  return {
    cutoff,
    steps,
    driftSpeedPerStep: driftSpd,
    driftDirPerStep: driftDir,
    stepStdSpeed: Math.max(opts?.defaultStepStdSpeed ?? 0.7, Math.min(2.5, empSpdStd || 0.7)),
    stepStdDirDeg: Math.max(opts?.defaultStepStdDirDeg ?? 14.0, Math.min(55.0, empDirStd || 14.0)),
  };
}

/** Draw one stochastic wind trajectory of length (cutoff + horizon + 1) using random walk + damped drift. */
export function sampleWindTrajectory(
  est: WindSeriesEstimate,
  horizon: number,
  seed: number,
  uncertaintyScale = 1.0,
): Weather[] {
  const rng = mulberry32(seed);
  const out: Weather[] = new Array(est.cutoff + horizon + 1);
  for (let t = 0; t <= est.cutoff; t++) {
    const s = est.steps[t];
    const jitterDir = uncertaintyScale > 0 && !s.observed ? gaussian(rng) * Math.min(25, s.dirDispersionDeg * 0.5) * uncertaintyScale : 0;
    const toward = (s.towardDeg + jitterDir + 360) % 360;
    out[t] = {
      speed: s.speedMs,
      dir: toward,
      temp: s.tempC,
      rh: s.rhPct,
      moisture: Math.max(0.05, Math.min(0.6, s.rhPct / 150)),
    };
  }
  let curFrom = est.steps[est.cutoff].fromDeg;
  let curSpd = est.steps[est.cutoff].speedMs;
  const tmp = est.steps[est.cutoff].tempC;
  const rh = est.steps[est.cutoff].rhPct;

  for (let h = 1; h <= horizon; h++) {
    const dDir = est.driftDirPerStep + (uncertaintyScale > 0 ? gaussian(rng) * est.stepStdDirDeg * uncertaintyScale : 0);
    const dSpd = est.driftSpeedPerStep + (uncertaintyScale > 0 ? gaussian(rng) * est.stepStdSpeed * uncertaintyScale : 0);
    curFrom = (curFrom + dDir + 360) % 360;
    curSpd = Math.max(0.5, Math.min(20, curSpd + dSpd));
    out[est.cutoff + h] = {
      speed: curSpd,
      dir: (curFrom + 180) % 360,
      temp: tmp,
      rh,
      moisture: Math.max(0.05, Math.min(0.6, rh / 150)),
    };
  }
  return out;
}

/** Estimate step-to-step wind random-walk std from a cleaned CAL01 weather packet stream. */
export function estimateCal01WindVol(cal01Packets: readonly WeatherPacket[]): { stepStdDirDeg: number; stepStdSpeed: number } {
  const est = estimateWindUpToCutoff(cal01Packets, 72);
  const obs = est.steps.filter((s) => s.observed);
  const dDirs: number[] = [];
  const dSpds: number[] = [];
  for (let i = 1; i < obs.length; i++) {
    const dt = Math.max(1, obs[i].t - obs[i - 1].t);
    dDirs.push(circDiffDeg(obs[i].fromDeg, obs[i - 1].fromDeg) / Math.sqrt(dt));
    dSpds.push((obs[i].speedMs - obs[i - 1].speedMs) / Math.sqrt(dt));
  }
  const sd = (arr: number[], fallback: number) => {
    if (arr.length < 2) return fallback;
    const mu = arr.reduce((a, b) => a + b, 0) / arr.length;
    const v = arr.reduce((a, b) => a + (b - mu) * (b - mu), 0) / (arr.length - 1);
    return Math.sqrt(v);
  };
  return {
    stepStdDirDeg: Number(sd(dDirs, 16).toFixed(3)),
    stepStdSpeed: Number(sd(dSpds, 0.8).toFixed(3)),
  };
}
