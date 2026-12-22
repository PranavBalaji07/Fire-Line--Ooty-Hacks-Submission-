/**
 * FIRELINE shared configuration and conventions.
 *
 * Array convention: flat Float32Array/Uint8Array of length N = GRID*GRID, index = y*GRID + x.
 *   y = row (0 = north edge), x = column (0 = west edge).  Time series are indexed [t].
 * Angle convention (single, used everywhere):
 *   direction = bearing in degrees, clockwise from north (0 = N, 90 = E, 180 = S, 270 = W).
 *   WIND direction = the direction the wind blows TOWARD (so dir 90 = wind blowing east).
 */
export const GRID = 64;
export const N = GRID * GRID;
export const CELL_M = 100;
export const CELL_HA = (CELL_M * CELL_M) / 10000; // 1 ha per cell
export const DT_MIN = 10;

/** Moore neighbourhood offsets [dy, dx]. */
export const DIRS: ReadonlyArray<readonly [number, number]> = [
  [-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1],
];
export const DIST: ReadonlyArray<number> = DIRS.map(([dy, dx]) => Math.hypot(dy, dx));

const DEG = Math.PI / 180;

/** Bearing (deg clockwise from north) of a displacement (dy, dx); y grows southward. */
export function bearingDeg(dy: number, dx: number): number {
  return ((Math.atan2(dx, -dy) / DEG) + 360) % 360;
}
/** Unit displacement [dy, dx] for a bearing in degrees. */
export function bearingVec(deg: number): [number, number] {
  return [-Math.cos(deg * DEG), Math.sin(deg * DEG)];
}
/** Bearing of each Moore direction. */
export const DIR_BEARING: ReadonlyArray<number> = DIRS.map(([dy, dx]) => bearingDeg(dy, dx));
export function angDiff(a: number, b: number): number {
  return ((a - b + 540) % 360) - 180;
}
export function octile(ay: number, ax: number, by: number, bx: number): number {
  const dy = Math.abs(ay - by), dx = Math.abs(ax - bx);
  return Math.max(dy, dx) + (Math.SQRT2 - 1) * Math.min(dy, dx);
}
export function cheb(ay: number, ax: number, by: number, bx: number): number {
  return Math.max(Math.abs(ay - by), Math.abs(ax - bx));
}

export interface PhysicsParams {
  pBase: number;      // base per-neighbour ignition probability per step
  kWind: number;      // f_wind = exp(kWind * speed[m/s] * cos(theta))
  kSlope: number;     // f_slope = exp(kSlope * clamp(tan(slope along direction)))
  tanClamp: number;   // bound on tan(slope)
  moistExt: number;   // moisture of extinction: f_moist = max(0, 1 - m / moistExt)
  burnMin: number;    // min burn duration (steps)
  burnPerLoad: number;// extra burn steps per unit fuel load
  spotting: boolean;  // rare downwind ember jumps
  pSpot: number;      // per burning cell per step at 10 m/s wind
  spotMin: number;
  spotMax: number;
  spotIgnite: number; // probability an ember landing on unburned fuel ignites it
  riskPrior?: { gamma: number }; // hybrid ML/heuristic risk prior exponent (0 = off / bit-identical)
  spreadModel?: "analytic" | "logistic"; // default "analytic" keeps golden tests bit-identical
  logisticModel?: {
    interceptRaw: number;
    coefRaw: [number, number, number, number, number]; // [fuel, moisture, slope_deg, wind_toward_ms, distance_m]
    speedScale?: number; // additive logit offset calibrated on CAL01
    burnDuration?: number; // optional fixed burn duration (steps)
    burnDist?: "fixed" | "uniform" | "geometric"; // optional burn-duration distribution (default "fixed")
    neighbourCombine?: "noisy_or" | "max" | "damped"; // optional multi-neighbour rule (default "noisy_or")
    neighbourDamp?: number; // damping exponent for "damped" noisy-OR: 1 - (prod(1-p))^damp
    moistureScale?: number; // optional sensitivity to step humidity/temp moisture anomaly (default 0)
    flipWindOrientation?: boolean; // ONLY for orientation-convention regression test
  };
}
export const DEFAULT_PHYSICS: PhysicsParams = {
  pBase: 0.13, kWind: 0.09, kSlope: 2.2, tanClamp: 0.8, moistExt: 0.35,
  burnMin: 2, burnPerLoad: 5, spotting: false, pSpot: 0.01, spotMin: 3, spotMax: 7, spotIgnite: 0.35,
  riskPrior: { gamma: 0 },
};

export interface UnitType {
  label: string;
  speed: number;      // effective off-road movement budget, cells per 10-min step
  capacity: number;   // cells treated per action
  reach: number;      // Chebyshev action radius, cells
  cooldown: number;   // steps of cooldown after each action
  breakFactor: number;// firebreak construction is slower: capacity * breakFactor cells/action
}
export const UNIT_TYPES: Record<string, UnitType> = {
  engine: { label: "Fire engine", speed: 5, capacity: 4, reach: 2, cooldown: 1, breakFactor: 0.5 },
  crew: { label: "Hand crew", speed: 2.5, capacity: 6, reach: 1, cooldown: 2, breakFactor: 0.7 },
};

export const STATE = { UNBURNED: 0, BURNING: 1, BURNT: 2, SUPPRESSED: 3, FIREBREAK: 4 } as const;
export const STATE_NAMES = ["unburned", "burning", "burnt out", "suppressed", "firebreak"];

export const FUEL_NAMES = ["non-burnable", "grass", "shrub", "forest", "settlement"];
