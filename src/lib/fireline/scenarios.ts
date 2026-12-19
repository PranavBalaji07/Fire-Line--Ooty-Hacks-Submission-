import { DEFAULT_PHYSICS, PhysicsParams } from "./config";
import type { WeatherSpec } from "./weather";

export interface Scenario {
  id: string;
  name: string;
  description: string;
  terrainSeed: number;
  ignitions: Array<[number, number]>;   // y, x (jittered +-2 cells per seed unless user-picked)
  weather: WeatherSpec;
  fleet: Record<string, number>;
  maxSteps: number;
  responseDelay: number;                // steps between ignition and the first possible dispatch (detection + mobilisation)
  physics: PhysicsParams;
  worldSource?: "export" | "procedural";
  weatherSeriesId?: string;
}

const base = (o: Partial<Scenario> & Pick<Scenario, "id" | "name" | "description">): Scenario => ({
  terrainSeed: 7,
  ignitions: [[32, 14]],
  weather: { speed: 6, dir: 90, temp: 30, rh: 30, shifts: [] },
  fleet: { engine: 4, crew: 3 },
  maxSteps: 144,
  responseDelay: 12,
  physics: DEFAULT_PHYSICS,
  ...o,
});

export const SCENARIOS: Scenario[] = [
  base({ id: "default", name: "Default", description: "Single ignition in the west, steady 6 m/s wind toward the east (towards a settlement), 7 units." }),
  base({
    id: "wind_shift", name: "Wind shift", description: "Wind swings from east to south and strengthens at t=20 (3 h 20 min): the flank becomes the head. 5 units. Tests adaptability.",
    weather: { speed: 6, dir: 90, temp: 30, rh: 30, shifts: [{ t: 20, speed: 9, dir: 180, ramp: 3 }] }, fleet: { engine: 3, crew: 2 },
  }),
  base({ id: "reduced_fleet", name: "Reduced fleet", description: "Same fire, only 3 units (2 engines, 1 crew).", fleet: { engine: 2, crew: 1 } }),
  base({
    id: "dry_extreme", name: "Dry extreme", description: "RH 12 %, 38 C, 9 m/s wind, ember spotting enabled.",
    weather: { speed: 9, dir: 90, temp: 38, rh: 12, shifts: [] }, physics: { ...DEFAULT_PHYSICS, spotting: true },
  }),
  base({ id: "multi_ignition", name: "Multi ignition", description: "Three simultaneous ignitions along the western edge.", ignitions: [[20, 12], [34, 10], [48, 16]] }),
];

export function getScenario(id: string): Scenario {
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s) throw new Error(`unknown scenario ${id}`);
  return s;
}
