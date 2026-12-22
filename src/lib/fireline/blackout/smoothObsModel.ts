import fs from "node:fs";
import path from "node:path";
import { STATE } from "../config";
import { getAppRoot } from "../worldLoader";
import type { ThermalPacket } from "./types";

export interface MixtureGaussianParams {
  muU: number;
  sdU: number;
  muB: number;
  sdB: number;
  muX: number;
  sdX: number;
  eps: number; // uniform outlier/dropout contamination weight in [0.005, 0.25]
  zNormU: number;
  zNormB: number;
  zNormX: number;
  nU: number;
  nB: number;
  nX: number;
}

export interface SmoothSourceModel {
  id: string;
  mix: MixtureGaussianParams;
  // Simple logistic baseline P(burning | z) vs P(unburned | z) for comparison
  logB0: number;
  logB1: number;
  // Empirical reliability weights / metadata
  exactRocAuc: number;
  exactN: number;
  exactBurning: number;
}

export interface SmoothObsModelDoc {
  schemaVersion: number;
  modelType: "contaminated_gaussian_mixture" | "logistic_monotone";
  calibratedOn: string;
  llrClamp: number;
  sources: Record<string, SmoothSourceModel>;
  pooled: SmoothSourceModel;
  latencyDiagnostic?: Array<{ bucket: string; n: number; rocAucBurn: number; maeVsBurning: number }>;
  crossFitSummary?: {
    bin5LL: number;
    logisticLL: number;
    mixtureLL: number;
    bin5WinsVsLog: number;
    mixtureWinsVsBin5: number;
    mixtureWinsVsLog: number;
  };
  note: string;
}

export function normPdf(x: number, mu: number, sd: number): number {
  const s = Math.max(0.03, sd);
  const d = (x - mu) / s;
  return Math.exp(-0.5 * d * d) / (s * Math.sqrt(2 * Math.PI));
}

export function truncNormNormConst(mu: number, sd: number, steps = 100): number {
  // Midpoint rule over [0, 1] for exact normalisation of truncated Gaussian density
  const dx = 1 / steps;
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    sum += normPdf((i + 0.5) * dx, mu, sd);
  }
  return Math.max(1e-6, sum * dx);
}

export function mixDensity(z: number, mu: number, sd: number, zNorm: number, eps: number): number {
  const clamped = Math.max(0, Math.min(1, z));
  const tn = normPdf(clamped, mu, sd) / Math.max(1e-6, zNorm);
  return Math.max(1e-6, (1 - eps) * tn + eps * 1.0);
}

/**
 * Evaluate per-packet log-likelihood ratios relative to STATE.UNBURNED:
 *   llrB = log p(z | BURNING, src) - log p(z | UNBURNED, src)
 *   llrX = log p(z | BURNT,   src) - log p(z | UNBURNED, src)
 * The uniform contamination term naturally saturates outliers (~5% spikes/dropouts).
 */
export function smoothPacketLLRs(
  model: SmoothObsModelDoc,
  packet: ThermalPacket,
  tempering = 1.0,
): { llrB: number; llrX: number } {
  const z = packet.thermal_norm;
  if (!Number.isFinite(z) || z < 0 || z > 1 || tempering <= 0) {
    return { llrB: 0, llrX: 0 };
  }
  const src = model.sources[packet.source_id] ?? model.pooled;
  if (model.modelType === "logistic_monotone") {
    const logit = src.logB0 + src.logB1 * z;
    const clamped = Math.max(-model.llrClamp, Math.min(model.llrClamp, logit));
    return { llrB: tempering * clamped, llrX: 0 };
  }
  const p = src.mix;
  const dU = mixDensity(z, p.muU, p.sdU, p.zNormU, p.eps);
  const dB = mixDensity(z, p.muB, p.sdB, p.zNormB, p.eps);
  const dX = mixDensity(z, p.muX, p.sdX, p.zNormX, p.eps);
  const rawB = Math.log(dB / dU);
  const rawX = Math.log(dX / dU);
  const cl = model.llrClamp;
  return {
    llrB: tempering * Math.max(-cl, Math.min(cl, rawB)),
    llrX: tempering * Math.max(-cl, Math.min(cl, rawX)),
  };
}

export function smoothPacketLogLR(
  model: SmoothObsModelDoc,
  packet: ThermalPacket,
  cellState: number,
  tempering = 1.0,
): number {
  if (cellState !== STATE.BURNING && cellState !== STATE.BURNT) return 0;
  const { llrB, llrX } = smoothPacketLLRs(model, packet, tempering);
  return cellState === STATE.BURNING ? llrB : llrX;
}

const DEFAULT_SMOOTH_PATH = path.join("configs", "blackout_obs_smooth.json");

export function loadSmoothObservationModel(filePath = DEFAULT_SMOOTH_PATH): SmoothObsModelDoc {
  const abs = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(/*turbopackIgnore: true*/ getAppRoot(), filePath);
  return JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ abs, "utf-8")) as SmoothObsModelDoc;
}
