import fs from "node:fs";
import path from "node:path";
import {
  getClientIp,
  getSimCache,
  getSimGate,
  getSimLimiter,
  hashCacheKey,
} from "@/lib/api/guard";
import { readJsonBody, validateSimulateBody } from "@/lib/api/validate";
import { UNIT_TYPES } from "@/lib/fireline/config";
import { runEpisode } from "@/lib/fireline/runner";
import { getScenario } from "@/lib/fireline/scenarios";
import {
  DEFAULT_WORLD_EXPORT,
  getAppRoot,
  resolveWorld,
  weatherFromExport,
} from "@/lib/fireline/worldLoader";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

function getWorldMtimeMs(): number {
  try {
    const abs = path.resolve(/*turbopackIgnore: true*/ getAppRoot(), DEFAULT_WORLD_EXPORT);
    return fs.existsSync(/*turbopackIgnore: true*/ abs)
      ? fs.statSync(/*turbopackIgnore: true*/ abs).mtimeMs
      : 0;
  } catch {
    return 0;
  }
}

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const rate = getSimLimiter().consume(ip);
    if (!rate.allowed) {
      return Response.json(
        { error: "Rate limit exceeded. Try again shortly." },
        {
          status: 429,
          headers: {
            "Retry-After": String(rate.retryAfterSec),
            "Cache-Control": "no-store",
          },
        },
      );
    }

    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      return Response.json(
        { error: bodyRes.error },
        { status: bodyRes.status, headers: { "Cache-Control": "no-store" } },
      );
    }

    const valRes = validateSimulateBody(bodyRes.data);
    if (!valRes.ok) {
      return Response.json(
        { error: valRes.error },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const v = valRes.value;
    const baseScn = getScenario(v.scenario);
    const scn = v.worldSource ? { ...baseScn, worldSource: v.worldSource } : baseScn;

    const fleet: Record<string, number> = {};
    for (const k of Object.keys(UNIT_TYPES)) {
      fleet[k] = v.fleet?.[k] ?? scn.fleet[k] ?? 0;
    }

    const cacheKey = hashCacheKey(
      {
        scenario: scn.id,
        worldSource: v.worldSource ?? "default",
        strategy: v.strategy,
        seed: v.seed,
        fleet,
        shifts: v.shifts,
        ignitions: v.ignitions,
      },
      v.worldSource === "procedural" ? 0 : getWorldMtimeMs(),
    );

    const cache = getSimCache();
    const cached = cache.get(cacheKey);
    if (cached !== null) {
      return new Response(cached, {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "X-Cache": "HIT",
          "Cache-Control": "no-store",
        },
      });
    }

    const gate = await getSimGate().acquire();
    if (!gate.ok) {
      return Response.json(
        { error: "Simulation server busy. Please retry shortly." },
        {
          status: 503,
          headers: {
            "Retry-After": String(gate.retryAfterSec),
            "Cache-Control": "no-store",
          },
        },
      );
    }

    try {
      const world = resolveWorld(scn);
      const weatherOverride =
        scn.weatherSeriesId && v.shifts.length === 0
          ? (weatherFromExport(scn.weatherSeriesId, scn.maxSteps + 1) ?? undefined)
          : undefined;
      const t0 = Date.now();
      const r = runEpisode({
        scenario: scn,
        strategy: v.strategy,
        seed: v.seed,
        fleet,
        shifts: v.shifts,
        ignitions: v.ignitions.length ? v.ignitions : undefined,
        record: true,
        world,
        weatherOverride,
      });
      const json = JSON.stringify({
        meta: {
          scenario: scn.id,
          strategy: v.strategy,
          seed: v.seed,
          steps: r.steps,
          fleet,
          shifts: v.shifts,
          computeMs: Date.now() - t0,
          responseDelay: scn.responseDelay,
          source: r.dataSource,
          riskSource: r.riskSource,
        },
        source: r.dataSource,
        riskSource: r.riskSource,
        metrics: r.metrics,
        recording: r.recording,
      });
      cache.set(cacheKey, json);
      return new Response(json, {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "X-Cache": "MISS",
          "Cache-Control": "no-store",
        },
      });
    } finally {
      gate.release();
    }
  } catch (err) {
    console.error("[api/simulate] unexpected error:", err);
    return Response.json(
      { error: "Internal simulation error." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
