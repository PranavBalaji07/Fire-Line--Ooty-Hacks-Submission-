import { cheb, DIRS, DIST, GRID, N, octile, STATE } from "./config";
import type { Simulator } from "./sim";
import type { World } from "./world";

export function stepCost(world: World, i: number, k: number): number {
  return DIST[k] * (1 + 1.5 * Math.max(0, world.tan[i * 8 + k]));
}

/** Passable for ground units: not water/rock and not currently burning. */
export function passable(world: World, sim: Simulator, c: number): boolean {
  return world.fuel[c] !== 0 && sim.state[c] !== STATE.BURNING;
}

/**
 * A* on the 8-connected grid. Cost = distance * (1 + 1.5*uphill tan); burning cells are blocked.
 * Goal: any passable cell within Chebyshev `reach` of target. Returns cell indices (start excluded) or null.
 */
export function findPath(world: World, sim: Simulator, start: number, ty: number, tx: number, reach: number): number[] | null {
  const sy = (start / GRID) | 0, sx = start - sy * GRID;
  if (cheb(sy, sx, ty, tx) <= reach) return [];
  const g = new Float32Array(N).fill(Infinity);
  const parent = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const heap: Array<[number, number]> = [];
  const push = (f: number, c: number) => {
    heap.push([f, c]);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]]; i = p;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
      }
    }
    return top;
  };
  const h = (y: number, x: number) => Math.max(0, octile(y, x, ty, tx) - reach * Math.SQRT2);
  g[start] = 0;
  push(h(sy, sx), start);
  while (heap.length) {
    const [, c] = pop();
    if (closed[c]) continue;
    closed[c] = 1;
    const y = (c / GRID) | 0, x = c - y * GRID;
    if (cheb(y, x, ty, tx) <= reach) {
      const path: number[] = [];
      for (let p = c; p !== start; p = parent[p]) path.push(p);
      return path.reverse();
    }
    for (let k = 0; k < 8; k++) {
      const ny = y + DIRS[k][0], nx = x + DIRS[k][1];
      if (ny < 0 || nx < 0 || ny >= GRID || nx >= GRID) continue;
      const j = ny * GRID + nx;
      if (closed[j] || !passable(world, sim, j)) continue;
      const ng = g[c] + stepCost(world, c, k);
      if (ng < g[j]) { g[j] = ng; parent[j] = c; push(ng + h(ny, nx), j); }
    }
  }
  return null;
}
