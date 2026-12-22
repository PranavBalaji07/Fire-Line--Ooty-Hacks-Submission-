import fs from "node:fs";
import path from "node:path";
import type { Scenario } from "./scenarios";
import { fuelMoisture, type Weather } from "./weather";
import { buildWorld, buildWorldFromContract, type World, type WorldContractDoc } from "./world";

export function getAppRoot(): string {
  return process.env.APP_ROOT ? path.resolve(process.env.APP_ROOT) : process.cwd();
}

export const DEFAULT_WORLD_EXPORT = path.join("data", "export", "world.json");
export const DEFAULT_WEATHER_EXPORT = path.join("data", "export", "weather.json");

function resolveFromRoot(p: string): string {
  return path.isAbsolute(p) ? p : path.resolve(/*turbopackIgnore: true*/ getAppRoot(), p);
}

export interface WeatherSeriesEntry {
  id: string;
  description: string;
  source: "real" | "benchmark" | "synthetic";
  steps: Array<{ t: number; speed: number; dir: number; temp: number; rh: number; interpolated?: boolean }>;
}

const fileWorldCache = new Map<string, { mtimeMs: number; world: World }>();
const fileWeatherCache = new Map<string, { mtimeMs: number; entries: WeatherSeriesEntry[] }>();

export function hasExportedWorld(worldPath = DEFAULT_WORLD_EXPORT): boolean {
  return fs.existsSync(/*turbopackIgnore: true*/ resolveFromRoot(worldPath));
}

/** Server-side world contract loader with strict validation and mtime-aware caching. */
export function loadWorld(worldPath = DEFAULT_WORLD_EXPORT): World {
  const abs = resolveFromRoot(worldPath);
  const stat = fs.statSync(/*turbopackIgnore: true*/ abs);
  const hit = fileWorldCache.get(abs);
  if (hit && hit.mtimeMs === stat.mtimeMs) return hit.world;
  const raw = fs.readFileSync(/*turbopackIgnore: true*/ abs, "utf-8");
  const doc = JSON.parse(raw) as WorldContractDoc;
  const world = buildWorldFromContract(doc, 0);
  fileWorldCache.set(abs, { mtimeMs: stat.mtimeMs, world });
  return world;
}

/** Load validated 10-minute weather series entries from data/export/weather.json. */
export function loadWeatherSeries(weatherPath = DEFAULT_WEATHER_EXPORT): WeatherSeriesEntry[] {
  const abs = resolveFromRoot(weatherPath);
  if (!fs.existsSync(/*turbopackIgnore: true*/ abs)) return [];
  const stat = fs.statSync(/*turbopackIgnore: true*/ abs);
  const hit = fileWeatherCache.get(abs);
  if (hit && hit.mtimeMs === stat.mtimeMs) return hit.entries;
  const entries = JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ abs, "utf-8")) as WeatherSeriesEntry[];
  if (!Array.isArray(entries)) throw new Error("weather.json must be an array");
  for (const e of entries) {
    if (!e.id || !Array.isArray(e.steps) || e.steps.length === 0) {
      throw new Error(`Invalid weather entry in ${abs}: ${e?.id}`);
    }
  }
  fileWeatherCache.set(abs, { mtimeMs: stat.mtimeMs, entries });
  return entries;
}

/** Convert an exported weather series into Simulator Weather[] of length steps + 1. */
export function weatherFromExport(seriesId: string, steps: number, weatherPath = DEFAULT_WEATHER_EXPORT): Weather[] | null {
  const entry = loadWeatherSeries(weatherPath).find((e) => e.id === seriesId);
  if (!entry) return null;
  const last = entry.steps[entry.steps.length - 1];
  return Array.from({ length: steps + 1 }, (_, t) => {
    const s = entry.steps[t] ?? last;
    return {
      speed: s.speed,
      dir: s.dir,
      temp: s.temp,
      rh: s.rh,
      moisture: fuelMoisture(s.rh, s.temp),
    };
  });
}

/** Resolve the world for a scenario: export if present (default), else procedural generator. */
export function resolveWorld(scn: Scenario, worldPath = DEFAULT_WORLD_EXPORT): World {
  if (scn.worldSource === "procedural") return buildWorld(scn.terrainSeed);
  if (hasExportedWorld(worldPath)) return loadWorld(worldPath);
  return buildWorld(scn.terrainSeed);
}

/** Resolve active data-source metadata without crashing if export is missing. */
export function getActiveWorldMeta(worldPath = DEFAULT_WORLD_EXPORT): { source: "real" | "benchmark" | "synthetic"; risk_source: "model" | "heuristic"; region: string | null } {
  if (hasExportedWorld(worldPath)) {
    const m = loadWorld(worldPath).meta;
    if (m) return { source: m.source, risk_source: m.risk_source, region: m.region };
  }
  return { source: "synthetic", risk_source: "heuristic", region: "Procedural terrain" };
}
