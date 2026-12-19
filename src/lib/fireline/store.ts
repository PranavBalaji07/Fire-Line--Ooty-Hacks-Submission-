import { desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { evalBatches, evalRuns } from "@/db/schema";
import { SEED_START, summarize, type RunRow, type ScenarioSummary } from "./evaluate";
import { SCENARIOS } from "./scenarios";

/** Replace any earlier batch for the scenario with this one. */
export async function saveBatch(scenario: string, rows: RunRow[], config: Record<string, unknown>, durationMs: number): Promise<number> {
  const old = await db.select({ id: evalBatches.id }).from(evalBatches).where(eq(evalBatches.scenario, scenario));
  if (old.length) {
    const ids = old.map((o) => o.id);
    await db.delete(evalRuns).where(inArray(evalRuns.batchId, ids));
    await db.delete(evalBatches).where(inArray(evalBatches.id, ids));
  }
  const nSeeds = new Set(rows.map((r) => r.seed)).size;
  const [b] = await db.insert(evalBatches).values({ scenario, nSeeds, seedStart: SEED_START, config, durationMs }).returning({ id: evalBatches.id });
  const chunk = 500;
  for (let i = 0; i < rows.length; i += chunk) {
    await db.insert(evalRuns).values(rows.slice(i, i + chunk).map((r) => ({
      batchId: b.id, scenario: r.scenario, strategy: r.strategy, seed: r.seed, burnedCells: r.burnedCells, burnedHa: r.burnedHa,
      peakFire: r.peakFire, containmentStep: r.containmentStep, contained: r.contained, unitsDeployed: r.unitsDeployed,
      actions: r.actions, cellsTreated: r.cellsTreated, travelKm: r.travelKm, valueLost: r.valueLost, firebreakCells: r.firebreakCells,
    })));
  }
  return b.id;
}

export interface StoredSummary extends ScenarioSummary { batchId: number; createdAt: string; durationMs: number; config: unknown }

export async function loadSummaries(): Promise<StoredSummary[]> {
  const out: StoredSummary[] = [];
  for (const scn of SCENARIOS) {
    const [b] = await db.select().from(evalBatches).where(eq(evalBatches.scenario, scn.id)).orderBy(desc(evalBatches.id)).limit(1);
    if (!b) continue;
    const rows = await db.select().from(evalRuns).where(eq(evalRuns.batchId, b.id));
    const mapped: RunRow[] = rows.map((r) => ({ ...r, scenario: r.scenario }));
    out.push({ ...summarize(scn.id, mapped), batchId: b.id, createdAt: b.createdAt.toISOString(), durationMs: b.durationMs, config: b.config });
  }
  return out;
}
