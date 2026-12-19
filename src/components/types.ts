import type { PhysicsParams, UnitType } from "@/lib/fireline/config";
import type { RunMetrics, Recording } from "@/lib/fireline/runner";
import type { Scenario } from "@/lib/fireline/scenarios";
import type { WorldMeta, WorldQuality } from "@/lib/fireline/world";

export interface WorldData {
  meta?: WorldMeta;
  source?: "real" | "synthetic";
  riskSource?: "model" | "heuristic";
  scenario: Scenario;
  scenarios: Array<{ id: string; name: string; description: string }>;
  strategies: Record<string, string>;
  unitTypes: Record<string, UnitType>;
  physics: PhysicsParams;
  fuelNames: string[];
  stateNames: string[];
  layers: { elevation: number[]; slope: number[]; fuel: number[]; flam: number[]; value: number[]; risk: number[]; load: number[]; tan: number[] };
  bases: Array<[number, number]>;
  settlements: Array<[number, number, number]>;
  quality: WorldQuality;
}

export interface SimResponse {
  source?: "real" | "synthetic";
  riskSource?: "model" | "heuristic";
  meta: { scenario: string; strategy: string; seed: number; steps: number; fleet: Record<string, number>; computeMs: number; responseDelay: number; source?: "real" | "synthetic"; riskSource?: "model" | "heuristic" };
  metrics: RunMetrics;
  recording: Recording;
}

export interface Playback {
  res: SimResponse;
  frames: Uint8Array[];
  burned: number[];
  burning: number[];
  forecasts: Array<{ t: number; data: Uint8Array; uncertainty: number }>;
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
  const forecasts = rec.forecasts.map((f) => ({ t: f.t, uncertainty: f.uncertainty, data: Uint8Array.from(atob(f.b64), (ch) => ch.charCodeAt(0)) }));
  return { res, frames, burned, burning, forecasts };
}
