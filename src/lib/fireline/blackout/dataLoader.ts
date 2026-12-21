import fs from "node:fs";
import path from "node:path";
import { getAppRoot } from "../worldLoader";
import type {
  BlackoutCalibratedConfig,
  BlackoutScenarioId,
  FleetDoc,
  ThermalPacket,
  WeatherPacket,
} from "./types";

function resolve(p: string): string {
  return path.isAbsolute(p) ? p : path.resolve(/*turbopackIgnore: true*/ getAppRoot(), p);
}

export function loadThermalPackets(scenarioId: BlackoutScenarioId, baseDir = path.join("data", "export", "blackout")): ThermalPacket[] {
  const abs = resolve(path.join(baseDir, scenarioId, "thermal.json"));
  const doc = JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ abs, "utf-8")) as { packets: ThermalPacket[] };
  return doc.packets;
}

export function loadWeatherPackets(scenarioId: BlackoutScenarioId, baseDir = path.join("data", "export", "blackout")): WeatherPacket[] {
  const abs = resolve(path.join(baseDir, scenarioId, "weather.json"));
  const doc = JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ abs, "utf-8")) as { packets: WeatherPacket[] };
  return doc.packets;
}

export function loadFleetDoc(filePath = path.join("data", "export", "fleet.json")): FleetDoc {
  const abs = resolve(filePath);
  return JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ abs, "utf-8")) as FleetDoc;
}

export const DEFAULT_BLACKOUT_CALIBRATED: BlackoutCalibratedConfig = {
  burnDuration: 8,
  speedScale: -0.25,
  windUncertaintyScale: 1.0,
  obsTempering: 0.25,
  windStepStdDeg: 18,
  windStepStdSpeed: 0.9,
  calibratedOn: "uncalibrated-defaults",
  note: "Fallback defaults used before running scripts/blackout_calibrate.ts.",
};

export function loadCalibratedBlackoutConfig(filePath = path.join("configs", "blackout_calibrated.json")): BlackoutCalibratedConfig {
  const abs = resolve(filePath);
  if (!fs.existsSync(/*turbopackIgnore: true*/ abs)) return DEFAULT_BLACKOUT_CALIBRATED;
  return {
    ...DEFAULT_BLACKOUT_CALIBRATED,
    ...(JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ abs, "utf-8")) as Partial<BlackoutCalibratedConfig>),
  };
}
