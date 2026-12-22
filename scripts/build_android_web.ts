import fs from "node:fs";
import path from "node:path";
import tailwindPostcss from "@tailwindcss/postcss";
import { build } from "esbuild";
import postcss from "postcss";
import {
  loadCalibratedBlackoutConfig,
  loadFleetDoc,
  loadThermalPackets,
  loadWeatherPackets,
} from "../src/lib/fireline/blackout/dataLoader";
import { loadCal01Truth } from "../src/lib/fireline/blackout/truthLoader";
import {
  BLACKOUT_CUTOFFS,
  BLACKOUT_SCENARIOS,
  type BlackoutScenarioId,
  dataToEngineRow,
} from "../src/lib/fireline/blackout/types";
import { estimateWindUpToCutoff, sampleWindTrajectory } from "../src/lib/fireline/blackout/windEstimator";
import { GRID, N } from "../src/lib/fireline/config";
import type { ScenarioSummary } from "../src/lib/fireline/evaluate";
import { getActiveWorldMeta } from "../src/lib/fireline/worldLoader";

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, "android-web");
const OUT_DIR = path.join(ROOT, "android", "app", "src", "main", "assets", "web");
const API_DIR = path.join(OUT_DIR, "api-data");

const BENCHMARK_DISCLOSURE =
  "Organiser-supplied PS 01 The Blackout: Wind Shift dataset (source: benchmark). Official brief notes: Synthetic benchmark only.";

const ALLOWED_REPORTS = [
  "ignition_metrics.json",
  "model_curves.json",
  "shap_sample.json",
  "data_quality.json",
  "ablations.json",
  "validation.md",
  "figures/calibration.png",
  "figures/pr_curve.png",
  "figures/feature_importance.png",
  "figures/shap_summary.png",
];

function readJsonOptional(rel: string): unknown {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return null;
  try {
    return JSON.parse(fs.readFileSync(abs, "utf-8"));
  } catch {
    return null;
  }
}

function copyFileIfPresent(srcAbs: string, dstAbs: string): boolean {
  if (!fs.existsSync(srcAbs)) return false;
  fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
  fs.copyFileSync(srcAbs, dstAbs);
  return true;
}

function readSubmissionSlice(scenario: BlackoutScenarioId, cutoff: number) {
  const abs = path.join(ROOT, "submission", `predictions_${scenario}.csv`);
  if (!fs.existsSync(abs)) return null;
  const raw = fs.readFileSync(abs, "utf-8");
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

function buildResultsJson(): Record<string, unknown> {
  const abs = path.join(ROOT, "reports", "summary.json");
  const meta = getActiveWorldMeta();
  if (!fs.existsSync(abs)) {
    return {
      source: meta.source,
      riskSource: meta.risk_source,
      storage: "file",
      summaries: [],
    };
  }
  const raw = JSON.parse(fs.readFileSync(abs, "utf-8")) as {
    source?: "real" | "benchmark" | "synthetic";
    riskSource?: "model" | "heuristic";
    generatedAt?: string;
    nSeeds?: number;
    seedStart?: number;
    runtimeSec?: number;
    terrainSeeds?: number[];
    mpcConfig?: unknown;
    cfConfig?: unknown;
    physics?: unknown;
    multiTerrain?: unknown;
    provenance?: unknown;
    scenarios?: ScenarioSummary[];
  };
  const createdAt = raw.generatedAt ?? fs.statSync(abs).mtime.toISOString();
  const summaries = (raw.scenarios ?? []).map((s, idx) => ({
    ...s,
    batchId: idx + 1,
    createdAt,
    durationMs: 0,
    config: { mpc: raw.mpcConfig, physics: raw.physics },
    source: raw.source ?? meta.source,
    riskSource: raw.riskSource ?? meta.risk_source,
    storage: "file" as const,
  }));
  return {
    source: summaries[0]?.source ?? meta.source,
    riskSource: summaries[0]?.riskSource ?? meta.risk_source,
    storage: "file",
    nSeeds: raw.nSeeds,
    seedStart: raw.seedStart,
    runtimeSec: raw.runtimeSec,
    terrainSeeds: raw.terrainSeeds,
    mpcConfig: raw.mpcConfig,
    cfConfig: raw.cfConfig,
    multiTerrain: raw.multiTerrain,
    provenance: raw.provenance,
    summaries,
  };
}

function writeBlackoutStaticApi(): { hasCal01Truth: boolean; cutoffFiles: number } {
  const boDir = path.join(API_DIR, "blackout");
  const cutDir = path.join(boDir, "cutoffs");
  fs.mkdirSync(cutDir, { recursive: true });

  const fleet = fs.existsSync(path.join(ROOT, "data", "export", "fleet.json")) ? loadFleetDoc() : null;
  const cfg = loadCalibratedBlackoutConfig();
  const summaryPayload = {
    source: "benchmark",
    benchmarkDisclosure: BENCHMARK_DISCLOSURE,
    scenarios: BLACKOUT_SCENARIOS,
    cutoffs: BLACKOUT_CUTOFFS,
    calibrated: cfg,
    spreadModel: readJsonOptional("reports/blackout/spread_model_report.json"),
    calibration: readJsonOptional("reports/blackout/calibration.json"),
    observationModel: readJsonOptional("reports/blackout/observation_model.json"),
    evaluation: readJsonOptional("reports/blackout/evaluation.json"),
    dispatch: readJsonOptional("reports/blackout/dispatch.json"),
    predictDiagnostics: readJsonOptional("reports/blackout/predict_diagnostics.json"),
    dataQuality: readJsonOptional("reports/blackout/data_quality.json"),
    fleet,
  };
  fs.writeFileSync(path.join(boDir, "summary.json"), JSON.stringify(summaryPayload), "utf-8");

  const truthPath = path.join(ROOT, "data", "raw", "blackout", "calibration_truth.csv");
  const hasCal01Truth = fs.existsSync(truthPath);
  const truthMap = hasCal01Truth ? loadCal01Truth() : null;

  let cutoffFiles = 0;
  for (const scenario of BLACKOUT_SCENARIOS) {
    let weatherPackets: ReturnType<typeof loadWeatherPackets> | null = null;
    let thermalPackets: ReturnType<typeof loadThermalPackets> | null = null;
    try {
      weatherPackets = loadWeatherPackets(scenario);
      thermalPackets = loadThermalPackets(scenario);
    } catch {
      // Optional in minimal checkouts without cleaned blackout packets
    }
    for (const cutoff of BLACKOUT_CUTOFFS) {
      const forecasts = readSubmissionSlice(scenario, cutoff);
      const availThermal = thermalPackets
        ? thermalPackets.filter((p) => p.available_step <= cutoff && p.event_step <= cutoff)
        : [];
      const recentThermal = availThermal.filter((p) => p.event_step >= cutoff - 6);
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

      let windHistory: Array<{
        t: number;
        speedMs: number;
        towardDeg: number;
        fromDeg: number;
        dirDispDeg: number;
        observed: boolean;
      }> = [];
      let windFutureBand: Array<{
        t: number;
        speedMean: number;
        speedStd: number;
        towardMeanDeg: number;
        towardStdDeg: number;
      }> = [];
      if (weatherPackets) {
        const windEst = estimateWindUpToCutoff(weatherPackets, cutoff, {
          defaultStepStdDirDeg: cfg.windStepStdDeg,
          defaultStepStdSpeed: cfg.windStepStdSpeed,
        });
        const trajs = Array.from({ length: 24 }, (_, m) =>
          sampleWindTrajectory(windEst, 6, 9101 + cutoff * 37 + m * 13, cfg.windUncertaintyScale),
        );
        windFutureBand = Array.from({ length: 6 }, (_, h) => {
          const idx = cutoff + h;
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
        windHistory = windEst.steps.map((s) => ({
          t: s.t,
          speedMs: Number(s.speedMs.toFixed(2)),
          towardDeg: Number(s.towardDeg.toFixed(1)),
          fromDeg: Number(s.fromDeg.toFixed(1)),
          dirDispDeg: Number(s.dirDispersionDeg.toFixed(1)),
          observed: s.observed,
        }));
      }

      let truth: null | {
        burningNow: number[];
        affectedNow: number[];
        newAffected3: number[];
        newAffected6: number[];
      } = null;
      if (scenario === "CAL01" && truthMap) {
        const ct = truthMap.get(cutoff);
        if (ct) {
          truth = {
            burningNow: Array.from(ct.burningNow),
            affectedNow: Array.from(ct.affectedNow),
            newAffected3: Array.from(ct.newAffected3),
            newAffected6: Array.from(ct.newAffected6),
          };
        }
      }

      const payload = {
        source: "benchmark",
        benchmarkDisclosure: BENCHMARK_DISCLOSURE,
        scenario,
        cutoff,
        forecasts,
        recentThermalCount: recentThermal.length,
        totalAvailableThermalCount: availThermal.length,
        sourceCounts,
        packets: packetPoints,
        windHistory,
        windFutureBand,
        truth,
      };
      fs.writeFileSync(path.join(cutDir, `${scenario}__${cutoff}.json`), JSON.stringify(payload), "utf-8");
      cutoffFiles++;
    }
  }
  return { hasCal01Truth, cutoffFiles };
}

function copyDirRecursive(srcDir: string, dstDir: string): number {
  if (!fs.existsSync(srcDir)) return 0;
  fs.mkdirSync(dstDir, { recursive: true });
  let count = 0;
  for (const entry of fs.readdirSync(srcDir)) {
    const s = path.join(srcDir, entry);
    const d = path.join(dstDir, entry);
    const st = fs.statSync(s);
    if (st.isDirectory()) count += copyDirRecursive(s, d);
    else {
      fs.copyFileSync(s, d);
      count++;
    }
  }
  return count;
}

async function compileCss() {
  const globalsPath = path.join(ROOT, "src", "app", "globals.css");
  const rawCss = fs.readFileSync(globalsPath, "utf-8");
  const result = await postcss([tailwindPostcss()]).process(rawCss, {
    from: globalsPath,
    to: path.join(OUT_DIR, "app.css"),
  });
  fs.writeFileSync(path.join(OUT_DIR, "app.css"), result.css, "utf-8");
}

async function main() {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(API_DIR, { recursive: true });

  // 1. Bundle the full Ember Atlas React app (identical UI to Vercel/Next.js)
  await build({
    entryPoints: [path.join(SRC_DIR, "app.tsx")],
    bundle: true,
    minify: true,
    format: "iife",
    target: ["es2020"],
    platform: "browser",
    jsx: "automatic",
    tsconfig: path.join(ROOT, "tsconfig.json"),
    outfile: path.join(OUT_DIR, "app.js"),
    define: {
      "process.env.NODE_ENV": '"production"',
    },
  });

  // 2. Compile Tailwind v4 + Ember Atlas globals.css identically to Next.js
  await compileCss();

  // 3. Copy HTML shell
  fs.copyFileSync(path.join(SRC_DIR, "index.html"), path.join(OUT_DIR, "index.html"));

  // 4. Write offline api-data payloads matching every /api/* contract
  copyFileIfPresent(path.join(ROOT, "data", "export", "world.json"), path.join(API_DIR, "world.json"));
  copyFileIfPresent(path.join(ROOT, "data", "export", "weather.json"), path.join(API_DIR, "weather.json"));
  fs.writeFileSync(path.join(API_DIR, "results.json"), JSON.stringify(buildResultsJson()), "utf-8");

  let reportsCopied = 0;
  for (const rel of ALLOWED_REPORTS) {
    if (copyFileIfPresent(path.join(ROOT, "reports", rel), path.join(API_DIR, "reports", rel))) {
      reportsCopied++;
    }
  }

  const boStats = writeBlackoutStaticApi();
  const replaysCopied = copyDirRecursive(path.join(ROOT, "public", "replays"), path.join(OUT_DIR, "replays"));

  // 5. Measure total bundle footprint
  let totalBytes = 0;
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d)) {
      const p = path.join(d, e);
      const st = fs.statSync(p);
      if (st.isDirectory()) walk(p);
      else totalBytes += st.size;
    }
  };
  walk(OUT_DIR);

  console.log(`Built full Ember Atlas offline bundle at ${OUT_DIR}`);
  console.log(
    `Total assets: ${(totalBytes / 1024 / 1024).toFixed(2)} MB | reports=${reportsCopied} | blackoutCutoffs=${boStats.cutoffFiles} (hasCal01Truth=${boStats.hasCal01Truth}) | replays=${replaysCopied}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
