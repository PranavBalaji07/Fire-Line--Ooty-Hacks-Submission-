import fs from "node:fs";
import path from "node:path";
import { getCellSpreadLimiter, getClientIp } from "@/lib/api/guard";
import {
  loadCalibratedBlackoutConfig,
  loadFleetDoc,
  loadThermalPackets,
  loadWeatherPackets,
} from "@/lib/fireline/blackout/dataLoader";
import { loadCal01Truth } from "@/lib/fireline/blackout/truthLoader";
import {
  BLACKOUT_CUTOFFS,
  BLACKOUT_SCENARIOS,
  type BlackoutScenarioId,
  dataToEngineRow,
} from "@/lib/fireline/blackout/types";
import { estimateWindUpToCutoff, sampleWindTrajectory } from "@/lib/fireline/blackout/windEstimator";
import { GRID, N } from "@/lib/fireline/config";
import { getAppRoot } from "@/lib/fireline/worldLoader";

export const dynamic = "force-dynamic";

const BENCHMARK_DISCLOSURE =
  "Organiser-supplied PS 01 The Blackout: Wind Shift dataset (source: benchmark). Official brief notes: Synthetic benchmark only.";

function readJsonOptional(relPath: string): unknown {
  const abs = path.resolve(/*turbopackIgnore: true*/ getAppRoot(), relPath);
  if (!fs.existsSync(/*turbopackIgnore: true*/ abs)) return null;
  try {
    return JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ abs, "utf-8"));
  } catch {
    return null;
  }
}

function readSubmissionSlice(scenario: BlackoutScenarioId, cutoff: number) {
  const abs = path.resolve(/*turbopackIgnore: true*/ getAppRoot(), "submission", `predictions_${scenario}.csv`);
  if (!fs.existsSync(/*turbopackIgnore: true*/ abs)) return null;
  const raw = fs.readFileSync(/*turbopackIgnore: true*/ abs, "utf-8");
  const lines = raw.split(/\r?\n/);
  const pBurningNow = new Array<number>(N).fill(0);
  const pAffectedNow = new Array<number>(N).fill(0);
  const pNewAffected3 = new Array<number>(N).fill(0);
  const pNewAffected6 = new Array<number>(N).fill(0);
  const cutoffStr = String(cutoff);
  let matched = 0;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const cols = line.split(",");
    if (cols[1] !== cutoffStr) continue;
    const cid = Number(cols[2].slice(1));
    const dr = Math.floor(cid / GRID);
    const dc = cid % GRID;
    const engIdx = dataToEngineRow(dr, GRID) * GRID + dc;
    pBurningNow[engIdx] = Number(Number(cols[3]).toFixed(4));
    pAffectedNow[engIdx] = Number(Number(cols[4]).toFixed(4));
    pNewAffected3[engIdx] = Number(Number(cols[5]).toFixed(4));
    pNewAffected6[engIdx] = Number(Number(cols[6]).toFixed(4));
    matched++;
  }
  if (matched !== N) return null;
  return { pBurningNow, pAffectedNow, pNewAffected3, pNewAffected6 };
}

function circMeanAndSpread(anglesDeg: number[]): { mean: number; std: number } {
  let sx = 0;
  let cy = 0;
  for (const a of anglesDeg) {
    const r = (a * Math.PI) / 180;
    sx += Math.sin(r);
    cy += Math.cos(r);
  }
  const mean = ((Math.atan2(sx, cy) * 180) / Math.PI + 360) % 360;
  let v = 0;
  for (const a of anglesDeg) {
    const d = ((a - mean + 540) % 360) - 180;
    v += d * d;
  }
  return {
    mean: Number(mean.toFixed(1)),
    std: Number(Math.sqrt(v / Math.max(1, anglesDeg.length)).toFixed(1)),
  };
}

export async function GET(req: Request) {
  try {
    const rate = getCellSpreadLimiter().consume(getClientIp(req));
    if (!rate.allowed) {
      return Response.json(
        { error: "Rate limit exceeded." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" } },
      );
    }

    const url = new URL(req.url);
    const view = url.searchParams.get("view") ?? "summary";
    if (view !== "summary" && view !== "cutoff") {
      return Response.json({ error: "view must be summary or cutoff." }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }

    if (view === "summary") {
      const fleet = fs.existsSync(/*turbopackIgnore: true*/ path.resolve(/*turbopackIgnore: true*/ getAppRoot(), "data", "export", "fleet.json"))
        ? loadFleetDoc()
        : null;
      return Response.json(
        {
          source: "benchmark",
          benchmarkDisclosure: BENCHMARK_DISCLOSURE,
          scenarios: BLACKOUT_SCENARIOS,
          cutoffs: BLACKOUT_CUTOFFS,
          calibrated: loadCalibratedBlackoutConfig(),
          spreadModel: readJsonOptional("reports/blackout/spread_model_report.json"),
          calibration: readJsonOptional("reports/blackout/calibration.json"),
          observationModel: readJsonOptional("reports/blackout/observation_model.json"),
          evaluation: readJsonOptional("reports/blackout/evaluation.json"),
          dispatch: readJsonOptional("reports/blackout/dispatch.json"),
          predictDiagnostics: readJsonOptional("reports/blackout/predict_diagnostics.json"),
          dataQuality: readJsonOptional("reports/blackout/data_quality.json"),
          fleet,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const scenRaw = url.searchParams.get("scenario") ?? "CAL01";
    if (!(BLACKOUT_SCENARIOS as readonly string[]).includes(scenRaw)) {
      return Response.json({ error: "Invalid scenario id." }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }
    const scenario = scenRaw as BlackoutScenarioId;

    const cutoffNum = Number(url.searchParams.get("cutoff") ?? "42");
    if (!Number.isInteger(cutoffNum) || !(BLACKOUT_CUTOFFS as readonly number[]).includes(cutoffNum)) {
      return Response.json({ error: "Invalid cutoff step." }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }

    const cfg = loadCalibratedBlackoutConfig();
    const forecasts = readSubmissionSlice(scenario, cutoffNum);
    const weatherPackets = loadWeatherPackets(scenario);
    const thermalPackets = loadThermalPackets(scenario);

    const availThermal = thermalPackets.filter((p) => p.available_step <= cutoffNum && p.event_step <= cutoffNum);
    // Keep most recent window of 6 steps for crisp map overlay, plus count stats
    const recentThermal = availThermal.filter((p) => p.event_step >= cutoffNum - 6);
    const sourceCounts: Record<string, number> = {};
    for (const p of recentThermal) {
      sourceCounts[p.source_id] = (sourceCounts[p.source_id] ?? 0) + 1;
    }
    const packetPoints = recentThermal.slice(-900).map((p) => ({
      s: p.source_id,
      r: p.engine_row,
      c: p.engine_col,
      v: Number(p.thermal_norm.toFixed(3)),
      e: p.event_step,
      a: p.available_step,
    }));

    const windEst = estimateWindUpToCutoff(weatherPackets, cutoffNum, {
      defaultStepStdDirDeg: cfg.windStepStdDeg,
      defaultStepStdSpeed: cfg.windStepStdSpeed,
    });
    const trajs = Array.from({ length: 24 }, (_, m) =>
      sampleWindTrajectory(windEst, 6, 9101 + cutoffNum * 37 + m * 13, cfg.windUncertaintyScale),
    );
    const futureBand = Array.from({ length: 6 }, (_, h) => {
      const idx = cutoffNum + h;
      const spds = trajs.map((tr) => tr[idx].speed);
      const dirs = trajs.map((tr) => tr[idx].dir);
      const muS = spds.reduce((a, b) => a + b, 0) / spds.length;
      const sdS = Math.sqrt(spds.reduce((a, b) => a + (b - muS) * (b - muS), 0) / spds.length);
      const cm = circMeanAndSpread(dirs);
      return {
        t: idx + 1,
        speedMean: Number(muS.toFixed(2)),
        speedStd: Number(sdS.toFixed(2)),
        towardMeanDeg: cm.mean,
        towardStdDeg: cm.std,
      };
    });

    // Strict guard: expose ground truth overlay ONLY for CAL01
    let truth: null | {
      burningNow: number[];
      affectedNow: number[];
      newAffected3: number[];
      newAffected6: number[];
    } = null;
    if (scenario === "CAL01") {
      const map = loadCal01Truth();
      const ct = map.get(cutoffNum);
      if (ct) {
        truth = {
          burningNow: Array.from(ct.burningNow),
          affectedNow: Array.from(ct.affectedNow),
          newAffected3: Array.from(ct.newAffected3),
          newAffected6: Array.from(ct.newAffected6),
        };
      }
    }

    return Response.json(
      {
        source: "benchmark",
        benchmarkDisclosure: BENCHMARK_DISCLOSURE,
        scenario,
        cutoff: cutoffNum,
        forecasts,
        recentThermalCount: recentThermal.length,
        totalAvailableThermalCount: availThermal.length,
        sourceCounts,
        packets: packetPoints,
        windHistory: windEst.steps.map((s) => ({
          t: s.t,
          speedMs: Number(s.speedMs.toFixed(2)),
          towardDeg: Number(s.towardDeg.toFixed(1)),
          fromDeg: Number(s.fromDeg.toFixed(1)),
          dirDispDeg: Number(s.dirDispersionDeg.toFixed(1)),
          observed: s.observed,
        })),
        windFutureBand: futureBand,
        truth,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/blackout] error:", err);
    return Response.json({ error: "Internal blackout API error." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
