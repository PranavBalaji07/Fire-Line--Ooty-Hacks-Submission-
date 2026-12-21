import { validateScenarioId, validateWorldSource } from "@/lib/api/validate";
import { DEFAULT_PHYSICS, FUEL_NAMES, STATE_NAMES, UNIT_TYPES } from "@/lib/fireline/config";
import { SCENARIOS, getScenario } from "@/lib/fireline/scenarios";
import { STRATEGY_LABELS } from "@/lib/fireline/strategies";
import { resolveWorld } from "@/lib/fireline/worldLoader";

export const dynamic = "force-dynamic";

const round = (a: ArrayLike<number>, d = 2) => Array.from(a, (v) => Math.round(v * 10 ** d) / 10 ** d);

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const scnRes = validateScenarioId(url.searchParams.get("scenario") ?? undefined);
    if (!scnRes.ok) {
      return Response.json(
        { error: scnRes.error },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    const wsParam = url.searchParams.get("worldSource") ?? undefined;
    const wsRes = validateWorldSource(wsParam);
    if (!wsRes.ok) {
      return Response.json(
        { error: wsRes.error },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const baseScn = getScenario(scnRes.value);
    const scn = wsRes.value ? { ...baseScn, worldSource: wsRes.value } : baseScn;
    const w = resolveWorld(scn);
    return Response.json(
      {
        meta: w.meta,
        source: w.meta?.source ?? "synthetic",
        riskSource: w.meta?.risk_source ?? "heuristic",
        scenario: scn,
        scenarios: SCENARIOS.map((s) => ({ id: s.id, name: s.name, description: s.description })),
        strategies: STRATEGY_LABELS,
        unitTypes: UNIT_TYPES,
        physics: DEFAULT_PHYSICS,
        fuelNames: FUEL_NAMES,
        stateNames: STATE_NAMES,
        layers: {
          elevation: round(w.elevation, 0),
          slope: round(w.slope, 1),
          fuel: Array.from(w.fuel),
          flam: round(w.flam, 3),
          value: round(w.value, 2),
          risk: round(w.risk, 4),
          load: round(w.load, 2),
          aspect: round(w.aspect, 0),
          tan: round(w.tan, 3),
        },
        bases: w.bases,
        settlements: w.settlements,
        quality: w.quality,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/world] unexpected error:", err);
    return Response.json(
      { error: "Internal world-load error." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
