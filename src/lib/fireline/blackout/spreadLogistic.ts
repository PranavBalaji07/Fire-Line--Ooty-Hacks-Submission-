import fs from "node:fs";
import path from "node:path";
import { CELL_M, DIR_BEARING, DIRS, DIST, GRID, N, angDiff } from "../config";
import type { World } from "../world";
import { getAppRoot } from "../worldLoader";

export interface SpreadModelDoc {
  schema_version: number;
  source: "real" | "benchmark" | "synthetic";
  model_type: "logistic";
  selected_model: string;
  selection_note: string;
  generated_at: string;
  features: string[];
  means: number[];
  stds: number[];
  intercept_std: number;
  coef_std: number[];
  intercept_raw: number;
  coef_raw: number[];
  p_at_mean: number;
  cv_metrics: Record<string, unknown>;
}

const DEFAULT_SPREAD_MODEL_PATH = path.join("data", "export", "spread_model.json");

let cached: { path: string; mtimeMs: number; doc: SpreadModelDoc } | null = null;

export function loadSpreadModel(filePath = DEFAULT_SPREAD_MODEL_PATH): SpreadModelDoc {
  const abs = path.isAbsolute(filePath) ? filePath : path.resolve(/*turbopackIgnore: true*/ getAppRoot(), filePath);
  const stat = fs.statSync(/*turbopackIgnore: true*/ abs);
  if (cached && cached.path === abs && cached.mtimeMs === stat.mtimeMs) return cached.doc;
  const doc = JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ abs, "utf-8")) as SpreadModelDoc;
  if (!doc || doc.model_type !== "logistic" || !Array.isArray(doc.coef_raw) || doc.coef_raw.length !== 5) {
    throw new Error(`Invalid spread_model.json at ${abs}`);
  }
  cached = { path: abs, mtimeMs: stat.mtimeMs, doc };
  return doc;
}

export function sigmoid(x: number): number {
  if (x >= 35) return 1;
  if (x <= -35) return 0;
  return 1 / (1 + Math.exp(-x));
}

/**
 * Precompute the static logit for every (source cell i, Moore neighbour k) pair:
 *   b0 + b_fuel*fuel_load[j] + b_moist*moisture[j] + b_slope*slope_deg(i->j) + b_dist*distance_m[k]
 * Non-burnable target cells store -100 so sigmoid returns 0.
 * Order matches historical_transitions.csv features:
 *   [fuel_density, moisture, slope_deg, wind_toward_target_ms, distance_m]
 */
export function precomputeStaticLogits(world: World, model: SpreadModelDoc): Float32Array {
  const out = new Float32Array(N * 8).fill(-100);
  const [bFuel, bMoist, bSlope, , bDist] = model.coef_raw;
  const b0 = model.intercept_raw;
  const distM = DIST.map((d) => d * CELL_M);
  const RAD_TO_DEG = 180 / Math.PI;

  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const i = y * GRID + x;
      for (let k = 0; k < 8; k++) {
        const ny = y + DIRS[k][0];
        const nx = x + DIRS[k][1];
        if (ny < 0 || nx < 0 || ny >= GRID || nx >= GRID) continue;
        const j = ny * GRID + nx;
        if (world.fuel[j] === 0 || world.flam[j] <= 0) continue;
        const slopeDeg = Math.atan(world.tan[i * 8 + k]) * RAD_TO_DEG;
        const moist = world.moisture ? world.moisture[j] : 0.25;
        out[i * 8 + k] =
          b0 +
          bFuel * world.load[j] +
          bMoist * moist +
          bSlope * slopeDeg +
          bDist * distM[k];
      }
    }
  }
  return out;
}

/**
 * Wind-toward-target term (b_wind * speed_ms * cos(theta)) for each Moore direction.
 * Uses wind-toward bearing in degrees clockwise from north (engine convention).
 * Set flipOrientation=true ONLY for the orientation-convention regression test.
 */
export function windLogitTerms(
  windSpeedMs: number,
  windTowardDeg: number,
  bWind: number,
  flipOrientation = false,
): Float32Array {
  const out = new Float32Array(8);
  const dirEff = flipOrientation ? (180 - windTowardDeg + 360) % 360 : windTowardDeg;
  for (let k = 0; k < 8; k++) {
    const cosAng = Math.cos((angDiff(DIR_BEARING[k], dirEff) * Math.PI) / 180);
    out[k] = bWind * windSpeedMs * cosAng;
  }
  return out;
}
