import { loadSummaries } from "@/lib/fireline/store";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ summaries: await loadSummaries() });
}
