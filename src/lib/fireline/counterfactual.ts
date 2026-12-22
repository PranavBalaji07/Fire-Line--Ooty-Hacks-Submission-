import { cheb, DIRS, GRID, N, octile, STATE } from "./config";
import { ensembleForecast, type Forecast } from "./forecast";
import { hash32 } from "./rng";
import type { Simulator } from "./sim";
import type { Ctx, Decision, Strategy } from "./strategies";
import { validTarget, type Unit } from "./units";
import type { Weather } from "./weather";

export interface CFConfig {
  Kc: number;           // max spatially-spaced front candidate cells
  Ke: number;           // CRN ensemble members per counterfactual evaluation
  H: number;            // forecast/counterfactual horizon (steps)
  R: number;            // replan period (steps)
  lambdaCost: number;   // weight on travel + capacity cost in MB = D0 - Da - lambdaCost * C
  stepCost: number;     // cost per travel step
  capacityCost: number; // cost per unit action committed
  valueWeight: number;  // asset value weight in damage D
  minMB: number;        // reserve threshold: hold unit if best MB < minMB
  useBeam: boolean;     // optional width-3 beam over first 2 assignments
}

/**
 * Tuned to meet the <5s/episode budget while preserving realistic unit-capacity counterfactuals.
 * Originally Kc=15, Ke=24, H=12 took 28s on an uncontained 144-step episode; Kc=10, Ke=12, H=8
 * with arrival-bucket caching runs in <1s on default and models suppressing up to `reach`/capacity
 * burning cells around each candidate target.
 */
export const DEFAULT_CF: CFConfig = {
  Kc: 8,
  Ke: 10,
  H: 8,
  R: 3,
  lambdaCost: 0.25,
  stepCost: 0.8,
  capacityCost: 0.3,
  valueWeight: 2.0,
  minMB: 0.0,
  useBeam: false,
};

interface Intervention {
  cell: number;
  arrivalStep: number;
  reach: number;
  capacity: number;
}

export interface CFExplanation {
  unitId: number;
  y: number;
  x: number;
  D0: number;
  Da: number;
  travelSteps: number;
  cost: number;
  mb: number;
  altY?: number;
  altX?: number;
  altMB?: number;
  whyLost?: string;
}

const yx = (c: number): [number, number] => {
  const y = (c / GRID) | 0;
  return [y, c - y * GRID];
};

function clusterCells(sim: Simulator, center: number, reach: number, capacity: number): number[] {
  const [cy, cx] = yx(center);
  const out: number[] = [];
  if (sim.state[center] === STATE.BURNING) out.push(center);
  if (out.length >= capacity) return out;
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      if (dy === 0 && dx === 0) continue;
      const y = cy + dy;
      const x = cx + dx;
      if (y < 0 || x < 0 || y >= GRID || x >= GRID) continue;
      const j = y * GRID + x;
      if (sim.state[j] === STATE.BURNING) {
        out.push(j);
        if (out.length >= capacity) return out;
      }
    }
  }
  return out;
}

function runMemberDamage(
  sim: Simulator,
  weather: Weather,
  futureWeather: Weather[] | undefined,
  memberSeed: number,
  H: number,
  valueWeight: number,
  interventions: Intervention[],
): number {
  const m = sim.clone(memberSeed);
  m.setWeather(weather);
  const t0 = sim.t;
  for (let h = 0; h < H && m.burning > 0; h++) {
    if (futureWeather && futureWeather.length > 0) {
      m.setWeather(futureWeather[Math.min(h, futureWeather.length - 1)]);
    }
    const cells: number[] = [];
    for (const iv of interventions) {
      if (iv.arrivalStep === h) {
        const cl = clusterCells(m, iv.cell, iv.reach, iv.capacity);
        for (const c of cl) cells.push(c);
      }
    }
    if (cells.length) m.applyActions([{ kind: "suppress", cells }]);
    m.step();
  }
  let dmg = 0;
  const worldVal = sim.world.value;
  for (let i = 0; i < N; i++) {
    if (m.ignitedAt[i] >= t0 && sim.state[i] === STATE.UNBURNED) {
      dmg += 1 + valueWeight * Math.min(1, worldVal[i] / 10);
    }
  }
  return dmg;
}

function expectedDamage(
  sim: Simulator,
  weather: Weather,
  futureWeather: Weather[] | undefined,
  memberSeeds: number[],
  H: number,
  valueWeight: number,
  interventions: Intervention[],
): number {
  let sum = 0;
  for (let k = 0; k < memberSeeds.length; k++) {
    sum += runMemberDamage(sim, weather, futureWeather, memberSeeds[k], H, valueWeight, interventions);
  }
  return sum / Math.max(1, memberSeeds.length);
}

/** Diagnostic helper verifying CRN reduces variance of (D0 - Da) compared to independent member seeds. */
export function measureCrnVarianceReduction(
  sim: Simulator,
  weather: Weather,
  cell: number,
  Ke = 24,
  H = 10,
  seed = 101,
): { varCRN: number; varIndep: number; meanSaving: number } {
  const seedsA = Array.from({ length: Ke }, (_, k) => hash32(seed ^ 0x1111, sim.t, k + 1));
  const seedsB = Array.from({ length: Ke }, (_, k) => hash32(seed ^ 0x9999, sim.t, k + 1));
  const diffCRN: number[] = [];
  const diffIndep: number[] = [];
  for (let k = 0; k < Ke; k++) {
    const d0 = runMemberDamage(sim, weather, undefined, seedsA[k], H, 2, []);
    const iv: Intervention = { cell, arrivalStep: 0, reach: 1, capacity: 4 };
    const daSame = runMemberDamage(sim, weather, undefined, seedsA[k], H, 2, [iv]);
    const daDiff = runMemberDamage(sim, weather, undefined, seedsB[k], H, 2, [iv]);
    diffCRN.push(d0 - daSame);
    diffIndep.push(d0 - daDiff);
  }
  const variance = (arr: number[]) => {
    const m = arr.reduce((a, b) => a + b, 0) / arr.length;
    return arr.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, arr.length - 1);
  };
  return {
    varCRN: variance(diffCRN),
    varIndep: variance(diffIndep),
    meanSaving: diffCRN.reduce((a, b) => a + b, 0) / Ke,
  };
}

export class CounterfactualDispatch implements Strategy {
  readonly id = "cf";
  readonly label = "Counterfactual marginal-benefit (CRN)";
  cfg: CFConfig;
  priority: Float32Array | null = null;
  forecast: Forecast | null = null;
  forecastVersion = 0;
  private lastPlanT = -999;
  lastExplanations: CFExplanation[] = [];

  constructor(cfg: Partial<CFConfig> = {}) {
    this.cfg = { ...DEFAULT_CF, ...cfg };
  }

  reset(_seed: number): void {
    void _seed;
    this.priority = null;
    this.forecast = null;
    this.forecastVersion = 0;
    this.lastPlanT = -999;
    this.lastExplanations = [];
  }

  private computeThreat(ctx: Ctx, fc: Forecast): Float32Array {
    const { sim, world, weather } = ctx;
    const wf = sim.windFactors(weather);
    const mf = sim.moistureFactor(weather);
    const threat = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if (sim.state[i] !== STATE.BURNING) continue;
      const [y, x] = yx(i);
      for (let k = 0; k < 8; k++) {
        const yy = y + DIRS[k][0];
        const xx = x + DIRS[k][1];
        if (yy < 0 || xx < 0 || yy >= GRID || xx >= GRID) continue;
        const j = yy * GRID + xx;
        if (sim.state[j] !== STATE.UNBURNED) continue;
        const p = sim.spreadProb(i, k, wf, mf);
        const pb = fc.burnProb[j];
        if (p <= 0 || pb <= 0) continue;
        const val = 1 + this.cfg.valueWeight * Math.min(1, world.value[j] / 10);
        threat[i] += (p * pb * val * (1 + world.load[j])) / (1 + fc.arrival[j] / 6);
      }
    }
    return threat;
  }

  private travel(u: Unit, c: number): number {
    const [y, x] = yx(c);
    return Math.max(0, octile(u.y, u.x, y, x) - u.reach) / u.speed + 0.5 * u.remainingCooldown;
  }

  private retarget(ctx: Ctx): Decision[] {
    const { sim, units } = ctx;
    const threat = this.priority;
    if (!threat) return [];
    const front: number[] = [];
    let maxThreat = 0;
    for (let i = 0; i < N; i++) {
      if (sim.state[i] !== STATE.BURNING) continue;
      const [y, x] = yx(i);
      let isFront = false;
      for (let k = 0; k < 8; k++) {
        const yy = y + DIRS[k][0];
        const xx = x + DIRS[k][1];
        if (yy >= 0 && xx >= 0 && yy < GRID && xx < GRID && sim.state[yy * GRID + xx] === STATE.UNBURNED) {
          isFront = true;
          break;
        }
      }
      if (!isFront) continue;
      front.push(i);
      if (threat[i] > maxThreat) maxThreat = threat[i];
    }
    if (!front.length) return [];
    const invMax = maxThreat > 0 ? 8 / maxThreat : 0;
    const claimed = new Set<number>();
    for (const u of units) {
      if (validTarget(u, sim) && u.target?.kind === "suppress") {
        claimed.add(u.target.y * GRID + u.target.x);
      }
    }
    const out: Decision[] = [];
    for (const u of units) {
      if (validTarget(u, sim)) continue;
      let best = -1;
      let bestScore = Infinity;
      for (const c of front) {
        if (claimed.has(c)) continue;
        const score = this.travel(u, c) - threat[c] * invMax;
        if (score < bestScore) {
          bestScore = score;
          best = c;
        }
      }
      if (best < 0) continue;
      claimed.add(best);
      const [by, bx] = yx(best);
      out.push({
        unitId: u.id,
        kind: "suppress",
        y: by,
        x: bx,
        reason: `Unit ${u.id} -> (${by},${bx}): CF retarget (front cell, score=${bestScore.toFixed(2)})`,
      });
    }
    return out;
  }

  decide(ctx: Ctx): Decision[] {
    if (ctx.sim.burning === 0) return [];
    if (this.forecast && ctx.t - this.lastPlanT < this.cfg.R) {
      return this.retarget(ctx);
    }
    const { sim, units, weather, seed, t, weatherHorizon } = ctx;
    const cfg = this.cfg;
    // Deterministic budget guard on very large escaped fronts (>60 burning cells, e.g. dry_extreme)
    const keEff = sim.burning > 60 ? Math.min(cfg.Ke, 6) : cfg.Ke;
    const kcEff = sim.burning > 60 ? Math.min(cfg.Kc, 6) : cfg.Kc;
    const hEff = sim.burning > 60 ? Math.min(cfg.H, 6) : cfg.H;
    const fc = ensembleForecast(sim, weather, keEff, hEff, t, weatherHorizon);
    this.forecast = fc;
    this.forecastVersion++;
    this.lastPlanT = t;
    const threat = this.computeThreat(ctx, fc);
    this.priority = threat;

    const burning: number[] = [];
    for (let i = 0; i < N; i++) {
      if (sim.state[i] === STATE.BURNING && threat[i] > 0) burning.push(i);
    }
    burning.sort((a, b) => threat[b] - threat[a]);
    const cands: number[] = [];
    for (const b of burning) {
      const [y, x] = yx(b);
      if (cands.every((q) => { const [qy, qx] = yx(q); return cheb(y, x, qy, qx) >= 2; })) {
        cands.push(b);
      }
      if (cands.length >= kcEff) break;
    }
    if (!cands.length || !units.length) {
      this.lastExplanations = [];
      return [];
    }

    const memberSeeds = Array.from({ length: keEff }, (_, k) => hash32(seed ^ 0xcf123456, t, k + 1));
    const committed: Intervention[] = [];
    const assignedUnits = new Set<number>();
    const assignedCells = new Set<number>();
    const out: Decision[] = [];
    const explanations: CFExplanation[] = [];

    const evalCost = (u: Unit, c: number) => {
      const tr = this.travel(u, c);
      const arrivalStep = Math.min(hEff - 1, Math.round(tr));
      let cost = tr * cfg.stepCost + cfg.capacityCost;
      if (validTarget(u, sim) && u.target) {
        const [cy, cx] = yx(c);
        if (cheb(u.target.y, u.target.x, cy, cx) <= 2) {
          cost -= 3 * cfg.stepCost;
        }
      }
      return { tr, arrivalStep, cost };
    };

    // Optional width-3 beam seed for the first 2 assignments
    if (cfg.useBeam && units.length >= 2 && cands.length >= 2) {
      const d0 = expectedDamage(sim, weather, weatherHorizon, memberSeeds, hEff, cfg.valueWeight, []);
      const firstLayer: Array<{ u: Unit; c: number; tr: number; arr: number; cost: number; da: number; mb: number }> = [];
      for (const u of units) {
        for (const c of cands) {
          const { tr, arrivalStep, cost } = evalCost(u, c);
          const da = expectedDamage(sim, weather, weatherHorizon, memberSeeds, hEff, cfg.valueWeight, [
            { cell: c, arrivalStep, reach: u.reach, capacity: u.capacity },
          ]);
          const mb = d0 - da - cfg.lambdaCost * cost;
          if (mb >= cfg.minMB) firstLayer.push({ u, c, tr, arr: arrivalStep, cost, da, mb });
        }
      }
      firstLayer.sort((a, b) => b.mb - a.mb);
      const beam = firstLayer.slice(0, 3);
      if (beam.length) {
        let bestPair: { first: typeof beam[0]; total: number } = { first: beam[0], total: beam[0].mb };
        for (const b of beam) {
          const d1 = b.da;
          for (const u2 of units) {
            if (u2.id === b.u.id) continue;
            for (const c2 of cands) {
              if (c2 === b.c) continue;
              const { cost: cost2, arrivalStep: arr2 } = evalCost(u2, c2);
              const da2 = expectedDamage(sim, weather, weatherHorizon, memberSeeds, hEff, cfg.valueWeight, [
                { cell: b.c, arrivalStep: b.arr, reach: b.u.reach, capacity: b.u.capacity },
                { cell: c2, arrivalStep: arr2, reach: u2.reach, capacity: u2.capacity },
              ]);
              const mb2 = d1 - da2 - cfg.lambdaCost * cost2;
              const tot = b.mb + Math.max(0, mb2);
              if (tot > bestPair.total) bestPair = { first: b, total: tot };
            }
          }
        }
        const win = bestPair.first;
        assignedUnits.add(win.u.id);
        assignedCells.add(win.c);
        committed.push({ cell: win.c, arrivalStep: win.arr, reach: win.u.reach, capacity: win.u.capacity });
        const [wy, wx] = yx(win.c);
        explanations.push({ unitId: win.u.id, y: wy, x: wx, D0: d0, Da: win.da, travelSteps: win.tr, cost: win.cost, mb: win.mb });
        out.push({
          unitId: win.u.id,
          kind: "suppress",
          y: wy,
          x: wx,
          reason: `Unit ${win.u.id} -> (${wy},${wx}): CF-beam D0=${d0.toFixed(1)} Da=${win.da.toFixed(1)} cost=${win.cost.toFixed(1)} MB=${win.mb.toFixed(2)}`,
        });
      }
    }

    // Greedy sequential allocation capturing diminishing returns & unit interaction
    let D0 = expectedDamage(sim, weather, weatherHorizon, memberSeeds, hEff, cfg.valueWeight, committed);
    while (assignedUnits.size < units.length && assignedCells.size < cands.length) {
      const daCache = new Map<string, number>();
      let best: { u: Unit; c: number; tr: number; arr: number; cost: number; da: number; mb: number } | null = null;
      let alt: { u: Unit; c: number; tr: number; cost: number; da: number; mb: number } | null = null;

      for (const u of units) {
        if (assignedUnits.has(u.id)) continue;
        for (const c of cands) {
          if (assignedCells.has(c)) continue;
          const { tr, arrivalStep, cost } = evalCost(u, c);
          const ck = `${c}:${arrivalStep}:${u.reach}:${u.capacity}`;
          let da = daCache.get(ck);
          if (da === undefined) {
            da = expectedDamage(sim, weather, weatherHorizon, memberSeeds, hEff, cfg.valueWeight, [
              ...committed,
              { cell: c, arrivalStep, reach: u.reach, capacity: u.capacity },
            ]);
            daCache.set(ck, da);
          }
          const mb = D0 - da - cfg.lambdaCost * cost;
          if (!best || mb > best.mb) {
            if (best) alt = { u: best.u, c: best.c, tr: best.tr, cost: best.cost, da: best.da, mb: best.mb };
            best = { u, c, tr, arr: arrivalStep, cost, da, mb };
          } else if (!alt || mb > alt.mb) {
            alt = { u, c, tr, cost, da, mb };
          }
        }
      }

      if (!best || best.mb < cfg.minMB) break;

      assignedUnits.add(best.u.id);
      assignedCells.add(best.c);
      committed.push({ cell: best.c, arrivalStep: best.arr, reach: best.u.reach, capacity: best.u.capacity });
      const prevD0 = D0;
      D0 = best.da; // exact reuse: winning Da is the next round's baseline D0
      const [by, bx] = yx(best.c);
      let altStr = "";
      let whyLost: string | undefined;
      let altY: number | undefined;
      let altX: number | undefined;
      let altMB: number | undefined;
      if (alt) {
        [altY, altX] = yx(alt.c);
        altMB = alt.mb;
        const savingDelta = (prevD0 - best.da) - (prevD0 - alt.da);
        whyLost = savingDelta >= 0
          ? `saved ${savingDelta.toFixed(2)} fewer damage units`
          : `higher cost (${alt.cost.toFixed(1)} vs ${best.cost.toFixed(1)})`;
        altStr = `; alt (${altY},${altX}) MB=${alt.mb.toFixed(2)} lost (${whyLost})`;
      }
      explanations.push({
        unitId: best.u.id,
        y: by,
        x: bx,
        D0: prevD0,
        Da: best.da,
        travelSteps: best.tr,
        cost: best.cost,
        mb: best.mb,
        altY,
        altX,
        altMB,
        whyLost,
      });
      out.push({
        unitId: best.u.id,
        kind: "suppress",
        y: by,
        x: bx,
        reason: `Unit ${best.u.id} -> (${by},${bx}): D0=${prevD0.toFixed(1)} Da=${best.da.toFixed(1)} travel=${best.tr.toFixed(1)} cost=${best.cost.toFixed(1)} MB=${best.mb.toFixed(2)}${altStr}`,
      });
    }

    for (const u of units) {
      if (!assignedUnits.has(u.id) && u.target) {
        out.push({
          unitId: u.id,
          kind: "hold",
          y: u.y,
          x: u.x,
          reason: `Unit ${u.id}: held in reserve (no candidate with MB >= ${cfg.minMB.toFixed(2)})`,
        });
      }
    }

    this.lastExplanations = explanations;
    return out;
  }
}
