/* Real-world ignition-location robustness check (PART 1 section 5.6 item 4).
   When world.meta.source !== "synthetic", varies ignition locations deterministically
   across 5 spread-out burnable cells on the active exported world instead of
   relying solely on procedural terrain seeds.
   Usage: npx tsx scripts/blackout_ignition_robustness.ts [nSeeds=5] */
import fs from "node:fs";
import path from "node:path";
import { runEpisode } from "../src/lib/fireline/runner";
import { SCENARIOS } from "../src/lib/fireline/scenarios";
import { holmBonferroni, mean, wilcoxon } from "../src/lib/fireline/stats";
import { nearestBurnable } from "../src/lib/fireline/world";
import { loadWorld } from "../src/lib/fireline/worldLoader";
import { GRID } from "../src/lib/fireline/config";

const nSeeds = Math.max(3, Number(process.argv[2] ?? 5));
const SEED_BASE = 201;
const IGNITION_SITES: ReadonlyArray<{ id: string; y: number; x: number }> = [
  { id: "centre_C2015", y: 32, x: 31 },
  { id: "nw_quadrant", y: 18, x: 18 },
  { id: "ne_quadrant", y: 18, x: 46 },
  { id: "sw_quadrant", y: 46, x: 18 },
  { id: "se_quadrant", y: 46, x: 46 },
];
const STRATEGIES = ["none", "greedy", "front", "mpc"] as const;

function main() {
  const t0 = performance.now();
  const world = loadWorld();
  const scn = SCENARIOS.find((s) => s.id === "default")!;

  const perSite: Array<{
    siteId: string;
    engineCell: [number, number];
    means: Record<string, number>;
    mpcVsFrontPct: number;
  }> = [];

  const pairedDiffs: number[] = [];
  const rawMpc: number[] = [];
  const rawFront: number[] = [];

  console.log(`=== Real-World Ignition-Location Robustness (${world.meta?.region ?? "world"}, ${nSeeds} seeds/site) ===`);
  for (const site of IGNITION_SITES) {
    const idx = nearestBurnable(world, site.y, site.x);
    const ey = (idx / GRID) | 0;
    const ex = idx % GRID;
    const means: Record<string, number> = {};
    const byStrat: Record<string, number[]> = {};

    for (const st of STRATEGIES) {
      const vals: number[] = [];
      for (let s = 0; s < nSeeds; s++) {
        const res = runEpisode({
          scenario: scn,
          strategy: st,
          seed: SEED_BASE + s,
          world,
          ignitions: [[ey, ex]],
          record: false,
        });
        vals.push(res.metrics.burnedHa);
      }
      byStrat[st] = vals;
      means[st] = Number(mean(vals).toFixed(1));
    }

    for (let s = 0; s < nSeeds; s++) {
      pairedDiffs.push(byStrat.front[s] - byStrat.mpc[s]);
      rawMpc.push(byStrat.mpc[s]);
      rawFront.push(byStrat.front[s]);
    }
    const pct = means.front > 0 ? Number((((means.front - means.mpc) / means.front) * 100).toFixed(1)) : 0;
    perSite.push({ siteId: site.id, engineCell: [ey, ex], means, mpcVsFrontPct: pct });
    console.log(
      `  ${site.id.padEnd(13)} (${ey},${ex}) | none=${means.none.toFixed(0).padStart(4)} greedy=${means.greedy.toFixed(0).padStart(4)} front=${means.front.toFixed(0).padStart(4)} mpc=${means.mpc.toFixed(0).padStart(4)} | mpc vs front=${pct >= 0 ? "-" : "+"}${Math.abs(pct).toFixed(1)}%`,
    );
  }

  const pooledFront = mean(rawFront);
  const pooledMpc = mean(rawMpc);
  const pooledPct = pooledFront > 0 ? Number((((pooledFront - pooledMpc) / pooledFront) * 100).toFixed(1)) : 0;
  const w = wilcoxon(pairedDiffs);
  const [pAdj] = holmBonferroni([w.p]);

  const doc = {
    generatedAt: new Date().toISOString(),
    source: world.meta?.source ?? "synthetic",
    riskSource: world.meta?.risk_source ?? "heuristic",
    region: world.meta?.region ?? null,
    rule: "5 deterministic burnable cells across centre (C2015) and four quadrants, nudged via nearestBurnable() if non-burnable.",
    scenario: scn.id,
    nSeedsPerSite: nSeeds,
    totalPairedRuns: pairedDiffs.length,
    pooled: {
      frontMeanHa: Number(pooledFront.toFixed(1)),
      mpcMeanHa: Number(pooledMpc.toFixed(1)),
      mpcVsFrontPct: pooledPct,
      winRate: Number((pairedDiffs.filter((d) => d > 0).length / pairedDiffs.length).toFixed(3)),
      pRaw: Number(w.p.toFixed(6)),
      pAdj: Number(pAdj.toFixed(6)),
    },
    perSite,
    runtimeSec: Number(((performance.now() - t0) / 1000).toFixed(1)),
  };

  fs.mkdirSync(path.join(process.cwd(), "reports", "blackout"), { recursive: true });
  fs.writeFileSync(
    path.join(process.cwd(), "reports", "blackout", "ignition_robustness.json"),
    `${JSON.stringify(doc, null, 2)}\n`,
    "utf-8",
  );
  console.log(`POOLED (n=${pairedDiffs.length}): front=${doc.pooled.frontMeanHa} ha vs mpc=${doc.pooled.mpcMeanHa} ha (${pooledPct >= 0 ? "-" : "+"}${Math.abs(pooledPct)}%, win=${(doc.pooled.winRate * 100).toFixed(0)}%, p_adj=${doc.pooled.pAdj})`);
}

main();
