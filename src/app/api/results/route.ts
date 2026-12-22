import fs from "node:fs";
import path from "node:path";
import { isDbConfigured } from "@/db";
import { loadSummaries } from "@/lib/fireline/store";
import { getActiveWorldMeta, getAppRoot } from "@/lib/fireline/worldLoader";

export const dynamic = "force-dynamic";

function loadSummaryExtras() {
  try {
    const abs = path.resolve(/*turbopackIgnore: true*/ getAppRoot(), "reports", "summary.json");
    if (!fs.existsSync(abs)) return {};
    const raw = JSON.parse(fs.readFileSync(abs, "utf-8")) as Record<string, unknown>;
    return {
      nSeeds: raw.nSeeds,
      seedStart: raw.seedStart,
      runtimeSec: raw.runtimeSec,
      terrainSeeds: raw.terrainSeeds,
      mpcConfig: raw.mpcConfig,
      cfConfig: raw.cfConfig,
      multiTerrain: raw.multiTerrain,
      provenance: raw.provenance,
    };
  } catch {
    return {};
  }
}

export async function GET() {
  const summaries = await loadSummaries();
  const meta = getActiveWorldMeta();
  const extras = loadSummaryExtras();
  return Response.json({
    source: summaries[0]?.source ?? meta.source,
    riskSource: summaries[0]?.riskSource ?? meta.risk_source,
    storage: isDbConfigured() ? "postgres" : "file",
    ...extras,
    summaries,
  });
}
