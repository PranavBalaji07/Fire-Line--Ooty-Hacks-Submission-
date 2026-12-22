/* Full evaluation: all strategies x all scenarios x N seeds (same seeds for every strategy).
   Also runs multi-terrain evaluation on procedural terrains [7, 11, 21, 42, 99].
   Usage: npx tsx scripts/evaluate.ts [nSeeds=50]
   Writes reports/{results.csv,summary.json,RESULTS.md} and optionally persists to PostgreSQL if DATABASE_URL is set. */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import {
  EVAL_STRATEGIES,
  evaluateMultiTerrain,
  evaluateScenario,
  SEED_START,
  summarize,
  TERRAIN_SEEDS,
  type RunRow,
  type ScenarioSummary,
} from "../src/lib/fireline/evaluate";
import { SCENARIOS } from "../src/lib/fireline/scenarios";
import { DEFAULT_MPC, STRATEGY_LABELS } from "../src/lib/fireline/strategies";
import { DEFAULT_CF } from "../src/lib/fireline/counterfactual";
import { DEFAULT_PHYSICS } from "../src/lib/fireline/config";
import { saveBatch } from "../src/lib/fireline/store";
import { isDbConfigured, pool } from "../src/db";
import { buildWorld } from "../src/lib/fireline/world";
import { DEFAULT_WORLD_EXPORT, resolveWorld } from "../src/lib/fireline/worldLoader";

const args = process.argv.slice(2);
const numArg = args.find((a) => !a.startsWith("--"));
const n = Number(numArg ?? 50);
const worldArg = args.find((a) => a.startsWith("--world="))?.split("=")[1] ?? "export";
if (worldArg !== "export" && worldArg !== "procedural") {
  throw new Error(`Invalid --world=${worldArg}; expected 'export' or 'procedural'`);
}
const outArg = args.find((a) => a.startsWith("--out="))?.split("=")[1];
const outDir = outArg ?? (worldArg === "procedural" ? path.join("reports", "synthetic") : "reports");
const f = (x: number, d = 1) => x.toFixed(d);
const fmtP = (p: number) => (p < 0.001 ? "<0.001" : f(p, 3));

function getGitCommit(): string {
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "unknown";
  }
}

function getDataLabel(source: string): string {
  if (source === "real") return "REAL DATA";
  if (source === "benchmark") return "ORGANISER BENCHMARK (synthetic)";
  return "SYNTHETIC DATA";
}

function sha256File(p: string): string | null {
  if (!fs.existsSync(p)) return null;
  return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const pickWorld = (scn: (typeof SCENARIOS)[number]) =>
    worldArg === "procedural" ? buildWorld(scn.terrainSeed) : resolveWorld(scn);
  const defaultWorld = pickWorld(SCENARIOS[0]);
  const dataSource = defaultWorld.meta?.source ?? "synthetic";
  const riskSource = defaultWorld.meta?.risk_source ?? "heuristic";
  const worldFileHash = worldArg === "export" ? sha256File(DEFAULT_WORLD_EXPORT) : null;
  const provenance = {
    dataLabel: getDataLabel(dataSource),
    worldOrigin: worldArg === "export" ? DEFAULT_WORLD_EXPORT : `procedural(terrainSeed=${SCENARIOS[0].terrainSeed})`,
    worldSource: dataSource,
    riskSource,
    weatherSource: "scenario_shift_model",
    worldSha256: worldFileHash,
    inputHashes: defaultWorld.meta?.inputs ?? [],
    gitCommit: getGitCommit(),
  };
  const all: RunRow[] = [];
  const sums: ScenarioSummary[] = [];
  const tStartAll = Date.now();

  for (const scn of SCENARIOS) {
    const world = pickWorld(scn);
    const t0 = Date.now();
    const rows = evaluateScenario(scn.id, n, { world });
    const ms = Date.now() - t0;
    console.log(`${scn.id}: ${rows.length} runs in ${(ms / 1000).toFixed(1)}s`);
    if (worldArg === "export" && !outArg) {
      await saveBatch(scn.id, rows, { mpc: DEFAULT_MPC, cf: DEFAULT_CF, physics: DEFAULT_PHYSICS }, ms);
    }
    all.push(...rows);
    sums.push(summarize(scn.id, rows));
  }

  // Multi-terrain robustness check on procedural terrains [7, 11, 21, 42, 99]
  const nPerTerrain = Math.max(5, Math.min(10, Math.floor(n / TERRAIN_SEEDS.length) || 5));
  const multiTerrain: Record<string, { perTerrain: Array<{ terrainSeed: number; greedyHa: number; frontHa: number; mpcHa: number; cfHa: number }>; pooledMpcVsFrontPct: number; pooledMpcVsFrontPAdj: number }> = {};
  const mtStrats = ["none", "greedy", "front", "mpc", "cf"];
  console.log(`Running multi-terrain check (${TERRAIN_SEEDS.join(",")}, ${nPerTerrain} seeds/terrain)...`);
  for (const scn of SCENARIOS) {
    const t0 = Date.now();
    const mt = evaluateMultiTerrain(scn.id, nPerTerrain, TERRAIN_SEEDS, { strategies: mtStrats });
    const c = mt.pooled.comparisons.find((x) => x.strategy === "mpc" && x.vs === "front" && x.metric === "burnedHa");
    multiTerrain[scn.id] = {
      perTerrain: mt.perTerrain.map(({ terrainSeed, summary }) => {
        const g = (id: string) => summary.strategies.find((s) => s.strategy === id)?.metrics.burnedHa.mean ?? NaN;
        return { terrainSeed, greedyHa: g("greedy"), frontHa: g("front"), mpcHa: g("mpc"), cfHa: g("cf") };
      }),
      pooledMpcVsFrontPct: c?.pctImprovement ?? 0,
      pooledMpcVsFrontPAdj: c?.pAdj ?? 1,
    };
    console.log(`  multi-terrain ${scn.id}: done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }

  const totalSec = ((Date.now() - tStartAll) / 1000).toFixed(1);
  const cols = ["scenario", "strategy", "seed", "burnedCells", "burnedHa", "peakFire", "containmentStep", "contained", "unitsDeployed", "actions", "cellsTreated", "travelKm", "valueLost", "firebreakCells"] as const;
  fs.writeFileSync(path.join(outDir, "results.csv"), [cols.join(","), ...all.map((r) => cols.map((c) => r[c]).join(","))].join("\n"));
  fs.writeFileSync(path.join(outDir, "summary.json"), JSON.stringify({
    source: dataSource,
    riskSource,
    provenance,
    generatedAt: new Date().toISOString(),
    nSeeds: n,
    seedStart: SEED_START,
    mpcConfig: DEFAULT_MPC,
    cfConfig: DEFAULT_CF,
    physics: DEFAULT_PHYSICS,
    terrainSeeds: TERRAIN_SEEDS,
    multiTerrain,
    scenarios: sums,
  }, null, 2));

  let md = `> **DATA SOURCE: ${provenance.dataLabel}** (world: \`${provenance.worldOrigin}\` | risk: \`${riskSource}\` | weather: \`${provenance.weatherSource}\` | commit: \`${provenance.gitCommit}\` | ${n} paired seeds/scenario)\n\n`;
  md += `# FIRELINE evaluation results\n\n`;
  md += `Generated by \`npx tsx scripts/evaluate.ts ${n}\` (seeds ${SEED_START}..${SEED_START + n - 1}, identical across every strategy).\n`;
  md += `CIs are 95% percentile-bootstrap CIs of the mean (2000 resamples). Improvement = \`(baseline - method) / baseline\`. Raw \`p\` = two-sided paired Wilcoxon signed-rank; \`p_adj\` = **Holm-Bonferroni** adjusted across all headline paired tests (\`burnedHa\` and \`containmentStep\`) per scenario.\n`;
  md += `Counterfactual dispatch (\`cf\`) settings: \`Kc=${DEFAULT_CF.Kc}\`, \`Ke=${DEFAULT_CF.Ke}\`, \`H=${DEFAULT_CF.H}\`, \`lambdaCost=${DEFAULT_CF.lambdaCost}\`.\n\n`;

  for (const s of sums) {
    const scn = SCENARIOS.find((x) => x.id === s.scenario)!;
    md += `## ${scn.name} (\`${s.scenario}\`)\n${scn.description}\n\n`;
    md += `| Strategy | Burned ha (mean [95% CI]) | Contain. step | Contained % | Travel km | Value lost | Cells treated |\n|---|---|---|---|---|---|---|\n`;
    for (const st of s.strategies) {
      const m = st.metrics;
      md += `| ${STRATEGY_LABELS[st.strategy] ?? st.strategy} | ${f(m.burnedHa.mean, 0)} [${f(m.burnedHa.ci[0], 0)}, ${f(m.burnedHa.ci[1], 0)}] | ${f(m.containmentStep.mean, 0)} | ${f(100 * st.containedRate, 0)} | ${f(m.travelKm.mean)} | ${f(m.valueLost.mean, 0)} | ${f(m.cellsTreated.mean, 0)} |\n`;
    }
    md += `\n**Paired comparison on burned area (positive = fewer ha burned than reference):**\n\n`;
    md += `| Method | vs | Mean diff ha [95% CI] | Improvement | Win rate | p (raw) | p_adj (Holm) |\n|---|---|---|---|---|---|---|\n`;
    for (const c of s.comparisons.filter((c) => c.metric === "burnedHa")) {
      md += `| ${STRATEGY_LABELS[c.strategy] ?? c.strategy} | ${STRATEGY_LABELS[c.vs] ?? c.vs} | ${f(c.meanDiff, 0)} [${f(c.ci[0], 0)}, ${f(c.ci[1], 0)}] | ${f(c.pctImprovement, 0)}% | ${f(100 * c.winRate, 0)}% | ${fmtP(c.p)} | ${fmtP(c.pAdj)} |\n`;
    }
    md += "\n";
  }

  md += `## Component-contribution & fairness note\n\n`;
  md += `- **Stronger baseline (\`front\`) & fair variants (\`greedy_prio\`, \`front_prio\`):** The original \`greedy\` baseline could target interior burning cells and did not pass local priority scores into unit cell selection. \`front\` restricts targets to active front cells (at least one unburned neighbour), and \`greedy_prio\` / \`front_prio\` pass the unburned-neighbour count as local cell priority so comparisons isolate dispatch quality.\n`;
  md += `- **Why \`mpc_noreplan\` (stale forecast) and \`mpc_noreplan_live\` differ:** The original \`mpc_noreplan\` stops re-running the ensemble after the first plan; once its 12-step forecast horizon expires, \`fc.burnProb\` stays frozen on an outdated region of the map, giving units poor or zero targets. \`mpc_noreplan_live\` also plans targets once without re-running the ensemble, but refreshes threat scores from the **live** fire state when retargeting idle units—separating the true value of rolling-horizon replanning from the artifact of an expired forecast.\n\n`;

  md += `## Multi-terrain robustness (procedural terrains \`[${TERRAIN_SEEDS.join(", ")}]\`, ${nPerTerrain} seeds/terrain)\n\n`;
  for (const scn of SCENARIOS) {
    const mt = multiTerrain[scn.id];
    md += `### ${scn.name} (\`${scn.id}\`) — pooled MPC vs \`front\`: ${f(mt.pooledMpcVsFrontPct, 0)}% (p_adj=${fmtP(mt.pooledMpcVsFrontPAdj)})\n\n`;
    md += `| Terrain seed | \`greedy\` ha | \`front\` ha | \`mpc\` ha | \`cf\` ha |\n|---|---:|---:|---:|---:|\n`;
    for (const row of mt.perTerrain) {
      md += `| ${row.terrainSeed} | ${f(row.greedyHa, 0)} | ${f(row.frontHa, 0)} | ${f(row.mpcHa, 0)} | ${f(row.cfHa, 0)} |\n`;
    }
    md += "\n";
  }

  void EVAL_STRATEGIES;
  fs.writeFileSync(path.join(outDir, "RESULTS.md"), md);
  console.log(`wrote ${path.join(outDir, "RESULTS.md")} in ${totalSec}s`);
  if (isDbConfigured()) await pool.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
