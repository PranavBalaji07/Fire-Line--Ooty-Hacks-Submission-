/**
 * STRICTLY FOR CALIBRATION AND EVALUATION ONLY.
 * NEVER import this module from blackout_predict.ts or any inference path.
 */
import fs from "node:fs";
import path from "node:path";
import { GRID, N } from "../config";
import { getAppRoot } from "../worldLoader";
import { dataToEngineRow } from "./types";

export interface CutoffTruth {
  cutoffStep: number;
  burningNow: Uint8Array;
  affectedNow: Uint8Array;
  newAffected3: Uint8Array;
  newAffected6: Uint8Array;
  burnable: Uint8Array;
}

const DEFAULT_TRUTH_PATH = path.join("data", "raw", "blackout", "calibration_truth.csv");

/**
 * Load CAL01 ground truth from calibration_truth.csv into ENGINE row order
 * (engine_row = 63 - data_row, matching World arrays and Simulator state).
 */
export function loadCal01Truth(filePath = DEFAULT_TRUTH_PATH): Map<number, CutoffTruth> {
  const abs = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(/*turbopackIgnore: true*/ getAppRoot(), filePath);
  const raw = fs.readFileSync(/*turbopackIgnore: true*/ abs, "utf-8");
  const lines = raw.split(/\r?\n/);
  if (lines.length < 2) throw new Error(`calibration_truth.csv is empty: ${abs}`);
  const header = lines[0].trim().split(",");
  const idx = (name: string) => {
    const k = header.indexOf(name);
    if (k < 0) throw new Error(`calibration_truth.csv missing column: ${name}`);
    return k;
  };
  const iScen = idx("scenario_id");
  const iCut = idx("cutoff_step");
  const iCell = idx("cell_id");
  const iBurn = idx("burning_now");
  const iAff = idx("affected_now");
  const iNew3 = idx("new_affected_3");
  const iNew6 = idx("new_affected_6");
  const iBurnable = idx("burnable");

  const out = new Map<number, CutoffTruth>();
  let rows = 0;
  for (let li = 1; li < lines.length; li++) {
    const line = lines[li].trim();
    if (!line) continue;
    const cols = line.split(",");
    const scen = cols[iScen];
    if (scen !== "CAL01") throw new Error(`Unexpected scenario_id in calibration_truth.csv: ${scen}`);
    const cutoff = Number(cols[iCut]);
    const cid = cols[iCell];
    const n = Number(cid.slice(1));
    if (!Number.isInteger(n) || n < 0 || n >= N) {
      throw new Error(`Invalid cell_id in calibration_truth.csv: ${cid}`);
    }
    const dataRow = Math.floor(n / GRID);
    const dataCol = n % GRID;
    const engIdx = dataToEngineRow(dataRow, GRID) * GRID + dataCol;

    let ct = out.get(cutoff);
    if (!ct) {
      ct = {
        cutoffStep: cutoff,
        burningNow: new Uint8Array(N),
        affectedNow: new Uint8Array(N),
        newAffected3: new Uint8Array(N),
        newAffected6: new Uint8Array(N),
        burnable: new Uint8Array(N),
      };
      out.set(cutoff, ct);
    }
    ct.burningNow[engIdx] = Number(cols[iBurn]) ? 1 : 0;
    ct.affectedNow[engIdx] = Number(cols[iAff]) ? 1 : 0;
    ct.newAffected3[engIdx] = Number(cols[iNew3]) ? 1 : 0;
    ct.newAffected6[engIdx] = Number(cols[iNew6]) ? 1 : 0;
    ct.burnable[engIdx] = Number(cols[iBurnable]) ? 1 : 0;
    rows++;
  }
  if (rows !== 5 * N) {
    throw new Error(`Expected ${5 * N} rows in calibration_truth.csv, got ${rows}`);
  }
  return out;
}
