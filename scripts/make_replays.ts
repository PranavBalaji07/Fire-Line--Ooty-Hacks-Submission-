/* Generate deterministic instant-replay JSON bundles in public/replays/.
 * Usage: npm run replays
 */
import { execSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { UNIT_TYPES } from "../src/lib/fireline/config";
import { runEpisode } from "../src/lib/fireline/runner";
import { SCENARIOS } from "../src/lib/fireline/scenarios";
import {
  DEFAULT_WORLD_EXPORT,
  resolveWorld,
  weatherFromExport,
} from "../src/lib/fireline/worldLoader";

const REPLAY_STRATEGIES = ["greedy", "front", "mpc", "cf"] as const;
const REPLAY_SEED = 101;
const OUT_DIR = path.resolve("public", "replays");
const MAX_TOTAL_BYTES = 15 * 1024 * 1024; // 15 MB budget

function getGitCommit(): string {
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf-8" }).trim();
  } catch {
    return "unknown";
  }
}

function getWorldSha256(): string {
  const abs = path.resolve(DEFAULT_WORLD_EXPORT);
  if (!fs.existsSync(abs)) return "procedural";
  return crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex");
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  // Remove stale replay files from earlier runs
  for (const name of fs.readdirSync(OUT_DIR)) {
    if (name.endsWith(".json")) fs.unlinkSync(path.join(OUT_DIR, name));
  }

  const generatedAt = new Date().toISOString();
  const gitCommit = getGitCommit();
  const worldHash = getWorldSha256();
  let totalBytes = 0;

  const entries: Array<{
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
  }> = [];

  for (const scn of SCENARIOS) {
    const world = resolveWorld(scn);
    const fleet: Record<string, number> = {};
    for (const k of Object.keys(UNIT_TYPES)) {
      fleet[k] = scn.fleet[k] ?? 0;
    }
    const weatherOverride = scn.weatherSeriesId
      ? (weatherFromExport(scn.weatherSeriesId, scn.maxSteps + 1) ?? undefined)
      : undefined;

    for (const strategy of REPLAY_STRATEGIES) {
      const t0 = Date.now();
      const r = runEpisode({
        scenario: scn,
        strategy,
        seed: REPLAY_SEED,
        fleet,
        shifts: [],
        record: true,
        world,
        weatherOverride,
      });
      const file = `${scn.id}__${strategy}__${REPLAY_SEED}.json`;
      const payload = {
        meta: {
          scenario: scn.id,
          strategy,
          seed: REPLAY_SEED,
          steps: r.steps,
          fleet,
          shifts: [],
          computeMs: Date.now() - t0,
          responseDelay: scn.responseDelay,
          source: r.dataSource,
          riskSource: r.riskSource,
        },
        source: r.dataSource,
        riskSource: r.riskSource,
        metrics: r.metrics,
        recording: r.recording,
        replayMeta: {
          isReplay: true,
          generatedAt,
          gitCommit,
          worldHash,
          inputs: world.meta?.inputs ?? [],
        },
      };
      const json = JSON.stringify(payload);
      const bytes = Buffer.byteLength(json, "utf8");
      totalBytes += bytes;
      fs.writeFileSync(path.join(OUT_DIR, file), json, "utf8");
      entries.push({
        scenario: scn.id,
        strategy,
        seed: REPLAY_SEED,
        fleet,
        file,
        bytes,
        source: r.dataSource,
        riskSource: r.riskSource,
        worldHash,
        inputs: world.meta?.inputs ?? [],
        generatedAt,
        gitCommit,
      });
      console.log(`  wrote ${file} (${(bytes / 1024).toFixed(1)} KB, burned=${r.metrics.burnedHa} ha, ${Date.now() - t0}ms)`);
    }
  }

  const index = {
    schemaVersion: 1,
    generatedAt,
    gitCommit,
    worldHash,
    source: entries[0]?.source ?? "synthetic",
    riskSource: entries[0]?.riskSource ?? "heuristic",
    inputs: entries[0]?.inputs ?? [],
    totalBytes,
    replays: entries,
  };
  const indexJson = JSON.stringify(index, null, 2);
  fs.writeFileSync(path.join(OUT_DIR, "index.json"), indexJson, "utf8");
  totalBytes += Buffer.byteLength(indexJson, "utf8");

  console.log(
    `\nGenerated ${entries.length} replays in public/replays/ — total ${(totalBytes / (1024 * 1024)).toFixed(2)} MB (limit 15.00 MB)`,
  );
  if (totalBytes > MAX_TOTAL_BYTES) {
    console.error(`ERROR: total replay size ${totalBytes} bytes exceeds 15 MB limit.`);
    process.exit(1);
  }
}

main();
