import { angDiff, CELL_M, DEFAULT_PHYSICS, DIRS, DIST, GRID, N, PhysicsParams } from "./config";
import { mulberry32 } from "./rng";

/**
 * Static layers, flat [y*GRID+x]. The world is PROCEDURALLY GENERATED (seeded fractal noise):
 * no real datasets were supplied to this build. See docs/DATA_AUDIT.md.
 */
export interface World {
  seed: number;
  elevation: Float32Array;   // m
  slope: Float32Array;       // degrees
  aspect: Float32Array;      // downslope bearing, degrees clockwise from north
  fuel: Uint8Array;          // 0 non-burnable, 1 grass, 2 shrub, 3 forest, 4 settlement
  load: Float32Array;        // fuel load, 0..1
  flam: Float32Array;        // flammability index, 0..1 (0 = cannot burn)
  value: Float32Array;       // value at risk per cell
  risk: Float32Array;        // static susceptibility index 0..1 (heuristic; NOT an ML model)
  tan: Float32Array;         // tan(slope) from cell i toward neighbour k: tan[i*8+k]
  bases: Array<[number, number]>;
  settlements: Array<[number, number, number]>; // y, x, radius
  quality: WorldQuality;
}
export interface WorldQuality {
  layers: Array<{ name: string; unit: string; min: number; max: number; nan: number }>;
  nonBurnableFrac: number;
  fuelCounts: number[];
  checks: Array<{ name: string; ok: boolean }>;
}

function valueNoise(rng: () => number, cells: number): Float32Array {
  const side = cells + 1;
  const lat = new Float32Array(side * side);
  for (let i = 0; i < lat.length; i++) lat[i] = rng();
  const out = new Float32Array(N);
  const sm = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < GRID; y++) {
    const fy = (y / GRID) * cells, iy = Math.floor(fy), ty = sm(fy - iy);
    for (let x = 0; x < GRID; x++) {
      const fx = (x / GRID) * cells, ix = Math.floor(fx), tx = sm(fx - ix);
      const a = lat[iy * side + ix], b = lat[iy * side + ix + 1];
      const c = lat[(iy + 1) * side + ix], d = lat[(iy + 1) * side + ix + 1];
      out[y * GRID + x] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    }
  }
  return out;
}

function fbm(seed: number): Float32Array {
  const rng = mulberry32(seed);
  const out = new Float32Array(N);
  const octs: Array<[number, number]> = [[3, 1], [6, 0.55], [12, 0.28], [24, 0.12]];
  for (const [cells, w] of octs) {
    const n = valueNoise(rng, cells);
    for (let i = 0; i < N; i++) out[i] += n[i] * w;
  }
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < N; i++) { lo = Math.min(lo, out[i]); hi = Math.max(hi, out[i]); }
  for (let i = 0; i < N; i++) out[i] = (out[i] - lo) / (hi - lo);
  return out;
}

const FUEL_FLAM = [0, 1.0, 0.85, 0.65, 0.5];
const SETTLEMENTS: Array<[number, number, number]> = [[30, 53, 3], [50, 40, 2], [12, 46, 2]];
const BASES: Array<[number, number]> = [[50, 8], [14, 8]];

const cache = new Map<number, World>();

export function buildWorld(seed = 7, physics: PhysicsParams = DEFAULT_PHYSICS): World {
  const hit = cache.get(seed);
  if (hit) return hit;
  const e01 = fbm(seed * 101 + 1);
  const veg = fbm(seed * 101 + 2);
  const dens = fbm(seed * 101 + 3);
  const elevation = new Float32Array(N);
  for (let i = 0; i < N; i++) elevation[i] = 400 + 650 * e01[i];

  const sorted = Array.from(elevation).sort((a, b) => a - b);
  const waterLevel = sorted[Math.floor(N * 0.035)];
  const rockLevel = sorted[Math.floor(N * 0.985)];

  const fuel = new Uint8Array(N);
  const load = new Float32Array(N);
  const value = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const v = veg[i];
    fuel[i] = v < 0.38 ? 1 : v < 0.64 ? 2 : 3;
    if (elevation[i] <= waterLevel || elevation[i] >= rockLevel) fuel[i] = 0;
    const base = fuel[i] === 1 ? 0.25 : fuel[i] === 2 ? 0.55 : 0.9;
    load[i] = fuel[i] === 0 ? 0 : Math.min(1, Math.max(0.05, base * (0.75 + 0.5 * dens[i])));
    value[i] = fuel[i] === 0 ? 0 : 0.1 + 0.4 * load[i];
  }
  const settlements = SETTLEMENTS;
  for (const [sy, sx, r] of settlements) {
    for (let y = sy - r; y <= sy + r; y++)
      for (let x = sx - r; x <= sx + r; x++) {
        if (y < 0 || x < 0 || y >= GRID || x >= GRID) continue;
        if (Math.hypot(y - sy, x - sx) <= r + 0.3) {
          const i = y * GRID + x;
          fuel[i] = 4; load[i] = 0.4; value[i] = 10;
        }
      }
  }
  for (const [by, bx] of BASES)
    for (let y = by - 1; y <= by + 1; y++)
      for (let x = bx - 1; x <= bx + 1; x++) {
        const i = y * GRID + x;
        fuel[i] = 1; load[i] = 0.2; value[i] = 0.1;
      }

  const slope = new Float32Array(N), aspect = new Float32Array(N);
  const tan = new Float32Array(N * 8);
  for (let y = 0; y < GRID; y++)
    for (let x = 0; x < GRID; x++) {
      const i = y * GRID + x;
      const yl = Math.max(0, y - 1), yh = Math.min(GRID - 1, y + 1);
      const xl = Math.max(0, x - 1), xh = Math.min(GRID - 1, x + 1);
      const gy = (elevation[yh * GRID + x] - elevation[yl * GRID + x]) / ((yh - yl) * CELL_M);
      const gx = (elevation[y * GRID + xh] - elevation[y * GRID + xl]) / ((xh - xl) * CELL_M);
      slope[i] = (Math.atan(Math.hypot(gx, gy)) * 180) / Math.PI;
      aspect[i] = ((Math.atan2(-gx, gy) * 180) / Math.PI + 360) % 360;
      for (let k = 0; k < 8; k++) {
        const ny = y + DIRS[k][0], nx = x + DIRS[k][1];
        if (ny < 0 || nx < 0 || ny >= GRID || nx >= GRID) continue;
        tan[i * 8 + k] = (elevation[ny * GRID + nx] - elevation[i]) / (DIST[k] * CELL_M);
      }
    }

  const flam = new Float32Array(N);
  const risk = new Float32Array(N);
  let rmax = 0;
  for (let i = 0; i < N; i++) {
    flam[i] = FUEL_FLAM[fuel[i]] * (0.85 + 0.3 * dens[i]);
    risk[i] = flam[i] * (0.6 + 0.4 * load[i]) * (1 + slope[i] / 45);
    rmax = Math.max(rmax, risk[i]);
  }
  for (let i = 0; i < N; i++) risk[i] /= rmax;

  const world: World = {
    seed, elevation, slope, aspect, fuel, load, flam, value, risk, tan,
    bases: BASES, settlements, quality: { layers: [], nonBurnableFrac: 0, fuelCounts: [], checks: [] },
  };
  world.quality = assessQuality(world);
  void physics;
  cache.set(seed, world);
  return world;
}

function assessQuality(w: World): WorldQuality {
  const L: Array<[string, string, ArrayLike<number>]> = [
    ["elevation", "m", w.elevation], ["slope", "deg", w.slope], ["aspect", "deg", w.aspect],
    ["fuel_load", "0-1", w.load], ["flammability", "0-1", w.flam], ["value_at_risk", "rel.", w.value],
    ["risk_index", "0-1", w.risk], ["fuel_type", "class", w.fuel],
  ];
  const layers = L.map(([name, unit, a]) => {
    let min = Infinity, max = -Infinity, nan = 0;
    for (let i = 0; i < a.length; i++) {
      const v = a[i];
      if (!Number.isFinite(v)) { nan++; continue; }
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return { name, unit, min, max, nan };
  });
  const fuelCounts = [0, 0, 0, 0, 0];
  for (let i = 0; i < N; i++) fuelCounts[w.fuel[i]]++;
  const get = (n: string) => layers.find((l) => l.name === n)!;
  const checks = [
    { name: "no NaN/Inf in any layer", ok: layers.every((l) => l.nan === 0) },
    { name: "slope within [0, 60] deg", ok: get("slope").min >= 0 && get("slope").max <= 60 },
    { name: "flammability/load/risk within [0, 1.3]", ok: get("flammability").max <= 1.3 && get("fuel_load").max <= 1 && get("risk_index").max <= 1 },
    { name: "aspect within [0, 360)", ok: get("aspect").min >= 0 && get("aspect").max < 360 },
    { name: "bases on burnable ground", ok: w.bases.every(([y, x]) => w.fuel[y * GRID + x] !== 0) },
    { name: "tan(slope) antisymmetric (i->j = -(j->i))", ok: Math.abs(w.tan[(10 * GRID + 10) * 8 + 2] + w.tan[(10 * GRID + 11) * 8 + 6]) < 1e-4 },
  ];
  return { layers, nonBurnableFrac: fuelCounts[0] / N, fuelCounts, checks };
}

/** Nearest burnable cell (spiral search) to (y, x). */
export function nearestBurnable(w: World, y: number, x: number): number {
  for (let r = 0; r < GRID; r++)
    for (let yy = y - r; yy <= y + r; yy++)
      for (let xx = x - r; xx <= x + r; xx++) {
        if (yy < 0 || xx < 0 || yy >= GRID || xx >= GRID) continue;
        if (Math.max(Math.abs(yy - y), Math.abs(xx - x)) !== r) continue;
        const i = yy * GRID + xx;
        if (w.fuel[i] !== 0) return i;
      }
  return y * GRID + x;
}

export { angDiff };
