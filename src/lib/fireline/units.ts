import { cheb, DIRS, GRID, STATE, UNIT_TYPES } from "./config";
import { findPath, stepCost } from "./pathfinding";
import type { SimAction, Simulator } from "./sim";
import type { World } from "./world";

export type UnitStatus = "idle" | "moving" | "suppressing" | "cooldown";
export interface Target { y: number; x: number; kind: "suppress" | "break"; cells?: number[] }

export interface Unit {
  id: number;
  type: string;
  label?: string;
  y: number;
  x: number;
  status: UnitStatus;
  speed: number;
  capacity: number;
  reach: number;
  cooldownSteps: number;
  breakFactor: number;
  remainingCooldown: number;
  target: Target | null;
  reason: string;
  path: number[] | null;
  budget: number;
  distance: number;      // cells travelled (geometric)
  actions: number;
  cellsTreated: number;
  lastMove: number;      // geometric cells moved in the last step (for tests)
}

export interface UnitOverride {
  id?: number;
  label?: string;
  type?: string;
  y: number;
  x: number;
  speed: number;
  capacity: number;
  reach?: number;
  cooldownSteps: number;
  breakFactor?: number;
}

/** Build a heterogeneous fleet with per-unit parameter overrides (default makeFleet stays unchanged). */
export function makeFleetFromOverrides(overrides: readonly UnitOverride[]): Unit[] {
  const base = UNIT_TYPES.engine;
  return overrides.map((o, idx) => ({
    id: o.id ?? idx,
    type: o.type ?? "engine",
    label: o.label,
    y: o.y,
    x: o.x,
    status: "idle",
    speed: o.speed,
    capacity: o.capacity,
    reach: o.reach ?? base.reach,
    cooldownSteps: Math.max(1, Math.ceil(o.cooldownSteps)),
    breakFactor: o.breakFactor ?? base.breakFactor,
    remainingCooldown: 0,
    target: null,
    reason: "",
    path: null,
    budget: 0,
    distance: 0,
    actions: 0,
    cellsTreated: 0,
    lastMove: 0,
  }));
}

export function makeFleet(counts: Record<string, number>, bases: Array<[number, number]>): Unit[] {
  const units: Unit[] = [];
  let id = 0;
  for (const type of Object.keys(counts)) {
    const t = UNIT_TYPES[type];
    if (!t) continue;
    for (let n = 0; n < counts[type]; n++) {
      const [y, x] = bases[id % bases.length];
      units.push({
        id: id++, type, y, x, status: "idle", speed: t.speed, capacity: t.capacity, reach: t.reach,
        cooldownSteps: t.cooldown, breakFactor: t.breakFactor, remainingCooldown: 0, target: null, reason: "",
        path: null, budget: 0, distance: 0, actions: 0, cellsTreated: 0, lastMove: 0,
      });
    }
  }
  return units;
}

export function setTarget(u: Unit, t: Target | null, reason: string): void {
  u.target = t; u.reason = reason; u.path = null;
}

export function validTarget(u: Unit, sim: Simulator): boolean {
  const t = u.target;
  if (!t) return false;
  if (t.kind === "suppress") return sim.state[t.y * GRID + t.x] === STATE.BURNING;
  return (t.cells ?? []).some((c) => sim.state[c] === STATE.UNBURNED);
}

/**
 * Advance every unit one step and return the resulting actions. ALL unit constraints live here:
 * movement budget (speed), reach, capacity, cooldown. Units never modify the simulator directly.
 * `priority` ranks burning cells to extinguish first (defaults to number of unburned neighbours).
 */
export function stepUnits(units: Unit[], sim: Simulator, world: World, priority: Float32Array | null): SimAction[] {
  const actions: SimAction[] = [];
  const claimed = new Set<number>();
  for (const u of units) {
    u.lastMove = 0;
    if (u.remainingCooldown > 0) { u.remainingCooldown--; u.status = "cooldown"; continue; }
    const act = chooseAction(u, sim, priority, claimed);
    if (act) {
      actions.push(act);
      for (const c of act.cells) claimed.add(c);
      u.actions++; u.cellsTreated += act.cells.length; u.remainingCooldown = u.cooldownSteps; u.status = "suppressing";
      continue;
    }
    if (u.target) move(u, sim, world); else u.status = "idle";
  }
  return actions;
}

function inReach(u: Unit, c: number): boolean {
  const y = (c / GRID) | 0, x = c - y * GRID;
  return cheb(u.y, u.x, y, x) <= u.reach;
}

function chooseAction(u: Unit, sim: Simulator, priority: Float32Array | null, claimed: Set<number>): SimAction | null {
  if (u.target?.kind === "break") {
    const cap = Math.max(1, Math.floor(u.capacity * u.breakFactor));
    const cells = (u.target.cells ?? []).filter((c) => sim.state[c] === STATE.UNBURNED && !claimed.has(c) && inReach(u, c)).slice(0, cap);
    return cells.length ? { kind: "break", cells } : null;
  }
  const cands: Array<[number, number]> = [];
  for (let dy = -u.reach; dy <= u.reach; dy++)
    for (let dx = -u.reach; dx <= u.reach; dx++) {
      const y = u.y + dy, x = u.x + dx;
      if (y < 0 || x < 0 || y >= GRID || x >= GRID) continue;
      const c = y * GRID + x;
      if (sim.state[c] !== STATE.BURNING || claimed.has(c)) continue;
      let score = priority ? priority[c] : 0;
      if (!priority || score <= 0) {
        for (const [ny, nx] of DIRS) {
          const yy = y + ny, xx = x + nx;
          if (yy >= 0 && xx >= 0 && yy < GRID && xx < GRID && sim.state[yy * GRID + xx] === STATE.UNBURNED) score += 1;
        }
        score *= 1e-6; // fallback ranking, always below an explicit priority
      }
      cands.push([c, score]);
    }
  if (!cands.length) return null;
  cands.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return { kind: "suppress", cells: cands.slice(0, u.capacity).map((c) => c[0]) };
}

function move(u: Unit, sim: Simulator, world: World): void {
  const t = u.target!;
  const here = u.y * GRID + u.x;
  const blocked = u.path && u.path.length > 0 && sim.state[u.path[0]] === STATE.BURNING;
  if (!u.path || blocked) u.path = findPath(world, sim, here, t.y, t.x, u.reach);
  if (!u.path || u.path.length === 0) { u.status = "idle"; u.budget = 0; return; }
  u.budget = Math.min(u.budget + u.speed, 2 * u.speed);
  let moved = false;
  while (u.path.length) {
    const next = u.path[0];
    const ny = (next / GRID) | 0, nx = next - ny * GRID;
    const dy = ny - u.y, dx = nx - u.x;
    const k = DIRS.findIndex(([a, b]) => a === dy && b === dx);
    const cost = k >= 0 ? stepCost(world, u.y * GRID + u.x, k) : Math.hypot(dy, dx);
    if (u.budget < cost) break;
    if (sim.state[next] === STATE.BURNING) { u.path = null; break; }
    u.budget -= cost;
    u.distance += Math.hypot(dy, dx); u.lastMove += Math.hypot(dy, dx);
    u.y = ny; u.x = nx; moved = true;
    u.path.shift();
  }
  if (u.path && u.path.length === 0) u.budget = 0;
  u.status = moved || (u.path && u.path.length > 0) ? "moving" : "idle";
}
