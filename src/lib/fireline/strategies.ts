import { angDiff, cheb, DIR_BEARING, DIRS, GRID, N, octile, STATE } from "./config";
import { ensembleForecast, staticForecast, type Forecast } from "./forecast";
import { planFirebreak } from "./firebreak";
import { hungarian } from "./hungarian";
import { CounterfactualDispatch } from "./counterfactual";
import { mulberry32 } from "./rng";
import type { Simulator } from "./sim";
import { validTarget, type Unit } from "./units";
import type { Weather } from "./weather";
import type { World } from "./world";

export interface Ctx {
  t: number;
  sim: Simulator;
  world: World;
  units: Unit[];
  weather: Weather;
  seed: number;
  /** Optional future weather slice starting at t (used only when weatherForecast = "known"). */
  weatherHorizon?: Weather[];
}
export interface Decision {
  unitId: number;
  kind: "suppress" | "break" | "hold";
  y: number; x: number;
  cells?: number[];
  reason: string;
}
export interface Strategy {
  id: string;
  label: string;
  reset(seed: number): void;
  decide(ctx: Ctx): Decision[];
  priority: Float32Array | null;
  forecast: Forecast | null;
  forecastVersion: number;
}

function burningCells(sim: Simulator): number[] {
  const out: number[] = [];
  for (let i = 0; i < N; i++) if (sim.state[i] === STATE.BURNING) out.push(i);
  return out;
}
const yx = (c: number): [number, number] => { const y = (c / GRID) | 0; return [y, c - y * GRID]; };
function targetCells(units: Unit[], skip?: number): Set<number> {
  const s = new Set<number>();
  for (const u of units) if (u.id !== skip && u.target?.kind === "suppress") s.add(u.target.y * GRID + u.target.x);
  return s;
}

abstract class Base implements Strategy {
  priority: Float32Array | null = null;
  forecast: Forecast | null = null;
  forecastVersion = 0;
  constructor(public id: string, public label: string) {}
  reset(_seed: number): void { void _seed; this.priority = null; this.forecast = null; this.forecastVersion = 0; }
  abstract decide(ctx: Ctx): Decision[];
}

export class NoIntervention extends Base {
  constructor() { super("none", "No intervention"); }
  decide(): Decision[] { return []; }
}

export class RandomStatic extends Base {
  private done = false;
  private seed = 0;
  constructor() { super("random", "Random static placement"); }
  reset(seed: number): void { super.reset(seed); this.done = false; this.seed = seed; }
  decide(ctx: Ctx): Decision[] {
    if (this.done) return [];
    this.done = true;
    const rng = mulberry32(this.seed ^ 0x77aa);
    return ctx.units.map((u) => {
      let c = 0;
      do { c = Math.floor(rng() * N); } while (ctx.world.fuel[c] === 0);
      const [y, x] = yx(c);
      return { unitId: u.id, kind: "suppress" as const, y, x, reason: `Unit ${u.id} -> (${y},${x}): random static placement (baseline)` };
    });
  }
}

export class NearestFireGreedy extends Base {
  constructor() { super("greedy", "Nearest-fire greedy"); }
  decide(ctx: Ctx): Decision[] {
    const burning = burningCells(ctx.sim);
    if (!burning.length) return [];
    const out: Decision[] = [];
    const claimed = targetCells(ctx.units);
    for (const u of ctx.units) {
      if (validTarget(u, ctx.sim)) continue;
      let best = -1, bd = Infinity;
      for (const c of burning) {
        if (claimed.has(c)) continue;
        const [y, x] = yx(c);
        const d = octile(u.y, u.x, y, x);
        if (d < bd) { bd = d; best = c; }
      }
      if (best < 0) continue;
      claimed.add(best);
      const [y, x] = yx(best);
      out.push({ unitId: u.id, kind: "suppress", y, x, reason: `Unit ${u.id} -> (${y},${x}): nearest burning cell (${bd.toFixed(1)} cells away)` });
    }
    return out;
  }
}

function liveSpreadThreatPriority(ctx: Ctx): Float32Array {
  const { sim, world, weather } = ctx;
  const wf = sim.windFactors(weather);
  const mf = sim.moistureFactor(weather);
  const prio = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    if (sim.state[i] !== STATE.BURNING) continue;
    const [y, x] = yx(i);
    let score = 0;
    for (let k = 0; k < 8; k++) {
      const yy = y + DIRS[k][0];
      const xx = x + DIRS[k][1];
      if (yy < 0 || xx < 0 || yy >= GRID || xx >= GRID) continue;
      const j = yy * GRID + xx;
      if (sim.state[j] !== STATE.UNBURNED) continue;
      const p = sim.spreadProb(i, k, wf, mf);
      if (p <= 0) continue;
      const val = 1 + 2 * Math.min(1, world.value[j] / 10);
      score += p * val * (1 + world.load[j]);
    }
    prio[i] = score;
  }
  return prio;
}

export class NearestFrontGreedy extends Base {
  constructor(private usePrio = false, id = "front", label = "Nearest-front greedy (stronger baseline)") {
    super(id, label);
  }
  decide(ctx: Ctx): Decision[] {
    this.priority = this.usePrio ? liveSpreadThreatPriority(ctx) : null;
    const front = burningCells(ctx.sim).filter((c) => {
      const [y, x] = yx(c);
      return DIRS.some(([dy, dx]) => {
        const yy = y + dy, xx = x + dx;
        return yy >= 0 && xx >= 0 && yy < GRID && xx < GRID && ctx.sim.state[yy * GRID + xx] === STATE.UNBURNED;
      });
    });
    if (!front.length) return [];
    const out: Decision[] = [];
    const claimed = targetCells(ctx.units);
    for (const u of ctx.units) {
      if (validTarget(u, ctx.sim)) continue;
      let best = -1, bd = Infinity;
      for (const c of front) {
        if (claimed.has(c)) continue;
        const [y, x] = yx(c);
        const d = octile(u.y, u.x, y, x);
        if (d < bd) { bd = d; best = c; }
      }
      if (best < 0) continue;
      claimed.add(best);
      const [y, x] = yx(best);
      out.push({ unitId: u.id, kind: "suppress", y, x, reason: `Unit ${u.id} -> (${y},${x}): nearest front cell (${bd.toFixed(1)} cells away)` });
    }
    return out;
  }
}

export class NearestFireGreedyPrio extends NearestFireGreedy {
  constructor() {
    super();
    this.id = "greedy_prio";
    this.label = "Nearest-fire greedy + live threat priority";
  }
  decide(ctx: Ctx): Decision[] {
    this.priority = liveSpreadThreatPriority(ctx);
    return super.decide(ctx);
  }
}

export class RiskPrioritised extends Base {
  constructor() { super("risk", "Risk-prioritised (static map)"); }
  decide(ctx: Ctx): Decision[] {
    const { sim, world } = ctx;
    const burning = burningCells(sim);
    if (!burning.length) return [];
    const score = new Map<number, number>();
    for (const c of burning) {
      const [y, x] = yx(c);
      let s = 0;
      for (const [dy, dx] of DIRS) {
        const yy = y + dy, xx = x + dx;
        if (yy < 0 || xx < 0 || yy >= GRID || xx >= GRID) continue;
        const j = yy * GRID + xx;
        if (sim.state[j] === STATE.UNBURNED) s += world.risk[j] * (1 + world.value[j]);
      }
      score.set(c, s);
    }
    const out: Decision[] = [];
    const claimed = targetCells(ctx.units);
    for (const u of ctx.units) {
      if (validTarget(u, sim)) continue;
      let best = -1, bs = 0;
      for (const c of burning) {
        if (claimed.has(c)) continue;
        const s = score.get(c) ?? 0;
        if (s > bs) { bs = s; best = c; }
      }
      if (best < 0) continue;
      claimed.add(best);
      const [y, x] = yx(best);
      out.push({ unitId: u.id, kind: "suppress", y, x, reason: `Unit ${u.id} -> (${y},${x}): highest static risk x value exposure on the front (${bs.toFixed(2)}), ignores travel time and forecast` });
    }
    return out;
  }
}

export interface MPCConfig {
  K: number; H: number; R: number;
  lambda: number;          // value of benefit in "steps of travel"
  switchBonus: number;     // hysteresis against thrashing (steps)
  reserveFrac: number;     // fraction of units held back when uncertainty is high
  uncertaintyThresh: number;
  valueWeight: number;
  useEnsemble: boolean;
  replan: boolean;
  liveThreat?: boolean;    // when replan=false, recompute threat from live fire state instead of expired forecast
  weatherForecast?: "persistence" | "known";
  useFirebreaks: boolean;
  breakFraction: number;
}
export const DEFAULT_MPC: MPCConfig = {
  K: 48, H: 12, R: 3, lambda: 8, switchBonus: 3, reserveFrac: 0.2, uncertaintyThresh: 0.8,
  valueWeight: 2, useEnsemble: true, replan: true, liveThreat: false, weatherForecast: "persistence",
  useFirebreaks: false, breakFraction: 0.3,
};

export class OptimisedMPC extends Base {
  cfg: MPCConfig;
  private lastPlanT = -999;
  private reserved = new Set<number>();
  private dom: Int32Array = new Int32Array(N);
  /** Diagnostics for the UI / tests. */
  lastPlanInfo = { uncertainty: 0, reserved: 0, breakCells: 0 };
  constructor(id: string, label: string, cfg: Partial<MPCConfig> = {}) {
    super(id, label);
    this.cfg = { ...DEFAULT_MPC, ...cfg };
  }
  reset(seed: number): void { super.reset(seed); this.lastPlanT = -999; this.reserved.clear(); }

  decide(ctx: Ctx): Decision[] {
    if (ctx.sim.burning === 0) return [];
    const out: Decision[] = [];
    const needPlan = !this.forecast || (this.cfg.replan && ctx.t - this.lastPlanT >= this.cfg.R);
    if (needPlan) this.plan(ctx, out); else this.retarget(ctx, out);
    return out;
  }

  private computeThreat(ctx: Ctx, fc: Forecast, useLiveOnly = false): Float32Array {
    const { sim, world, weather } = ctx;
    const wf = sim.windFactors(weather), mf = sim.moistureFactor(weather);
    const threat = new Float32Array(N);
    this.dom.fill(-1);
    for (let i = 0; i < N; i++) {
      if (sim.state[i] !== STATE.BURNING) continue;
      const [y, x] = yx(i);
      let best = 0;
      for (let k = 0; k < 8; k++) {
        const yy = y + DIRS[k][0], xx = x + DIRS[k][1];
        if (yy < 0 || xx < 0 || yy >= GRID || xx >= GRID) continue;
        const j = yy * GRID + xx;
        if (sim.state[j] !== STATE.UNBURNED) continue;
        const p = sim.spreadProb(i, k, wf, mf);
        const pb = useLiveOnly ? 1 : fc.burnProb[j];
        if (p <= 0 || pb <= 0) continue;
        const val = 1 + this.cfg.valueWeight * Math.min(1, world.value[j] / 10);
        const arrDenom = useLiveOnly ? 1 : (1 + fc.arrival[j] / 6);
        const contrib = (p * pb * val * (1 + world.load[j])) / arrDenom;
        threat[i] += contrib;
        if (contrib > best) { best = contrib; this.dom[i] = j; }
      }
    }
    return threat;
  }

  private travel(u: Unit, c: number): number {
    const [y, x] = yx(c);
    return Math.max(0, octile(u.y, u.x, y, x) - u.reach) / u.speed + 0.5 * u.remainingCooldown;
  }

  private describe(ctx: Ctx, u: Unit, c: number, threat: Float32Array, rank: number, total: number): string {
    const [y, x] = yx(c);
    const j = this.dom[c];
    const fc = this.forecast!;
    let why = "";
    if (j >= 0) {
      const [jy, jx] = yx(j);
      const k = DIRS.findIndex(([dy, dx]) => dy === jy - y && dx === jx - x);
      const downwind = k >= 0 && Math.abs(angDiff(DIR_BEARING[k], ctx.weather.dir)) < 50;
      const uphill = k >= 0 && ctx.world.tan[c * 8 + k] > 0.08;
      const tags = [downwind ? "downwind" : "", uphill ? "uphill" : "", ctx.world.value[j] >= 5 ? "settlement at risk" : ""].filter(Boolean).join(" + ");
      why = `threatens (${jy},${jx}) burn_prob ${fc.burnProb[j].toFixed(2)}${this.cfg.useEnsemble ? `, fire arrives ~${fc.arrival[j].toFixed(1)} steps` : " (static risk)"}${tags ? `, ${tags}` : ""}`;
    }
    return `Unit ${u.id} -> (${y},${x}): front cell ${why}; ETA ${this.travel(u, c).toFixed(1)} steps; threat rank ${rank + 1}/${total}`;
  }

  private plan(ctx: Ctx, out: Decision[]): void {
    const { sim, world, units, t, weather } = ctx;
    const c = this.cfg;
    const wxForecast = c.weatherForecast === "known" ? ctx.weatherHorizon : undefined;
    const fc = c.useEnsemble ? ensembleForecast(sim, weather, c.K, c.H, t, wxForecast) : staticForecast(world, c.H);
    this.forecast = fc; this.forecastVersion++; this.lastPlanT = t; this.reserved.clear();
    const threat = this.computeThreat(ctx, fc);
    this.priority = threat;

    const busy = new Set<number>();
    let breakCells = 0;
    if (c.useFirebreaks && c.useEnsemble) {
      const fb = planFirebreak(sim, world, fc);
      breakCells = fb.cells.length;
      if (fb.cells.length) {
        const nb = Math.max(1, Math.round(c.breakFraction * units.length));
        const taken = new Set<number>();
        const dmin = (u: Unit) => Math.min(...fb.cells.map((cc) => { const [y, x] = yx(cc); return octile(u.y, u.x, y, x); }));
        const order = [...units].sort((a, b) => dmin(a) - dmin(b)).slice(0, nb);
        for (const u of order) {
          let best = -1, bd = Infinity;
          for (const cc of fb.cells) {
            if (taken.has(cc)) continue;
            const [y, x] = yx(cc); const d = octile(u.y, u.x, y, x);
            if (d < bd) { bd = d; best = cc; }
          }
          if (best < 0) best = fb.cells[0];
          taken.add(best); busy.add(u.id);
          const [y, x] = yx(best);
          if (u.target?.kind === "break" && u.target.y === y && u.target.x === x) continue;
          out.push({ unitId: u.id, kind: "break", y, x, cells: fb.cells,
            reason: `Unit ${u.id} -> (${y},${x}): firebreak on min-cut (${fb.cells.length} cells isolate ${fb.protectedThreatened} threatened settlement cells from the front)` });
        }
      }
    }

    const avail = units.filter((u) => !busy.has(u.id));
    const burning = burningCells(sim).filter((i) => threat[i] > 0).sort((a, b) => threat[b] - threat[a]);
    const cands: number[] = [];
    for (const b of burning) {
      const [y, x] = yx(b);
      if (cands.every((q) => { const [qy, qx] = yx(q); return cheb(y, x, qy, qx) >= 2; })) cands.push(b);
      if (cands.length >= Math.max(12, 3 * avail.length)) break;
    }
    for (const u of avail) {
      if (u.target?.kind === "suppress" && validTarget(u, sim)) {
        const tc = u.target.y * GRID + u.target.x;
        if (!cands.includes(tc) && threat[tc] > 0) cands.push(tc);
      }
    }
    if (!cands.length || !avail.length) {
      for (const u of avail) if (u.target && !validTarget(u, sim)) out.push({ unitId: u.id, kind: "hold", y: u.y, x: u.x, reason: `Unit ${u.id}: no threatening front cells; holding` });
      this.lastPlanInfo = { uncertainty: fc.uncertainty, reserved: 0, breakCells };
      return;
    }
    const maxT = Math.max(...cands.map((q) => threat[q]));
    const cost = avail.map((u) => cands.map((q) => {
      const [y, x] = yx(q);
      let v = this.travel(u, q) - c.lambda * (threat[q] / maxT);
      if (u.target?.kind === "suppress" && validTarget(u, sim) && cheb(u.target.y, u.target.x, y, x) <= 2) v -= c.switchBonus;
      return v;
    }));
    const asg = hungarian(cost);
    let reservedN = 0;
    if (fc.uncertainty > c.uncertaintyThresh) {
      reservedN = Math.floor(c.reserveFrac * avail.length);
      const ranked = asg.map((j, i) => ({ i, v: j >= 0 ? cost[i][j] : -Infinity })).filter((r) => r.v > -Infinity).sort((a, b) => b.v - a.v);
      for (const r of ranked.slice(0, reservedN)) this.reserved.add(avail[r.i].id);
    }
    const ranks = new Map(cands.map((q, r) => [q, r]));
    avail.forEach((u, i) => {
      const j = asg[i];
      if (this.reserved.has(u.id)) {
        if (u.target) out.push({ unitId: u.id, kind: "hold", y: u.y, x: u.x, reason: `Unit ${u.id}: held in reserve (forecast uncertainty CV ${fc.uncertainty.toFixed(2)} > ${c.uncertaintyThresh})` });
        return;
      }
      if (j < 0) {
        if (u.target && !validTarget(u, sim)) out.push({ unitId: u.id, kind: "hold", y: u.y, x: u.x, reason: `Unit ${u.id}: no unassigned high-threat target; reserve` });
        return;
      }
      const q = cands[j];
      const [y, x] = yx(q);
      if (u.target?.kind === "suppress" && u.target.y === y && u.target.x === x) return;
      out.push({ unitId: u.id, kind: "suppress", y, x, reason: this.describe(ctx, u, q, threat, ranks.get(q) ?? 0, cands.length) });
    });
    this.lastPlanInfo = { uncertainty: fc.uncertainty, reserved: this.reserved.size, breakCells };
  }

  private retarget(ctx: Ctx, out: Decision[]): void {
    const { sim, units } = ctx;
    const fc = this.forecast!;
    const threat = this.computeThreat(ctx, fc, Boolean(this.cfg.liveThreat));
    this.priority = threat;
    const stale = units.filter((u) => !this.reserved.has(u.id) && !validTarget(u, sim));
    if (!stale.length) return;
    const burning = burningCells(sim).filter((i) => threat[i] > 0);
    if (!burning.length) return;
    const maxT = Math.max(...burning.map((b) => threat[b]));
    const claimed = targetCells(units);
    for (const u of stale) {
      let best = -1, bv = Infinity;
      for (const b of burning) {
        if (claimed.has(b)) continue;
        const v = this.travel(u, b) - this.cfg.lambda * (threat[b] / maxT);
        if (v < bv) { bv = v; best = b; }
      }
      if (best < 0) continue;
      claimed.add(best);
      out.push({ unitId: u.id, kind: "suppress", y: yx(best)[0], x: yx(best)[1], reason: this.describe(ctx, u, best, threat, 0, burning.length) + " [local retarget between replans]" });
    }
  }
}

export const STRATEGY_IDS = [
  "none", "random", "greedy", "front", "greedy_prio", "front_prio",
  "risk", "mpc", "mpc_fb", "mpc_noens", "mpc_noreplan", "mpc_noreplan_live", "cf",
] as const;
export type StrategyId = (typeof STRATEGY_IDS)[number];

export function makeStrategy(id: string, mpc: Partial<MPCConfig> = {}): Strategy {
  switch (id) {
    case "none": return new NoIntervention();
    case "random": return new RandomStatic();
    case "greedy": return new NearestFireGreedy();
    case "front": return new NearestFrontGreedy(false);
    case "greedy_prio": return new NearestFireGreedyPrio();
    case "front_prio": return new NearestFrontGreedy(true, "front_prio", "Nearest-front greedy + live threat priority");
    case "risk": return new RiskPrioritised();
    case "mpc": return new OptimisedMPC("mpc", "Optimised MPC", mpc);
    case "mpc_fb": return new OptimisedMPC("mpc_fb", "MPC + firebreak min-cut", { useFirebreaks: true, ...mpc });
    case "mpc_noens": return new OptimisedMPC("mpc_noens", "MPC without ensemble (static risk)", { useEnsemble: false, ...mpc });
    case "mpc_noreplan": return new OptimisedMPC("mpc_noreplan", "MPC plan-once (stale forecast)", { replan: false, liveThreat: false, ...mpc });
    case "mpc_noreplan_live": return new OptimisedMPC("mpc_noreplan_live", "MPC plan-once (live threat)", { replan: false, liveThreat: true, ...mpc });
    case "cf": return new CounterfactualDispatch();
    default: throw new Error(`unknown strategy ${id}`);
  }
}
export const STRATEGY_LABELS: Record<string, string> = {
  none: "No intervention",
  random: "Random static placement",
  greedy: "Nearest-fire greedy",
  front: "Nearest-front greedy",
  greedy_prio: "Nearest-fire greedy + threat prio",
  front_prio: "Nearest-front greedy + threat prio",
  risk: "Risk-prioritised (static map)",
  mpc: "Optimised MPC",
  mpc_fb: "MPC + firebreak min-cut",
  mpc_noens: "MPC without ensemble",
  mpc_noreplan: "MPC plan-once (stale forecast)",
  mpc_noreplan_live: "MPC plan-once (live threat)",
  cf: "Counterfactual dispatch (CRN)",
};
