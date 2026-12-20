import type { ForecastFrame, Playback, WorldData } from "../types";

export const GRID_SIZE = 64;
export const CELL_COUNT = GRID_SIZE * GRID_SIZE;

export interface LayerConfig {
  terrain: boolean;
  fuel: boolean;
  risk: boolean;
  forecast: boolean;
  arrival: boolean;
  fire: boolean;
  wind: boolean;
  units: boolean;
  grid: boolean;
  opacity: {
    terrain: number;
    fuel: number;
    risk: number;
    forecast: number;
    arrival: number;
    fire: number;
  };
}

export const DEFAULT_LAYERS: LayerConfig = {
  terrain: true,
  fuel: true,
  risk: false,
  forecast: true,
  arrival: true,
  fire: true,
  wind: true,
  units: true,
  grid: false,
  opacity: {
    terrain: 1,
    fuel: 0.9,
    risk: 0.72,
    forecast: 0.78,
    arrival: 0.9,
    fire: 1,
  },
};

const STORAGE_KEY = "fireline.map.layers.v2";

export function loadSavedLayers(): LayerConfig {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_LAYERS;
    const parsed = JSON.parse(raw) as Partial<LayerConfig>;
    return {
      ...DEFAULT_LAYERS,
      ...parsed,
      opacity: { ...DEFAULT_LAYERS.opacity, ...(parsed.opacity ?? {}) },
    };
  } catch {
    return DEFAULT_LAYERS;
  }
}

export function saveLayers(cfg: LayerConfig): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota/privacy failures
  }
}

/**
 * Precomputed per-playback helper arrays so canvas rendering does O(1) lookups
 * instead of scanning full frame histories on every animation tick.
 */
export interface PlaybackDerived {
  /** Frame when cell first entered BURNING (-1 if never). */
  ignitedStep: Int16Array;
  /** Frame when cell entered BURNT state 2 (-1 if never). */
  burntStep: Int16Array;
  /** Per frame, per unit: cumulative distance travelled in cells (trackLen * nUnits). */
  cumDist: Float32Array;
  /** Per frame, per unit: cumulative suppression actions (status === 2 count). */
  cumActions: Uint16Array;
  /** Per frame, per unit: remaining cooldown fraction in [0..1] (0 = ready). */
  cooldownFrac: Float32Array;
  /** Per frame, per unit: remaining cooldown steps (integer). */
  cooldownRem: Uint8Array;
  /** Aggregate travel km across all units per frame. */
  totalTravelKm: number[];
  /** Aggregate action count across all units per frame. */
  totalActions: number[];
  nUnits: number;
}

export function derivePlayback(pb: Playback, world: WorldData): PlaybackDerived {
  const nFrames = pb.frames.length;
  const nUnits = pb.res.recording.units.length;
  const ignitedStep = new Int16Array(CELL_COUNT).fill(-1);
  const burntStep = new Int16Array(CELL_COUNT).fill(-1);

  pb.res.recording.deltas.forEach((d, fIdx) => {
    for (let i = 0; i < d.length; i += 2) {
      const c = d[i];
      const s = d[i + 1];
      if (s === 1 && ignitedStep[c] < 0) ignitedStep[c] = fIdx;
      else if (s === 2 && burntStep[c] < 0) burntStep[c] = fIdx;
    }
  });

  const cumDist = new Float32Array(nFrames * nUnits);
  const cumActions = new Uint16Array(nFrames * nUnits);
  const cooldownFrac = new Float32Array(nFrames * nUnits);
  const cooldownRem = new Uint8Array(nFrames * nUnits);
  const totalTravelKm: number[] = new Array(nFrames).fill(0);
  const totalActions: number[] = new Array(nFrames).fill(0);

  const track = pb.res.recording.track;
  const units = pb.res.recording.units;
  const cdTotal = units.map((u) => Math.max(1, world.unitTypes[u.type]?.cooldown ?? 1));
  const lastSup = new Int16Array(nUnits).fill(-1000);

  for (let f = 0; f < nFrames; f++) {
    const tr = track[Math.min(f, track.length - 1)];
    const prevTr = f > 0 ? track[Math.min(f - 1, track.length - 1)] : tr;
    let sumKm = 0;
    let sumAct = 0;
    for (let i = 0; i < nUnits; i++) {
      const idx = f * nUnits + i;
      const prevIdx = (f - 1) * nUnits + i;
      const y = tr[i * 5];
      const x = tr[i * 5 + 1];
      const st = tr[i * 5 + 2];
      const py = prevTr[i * 5];
      const px = prevTr[i * 5 + 1];
      const d = f > 0 ? Math.hypot(y - py, x - px) : 0;
      const dist = (f > 0 ? cumDist[prevIdx] : 0) + d;
      const act = (f > 0 ? cumActions[prevIdx] : 0) + (st === 2 ? 1 : 0);
      cumDist[idx] = dist;
      cumActions[idx] = act;
      sumKm += dist * 0.1;
      sumAct += act;
      if (st === 2) {
        lastSup[i] = f;
        cooldownRem[idx] = cdTotal[i];
        cooldownFrac[idx] = 1;
      } else if (st === 3) {
        const elapsed = f - lastSup[i];
        const rem = Math.max(0, cdTotal[i] - elapsed);
        cooldownRem[idx] = rem;
        cooldownFrac[idx] = Math.min(1, rem / cdTotal[i]);
      } else {
        cooldownRem[idx] = 0;
        cooldownFrac[idx] = 0;
      }
    }
    totalTravelKm[f] = sumKm;
    totalActions[f] = sumAct;
  }

  return { ignitedStep, burntStep, cumDist, cumActions, cooldownFrac, cooldownRem, totalTravelKm, totalActions, nUnits };
}

export function forecastAtFrame(pb: Playback | null, f: number): ForecastFrame | null {
  if (!pb || !pb.forecasts.length) return null;
  let fc: ForecastFrame | null = null;
  for (const q of pb.forecasts) {
    if (q.t <= f) fc = q;
    else break;
  }
  return fc;
}

export interface TimelineEvent {
  t: number;
  kind: "ignition" | "dispatch" | "replan" | "wind" | "contained";
  label: string;
  color: string;
}

export function buildTimelineEvents(
  pbA: Playback | null,
  pbB: Playback | null,
  shifts: Array<{ t: number; speed: number; dir: number }>,
): TimelineEvent[] {
  const events: TimelineEvent[] = [];
  events.push({ t: 0, kind: "ignition", label: "Ignition", color: "#fb923c" });
  const ref = pbB ?? pbA;
  if (!ref) return events;
  const rd = ref.res.meta.responseDelay;
  if (rd > 0 && rd < ref.frames.length) {
    events.push({ t: rd, kind: "dispatch", label: `First dispatch (t=${rd})`, color: "#38bdf8" });
  }
  // Forecast frames correspond to ensemble replans
  for (const q of ref.forecasts) {
    if (q.t > rd) {
      events.push({
        t: q.t,
        kind: "replan",
        label: `Replan t=${q.t} (CV ${(q.uncertainty * 100).toFixed(0)}%)`,
        color: "#a78bfa",
      });
    }
  }
  // Detect scenario-defined wind shifts (speed/dir deltas > threshold) + user shifts
  const wx = ref.res.recording.weather;
  const userT = new Set(shifts.map((s) => s.t));
  for (const s of shifts) {
    events.push({ t: s.t, kind: "wind", label: `Wind shift ${s.speed} m/s → ${Math.round(s.dir)}°`, color: "#facc15" });
  }
  for (let t = 1; t < Math.min(wx.length, ref.frames.length); t++) {
    if (userT.has(t)) continue;
    const prev = wx[t - 1];
    const cur = wx[t];
    const dDir = Math.abs((((cur.dir - prev.dir) % 360) + 540) % 360 - 180);
    if (Math.abs(cur.speed - prev.speed) >= 1.5 || dDir >= 15) {
      // debounce consecutive ramp steps
      if (!events.some((e) => e.kind === "wind" && Math.abs(e.t - t) <= 3)) {
        events.push({
          t,
          kind: "wind",
          label: `Wind shift ${cur.speed.toFixed(1)} m/s → ${Math.round(cur.dir)}°`,
          color: "#facc15",
        });
      }
    }
  }
  if (pbA?.res.metrics.contained) {
    events.push({
      t: pbA.res.metrics.containmentStep,
      kind: "contained",
      label: `A contained (t=${pbA.res.metrics.containmentStep})`,
      color: "#38bdf8",
    });
  }
  if (pbB?.res.metrics.contained) {
    events.push({
      t: pbB.res.metrics.containmentStep,
      kind: "contained",
      label: `B contained (t=${pbB.res.metrics.containmentStep})`,
      color: "#2dd4bf",
    });
  }
  return events.sort((a, b) => a.t - b.t);
}
