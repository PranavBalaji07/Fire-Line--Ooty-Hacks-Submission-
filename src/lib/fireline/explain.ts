import { angDiff, DIR_BEARING, DIRS, GRID, type PhysicsParams } from "./config";
import type { Weather } from "./weather";

export interface Factor { name: string; value: number; log: number; note: string }
export interface CellExplanation { p: number; fromDir: string; factors: Factor[]; neighbour: [number, number] }

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/**
 * Exact multiplicative decomposition of the per-step ignition probability of cell c from its most
 * dangerous burning neighbour: p = pBase * f_fuel * f_moist * f_wind * f_slope. log-contributions add up
 * exactly to log p (before clipping). This is a transparent attribution for the physics layer; it is NOT SHAP.
 */
export function explainCell(
  layers: { flam: number[]; tan: number[] },
  ph: PhysicsParams, w: Weather, c: number,
): CellExplanation | null {
  const cy = (c / GRID) | 0, cx = c - cy * GRID;
  const mf = Math.max(1e-6, 1 - w.moisture / ph.moistExt);
  let best: CellExplanation | null = null;
  for (let k = 0; k < 8; k++) {
    const ny = cy - DIRS[k][0], nx = cx - DIRS[k][1]; // neighbour n such that n -> c is direction k
    if (ny < 0 || nx < 0 || ny >= GRID || nx >= GRID) continue;
    const n = ny * GRID + nx;
    const fuel = layers.flam[c];
    if (fuel <= 0) return null;
    const cosT = Math.cos((angDiff(DIR_BEARING[k], w.dir) * Math.PI) / 180);
    const wind = Math.exp(ph.kWind * w.speed * cosT);
    const t = Math.max(-ph.tanClamp, Math.min(ph.tanClamp, layers.tan[n * 8 + k]));
    const slope = Math.exp(ph.kSlope * t);
    const p = ph.pBase * fuel * mf * wind * slope;
    if (!best || p > best.p) {
      best = {
        p: Math.min(1, p), fromDir: COMPASS[(k + 4) % 8], neighbour: [ny, nx],
        factors: [
          { name: "base rate", value: ph.pBase, log: Math.log(ph.pBase), note: "calibration constant p_base" },
          { name: "fuel", value: fuel, log: Math.log(fuel), note: "flammability of the cell's fuel type" },
          { name: "moisture", value: mf, log: Math.log(mf), note: `fuel moisture ${(w.moisture * 100).toFixed(0)} %, RH ${w.rh.toFixed(0)} %` },
          { name: "wind", value: wind, log: Math.log(wind), note: `${w.speed.toFixed(1)} m/s toward ${w.dir.toFixed(0)} deg; spread ${cosT > 0.3 ? "with" : cosT < -0.3 ? "against" : "across"} the wind` },
          { name: "slope", value: slope, log: Math.log(slope), note: `tan(slope) ${t.toFixed(2)} ${t > 0.05 ? "(uphill spread)" : t < -0.05 ? "(downhill spread)" : "(flat)"}` },
        ],
      };
    }
  }
  return best;
}
