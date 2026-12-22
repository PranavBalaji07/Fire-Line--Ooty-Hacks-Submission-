import type { PhysicsParams, UnitType } from "@/lib/fireline/config";
import type { RunMetrics, Recording } from "@/lib/fireline/runner";
import type { Scenario } from "@/lib/fireline/scenarios";
import type { StoredSummary } from "@/lib/fireline/store";
import type { WorldMeta, WorldQuality } from "@/lib/fireline/world";

export type TabId = "overview" | "sim" | "blackout" | "results" | "method";
export type RunStatus = "idle" | "running" | "done" | "error";

export interface ForecastFrame {
  t: number;
  data: Uint8Array;
  arrival?: Uint8Array;
  horizon?: number;
  meanNew?: number;
  uncertainty: number;
}

export interface LastRunSnapshot {
  scenarioId: string;
  scenarioName: string;
  seed: number;
  stratA: string;
  stratB: string;
  metricsA: RunMetrics;
  metricsB: RunMetrics;
  burnedA: number[];
  burnedB: number[];
  source: "real" | "benchmark" | "synthetic";
  riskSource: "model" | "heuristic";
  responseDelay: number;
  maxSteps: number;
  completedAt: string;
}

export interface MultiTerrainScenario {
  perTerrain: Array<{
    terrainSeed: number;
    greedyHa: number;
    frontHa: number;
    mpcHa: number;
    cfHa: number;
  }>;
  pooledMpcVsFrontPct: number;
  pooledMpcVsFrontPAdj: number;
}

export interface ResultsApiResponse {
  source?: "real" | "benchmark" | "synthetic";
  riskSource?: "model" | "heuristic";
  storage?: "postgres" | "file";
  provenance?: {
    dataLabel: string;
    worldOrigin: string;
    worldSource: string;
    riskSource: string;
    weatherSource: string;
    inputHashes: Array<{ name: string; sha256: string }>;
    gitCommit: string;
  };
  nSeeds?: number;
  seedStart?: number;
  runtimeSec?: number;
  terrainSeeds?: number[];
  mpcConfig?: Record<string, unknown>;
  cfConfig?: Record<string, unknown>;
  multiTerrain?: Record<string, MultiTerrainScenario>;
  summaries: StoredSummary[];
}

export interface WorldData {
  meta?: WorldMeta;
  source?: "real" | "benchmark" | "synthetic";
  riskSource?: "model" | "heuristic";
  scenario: Scenario;
  scenarios: Array<{ id: string; name: string; description: string }>;
  strategies: Record<string, string>;
  unitTypes: Record<string, UnitType>;
  physics: PhysicsParams;
  fuelNames: string[];
  stateNames: string[];
  layers: { elevation: number[]; slope: number[]; aspect?: number[]; fuel: number[]; flam: number[]; value: number[]; risk: number[]; load: number[]; tan: number[] };
  bases: Array<[number, number]>;
  settlements: Array<[number, number, number]>;
  quality: WorldQuality;
}

export interface ReplayMeta {
  isReplay: true;
  generatedAt: string;
  gitCommit: string;
  worldHash: string;
  inputs: Array<{ name: string; sha256: string }>;
}

export interface ReplayIndexEntry {
  scenario: string;
  strategy: string;
  seed: number;
  fleet: Record<string, number>;
  file: string;
  bytes: number;
  source: "real" | "benchmark" | "synthetic";
  riskSource: "model" | "heuristic";
  worldHash: string;
  inputs: Array<{ name: string; sha256: string }>;
  generatedAt: string;
  gitCommit: string;
}

export interface ReplayIndex {
  schemaVersion: number;
  generatedAt: string;
  gitCommit: string;
  worldHash: string;
  source: "real" | "benchmark" | "synthetic";
  riskSource: "model" | "heuristic";
  inputs: Array<{ name: string; sha256: string }>;
  totalBytes: number;
  replays: ReplayIndexEntry[];
}

export interface SimResponse {
  source?: "real" | "benchmark" | "synthetic";
  riskSource?: "model" | "heuristic";
  meta: { scenario: string; strategy: string; seed: number; steps: number; fleet: Record<string, number>; computeMs: number; responseDelay: number; source?: "real" | "benchmark" | "synthetic"; riskSource?: "model" | "heuristic" };
  metrics: RunMetrics;
  recording: Recording;
  replayMeta?: ReplayMeta;
}

export interface Playback {
  res: SimResponse;
  frames: Uint8Array[];
  burned: number[];
  burning: number[];
  forecasts: ForecastFrame[];
}

export function buildPlayback(res: SimResponse): Playback {
  const rec = res.recording;
  const frames: Uint8Array[] = [];
  const burned: number[] = [], burning: number[] = [];
  let cur = new Uint8Array(4096), b = 0, a = 0;
  rec.deltas.forEach((d) => {
    cur = cur.slice();
    for (let i = 0; i < d.length; i += 2) {
      const cell = d[i], s = d[i + 1];
      if (s === 1) { b++; a++; } else if (s === 2 || s === 3) a--;
      cur[cell] = s;
    }
    frames.push(cur); burned.push(b); burning.push(a);
  });
  const forecasts: ForecastFrame[] = rec.forecasts.map((f) => {
    const rawF = f as { t: number; b64: string; uncertainty: number; arrivalB64?: string; horizon?: number; meanNew?: number };
    const arrival = rawF.arrivalB64
      ? Uint8Array.from(atob(rawF.arrivalB64), (ch) => ch.charCodeAt(0))
      : undefined;
    return {
      t: rawF.t,
      uncertainty: rawF.uncertainty,
      data: Uint8Array.from(atob(rawF.b64), (ch) => ch.charCodeAt(0)),
      arrival,
      horizon: rawF.horizon,
      meanNew: rawF.meanNew,
    };
  });
  return { res, frames, burned, burning, forecasts };
}
