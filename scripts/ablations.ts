/* Phase G ablations:
   1) Ensemble ablation (mpc vs mpc_noens) with weatherForecast="persistence" vs "known" on wind_shift and dry_extreme (50 seeds).
   2) Firebreak planner trigger diagnostics across all 5 scenarios (50 seeds each, procedural terrain 7).
   Usage: npx tsx scripts/ablations.ts [nSeeds=50] */
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_PHYSICS, GRID, N, STATE } from "../src/lib/fireline/config";
import { ensembleForecast } from "../src/lib/fireline/forecast";
import { planFirebreak } from "../src/lib/fireline/firebreak";
import { SEED_START, evaluateScenario } from "../src/lib/fireline/evaluate";
import { runEpisode } from "../src/lib/fireline/runner";
import { SCENARIOS } from "../src/lib/fireline/scenarios";
import { Simulator } from "../src/lib/fireline/sim";
import { bootstrapCI, mean, wilcoxon } from "../src/lib/fireline/stats";
import { weatherSeries } from "../src/lib/fireline/weather";
import { buildWorld, nearestBurnable } from "../src/lib/fireline/world";
import { hasExportedWorld, loadWorld } from "../src/lib/fireline/worldLoader";

const nSeeds = Number(process.argv[2] ?? 50);

function diagnoseFirebreak() {
  const world = buildWorld(7);
  const rows: Array<{ scenario: string; noProt: number; cutTooBig: number; activated: number; maxBurnProbAtSettlement: number; totalChecks: number }> = [];
  for (const scn of SCENARIOS) {
    let noProt = 0, cutTooBig = 0, activated = 0, totalChecks = 0, maxPb = 0;
    const wx = weatherSeries(scn.weather, scn.maxSteps + 1);
    for (let s = 0; s < nSeeds; s++) {
      const seed = SEED_START + s;
      const sim = new Simulator(world, scn.physics, seed, wx[0]);
      for (const [y, x] of scn.ignitions) {
        const c = nearestBurnable(world, y, x);
        sim.ignite(c);
      }
      // Check at dispatch start (t=12) and every 6 steps up to t=36
      for (let t = 0; t <= 36 && sim.burning > 0; t++) {
        sim.setWeather(wx[t]);
        if (t >= scn.responseDelay && (t - scn.responseDelay) % 6 === 0) {
          const fc = ensembleForecast(sim, wx[t], 48, 12, t);
          for (let i = 0; i < N; i++) {
            if (world.value[i] >= 5 && sim.state[i] === STATE.UNBURNED) {
              if (fc.burnProb[i] > maxPb) maxPb = fc.burnProb[i];
            }
          }
          const plan = planFirebreak(sim, world, fc);
          totalChecks++;
          if (plan.protectedThreatened === 0) noProt++;
          else if (plan.cells.length === 0) cutTooBig++;
          else activated++;
        }
        sim.step();
      }
    }
    void DEFAULT_PHYSICS; void GRID;
    rows.push({ scenario: scn.id, noProt, cutTooBig, activated, maxBurnProbAtSettlement: maxPb, totalChecks });
  }
  return rows;
}

function runEnsembleAblation() {
  const world = hasExportedWorld() ? loadWorld() : buildWorld(7);
  const targetScenarios = ["wind_shift", "dry_extreme"];
  const modes: Array<"persistence" | "known"> = ["persistence", "known"];
  const results: Array<{
    scenario: string;
    mode: string;
    mpcMean: number;
    noensMean: number;
    meanDiff: number;
    ci: [number, number];
    winRate: number;
    p: number;
  }> = [];

  for (const scnId of targetScenarios) {
    for (const mode of modes) {
      const t0 = Date.now();
      const rows = evaluateScenario(scnId, nSeeds, {
        strategies: ["mpc", "mpc_noens"],
        world,
        weatherForecast: mode,
      });
      const mpc = rows.filter((r) => r.strategy === "mpc").sort((a, b) => a.seed - b.seed);
      const noens = rows.filter((r) => r.strategy === "mpc_noens").sort((a, b) => a.seed - b.seed);
      // positive diff = mpc burned fewer ha than mpc_noens
      const diffs = mpc.map((r, i) => noens[i].burnedHa - r.burnedHa);
      const w = wilcoxon(diffs);
      results.push({
        scenario: scnId,
        mode,
        mpcMean: mean(mpc.map((r) => r.burnedHa)),
        noensMean: mean(noens.map((r) => r.burnedHa)),
        meanDiff: mean(diffs),
        ci: bootstrapCI(diffs, 2000, 777),
        winRate: diffs.filter((d) => d > 0).length / diffs.length,
        p: w.p,
      });
      console.log(`ensemble ${scnId} (${mode}): mpc=${mean(mpc.map((r) => r.burnedHa)).toFixed(1)} noens=${mean(noens.map((r) => r.burnedHa)).toFixed(1)} p=${w.p.toFixed(3)} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    }
  }
  return { source: world.meta?.source ?? "synthetic", results };
}

function main() {
  console.log(`Running Phase G ablations (nSeeds=${nSeeds})...`);
  const ens = runEnsembleAblation();
  console.log("Diagnosing firebreak planner triggers (procedural terrain 7, unsuppressed front)...");
  const fb = diagnoseFirebreak();

  // Also check actual mpc_fb firebreak cells built across 50 seeds in default
  const w7 = buildWorld(7);
  let defFbNonzero = 0;
  for (let s = 0; s < nSeeds; s++) {
    const r = runEpisode({ scenario: SCENARIOS[0], strategy: "mpc_fb", seed: SEED_START + s, world: w7 });
    if (r.metrics.firebreakCells > 0) defFbNonzero++;
  }

  let md = `> **DATA SOURCE: ${ens.source.toUpperCase()}** (ensemble ablation); **SYNTHETIC PROCEDURAL TERRAIN 7** (firebreak trigger diagnostics)

# Ensemble & Firebreak Ablation Report

Generated by \`npx tsx scripts/ablations.ts ${nSeeds}\` (seeds ${SEED_START}..${SEED_START + nSeeds - 1}, paired CRN).

## 1. Ensemble forecaster ablation (\`mpc\` vs \`mpc_noens\`)

Positive \`Mean diff (noens - mpc)\` means the ensemble burned **fewer** hectares than the static-risk stand-in.

| Scenario | Weather forecast mode | \`mpc\` mean ha | \`mpc_noens\` mean ha | Diff ha [95% CI] | Win rate | Raw p |
|---|---|---:|---:|---:|---:|---:|
`;
  for (const r of ens.results) {
    md += `| \`${r.scenario}\` | \`${r.mode}\` | ${r.mpcMean.toFixed(1)} | ${r.noensMean.toFixed(1)} | ${r.meanDiff.toFixed(1)} [${r.ci[0].toFixed(1)}, ${r.ci[1].toFixed(1)}] | ${(100 * r.winRate).toFixed(0)}% | ${r.p < 0.001 ? "<0.001" : r.p.toFixed(3)} |\n`;
  }

  md += `
## 2. Firebreak min-cut planner diagnosis

Exact trigger conditions in \`src/lib/fireline/firebreak.ts\`:
1. \`protectedThreatened === 0\`: no settlement cell (\`value >= 5\`) has forecast \`burnProb >= 0.03\` within the 12-step (2 h) horizon.
2. \`cutSize > maxCells\` (\`maxCells = 30\`): Dinic max-flow exceeds 30 cells, so the planner aborts and returns \`[]\`.

Actual \`mpc_fb\` runs building >0 firebreak cells in \`default\` (procedural terrain 7, ${nSeeds} seeds): **${defFbNonzero}/${nSeeds}**.

Diagnostics on unsuppressed fires (checked every 6 steps from \`t=12\` to \`t=36\`):

| Scenario | Total checks | \`noProt\` (settlement burnProb < 0.03) | \`cutTooBig\` (flow > 30) | Activated | Max settlement burnProb |
|---|---:|---:|---:|---:|---:|
`;
  for (const r of fb) {
    md += `| \`${r.scenario}\` | ${r.totalChecks} | ${r.noProt} | ${r.cutTooBig} | ${r.activated} | ${r.maxBurnProbAtSettlement.toFixed(3)} |\n`;
  }

  md += `
### Honest takeaway

- With \`mpc_fb\` in \`default\`, active suppression contains the fire near the western ignition before the 12-step forecast ever reaches a settlement (\`burnProb >= 0.03\`), so the firebreak planner returns \`[]\` almost every time.
- Firebreaks therefore remain **behind a flag** (\`useFirebreaks: false\` by default) and are **not** presented as a headline differentiator.
`;

  fs.mkdirSync("reports", { recursive: true });
  fs.writeFileSync(path.join("reports", "ablations.md"), md);
  fs.writeFileSync(path.join("reports", "ablations.json"), JSON.stringify({ ensemble: ens, firebreak: fb, defaultMpcFbNonzero: defFbNonzero, nSeeds }, null, 2));
  console.log("wrote reports/ablations.md");
}

main();
