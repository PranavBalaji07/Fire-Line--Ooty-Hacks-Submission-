import fs from "node:fs";
import path from "node:path";
import { DEFAULT_PHYSICS, type PhysicsParams } from "./config";

export const CALIBRATED_PATH = path.join("configs", "calibrated.json");

export interface CalibratedConfig {
  source: "real" | "synthetic_recovery";
  fittedAt: string;
  params: Partial<PhysicsParams>;
  notes?: string;
}

/** Load configs/calibrated.json if present and fitted on real data (else return defaults). */
export function loadActivePhysics(calibPath = CALIBRATED_PATH): { physics: PhysicsParams; calibrated: boolean; source?: string } {
  const abs = path.resolve(/*turbopackIgnore: true*/ calibPath);
  if (!fs.existsSync(/*turbopackIgnore: true*/ abs)) {
    return { physics: DEFAULT_PHYSICS, calibrated: false };
  }
  const doc = JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ abs, "utf-8")) as CalibratedConfig;
  if (doc.source !== "real") {
    return { physics: DEFAULT_PHYSICS, calibrated: false, source: doc.source };
  }
  return {
    physics: {
      ...DEFAULT_PHYSICS,
      ...doc.params,
      riskPrior: doc.params.riskPrior ?? DEFAULT_PHYSICS.riskPrior,
    },
    calibrated: true,
    source: doc.source,
  };
}
