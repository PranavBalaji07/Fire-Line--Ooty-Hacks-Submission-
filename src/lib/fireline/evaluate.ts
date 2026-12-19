import { getScenario } from "./scenarios";
import { runEpisode, type RunMetrics } from "./runner";
import { bootstrapCI, mean, std, wilcoxon } from "./stats";
import type { MPCConfig } from "./strategies";
import type { World } from "./world";

export const EVAL_STRATEGIES = ["none", "random", "greedy", "risk", "mpc", "mpc_fb", "mpc_noens", "mpc_noreplan"];
/** Evaluation seeds start at 101: disjoint from the seeds 1-10 used while tuning defaults. */
export const SEED_START = 101;

export interface RunRow extends RunMetrics { scenario: string; strategy: string; seed: number; terrainSeed?: number }

export function evaluateScenario(scenarioId: string, nSeeds: number, opts: { strategies?: string[]; mpc?: Partial<MPCConfig>; world?: World; onRun?: (r: RunRow) => void } = {}): RunRow[] {
  const scn = getScenario(scenarioId);
  const rows: RunRow[] = [];
  for (let s = 0; s < nSeeds; s++) {
    const seed = SEED_START + s;
    for (const strategy of opts.strategies ?? EVAL_STRATEGIES) {
      // identical seed => identical ignition points, weather and per-cell dice for every strategy
      const { metrics } = runEpisode({ scenario: scn, strategy, seed, mpc: opts.mpc, world: opts.world });
      const row = { scenario: scenarioId, strategy, seed, ...metrics };
      rows.push(row);
      opts.onRun?.(row);
    }
  }
  return rows;
}

export const METRICS = ["burnedHa", "containmentStep", "travelKm", "valueLost", "cellsTreated", "peakFire"] as const;
export type MetricName = (typeof METRICS)[number];

export interface MetricSummary { mean: number; std: number; ci: [number, number] }
export interface StrategySummary { strategy: string; n: number; containedRate: number; metrics: Record<MetricName, MetricSummary> }
export interface Comparison {
  strategy: string; vs: string; metric: MetricName; n: number;
  meanDiff: number; ci: [number, number]; pctImprovement: number; p: number; winRate: number;
}
export interface ScenarioSummary { scenario: string; nSeeds: number; strategies: StrategySummary[]; comparisons: Comparison[] }

export function summarize(scenario: string, rows: RunRow[]): ScenarioSummary {
  const ids = Array.from(new Set(rows.map((r) => r.strategy)));
  const by = (s: string) => rows.filter((r) => r.strategy === s).sort((a, b) => a.seed - b.seed);
  const strategies: StrategySummary[] = ids.map((id) => {
    const rs = by(id);
    const metrics = {} as Record<MetricName, MetricSummary>;
    for (const m of METRICS) {
      const v = rs.map((r) => r[m] as number);
      metrics[m] = { mean: mean(v), std: std(v), ci: bootstrapCI(v) };
    }
    return { strategy: id, n: rs.length, containedRate: rs.filter((r) => r.contained).length / Math.max(1, rs.length), metrics };
  });
  const comparisons: Comparison[] = [];
  const pair = (s: string, vs: string) => {
    if (!ids.includes(s) || !ids.includes(vs) || s === vs) return;
    const a = by(s), b = by(vs);
    for (const m of METRICS) {
      // positive diff = `s` is better (lower) than `vs`
      const diffs = a.map((r, i) => (b[i][m] as number) - (r[m] as number));
      const w = wilcoxon(diffs);
      const mb = mean(b.map((r) => r[m] as number));
      comparisons.push({
        strategy: s, vs, metric: m, n: diffs.length, meanDiff: mean(diffs), ci: bootstrapCI(diffs, 2000, 777),
        pctImprovement: mb > 0 ? (100 * mean(diffs)) / mb : 0, p: w.p, winRate: diffs.filter((d) => d > 0).length / diffs.length,
      });
    }
  };
  for (const s of ids) { if (s === "none") continue; if (s !== "random") pair(s, "greedy"); pair(s, "none"); }
  for (const s of ["mpc_fb", "mpc_noens", "mpc_noreplan"]) pair(s, "mpc");
  return { scenario, nSeeds: by(ids[0] ?? "").length, strategies, comparisons };
}
