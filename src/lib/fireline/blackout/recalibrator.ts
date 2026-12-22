/**
 * Runtime forecast recalibration (STRICTLY reads stored coefficients only; never reads truth CSV).
 */
import fs from "node:fs";
import path from "node:path";
import { N } from "../config";
import { getAppRoot } from "../worldLoader";
import type { CutoffForecast } from "./types";
import type { World } from "../world";

export interface HorizonLogitCal {
  a: number;
  b: number;
  eps: number;
  keepZero: boolean;
  threshold: number;
}

export interface HorizonIsoKnot {
  x: number;
  y: number;
}

export interface RecalibrationDoc {
  schemaVersion: number;
  method: "logit" | "isotonic" | "none";
  calibratedOn: string;
  applyToCurrentState: boolean;
  applyToBurning?: boolean;
  applyToAffected?: boolean;
  applyToNew3?: boolean;
  applyToNew6?: boolean;
  new3: HorizonLogitCal;
  new6: HorizonLogitCal;
  burning?: HorizonLogitCal;
  affected?: HorizonLogitCal;
  isotonicNew3?: HorizonIsoKnot[];
  isotonicNew6?: HorizonIsoKnot[];
  note: string;
}

export function logit(p: number, eps = 1e-4): number {
  const c = Math.max(eps, Math.min(1 - eps, p));
  return Math.log(c / (1 - c));
}

export function sigmoid(x: number): number {
  if (x >= 35) return 1;
  if (x <= -35) return 0;
  return 1 / (1 + Math.exp(-x));
}

export function applyLogitCal(p: number, cal: HorizonLogitCal): number {
  if (!Number.isFinite(p) || p <= 0) return cal.keepZero ? 0 : sigmoid(cal.a + cal.b * logit(0, cal.eps));
  if (p >= 1) return sigmoid(cal.a + cal.b * logit(1, cal.eps));
  return sigmoid(cal.a + cal.b * logit(p, cal.eps));
}

export function applyIsotonicCal(p: number, knots: readonly HorizonIsoKnot[]): number {
  if (!knots.length) return p;
  if (p <= knots[0].x) return knots[0].y;
  const last = knots[knots.length - 1];
  if (p >= last.x) return last.y;
  for (let i = 1; i < knots.length; i++) {
    if (p <= knots[i].x) {
      const a = knots[i - 1];
      const b = knots[i];
      const t = (p - a.x) / Math.max(1e-9, b.x - a.x);
      return a.y + t * (b.y - a.y);
    }
  }
  return last.y;
}

/**
 * Apply stored recalibration to a CutoffForecast and strictly re-enforce all probability axioms:
 *  - finite and in [0, 1]
 *  - non-burnable cells = 0
 *  - pAffectedNow >= pBurningNow
 *  - pNew6 + pAffectedNow <= 1  (axiom: newly-affected cells are unaffected at cutoff)
 *  - pNew6 >= pNew3
 */
export function applyForecastRecalibration(
  world: World,
  fc: CutoffForecast,
  doc: RecalibrationDoc,
): CutoffForecast {
  const pbOut = Float32Array.from(fc.pBurningNow);
  const paOut = Float32Array.from(fc.pAffectedNow);
  const n3Out = new Float32Array(N);
  const n6Out = new Float32Array(N);

  for (let i = 0; i < N; i++) {
    if (world.fuel[i] === 0 || world.flam[i] <= 0) {
      pbOut[i] = 0;
      paOut[i] = 0;
      n3Out[i] = 0;
      n6Out[i] = 0;
      continue;
    }
    const useB = Boolean(doc.applyToBurning ?? doc.applyToCurrentState);
    const useA = Boolean(doc.applyToAffected ?? doc.applyToCurrentState);
    const useN3 = doc.applyToNew3 ?? (doc.method !== "none");
    const useN6 = doc.applyToNew6 ?? (doc.method !== "none");
    if (useB && doc.burning && doc.method === "logit") {
      pbOut[i] = applyLogitCal(fc.pBurningNow[i], doc.burning);
    }
    if (useA && doc.affected && doc.method === "logit") {
      paOut[i] = applyLogitCal(fc.pAffectedNow[i], doc.affected);
    }
    const pb = Math.max(0, Math.min(1, Number.isFinite(pbOut[i]) ? pbOut[i] : 0));
    const pa = Math.max(pb, Math.min(1, Number.isFinite(paOut[i]) ? paOut[i] : 0));
    pbOut[i] = pb;
    paOut[i] = pa;

    let p3 = fc.pNewAffected3[i];
    let p6 = fc.pNewAffected6[i];
    if (doc.method === "logit") {
      if (useN3) p3 = applyLogitCal(p3, doc.new3);
      if (useN6) p6 = applyLogitCal(p6, doc.new6);
    } else if (doc.method === "isotonic" && doc.isotonicNew3 && doc.isotonicNew6) {
      if (useN3) p3 = applyIsotonicCal(p3, doc.isotonicNew3);
      if (useN6) p6 = applyIsotonicCal(p6, doc.isotonicNew6);
    }
    // Enforce exact joint axioms: pNew >= 0, pNew6 <= 1 - pAffected, pNew3 <= pNew6
    const cap = Math.max(0, 1 - pa);
    const n6 = Math.max(0, Math.min(cap, Number.isFinite(p6) ? p6 : 0));
    const n3 = Math.max(0, Math.min(n6, Number.isFinite(p3) ? p3 : 0));
    n3Out[i] = n3;
    n6Out[i] = n6;
  }

  return {
    ...fc,
    pBurningNow: pbOut,
    pAffectedNow: paOut,
    pNewAffected3: n3Out,
    pNewAffected6: n6Out,
  };
}

const DEFAULT_RECAL_PATH = path.join("configs", "blackout_recal.json");

export function loadRecalibrationDoc(filePath = DEFAULT_RECAL_PATH): RecalibrationDoc | null {
  const abs = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(/*turbopackIgnore: true*/ getAppRoot(), filePath);
  if (!fs.existsSync(/*turbopackIgnore: true*/ abs)) return null;
  return JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ abs, "utf-8")) as RecalibrationDoc;
}
