import {
  getClientIp,
  getEvalLimiter,
  releaseEvalLock,
  tryAcquireEvalLock,
} from "@/lib/api/guard";
import { readJsonBody, validateEvaluateBody } from "@/lib/api/validate";
import { DEFAULT_PHYSICS } from "@/lib/fireline/config";
import { evaluateScenario, summarize } from "@/lib/fireline/evaluate";
import { getScenario } from "@/lib/fireline/scenarios";
import { saveBatch } from "@/lib/fireline/store";
import { DEFAULT_MPC } from "@/lib/fireline/strategies";
import { resolveWorld } from "@/lib/fireline/worldLoader";

export const dynamic = "force-dynamic";

/** Runs ONE scenario x N seeds x all strategies synchronously; disabled by default in production. */
export async function POST(req: Request) {
  const isProd = process.env.NODE_ENV === "production";
  const enabled = process.env.ENABLE_EVALUATE === "1";
  if (isProd && !enabled) {
    return Response.json(
      {
        error: "Live evaluation is disabled in production to keep the server responsive.",
        reportsUrl: "/api/results",
        precomputedFile: "reports/summary.json",
      },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const ip = getClientIp(req);
    const rate = getEvalLimiter().consume(ip);
    if (!rate.allowed) {
      return Response.json(
        { error: "Evaluation rate limit exceeded. Try again shortly." },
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

    const valRes = validateEvaluateBody(bodyRes.data);
    if (!valRes.ok) {
      return Response.json(
        { error: valRes.error },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    if (!tryAcquireEvalLock()) {
      return Response.json(
        { error: "Another evaluation job is currently running. Only one job at a time is allowed." },
        {
          status: 503,
          headers: { "Retry-After": "10", "Cache-Control": "no-store" },
        },
      );
    }

    try {
      const { scenario, nSeeds } = valRes.value;
      const scn = getScenario(scenario);
      const world = resolveWorld(scn);
      const t0 = Date.now();
      const rows = evaluateScenario(scn.id, nSeeds, { world });
      const ms = Date.now() - t0;
      const batchId = await saveBatch(scn.id, rows, { mpc: DEFAULT_MPC, physics: DEFAULT_PHYSICS }, ms);
      const summary = summarize(scn.id, rows);
      return Response.json(
        {
          scenario: scn.id,
          nSeeds,
          runs: rows.length,
          durationMs: ms,
          persisted: batchId > 0,
          source: world.meta?.source ?? "synthetic",
          riskSource: world.meta?.risk_source ?? "heuristic",
          summary,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    } finally {
      releaseEvalLock();
    }
  } catch (err) {
    console.error("[api/evaluate] unexpected error:", err);
    return Response.json(
      { error: "Internal evaluation error." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
