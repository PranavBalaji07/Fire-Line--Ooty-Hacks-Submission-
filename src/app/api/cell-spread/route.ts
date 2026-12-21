import { getCellSpreadLimiter, getClientIp } from "@/lib/api/guard";
import { validateScenarioId, validateWorldSource } from "@/lib/api/validate";
import { DIR_BEARING, DIRS, FUEL_NAMES, GRID } from "@/lib/fireline/config";
import { getScenario } from "@/lib/fireline/scenarios";
import { Simulator } from "@/lib/fireline/sim";
import { fuelMoisture } from "@/lib/fireline/weather";
import { resolveWorld } from "@/lib/fireline/worldLoader";

export const dynamic = "force-dynamic";

function numParam(url: URL, name: string, fallback: number, min: number, max: number): number | null {
  const raw = url.searchParams.get(name);
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, n));
}

export async function GET(req: Request) {
  try {
    const ip = getClientIp(req);
    const rate = getCellSpreadLimiter().consume(ip);
    if (!rate.allowed) {
      return Response.json(
        { error: "Rate limit exceeded." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" } },
      );
    }

    const url = new URL(req.url);
    const scnRes = validateScenarioId(url.searchParams.get("scenario") ?? undefined);
    if (!scnRes.ok) {
      return Response.json({ error: scnRes.error }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }
    const wsRes = validateWorldSource(url.searchParams.get("worldSource") ?? undefined);
    if (!wsRes.ok) {
      return Response.json({ error: wsRes.error }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }

    const yStr = url.searchParams.get("y");
    const xStr = url.searchParams.get("x");
    const yParsed = yStr !== null ? Number(yStr) : NaN;
    const xParsed = xStr !== null ? Number(xStr) : NaN;
    if (
      !Number.isFinite(yParsed) ||
      !Number.isFinite(xParsed) ||
      !Number.isInteger(yParsed) ||
      !Number.isInteger(xParsed) ||
      yParsed < 0 ||
      xParsed < 0 ||
      yParsed >= GRID ||
      xParsed >= GRID
    ) {
      return Response.json(
        { error: "Parameters y and x must be integers in [0, 63]." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    const y = yParsed;
    const x = xParsed;
    const baseScn = getScenario(scnRes.value);
    const scn = wsRes.value ? { ...baseScn, worldSource: wsRes.value } : baseScn;

    const speed = numParam(url, "speed", scn.weather.speed, 0, 35);
    const dir = numParam(url, "dir", scn.weather.dir, 0, 360);
    const temp = numParam(url, "temp", scn.weather.temp, -20, 60);
    const rh = numParam(url, "rh", scn.weather.rh, 0, 100);
    if (speed === null || dir === null || temp === null || rh === null) {
      return Response.json({ error: "Invalid weather parameters." }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }

    const world = resolveWorld(scn);
    const wx = { speed, dir: ((dir % 360) + 360) % 360, temp, rh, moisture: fuelMoisture(rh, temp) };
    const sim = new Simulator(world, scn.physics, 1, wx);
    const wf = sim.windFactors(wx);
    const mf = sim.moistureFactor(wx);
    const i = y * GRID + x;

    const neighbours = DIRS.map(([dy, dx], k) => {
      const ny = y + dy;
      const nx = x + dx;
      const inBounds = ny >= 0 && nx >= 0 && ny < GRID && nx < GRID;
      const j = inBounds ? ny * GRID + nx : -1;
      return {
        k,
        dy,
        dx,
        ny,
        nx,
        inBounds,
        bearing: DIR_BEARING[k],
        p: inBounds ? Number(sim.spreadProb(i, k, wf, mf).toFixed(4)) : 0,
        tan: inBounds ? Number(world.tan[i * 8 + k].toFixed(4)) : 0,
        targetFuel: inBounds ? FUEL_NAMES[world.fuel[j]] : "edge",
      };
    });

    return Response.json(
      {
        source: world.meta?.source ?? "synthetic",
        riskSource: world.meta?.risk_source ?? "heuristic",
        cell: {
          y,
          x,
          elevation: Number(world.elevation[i].toFixed(1)),
          slope: Number(world.slope[i].toFixed(1)),
          fuel: FUEL_NAMES[world.fuel[i]],
          flam: Number(world.flam[i].toFixed(3)),
          risk: Number(world.risk[i].toFixed(3)),
        },
        weather: { speed: wx.speed, dir: wx.dir, temp: wx.temp, rh: wx.rh, moisture: Number(wx.moisture.toFixed(4)) },
        neighbours,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/cell-spread] error:", err);
    return Response.json({ error: "Internal cell-spread error." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
