import { db, isDbConfigured } from "@/db";
import { getActiveWorldMeta } from "@/lib/fireline/worldLoader";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET() {
  const meta = getActiveWorldMeta();
  if (!isDbConfigured()) {
    return Response.json({ ok: true, db: "offline-file-mode", source: meta.source, riskSource: meta.risk_source });
  }
  try {
    await db.execute(sql`select 1`);
    return Response.json({ ok: true, db: "postgres", source: meta.source, riskSource: meta.risk_source });
  } catch {
    return Response.json({ ok: true, db: "postgres-unreachable-file-fallback", source: meta.source, riskSource: meta.risk_source });
  }
}
