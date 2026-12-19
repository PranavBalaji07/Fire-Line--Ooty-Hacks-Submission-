import { isDbConfigured } from "@/db";
import { loadSummaries } from "@/lib/fireline/store";
import { getActiveWorldMeta } from "@/lib/fireline/worldLoader";

export const dynamic = "force-dynamic";

export async function GET() {
  const summaries = await loadSummaries();
  const meta = getActiveWorldMeta();
  return Response.json({
    source: summaries[0]?.source ?? meta.source,
    riskSource: summaries[0]?.riskSource ?? meta.risk_source,
    storage: isDbConfigured() ? "postgres" : "file",
    summaries,
  });
}
