import { evaluateScenario, summarize } from "@/lib/fireline/evaluate";
import { DEFAULT_MPC } from "@/lib/fireline/strategies";
import { DEFAULT_PHYSICS } from "@/lib/fireline/config";
import { getScenario } from "@/lib/fireline/scenarios";
import { saveBatch } from "@/lib/fireline/store";
import { resolveWorld } from "@/lib/fireline/worldLoader";

export const dynamic = "force-dynamic";

/** Runs ONE scenario x N seeds x all strategies synchronously; persists to Postgres only if configured. */
export async function POST(req: Request) {
  const b = (await req.json()) as { scenario?: string; nSeeds?: number };
  const scn = getScenario(b.scenario ?? "default");
  const nSeeds = Math.max(5, Math.min(100, Math.floor(b.nSeeds ?? 20)));
  const world = resolveWorld(scn);
  const t0 = Date.now();
  const rows = evaluateScenario(scn.id, nSeeds, { world });
  const ms = Date.now() - t0;
  const batchId = await saveBatch(scn.id, rows, { mpc: DEFAULT_MPC, physics: DEFAULT_PHYSICS }, ms);
  const summary = summarize(scn.id, rows);
  return Response.json({
    scenario: scn.id,
    nSeeds,
    runs: rows.length,
    durationMs: ms,
    persisted: batchId > 0,
    source: world.meta?.source ?? "synthetic",
    riskSource: world.meta?.risk_source ?? "heuristic",
    summary,
  });
}
