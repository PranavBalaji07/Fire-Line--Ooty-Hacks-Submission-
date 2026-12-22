import { bearingVec, CELL_M, DIR_BEARING, DIRS, DIST, GRID, N, PhysicsParams, STATE, angDiff } from "./config";
import { hashU } from "./rng";
import type { Weather } from "./weather";
import type { World } from "./world";

export interface SimAction {
  kind: "suppress" | "break";
  cells: number[];
}

/** Neighbour index table: NB[i*8+k] = neighbour cell or -1 outside the grid. */
const NB = new Int32Array(N * 8).fill(-1);
for (let y = 0; y < GRID; y++)
  for (let x = 0; x < GRID; x++)
    for (let k = 0; k < 8; k++) {
      const ny = y + DIRS[k][0], nx = x + DIRS[k][1];
      if (ny >= 0 && nx >= 0 && ny < GRID && nx < GRID) NB[(y * GRID + x) * 8 + k] = ny * GRID + nx;
    }

interface Precomp {
  spread: Float32Array;
  dur: Uint8Array;
  isLogistic: boolean;
  bWind: number;
  speedScale: number;
  flipWind: boolean;
  neighbourCombine: "noisy_or" | "max" | "damped";
  neighbourDamp: number;
  burnDist: "fixed" | "uniform" | "geometric";
  burnMean: number;
  moistureScale: number;
}
const memo = new WeakMap<World, Map<string, Precomp>>();

function sigmoid(x: number): number {
  if (x >= 35) return 1;
  if (x <= -35) return 0;
  return 1 / (1 + Math.exp(-x));
}

function precompute(world: World, p: PhysicsParams): Precomp {
  let m = memo.get(world);
  if (!m) { m = new Map(); memo.set(world, m); }
  const isLog = p.spreadModel === "logistic" && Boolean(p.logisticModel);
  const lm = p.logisticModel;
  const gamma = p.riskPrior?.gamma ?? 0;
  const key = isLog
    ? JSON.stringify([
        "log",
        lm!.interceptRaw,
        lm!.coefRaw,
        lm!.speedScale ?? 0,
        lm!.burnDuration ?? 0,
        lm!.burnDist ?? "fixed",
        lm!.neighbourCombine ?? "noisy_or",
        lm!.neighbourDamp ?? 1,
        lm!.moistureScale ?? 0,
        Boolean(lm!.flipWindOrientation),
        p.burnMin,
        p.burnPerLoad,
      ])
    : JSON.stringify([p.pBase, p.kSlope, p.tanClamp, p.burnMin, p.burnPerLoad, gamma]);
  const hit = m.get(key);
  if (hit) return hit;

  if (isLog && lm) {
    const spread = new Float32Array(N * 8).fill(-100);
    const dur = new Uint8Array(N);
    const [bFuel, bMoist, bSlope, bWind, bDist] = lm.coefRaw;
    const distM = DIST.map((d) => d * CELL_M);
    const RAD_TO_DEG = 180 / Math.PI;
    const fixedDur = lm.burnDuration && lm.burnDuration > 0 ? Math.max(1, Math.round(lm.burnDuration)) : 0;
    for (let y = 0; y < GRID; y++)
      for (let x = 0; x < GRID; x++) {
        const i = y * GRID + x;
        dur[i] = fixedDur || Math.max(1, Math.round(p.burnMin + p.burnPerLoad * world.load[i]));
        for (let k = 0; k < 8; k++) {
          const ny = y + DIRS[k][0], nx = x + DIRS[k][1];
          if (ny < 0 || nx < 0 || ny >= GRID || nx >= GRID) continue;
          const j = ny * GRID + nx;
          if (world.fuel[j] === 0 || world.flam[j] <= 0) continue;
          const slopeDeg = Math.atan(world.tan[i * 8 + k]) * RAD_TO_DEG;
          const moist = world.moisture ? world.moisture[j] : 0.25;
          spread[i * 8 + k] =
            lm.interceptRaw +
            bFuel * world.load[j] +
            bMoist * moist +
            bSlope * slopeDeg +
            bDist * distM[k];
        }
      }
    const out: Precomp = {
      spread,
      dur,
      isLogistic: true,
      bWind,
      speedScale: lm.speedScale ?? 0,
      flipWind: Boolean(lm.flipWindOrientation),
      neighbourCombine: lm.neighbourCombine ?? "noisy_or",
      neighbourDamp: lm.neighbourDamp ?? 1,
      burnDist: lm.burnDist ?? "fixed",
      burnMean: fixedDur || 6,
      moistureScale: lm.moistureScale ?? 0,
    };
    m.set(key, out);
    return out;
  }

  let rp: Float32Array | null = null;
  if (gamma !== 0) {
    const vals: number[] = [];
    for (let i = 0; i < N; i++) {
      if (world.flam[i] > 0 && world.risk[i] > 0) vals.push(world.risk[i]);
    }
    vals.sort((a, b) => a - b);
    const med = vals.length ? Math.max(1e-4, vals[vals.length >> 1]) : 1;
    rp = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const ratio = Math.max(1e-4, world.risk[i]) / med;
      rp[i] = Math.min(2.0, Math.max(0.5, Math.pow(ratio, gamma)));
    }
  }

  const spread = new Float32Array(N * 8);
  const dur = new Uint8Array(N);
  for (let y = 0; y < GRID; y++)
    for (let x = 0; x < GRID; x++) {
      const i = y * GRID + x;
      dur[i] = Math.max(1, Math.round(p.burnMin + p.burnPerLoad * world.load[i]));
      for (let k = 0; k < 8; k++) {
        const ny = y + DIRS[k][0], nx = x + DIRS[k][1];
        if (ny < 0 || nx < 0 || ny >= GRID || nx >= GRID) continue;
        const j = ny * GRID + nx;
        const t = Math.max(-p.tanClamp, Math.min(p.tanClamp, world.tan[i * 8 + k]));
        const base = p.pBase * world.flam[j] * Math.exp(p.kSlope * t);
        spread[i * 8 + k] = rp ? base * rp[j] : base;
      }
    }
  const out: Precomp = {
    spread,
    dur,
    isLogistic: false,
    bWind: 0,
    speedScale: 0,
    flipWind: false,
    neighbourCombine: "noisy_or",
    neighbourDamp: 1,
    burnDist: "fixed",
    burnMean: 0,
    moistureScale: 0,
  };
  m.set(key, out);
  return out;
}

/**
 * Probabilistic Moore-neighbourhood cellular automaton.
 * p(n->c) = clip(pBase * f_fuel(c) * f_moist(t) * f_wind(n->c,t) * f_slope(n->c), 0, 1); neighbours combine as 1 - prod(1 - p).
 * All dice come from hashU(seed, t, cell): identical (seed, t, cell) => identical roll, in every strategy.
 */
export class Simulator {
  readonly world: World;
  readonly params: PhysicsParams;
  readonly seed: number;
  private pre: Precomp;
  state = new Uint8Array(N);
  timer = new Int16Array(N);
  ignitedAt = new Int16Array(N).fill(-1);
  t = 0;
  burning = 0;
  burned = 0;
  weather: Weather;
  changes: number[] = [];
  record = true;
  burnList: number[] = [];
  private noIgn = new Float32Array(N).fill(1);
  private touched: number[] = [];

  constructor(world: World, params: PhysicsParams, seed: number, weather: Weather) {
    this.world = world; this.params = params; this.seed = seed; this.weather = weather;
    this.pre = precompute(world, params);
  }

  setWeather(w: Weather): void { this.weather = w; }

  /** Ignite a cell if it is unburned and burnable. */
  ignite(i: number): boolean {
    if (this.state[i] !== STATE.UNBURNED || this.world.flam[i] <= 0) return false;
    this.state[i] = STATE.BURNING;
    if (this.pre.burnDist === "uniform") {
      const m = Math.max(1, this.pre.burnMean);
      const lo = Math.max(1, m - 2);
      const hi = m + 2;
      this.timer[i] = lo + Math.floor(hashU(this.seed ^ 0x4f1bbcdc, this.t, i) * (hi - lo + 1));
    } else if (this.pre.burnDist === "geometric") {
      // Represented via sentinel -1000; resolved per step with p = 1/burnMean
      this.timer[i] = -1000;
    } else {
      this.timer[i] = this.pre.dur[i];
    }
    this.ignitedAt[i] = this.t;
    this.burning++; this.burned++;
    this.burnList.push(i);
    if (this.record) this.changes.push(i, STATE.BURNING);
    return true;
  }

  /** The ONLY entry point for external (agent) modification of the fire state. */
  applyActions(actions: SimAction[]): number {
    let n = 0;
    for (const a of actions) {
      for (const c of a.cells) {
        if (a.kind === "suppress" && this.state[c] === STATE.BURNING) {
          this.state[c] = STATE.SUPPRESSED; this.burning--; n++;
          if (this.record) this.changes.push(c, STATE.SUPPRESSED);
        } else if (a.kind === "break" && this.state[c] === STATE.UNBURNED) {
          this.state[c] = STATE.FIREBREAK; n++;
          if (this.record) this.changes.push(c, STATE.FIREBREAK);
        }
      }
    }
    return n;
  }

  windFactors(w: Weather = this.weather): Float32Array {
    const f = new Float32Array(8);
    if (this.pre.isLogistic) {
      const dirEff = this.pre.flipWind ? (180 - w.dir + 360) % 360 : w.dir;
      for (let k = 0; k < 8; k++) {
        f[k] = this.pre.bWind * w.speed * Math.cos((angDiff(DIR_BEARING[k], dirEff) * Math.PI) / 180);
      }
      return f;
    }
    for (let k = 0; k < 8; k++) f[k] = Math.exp(this.params.kWind * w.speed * Math.cos((angDiff(DIR_BEARING[k], w.dir) * Math.PI) / 180));
    return f;
  }
  moistureFactor(w: Weather = this.weather): number {
    if (this.pre.isLogistic) return 1;
    return Math.max(0, 1 - w.moisture / this.params.moistExt);
  }
  /** Instantaneous ignition probability of neighbour k of cell i given a burning i. */
  spreadProb(i: number, k: number, wf: Float32Array, mf: number): number {
    if (this.pre.isLogistic) {
      const sLog = this.pre.spread[i * 8 + k];
      if (sLog <= -50) return 0;
      return sigmoid(sLog + this.pre.speedScale + wf[k]);
    }
    return Math.min(1, this.pre.spread[i * 8 + k] * mf * wf[k]);
  }

  /** Advance one 10-minute step. */
  step(): void {
    const { state, timer, noIgn, touched } = this;
    const w = this.weather;
    const wf = this.windFactors(w);
    const mf = this.moistureFactor(w);
    const spread = this.pre.spread;
    const isLog = this.pre.isLogistic;
    const speedScale = this.pre.speedScale + (isLog && this.pre.moistureScale !== 0 ? this.pre.moistureScale * (0.2 - w.moisture) : 0);
    const nbMode = this.pre.neighbourCombine;
    const nbDamp = this.pre.neighbourDamp;
    const bl = this.burnList;
    touched.length = 0;
    for (let a = 0; a < bl.length; a++) {
      const i = bl[a];
      if (state[i] !== STATE.BURNING) continue;
      for (let k = 0; k < 8; k++) {
        const j = NB[i * 8 + k];
        if (j < 0 || state[j] !== STATE.UNBURNED) continue;
        const p = isLog
          ? (spread[i * 8 + k] <= -50 ? 0 : sigmoid(spread[i * 8 + k] + speedScale + wf[k]))
          : Math.min(1, spread[i * 8 + k] * mf * wf[k]);
        if (p <= 0) continue;
        if (noIgn[j] === 1) touched.push(j);
        if (nbMode === "max") {
          const curMax = 1 - noIgn[j];
          if (p > curMax) noIgn[j] = 1 - p;
        } else {
          noIgn[j] *= 1 - p;
        }
      }
    }
    const newly: number[] = [];
    for (const j of touched) {
      const pIgn = nbMode === "damped" ? 1 - Math.pow(Math.max(1e-12, noIgn[j]), nbDamp) : 1 - noIgn[j];
      if (hashU(this.seed, this.t, j) < pIgn) newly.push(j);
      noIgn[j] = 1;
    }
    if (this.params.spotting && w.speed > 0) {
      const pS = this.params.pSpot * (w.speed / 10);
      for (let a = 0; a < bl.length; a++) {
        const i = bl[a];
        if (state[i] !== STATE.BURNING) continue;
        if (hashU(this.seed ^ 0x5bd1e995, this.t, i) >= pS) continue;
        const u2 = hashU(this.seed ^ 0x1b873593, this.t, i), u3 = hashU(this.seed ^ 0x2545f491, this.t, i);
        const d = this.params.spotMin + Math.floor(u2 * (this.params.spotMax - this.params.spotMin + 1));
        const [vy, vx] = bearingVec(w.dir + (u3 - 0.5) * 40);
        const y = (i / GRID) | 0, x = i - y * GRID;
        const ty = Math.round(y + vy * d), tx = Math.round(x + vx * d);
        if (ty < 0 || tx < 0 || ty >= GRID || tx >= GRID) continue;
        const j = ty * GRID + tx;
        if (state[j] === STATE.UNBURNED && hashU(this.seed ^ 0x3c6ef372, this.t, j) < this.params.spotIgnite) newly.push(j);
      }
    }
    const next: number[] = [];
    const pGeomBurnout = this.pre.burnDist === "geometric" ? 1 / Math.max(1, this.pre.burnMean) : 0;
    for (let a = 0; a < bl.length; a++) {
      const i = bl[a];
      if (state[i] !== STATE.BURNING) continue;
      if (pGeomBurnout > 0) {
        if (hashU(this.seed ^ 0x6c8e9cf5, this.t, i) < pGeomBurnout) {
          state[i] = STATE.BURNT; this.burning--;
          if (this.record) this.changes.push(i, STATE.BURNT);
        } else next.push(i);
      } else if (--timer[i] <= 0) {
        state[i] = STATE.BURNT; this.burning--;
        if (this.record) this.changes.push(i, STATE.BURNT);
      } else next.push(i);
    }
    this.burnList = next;
    this.t++;
    for (const j of newly) this.ignite(j);
  }

  drainChanges(): number[] {
    const c = this.changes;
    this.changes = [];
    return c;
  }

  /**
   * Synchronise cached burnList/burning/burned after data-assimilation state nudging.
   * Strictly for state-estimation filters; agents must only mutate fire state via applyActions().
   */
  syncFromState(): void {
    const next: number[] = [];
    let burning = 0;
    let burned = 0;
    for (let i = 0; i < N; i++) {
      const s = this.state[i];
      if (s === STATE.BURNING) {
        next.push(i);
        burning++;
        burned++;
      } else if (s === STATE.BURNT || s === STATE.SUPPRESSED) {
        burned++;
      }
    }
    this.burnList = next;
    this.burning = burning;
    this.burned = burned;
  }

  /** Independent copy with a different RNG seed (used by the ensemble forecaster). Does not record deltas. */
  clone(seed: number): Simulator {
    const s = new Simulator(this.world, this.params, seed, this.weather);
    s.state.set(this.state); s.timer.set(this.timer); s.ignitedAt.set(this.ignitedAt);
    s.burnList = this.burnList.slice(); s.t = this.t; s.burning = this.burning; s.burned = this.burned; s.record = false;
    return s;
  }
}
