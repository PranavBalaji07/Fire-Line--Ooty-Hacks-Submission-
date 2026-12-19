import { evaluateScenario } from "@/lib/fireline/evaluate";
import { DEFAULT_MPC } from "@/lib/fireline/strategies";
import { DEFAULT_PHYSICS } from "@/lib/fireline/config";
import { getScenario } from "@/lib/fireline/scenarios";
import { saveBatch } from "@/lib/fireline/store";

export const dynamic = "force-dynamic";

/** Runs ONE scenario x N seeds x all strategies synchronously, stores it, replacing the previous batch. */
export async function POST(req: Request) {
  const b = (await req.json()) as { scenario?: string; nSeeds?: number };
  const scn = getScenario(b.scenario ?? "default");
  const nSeeds = Math.max(5, Math.min(100, Math.floor(b.nSeeds ?? 20)));
  const t0 = Date.now();
  const rows = evaluateScenario(scn.id, nSeeds);
  const ms = Date.now() - t0;
  await saveBatch(scn.id, rows, { mpc: DEFAULT_MPC, physics: DEFAULT_PHYSICS }, ms);
  return Response.json({ scenario: scn.id, nSeeds, runs: rows.length, durationMs: ms });
}
