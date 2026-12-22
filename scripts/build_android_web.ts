import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { BLACKOUT_CUTOFFS, BLACKOUT_SCENARIOS, dataToEngineRow } from "../src/lib/fireline/blackout/types";
import { GRID, N } from "../src/lib/fireline/config";

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, "android-web");
const OUT_DIR = path.join(ROOT, "android", "app", "src", "main", "assets", "web");
const DATA_DIR = path.join(OUT_DIR, "data");

function readJsonOptional(rel: string): unknown {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return null;
  return JSON.parse(fs.readFileSync(abs, "utf-8"));
}

function u8ToB64(arr: Uint8Array): string {
  return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString("base64");
}

function buildBlackoutGrids() {
  const scenarios: Record<string, Record<string, Record<string, string>>> = {};
  for (const scen of BLACKOUT_SCENARIOS) {
    const csvPath = path.join(ROOT, "submission", `predictions_${scen}.csv`);
    if (!fs.existsSync(csvPath)) continue;
    const raw = fs.readFileSync(csvPath, "utf-8").split(/\r?\n/);
    const perCut: Record<string, { b: Uint8Array; a: Uint8Array; n3: Uint8Array; n6: Uint8Array }> = {};
    for (const c of BLACKOUT_CUTOFFS) {
      perCut[String(c)] = {
        b: new Uint8Array(N),
        a: new Uint8Array(N),
        n3: new Uint8Array(N),
        n6: new Uint8Array(N),
      };
    }
    for (let i = 1; i < raw.length; i++) {
      const line = raw[i];
      if (!line) continue;
      const cols = line.split(",");
      const bucket = perCut[cols[1]];
      if (!bucket) continue;
      const cid = Number(cols[2].slice(1));
      const dr = Math.floor(cid / GRID);
      const dc = cid % GRID;
      const engIdx = dataToEngineRow(dr, GRID) * GRID + dc;
      bucket.b[engIdx] = Math.round(Math.max(0, Math.min(1, Number(cols[3]))) * 255);
      bucket.a[engIdx] = Math.round(Math.max(0, Math.min(1, Number(cols[4]))) * 255);
      bucket.n3[engIdx] = Math.round(Math.max(0, Math.min(1, Number(cols[5]))) * 255);
      bucket.n6[engIdx] = Math.round(Math.max(0, Math.min(1, Number(cols[6]))) * 255);
    }
    scenarios[scen] = {};
    for (const c of BLACKOUT_CUTOFFS) {
      const b = perCut[String(c)];
      scenarios[scen][String(c)] = {
        p_burning_now: u8ToB64(b.b),
        p_affected_now: u8ToB64(b.a),
        p_new_affected_3: u8ToB64(b.n3),
        p_new_affected_6: u8ToB64(b.n6),
      };
    }
  }

  // Optional CAL01 truth (only when calibration_truth.csv is present locally; omitted cleanly in CI)
  const truthPath = path.join(ROOT, "data", "raw", "blackout", "calibration_truth.csv");
  let cal01Truth: Record<string, { truth_burning: string; truth_affected: string }> | null = null;
  if (fs.existsSync(truthPath)) {
    const lines = fs.readFileSync(truthPath, "utf-8").split(/\r?\n/);
    const map: Record<string, { b: Uint8Array; a: Uint8Array }> = {};
    for (const c of BLACKOUT_CUTOFFS) map[String(c)] = { b: new Uint8Array(N), a: new Uint8Array(N) };
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const cols = line.split(",");
      const bucket = map[cols[1]];
      if (!bucket) continue;
      const cid = Number(cols[2].slice(1));
      const dr = Math.floor(cid / GRID);
      const dc = cid % GRID;
      const engIdx = dataToEngineRow(dr, GRID) * GRID + dc;
      bucket.b[engIdx] = Number(cols[3]) ? 255 : 0;
      bucket.a[engIdx] = Number(cols[4]) ? 255 : 0;
    }
    cal01Truth = {};
    for (const c of BLACKOUT_CUTOFFS) {
      const b = map[String(c)];
      cal01Truth[String(c)] = {
        truth_burning: u8ToB64(b.b),
        truth_affected: u8ToB64(b.a),
      };
    }
  }

  return {
    grid: GRID,
    cutoffs: BLACKOUT_CUTOFFS,
    hasCal01Truth: cal01Truth !== null,
    scenarios,
    cal01Truth,
  };
}

async function main() {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });

  await build({
    entryPoints: [path.join(SRC_DIR, "main.ts")],
    bundle: true,
    minify: true,
    format: "iife",
    target: ["es2020"],
    platform: "browser",
    outfile: path.join(OUT_DIR, "app.js"),
    define: {
      "process.env.NODE_ENV": '"production"',
    },
  });

  fs.copyFileSync(path.join(SRC_DIR, "index.html"), path.join(OUT_DIR, "index.html"));
  fs.copyFileSync(path.join(SRC_DIR, "style.css"), path.join(OUT_DIR, "style.css"));

  const copies: Array<[string, string]> = [
    ["data/export/world.json", "world.json"],
    ["data/export/weather.json", "weather.json"],
    ["data/export/fleet.json", "fleet.json"],
    ["data/export/spread_model.json", "spread_model.json"],
    ["reports/summary.json", "summary.json"],
  ];
  for (const [srcRel, dstName] of copies) {
    const abs = path.join(ROOT, srcRel);
    if (fs.existsSync(abs)) {
      fs.copyFileSync(abs, path.join(DATA_DIR, dstName));
    }
  }

  const blackoutSummary = {
    source: "benchmark",
    benchmarkDisclosure:
      "Organiser-supplied PS 01 The Blackout: Wind Shift benchmark (source: benchmark). Official brief notes: Synthetic benchmark only.",
    calibrated: readJsonOptional("configs/blackout_calibrated.json"),
    spreadModel: readJsonOptional("reports/blackout/spread_model_report.json"),
    calibration: readJsonOptional("reports/blackout/calibration.json"),
    observationModel: readJsonOptional("reports/blackout/observation_model.json"),
    evaluation: readJsonOptional("reports/blackout/evaluation.json"),
    dispatch: readJsonOptional("reports/blackout/dispatch.json"),
    dataQuality: readJsonOptional("reports/blackout/data_quality.json"),
    diagnostics: readJsonOptional("reports/blackout/diagnostics.json"),
    obsSmooth: readJsonOptional("configs/blackout_obs_smooth.json"),
    recal: readJsonOptional("configs/blackout_recal.json"),
  };
  fs.writeFileSync(path.join(DATA_DIR, "blackout_summary.json"), JSON.stringify(blackoutSummary), "utf-8");

  const grids = buildBlackoutGrids();
  fs.writeFileSync(path.join(DATA_DIR, "blackout_grids.json"), JSON.stringify(grids), "utf-8");

  // Print bundle report
  let total = 0;
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d)) {
      const p = path.join(d, e);
      const st = fs.statSync(p);
      if (st.isDirectory()) walk(p);
      else total += st.size;
    }
  };
  walk(OUT_DIR);
  console.log(`Built offline Android web bundle at ${OUT_DIR}`);
  console.log(`Total assets: ${(total / 1024).toFixed(1)} KB (hasCal01Truth=${grids.hasCal01Truth})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
