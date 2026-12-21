import fs from "node:fs";
import path from "node:path";
import { getAppRoot } from "@/lib/fireline/worldLoader";

export const dynamic = "force-dynamic";

const ALLOWED_FILES: Record<string, { file: string; contentType: string }> = {
  "ignition_metrics.json": { file: path.join("reports", "ignition_metrics.json"), contentType: "application/json" },
  "model_curves.json": { file: path.join("reports", "model_curves.json"), contentType: "application/json" },
  "shap_sample.json": { file: path.join("reports", "shap_sample.json"), contentType: "application/json" },
  "data_quality.json": { file: path.join("reports", "data_quality.json"), contentType: "application/json" },
  "ablations.json": { file: path.join("reports", "ablations.json"), contentType: "application/json" },
  "validation.md": { file: path.join("reports", "validation.md"), contentType: "text/markdown; charset=utf-8" },
  "figures/calibration.png": { file: path.join("reports", "figures", "calibration.png"), contentType: "image/png" },
  "figures/pr_curve.png": { file: path.join("reports", "figures", "pr_curve.png"), contentType: "image/png" },
  "figures/feature_importance.png": { file: path.join("reports", "figures", "feature_importance.png"), contentType: "image/png" },
  "figures/shap_summary.png": { file: path.join("reports", "figures", "shap_summary.png"), contentType: "image/png" },
};

export async function GET(_req: Request, ctx: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await ctx.params;
  const key = slug.join("/");
  const entry = ALLOWED_FILES[key];
  if (!entry) {
    return Response.json({ error: "not found" }, { status: 404 });
  }
  const abs = path.resolve(/*turbopackIgnore: true*/ getAppRoot(), entry.file);
  if (!fs.existsSync(/*turbopackIgnore: true*/ abs)) {
    return Response.json({ error: "artifact not generated" }, { status: 404 });
  }
  const buf = fs.readFileSync(/*turbopackIgnore: true*/ abs);
  return new Response(buf, {
    status: 200,
    headers: {
      "Content-Type": entry.contentType,
      "Cache-Control": "no-store",
    },
  });
}
