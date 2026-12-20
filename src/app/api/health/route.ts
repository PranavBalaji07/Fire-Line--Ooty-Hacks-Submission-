import { isDbConfigured } from "@/db";
import { APP_VERSION } from "@/lib/api/guard";
import { getActiveWorldMeta } from "@/lib/fireline/worldLoader";

export const dynamic = "force-dynamic";

/** Cheap liveness probe: no DB query or heavy computation. */
export async function GET() {
  const meta = getActiveWorldMeta();
  return Response.json(
    {
      ok: true,
      version: APP_VERSION,
      db: isDbConfigured() ? "postgres-configured" : "offline-file-mode",
      source: meta.source,
      riskSource: meta.risk_source,
      uptimeSec: Math.round(process.uptime()),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
