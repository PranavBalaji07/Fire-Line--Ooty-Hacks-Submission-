import { angDiff } from "./config";

export interface Weather {
  speed: number;    // wind speed, m/s
  dir: number;      // direction wind blows TOWARD, deg clockwise from north
  temp: number;     // deg C
  rh: number;       // relative humidity, 0..100
  moisture: number; // dead-fuel moisture fraction 0.03..0.35 (derived)
}
export interface ShiftEvent { t: number; speed: number; dir: number; ramp?: number }
export interface WeatherSpec {
  speed: number; dir: number; temp: number; rh: number; shifts: ShiftEvent[];
}

/** Equilibrium-moisture style proxy: wetter with humidity, drier when hot. */
export function fuelMoisture(rh: number, temp: number): number {
  return Math.min(0.35, Math.max(0.03, 0.04 + 0.22 * (rh / 100) - 0.0015 * (temp - 20)));
}

/** Weather at step t. Shifts ramp linearly (shortest-arc for direction) over `ramp` steps. */
export function weatherAt(spec: WeatherSpec, t: number): Weather {
  let speed = spec.speed, dir = spec.dir;
  const shifts = [...spec.shifts].sort((a, b) => a.t - b.t);
  for (const s of shifts) {
    if (t < s.t) break;
    const ramp = Math.max(1, s.ramp ?? 3);
    const f = Math.min(1, (t - s.t) / ramp);
    const d = angDiff(s.dir, dir);
    const nextSpeed = speed + (s.speed - speed) * f;
    const nextDir = (dir + d * f + 360) % 360;
    if (f >= 1) { speed = s.speed; dir = s.dir; } else { speed = nextSpeed; dir = nextDir; break; }
  }
  return { speed, dir, temp: spec.temp, rh: spec.rh, moisture: fuelMoisture(spec.rh, spec.temp) };
}

export function weatherSeries(spec: WeatherSpec, steps: number): Weather[] {
  return Array.from({ length: steps + 1 }, (_, t) => weatherAt(spec, t));
}
