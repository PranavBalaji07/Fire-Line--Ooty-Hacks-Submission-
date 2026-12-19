import { DEFAULT_PHYSICS, UNIT_TYPES, FUEL_NAMES, STATE_NAMES } from "@/lib/fireline/config";
import { SCENARIOS, getScenario } from "@/lib/fireline/scenarios";
import { STRATEGY_LABELS } from "@/lib/fireline/strategies";
import { buildWorld } from "@/lib/fireline/world";

export const dynamic = "force-dynamic";

const round = (a: ArrayLike<number>, d = 2) => Array.from(a, (v) => Math.round(v * 10 ** d) / 10 ** d);

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("scenario") ?? "default";
  const scn = getScenario(id);
  const w = buildWorld(scn.terrainSeed);
  return Response.json({
    scenario: scn,
    scenarios: SCENARIOS.map((s) => ({ id: s.id, name: s.name, description: s.description })),
    strategies: STRATEGY_LABELS,
    unitTypes: UNIT_TYPES,
    physics: DEFAULT_PHYSICS,
    fuelNames: FUEL_NAMES,
    stateNames: STATE_NAMES,
    layers: {
      elevation: round(w.elevation, 0), slope: round(w.slope, 1), fuel: Array.from(w.fuel), flam: round(w.flam, 3),
      value: round(w.value, 2), risk: round(w.risk, 3), load: round(w.load, 2), tan: round(w.tan, 3),
    },
    bases: w.bases,
    settlements: w.settlements,
    quality: w.quality,
  });
}
