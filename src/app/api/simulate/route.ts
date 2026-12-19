import { getScenario } from "@/lib/fireline/scenarios";
import { runEpisode } from "@/lib/fireline/runner";
import { STRATEGY_IDS } from "@/lib/fireline/strategies";
import { UNIT_TYPES } from "@/lib/fireline/config";
import { resolveWorld, weatherFromExport } from "@/lib/fireline/worldLoader";

export const dynamic = "force-dynamic";

interface Body {
  scenario?: string;
  strategy?: string;
  seed?: number;
  fleet?: Record<string, number>;
  shifts?: Array<{ t: number; speed: number; dir: number }>;
  ignitions?: Array<[number, number]>;
  worldSource?: "export" | "procedural";
}

export async function POST(req: Request) {
  const b = (await req.json()) as Body;
  const baseScn = getScenario(b.scenario ?? "default");
  const scn = b.worldSource ? { ...baseScn, worldSource: b.worldSource } : baseScn;
  const strategy = b.strategy ?? "mpc";
  if (!(STRATEGY_IDS as readonly string[]).includes(strategy)) return Response.json({ error: "unknown strategy" }, { status: 400 });
  const fleet: Record<string, number> = {};
  for (const k of Object.keys(UNIT_TYPES)) fleet[k] = Math.max(0, Math.min(12, Math.floor(b.fleet?.[k] ?? scn.fleet[k] ?? 0)));
  const shifts = (b.shifts ?? []).filter((s) => Number.isFinite(s.t) && Number.isFinite(s.speed) && Number.isFinite(s.dir)).slice(0, 5)
    .map((s) => ({ t: Math.max(0, Math.floor(s.t)), speed: Math.max(0, Math.min(30, s.speed)), dir: ((s.dir % 360) + 360) % 360, ramp: 3 }));
  const ign = (b.ignitions ?? []).filter((p) => Array.isArray(p) && p.length === 2).slice(0, 5) as Array<[number, number]>;
  const world = resolveWorld(scn);
  const weatherOverride = scn.weatherSeriesId && shifts.length === 0 ? weatherFromExport(scn.weatherSeriesId, scn.maxSteps + 1) ?? undefined : undefined;
  const t0 = Date.now();
  const r = runEpisode({
    scenario: scn, strategy, seed: Math.floor(b.seed ?? 1), fleet, shifts, ignitions: ign.length ? ign : undefined, record: true, world, weatherOverride,
  });
  return Response.json({
    meta: {
      scenario: scn.id, strategy, seed: b.seed ?? 1, steps: r.steps, fleet, shifts, computeMs: Date.now() - t0, responseDelay: scn.responseDelay,
      source: r.dataSource, riskSource: r.riskSource,
    },
    source: r.dataSource,
    riskSource: r.riskSource,
    metrics: r.metrics,
    recording: r.recording,
  });
}
