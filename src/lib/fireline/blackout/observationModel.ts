import fs from "node:fs";
import path from "node:path";
import { STATE } from "../config";
import { getAppRoot } from "../worldLoader";
import type { ThermalPacket } from "./types";

export const OBS_BINS = [0.2, 0.4, 0.6, 0.8, 1.01] as const;

export interface SourceBinStats {
  countUnburned: number[];
  countBurning: number[];
  countBurnt: number[];
  pBinGivenUnburned: number[];
  pBinGivenBurning: number[];
  pBinGivenBurnt: number[];
  llrBurningVsUnburned: number[];
  llrBurntVsUnburned: number[];
  pBurningGivenBin: number[];
  ci95BurningGivenBin: Array<[number, number]>;
  totalPackets: number;
  burningPackets: number;
}

export interface QualityHintBin {
  label: string;
  count: number;
  maeVsBurning: number;
  burningRate: number;
}

export interface ObservationModelDoc {
  schemaVersion: number;
  calibratedOn: string;
  matchWindowSteps: number;
  laplaceAlpha: number;
  bins: number[];
  llrClamp: number;
  sources: Record<string, SourceBinStats>;
  pooled: SourceBinStats;
  qualityHintDiagnostic: QualityHintBin[];
  perSourceExactAuc: Record<string, { n: number; rocAuc: number; prAuc: number }>;
  note: string;
}

export function thermalBin(val: number): number {
  const v = Math.max(0, Math.min(1, val));
  for (let i = 0; i < OBS_BINS.length; i++) {
    if (v < OBS_BINS[i]) return i;
  }
  return OBS_BINS.length - 1;
}

const DEFAULT_OBS_MODEL_PATH = path.join("configs", "blackout_obs_model.json");

export function loadObservationModel(filePath = DEFAULT_OBS_MODEL_PATH): ObservationModelDoc {
  const abs = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(/*turbopackIgnore: true*/ getAppRoot(), filePath);
  return JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ abs, "utf-8")) as ObservationModelDoc;
}

/**
 * Tempered log-likelihood ratio relative to STATE.UNBURNED (baseline 0).
 * Only accepts valid finite thermal_norm in [0, 1]; ignores anything else.
 */
export function packetLogLR(
  model: ObservationModelDoc,
  packet: ThermalPacket,
  cellState: number,
  tempering: number,
  mode: "learned" | "quality_hint" = "learned",
): number {
  if (!Number.isFinite(packet.thermal_norm) || packet.thermal_norm < 0 || packet.thermal_norm > 1) {
    return 0;
  }
  if (tempering <= 0) return 0;

  if (mode === "quality_hint") {
    // Ablation #6: naive quality_hint weighting using raw thermal reading as pseudo-likelihood
    const qh = packet.quality_hint !== null && Number.isFinite(packet.quality_hint)
      ? Math.max(0.05, Math.min(1, packet.quality_hint))
      : 0.5;
    const p = Math.max(0.02, Math.min(0.98, packet.thermal_norm));
    const raw = cellState === STATE.BURNING
      ? Math.log(p / (1 - p + 1e-6))
      : cellState === STATE.BURNT
        ? -0.25 * Math.log(p / (1 - p + 1e-6))
        : 0;
    const clamped = Math.max(-model.llrClamp, Math.min(model.llrClamp, raw));
    return tempering * qh * clamped;
  }

  const src = model.sources[packet.source_id] ?? model.pooled;
  const b = thermalBin(packet.thermal_norm);
  if (cellState === STATE.BURNING) {
    return tempering * src.llrBurningVsUnburned[b];
  }
  if (cellState === STATE.BURNT) {
    return tempering * src.llrBurntVsUnburned[b];
  }
  return 0;
}

export function wilson95(k: number, n: number): [number, number] {
  if (n <= 0) return [0, 1];
  const z = 1.959963984540054;
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / denom;
  return [Number(Math.max(0, center - half).toFixed(4)), Number(Math.min(1, center + half).toFixed(4))];
}
