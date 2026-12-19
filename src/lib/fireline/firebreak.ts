import { DIRS, GRID, N, STATE } from "./config";
import type { Forecast } from "./forecast";
import type { Simulator } from "./sim";
import type { World } from "./world";

const INF = 1e9;

class Dinic {
  head: Int32Array;
  nxt: number[] = [];
  to: number[] = [];
  cap: number[] = [];
  level: Int32Array;
  it: Int32Array;
  constructor(public n: number) {
    this.head = new Int32Array(n).fill(-1);
    this.level = new Int32Array(n);
    this.it = new Int32Array(n);
  }
  add(u: number, v: number, c: number): void {
    this.to.push(v); this.cap.push(c); this.nxt.push(this.head[u]); this.head[u] = this.to.length - 1;
    this.to.push(u); this.cap.push(0); this.nxt.push(this.head[v]); this.head[v] = this.to.length - 1;
  }
  bfs(s: number, t: number): boolean {
    this.level.fill(-1); this.level[s] = 0;
    const q = [s];
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      for (let e = this.head[u]; e >= 0; e = this.nxt[e])
        if (this.cap[e] > 0 && this.level[this.to[e]] < 0) { this.level[this.to[e]] = this.level[u] + 1; q.push(this.to[e]); }
    }
    return this.level[t] >= 0;
  }
  dfs(u: number, t: number, f: number): number {
    if (u === t) return f;
    for (; this.it[u] >= 0; this.it[u] = this.nxt[this.it[u]]) {
      const e = this.it[u];
      const v = this.to[e];
      if (this.cap[e] > 0 && this.level[v] === this.level[u] + 1) {
        const d = this.dfs(v, t, Math.min(f, this.cap[e]));
        if (d > 0) { this.cap[e] -= d; this.cap[e ^ 1] += d; return d; }
      }
    }
    return 0;
  }
  maxflow(s: number, t: number, limit: number): number {
    let flow = 0;
    while (flow <= limit && this.bfs(s, t)) {
      this.it.set(this.head);
      let f: number;
      while ((f = this.dfs(s, t, INF)) > 0) { flow += f; if (flow > limit) break; }
    }
    return flow;
  }
  reachable(s: number): Uint8Array {
    const seen = new Uint8Array(this.n); seen[s] = 1;
    const q = [s];
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      for (let e = this.head[u]; e >= 0; e = this.nxt[e])
        if (this.cap[e] > 0 && !seen[this.to[e]]) { seen[this.to[e]] = 1; q.push(this.to[e]); }
    }
    return seen;
  }
}

export interface FirebreakPlan { cells: number[]; protectedThreatened: number; cutSize: number }

/**
 * Minimum VERTEX cut between the fire front and the threatened protected set on the spread graph.
 * Nodes: cells with forecast burn_prob >= regionThresh (unburned, burnable). Cutting a cell costs 1
 * (settlement cells cost 1000: never cut). Source = region cells adjacent to fire; sink = settlement
 * cells with burn_prob >= protThresh. Returns [] if nothing is threatened or the cut exceeds maxCells.
 */
export function planFirebreak(sim: Simulator, world: World, fc: Forecast, maxCells = 30, regionThresh = 0.05, protThresh = 0.03): FirebreakPlan {
  const inReg = new Uint8Array(N);
  const prot: number[] = [];
  for (let i = 0; i < N; i++) {
    if (sim.state[i] !== STATE.UNBURNED || world.flam[i] <= 0) continue;
    const isProt = world.value[i] >= 5 && fc.burnProb[i] >= protThresh;
    if (fc.burnProb[i] >= regionThresh || isProt) inReg[i] = 1;
    if (isProt) prot.push(i);
  }
  if (!prot.length) return { cells: [], protectedThreatened: 0, cutSize: 0 };
  const S = 2 * N, T = 2 * N + 1;
  const g = new Dinic(2 * N + 2);
  const isFront = (i: number) => {
    const y = (i / GRID) | 0, x = i - y * GRID;
    for (const [dy, dx] of DIRS) {
      const yy = y + dy, xx = x + dx;
      if (yy >= 0 && xx >= 0 && yy < GRID && xx < GRID && sim.state[yy * GRID + xx] === STATE.BURNING) return true;
    }
    return false;
  };
  for (let i = 0; i < N; i++) {
    if (!inReg[i]) continue;
    g.add(2 * i, 2 * i + 1, world.value[i] >= 5 ? 1000 : 1);
    if (isFront(i)) g.add(S, 2 * i, INF);
    const y = (i / GRID) | 0, x = i - y * GRID;
    for (const [dy, dx] of DIRS) {
      const yy = y + dy, xx = x + dx;
      if (yy < 0 || xx < 0 || yy >= GRID || xx >= GRID) continue;
      const j = yy * GRID + xx;
      if (inReg[j]) g.add(2 * i + 1, 2 * j, INF);
    }
  }
  for (const p of prot) g.add(2 * p + 1, T, INF);
  const flow = g.maxflow(S, T, maxCells);
  if (flow > maxCells) return { cells: [], protectedThreatened: prot.length, cutSize: flow };
  const seen = g.reachable(S);
  const cells: number[] = [];
  for (let i = 0; i < N; i++) if (inReg[i] && seen[2 * i] && !seen[2 * i + 1]) cells.push(i);
  return { cells, protectedThreatened: prot.length, cutSize: flow };
}
