"use client";
import { useEffect, useState } from "react";
import {
  BarChart,
  CalibrationCurveChart,
  PrecisionRecallChart,
  ShapBeeswarm,
  type ModelCurvesDoc,
  type ShapSampleDoc,
} from "./charts";
import type { WorldData } from "./types";
import { Badge, Card, IconCheck, IconNext, IconTriangle, IconX, KpiCard, shortHash, Skeleton, STRATEGY_COLORS, SyntheticMark } from "./ui";

interface IgnitionMetrics {
  source?: "real" | "synthetic";
  note?: string;
  holdout_mode: string;
  n_features: number;
  features: string[];
  spatial_cv_oof: {
    roc_auc: number;
    pr_auc: number;
    base_rate: number;
    ci95?: { roc_auc?: [number, number]; pr_auc?: [number, number] };
  };
  holdout_raw: { roc_auc: number; pr_auc: number; brier: number; base_rate: number };
  holdout_calibrated: { roc_auc: number; pr_auc: number; brier: number; base_rate: number } | null;
  holdout_ci95?: {
    roc_auc?: [number, number];
    pr_auc?: [number, number];
    brier?: [number, number];
  };
  baseline_logreg_holdout: { roc_auc: number; pr_auc: number; brier: number; base_rate: number };
}

interface DataQualityReport {
  source: string;
  generated_at: string;
  datasets: Array<{
    name: string;
    rows_before: number;
    rows_after: number;
    missing_before: number;
    missing_after: number;
    duplicates_removed: number;
    outliers_flagged: number;
    values_imputed: number;
    note?: string;
  }>;
}

const FIGURES = [
  {
    key: "calibration.png",
    label: "Calibration / reliability curve (holdout)",
    caption: "Compares predicted ignition probabilities against observed ignition rates. Points near the diagonal indicate well-calibrated probabilities.",
  },
  {
    key: "pr_curve.png",
    label: "Precision-recall curve (holdout)",
    caption: "Measures precision vs recall under severe class imbalance (rare ignitions). More informative than ROC when positive cells are ~1–2%.",
  },
  {
    key: "feature_importance.png",
    label: "LightGBM feature importance (gain)",
    caption: "Shows total split gain contributed by each physical/weather feature. Geographic coordinates are excluded to prevent spatial memorisation.",
  },
  {
    key: "shap_summary.png",
    label: "SHAP summary (global holdout sample)",
    caption: "Shows each feature's directional push on ignition log-odds across sampled holdout rows (red = high feature value, blue = low).",
  },
];

const NAV_ITEMS = [
  { id: "sec-provenance", label: "Provenance" },
  { id: "sec-dq", label: "Data quality" },
  { id: "sec-model", label: "Model report" },
  { id: "sec-validation", label: "Validation" },
  { id: "sec-method", label: "Physics & dispatch" },
  { id: "sec-limits", label: "Limits" },
] as const;

function Collapsible({
  id,
  title,
  badge,
  defaultOpen = true,
  children,
}: {
  id: string;
  title: string;
  badge?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  return (
    <details id={id} open={defaultOpen} className="fl-card group p-4 scroll-mt-24">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-slate-400 transition-transform group-open:rotate-90" aria-hidden="true"><IconNext size={13} /></span>
          <h3 className="text-[16px] font-semibold text-orange-300">{title}</h3>
          {badge}
        </div>
        <span className="no-print text-[11px] text-slate-400 group-open:hidden">click to expand</span>
      </summary>
      <div className="mt-3 space-y-3 text-[13px] text-slate-300">{children}</div>
    </details>
  );
}

export default function MethodView() {
  const [w, setW] = useState<WorldData | null>(null);
  const [metrics, setMetrics] = useState<IgnitionMetrics | null>(null);
  const [curves, setCurves] = useState<ModelCurvesDoc | null>(null);
  const [shapSample, setShapSample] = useState<ShapSampleDoc | null>(null);
  const [dq, setDq] = useState<DataQualityReport | null>(null);
  const [validationMd, setValidationMd] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/world?scenario=default").then((r) => r.json()).then(setW).catch(() => {});
    fetch("/api/reports/ignition_metrics.json").then((r) => (r.ok ? r.json() : null)).then(setMetrics).catch(() => {});
    fetch("/api/reports/model_curves.json").then((r) => (r.ok ? r.json() : null)).then(setCurves).catch(() => {});
    fetch("/api/reports/shap_sample.json").then((r) => (r.ok ? r.json() : null)).then(setShapSample).catch(() => {});
    fetch("/api/reports/data_quality.json").then((r) => (r.ok ? r.json() : null)).then(setDq).catch(() => {});
    fetch("/api/reports/validation.md").then((r) => (r.ok ? r.text() : null)).then(setValidationMd).catch(() => {});
  }, []);

  const source = w?.source ?? dq?.source ?? "synthetic";
  const isSynthetic = source !== "real";
  const modelIsSynthetic = metrics?.source === "synthetic" || w?.riskSource !== "model";

  const totals = dq?.datasets.reduce(
    (acc, d) => ({
      rowsBefore: acc.rowsBefore + d.rows_before,
      rowsAfter: acc.rowsAfter + d.rows_after,
      missBefore: acc.missBefore + d.missing_before,
      missAfter: acc.missAfter + d.missing_after,
      dupes: acc.dupes + d.duplicates_removed,
      outliers: acc.outliers + d.outliers_flagged,
      imputed: acc.imputed + d.values_imputed,
    }),
    { rowsBefore: 0, rowsAfter: 0, missBefore: 0, missAfter: 0, dupes: 0, outliers: 0, imputed: 0 },
  );

  return (
    <div className="ea-enter grid gap-4 lg:grid-cols-[190px_1fr]">
      {/* On-this-page navigation */}
      <aside className="no-print hidden lg:block">
        <nav aria-label="On this page" className="fl-card sticky top-20 space-y-1 p-3 text-[13px]">
          <div className="mb-2 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
            On this page
          </div>
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => document.getElementById(item.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
              className="block w-full rounded-[6px] px-2 py-1 text-left text-slate-300 transition hover:bg-slate-800 hover:text-white"
            >
              {item.label}
            </button>
          ))}
        </nav>
      </aside>

      <div className="min-w-0 space-y-4">
        {/* Provenance & hashes */}
        <Collapsible
          id="sec-provenance"
          title={
            isSynthetic
              ? "Data provenance (SYNTHETIC DRY-RUN)"
              : w?.meta?.source === "benchmark"
                ? "Data provenance (ORGANISER BENCHMARK - synthetic)"
                : "Data provenance (REAL DATA)"
          }
          badge={
            <Badge tone={isSynthetic ? "synthetic" : w?.meta?.source === "benchmark" ? "benchmark" : "real"}>
              {isSynthetic
                ? <><IconTriangle size={9} /> SYNTHETIC</>
                : w?.meta?.source === "benchmark"
                  ? <><IconTriangle size={9} /> BENCHMARK (synthetic)</>
                  : "REAL DATA"}
            </Badge>
          }
        >
          {isSynthetic ? (
            <div className="rounded-[8px] border border-amber-500/50 bg-amber-950/30 p-3 text-amber-100">
              <b>Dry-run notice:</b> No core real-world datasets were supplied in <code>data/raw/</code> yet. The active world contract (<code>data/export/world.json</code>) was generated by the Python synthetic dry-run pipeline and trained with LightGBM + isotonic calibration to verify end-to-end architecture. Never present synthetic ML metrics as real-world fire prediction performance.
            </div>
          ) : (
            <p>
              Active world loaded from <code>data/export/world.json</code> with <code>source = &quot;{w?.meta?.source ?? "benchmark"}&quot;</code> and <code>risk_source = &quot;{w?.riskSource}&quot;</code>. Region: <b>{w?.meta?.region ?? "unspecified"}</b>.
              {w?.meta?.source === "benchmark" ? " Organiser-supplied PS 01 benchmark; brief states Synthetic benchmark only." : ""}
            </p>
          )}

          {w?.meta && (
            <div className="space-y-2">
              <div className="tnum grid gap-2 text-[12px] sm:grid-cols-3">
                <div className="fl-card-subtle p-2">
                  <span className="text-slate-400">Region</span>
                  <div className="font-medium text-slate-100">{w.meta.region ?? "Unspecified"}</div>
                </div>
                <div className="fl-card-subtle p-2">
                  <span className="text-slate-400">Resolution</span>
                  <div className="font-medium text-slate-100">{w.meta.grid}×{w.meta.grid} · {w.meta.cell_m} m · {w.meta.dt_min} min</div>
                </div>
                <div className="fl-card-subtle p-2">
                  <span className="text-slate-400">Generated at</span>
                  <div className="font-mono text-slate-100">{w.meta.generated_at}</div>
                </div>
              </div>

              <div>
                <h4 className="mb-1 text-[12px] font-semibold tracking-wide text-slate-400 uppercase">
                  Input file hashes (SHA-256)
                </h4>
                {w.meta.inputs.length > 0 ? (
                  <ul className="space-y-1 font-mono text-[12px]">
                    {w.meta.inputs.map((inp) => (
                      <li key={inp.name} className="fl-card-subtle flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                        <span className="font-semibold text-slate-100">{inp.name}</span>
                        <span className="break-all text-slate-400" title={inp.sha256}>
                          {shortHash(inp.sha256, 24)}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[12px] text-slate-400">No input hashes recorded.</p>
                )}
              </div>
            </div>
          )}
        </Collapsible>

        {/* Data quality */}
        <Collapsible
          id="sec-dq"
          title="Data quality & world-contract checks"
          badge={dq ? <Badge tone="neutral">{dq.datasets.length} dataset{dq.datasets.length === 1 ? "" : "s"}</Badge> : undefined}
        >
          {dq && totals ? (
            <>
              <div className="ea-spotlight-grid grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <KpiCard label="Rows after cleaning" value={totals.rowsAfter.toLocaleString()} accent="a" note={`from ${totals.rowsBefore.toLocaleString()}`} />
                <KpiCard label="Missing before → after" value={`${totals.missBefore.toLocaleString()} → ${totals.missAfter.toLocaleString()}`} accent="neutral" />
                <KpiCard label="Duplicates removed" value={totals.dupes.toLocaleString()} accent="good" />
                <KpiCard label="Flagged / Imputed" value={`${totals.outliers} / ${totals.imputed}`} accent="neutral" note="outliers / imputed" />
              </div>

              <div className="grid gap-4 xl:grid-cols-2">
                {dq.datasets.map((d) => (
                  <BarChart
                    key={d.name}
                    title={`Cleaning audit: ${d.name}`}
                    subtitle={d.note ?? `Generated ${dq.generated_at}`}
                    source={dq.source}
                    data={[
                      { id: "mb", label: "Missing before", value: d.missing_before, color: "#fbbf24" },
                      { id: "ma", label: "Missing after", value: d.missing_after, color: "#38bdf8" },
                      { id: "dup", label: "Duplicates removed", value: d.duplicates_removed, color: "#f472b6" },
                      { id: "out", label: "Outliers flagged", value: d.outliers_flagged, color: "#a78bfa" },
                      { id: "imp", label: "Values imputed", value: d.values_imputed, color: "#2dd4bf" },
                    ]}
                    formatVal={(v) => v.toFixed(0)}
                  />
                ))}

                {w && (
                  <BarChart
                    title="Fuel class distribution (64×64 grid)"
                    subtitle={`Non-burnable fraction: ${(100 * w.quality.nonBurnableFrac).toFixed(1)}%`}
                    source={source}
                    unit=" cells"
                    data={w.fuelNames.map((n, i) => ({
                      id: String(i),
                      label: n,
                      value: w.quality.fuelCounts[i] ?? 0,
                      color: ["#64748b", "#b2b858", "#76904e", "#2c5e3a", "#c084fc"][i] ?? "#64748b",
                    }))}
                    formatVal={(v) => v.toFixed(0)}
                  />
                )}
              </div>
            </>
          ) : (
            <Skeleton className="h-28 w-full" />
          )}

          {w && (
            <div className="fl-card-subtle space-y-2 p-3">
              <div className="font-semibold text-slate-100">Automated world-contract layer checks</div>
              <div className="overflow-x-auto">
                <table className="tnum w-full text-left text-[12px]">
                  <thead className="border-b border-slate-700 text-slate-400">
                    <tr>
                      <th className="py-1">Layer</th>
                      <th className="py-1">Unit</th>
                      <th className="py-1 text-right">Min</th>
                      <th className="py-1 text-right">Max</th>
                      <th className="py-1 text-right">NaN</th>
                    </tr>
                  </thead>
                  <tbody>
                    {w.quality.layers.map((l) => (
                      <tr key={l.name} className="border-t border-slate-800">
                        <td className="py-1">{l.name}</td>
                        <td className="py-1">{l.unit}</td>
                        <td className="py-1 text-right">{l.min.toFixed(2)}</td>
                        <td className="py-1 text-right">{l.max.toFixed(2)}</td>
                        <td className="py-1 text-right">{l.nan}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                {w.quality.checks.map((c) => (
                  <Badge key={c.name} tone={c.ok ? "good" : "bad"}>
                    {c.ok ? <IconCheck size={11} /> : <IconX size={11} />} {c.name}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </Collapsible>

        {/* Model report */}
        <Collapsible
          id="sec-model"
          title={`Model report - LightGBM ignition risk (${modelIsSynthetic ? "SYNTHETIC DRY-RUN" : "REAL DATA"})`}
          badge={
            <>
              {modelIsSynthetic && <Badge tone="synthetic"><IconTriangle size={9} /> Phase A synthetic</Badge>}
              {metrics ? <Badge tone="purple">{metrics.n_features} features</Badge> : null}
            </>
          }
        >
          {modelIsSynthetic && (
            <div className="rounded-[8px] border border-amber-500/50 bg-amber-950/35 px-3 py-2 text-[12px] text-amber-100">
              <b className="inline-flex items-center gap-1"><IconTriangle size={9} /> SYNTHETIC DRY-RUN METRICS:</b>{" "}
              {!isSynthetic && w?.riskSource === "heuristic"
                ? "PS1 Blackout has no cell-level daily ignition labels; the active risk layer uses the transparent heuristic formula in python/configs/blackout.yaml (risk_source = \"heuristic\"). The LightGBM metrics and SHAP plots below are strictly from the Phase A synthetic dry-run (not real PS1 predictive accuracy)."
                : "Generated on synthetic logistic labels to verify pipeline wiring. On linear synthetic labels, logistic regression legitimately outperforms LightGBM."}
            </div>
          )}

          {metrics ? (
            <>
              <div className="ea-spotlight-grid grid gap-3 md:grid-cols-3">
                <KpiCard
                  label="Holdout ROC-AUC (cal.)"
                  value={(metrics.holdout_calibrated?.roc_auc ?? metrics.holdout_raw.roc_auc).toFixed(4)}
                  accent="b"
                  note={
                    metrics.holdout_ci95?.roc_auc
                      ? `95% CI [${metrics.holdout_ci95.roc_auc[0].toFixed(3)}, ${metrics.holdout_ci95.roc_auc[1].toFixed(3)}]`
                      : undefined
                  }
                />
                <KpiCard
                  label="Holdout PR-AUC (cal.)"
                  value={(metrics.holdout_calibrated?.pr_auc ?? metrics.holdout_raw.pr_auc).toFixed(4)}
                  accent="a"
                  note={
                    metrics.holdout_ci95?.pr_auc
                      ? `95% CI [${metrics.holdout_ci95.pr_auc[0].toFixed(3)}, ${metrics.holdout_ci95.pr_auc[1].toFixed(3)}]`
                      : undefined
                  }
                />
                <KpiCard
                  label="Calibrated Brier score"
                  value={(metrics.holdout_calibrated?.brier ?? metrics.holdout_raw.brier).toFixed(4)}
                  accent="good"
                  note={
                    metrics.holdout_ci95?.brier
                      ? `95% CI [${metrics.holdout_ci95.brier[0].toFixed(4)}, ${metrics.holdout_ci95.brier[1].toFixed(4)}]`
                      : "lower is better"
                  }
                />
              </div>

              <div className="grid gap-4 xl:grid-cols-2">
                <BarChart
                  title="Holdout ROC-AUC: LightGBM vs Logistic baseline"
                  subtitle={`Holdout mode: ${metrics.holdout_mode} · base rate ${(100 * metrics.holdout_raw.base_rate).toFixed(2)}%`}
                  source={modelIsSynthetic ? "synthetic" : source}
                  maxValue={1}
                  data={[
                    { id: "cv", label: "Spatial CV (OOF raw)", value: metrics.spatial_cv_oof.roc_auc, ci: metrics.spatial_cv_oof.ci95?.roc_auc, color: "#a78bfa" },
                    { id: "raw", label: "Holdout LightGBM raw", value: metrics.holdout_raw.roc_auc, color: "#fb923c" },
                    ...(metrics.holdout_calibrated
                      ? [{ id: "cal", label: "Holdout LightGBM cal.", value: metrics.holdout_calibrated.roc_auc, ci: metrics.holdout_ci95?.roc_auc, color: STRATEGY_COLORS.B }]
                      : []),
                    { id: "lr", label: "Holdout Logistic base", value: metrics.baseline_logreg_holdout.roc_auc, color: STRATEGY_COLORS.A },
                  ]}
                  formatVal={(v) => v.toFixed(3)}
                />

                <BarChart
                  title="Holdout Brier score (lower is better)"
                  subtitle="Isotonic calibration sharply lowers raw LightGBM probability error"
                  source={modelIsSynthetic ? "synthetic" : source}
                  data={[
                    { id: "raw", label: "LightGBM raw", value: metrics.holdout_raw.brier, color: "#fb923c" },
                    ...(metrics.holdout_calibrated
                      ? [{ id: "cal", label: "LightGBM calibrated", value: metrics.holdout_calibrated.brier, ci: metrics.holdout_ci95?.brier, color: STRATEGY_COLORS.teal }]
                      : []),
                    { id: "lr", label: "Logistic baseline", value: metrics.baseline_logreg_holdout.brier, color: STRATEGY_COLORS.A },
                  ]}
                  formatVal={(v) => v.toFixed(3)}
                />
              </div>

              <div className="fl-card-subtle overflow-x-auto p-3">
                <table className="tnum w-full text-left text-[12px]">
                  <thead className="border-b border-slate-700 text-slate-400">
                    <tr>
                      <th className="py-1">Split</th>
                      <th className="py-1 text-right">ROC-AUC</th>
                      <th className="py-1 text-right">PR-AUC</th>
                      <th className="py-1 text-right">Brier</th>
                      <th className="py-1 text-right">Base rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-t border-slate-800">
                      <td className="py-1">Spatial-block CV (OOF, raw)</td>
                      <td className="py-1 text-right">{metrics.spatial_cv_oof.roc_auc.toFixed(4)}</td>
                      <td className="py-1 text-right">{metrics.spatial_cv_oof.pr_auc.toFixed(4)}</td>
                      <td className="py-1 text-right">–</td>
                      <td className="py-1 text-right">{(100 * metrics.spatial_cv_oof.base_rate).toFixed(2)}%</td>
                    </tr>
                    <tr className="border-t border-slate-800">
                      <td className="py-1">Holdout (LightGBM raw)</td>
                      <td className="py-1 text-right">{metrics.holdout_raw.roc_auc.toFixed(4)}</td>
                      <td className="py-1 text-right">{metrics.holdout_raw.pr_auc.toFixed(4)}</td>
                      <td className="py-1 text-right">{metrics.holdout_raw.brier.toFixed(4)}</td>
                      <td className="py-1 text-right">{(100 * metrics.holdout_raw.base_rate).toFixed(2)}%</td>
                    </tr>
                    {metrics.holdout_calibrated && (
                      <tr className="border-t border-slate-800 bg-orange-950/30 font-semibold">
                        <td className="py-1">Holdout (LightGBM calibrated)</td>
                        <td className="py-1 text-right">{metrics.holdout_calibrated.roc_auc.toFixed(4)}</td>
                        <td className="py-1 text-right">{metrics.holdout_calibrated.pr_auc.toFixed(4)}</td>
                        <td className="py-1 text-right">{metrics.holdout_calibrated.brier.toFixed(4)}</td>
                        <td className="py-1 text-right">{(100 * metrics.holdout_calibrated.base_rate).toFixed(2)}%</td>
                      </tr>
                    )}
                    <tr className="border-t border-slate-800">
                      <td className="py-1">Holdout (Logistic baseline)</td>
                      <td className="py-1 text-right">{metrics.baseline_logreg_holdout.roc_auc.toFixed(4)}</td>
                      <td className="py-1 text-right">{metrics.baseline_logreg_holdout.pr_auc.toFixed(4)}</td>
                      <td className="py-1 text-right">{metrics.baseline_logreg_holdout.brier.toFixed(4)}</td>
                      <td className="py-1 text-right">{(100 * metrics.baseline_logreg_holdout.base_rate).toFixed(2)}%</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Native interactive curves & SHAP beeswarm (from exported JSON, zero spatial IDs) */}
              {curves && (
                <div className="ea-spotlight-grid grid gap-4 xl:grid-cols-2">
                  <CalibrationCurveChart curves={curves} source={source} />
                  <PrecisionRecallChart curves={curves} source={source} />
                </div>
              )}

              {curves && curves.feature_importance.length > 0 && (
                <BarChart
                  title="LightGBM feature importance (total split gain)"
                  subtitle={`Holdout mode: ${curves.holdout_mode} · top ${curves.feature_importance.length} physical/weather features`}
                  source={source}
                  data={curves.feature_importance.map((f, idx) => ({
                    id: f.feature,
                    label: f.feature,
                    value: f.gain,
                    color: idx === 0 ? STRATEGY_COLORS.B : idx < 3 ? STRATEGY_COLORS.A : STRATEGY_COLORS.purple,
                  }))}
                  formatVal={(v) => v.toFixed(0)}
                />
              )}

              {shapSample && (
                <ShapBeeswarm data={shapSample} source={source} />
              )}

              {/* Saved matplotlib PNG companions (fallback / print parity) */}
              <details open={!curves && !shapSample} className="fl-card-subtle p-3">
                <summary className="cursor-pointer text-[12px] font-semibold text-slate-200">
                  Saved static matplotlib figures (reports/figures/*.png)
                </summary>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  {FIGURES.map((fig) => (
                    <figure key={fig.key} className="fl-card-subtle flex flex-col gap-2 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] font-semibold text-slate-100">{fig.label}</span>
                        {isSynthetic && <Badge tone="synthetic" className="text-[10px]">SYNTHETIC</Badge>}
                      </div>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`${typeof window !== "undefined" ? ((window as { __FIRELINE_REPORTS_BASE__?: string }).__FIRELINE_REPORTS_BASE__ ?? "/api/reports") : "/api/reports"}/figures/${fig.key}`}
                        alt={fig.label}
                        className="w-full rounded-[6px] bg-white"
                      />
                      <figcaption className="text-[12px] leading-snug text-slate-400">
                        {fig.caption}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </details>
              <SyntheticMark source={source} />
            </>
          ) : (
            <Skeleton className="h-36 w-full" />
          )}
        </Collapsible>

        {/* Calibration & validation */}
        <Collapsible id="sec-validation" title="Simulator calibration & validation report" defaultOpen={false}>
          {validationMd ? (
            <pre className="fl-card-subtle max-h-96 overflow-auto p-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-slate-200">
              {validationMd}
            </pre>
          ) : (
            <p className="text-slate-400">No validation report loaded yet (<code>reports/validation.md</code>).</p>
          )}
        </Collapsible>

        {/* Physics & dispatch */}
        <Collapsible id="sec-method" title="Simulation physics & dispatch algorithms" defaultOpen={false}>
          <div className="grid gap-3 xl:grid-cols-2">
            <Card className="space-y-1.5 bg-slate-950/60">
              <h4 className="font-semibold text-slate-100">Simulation &amp; hybrid physics CA</h4>
              <p>
                64×64 grid, 100 m cells (1 ha), 10-min step, Moore neighbourhood. Per step, unburned cell <i>c</i> ignites from burning neighbour <i>n</i> with <code>p = clip(p_base · f_fuel · f_moist · f_wind · f_slope · rp, 0, 1)</code>, combined as <code>1 − Π(1 − p)</code>. The optional hybrid risk prior <code>rp = clamp((risk[c]/median(risk))^γ, 0.5, 2.0)</code> defaults to <code>γ = 0</code> (bit-identical to pure physics).
              </p>
              <p>
                Randomness is counter-based (<code>hashU(seed, t, cell)</code>): common random numbers ensure every strategy rolls identical dice per cell and step.
              </p>
            </Card>
            <Card className="space-y-1.5 bg-slate-950/60">
              <h4 className="font-semibold text-slate-100">MPC &amp; counterfactual CRN dispatch</h4>
              <p>
                <b>Optimised MPC:</b> Every R=3 steps runs a 48-member, 12-step stochastic ensemble, scores front cells by threat × burn probability × value ÷ (1 + arrival/6), and solves optimal unit-to-target matching with the Hungarian algorithm, switching bonus, and high-uncertainty reserve.
              </p>
              <p>
                <b>Counterfactual dispatch (<code>cf</code>):</b> Evaluates each (unit, candidate) pair using common random numbers (CRN) to estimate expected damage saved <code>MB = D0 − Da − λ·C</code> (with unit-capacity cluster suppression), allocating sequentially so diminishing returns and unit interactions are captured.
              </p>
            </Card>
          </div>
          <p className="text-[12px] text-slate-400">
            Paired evaluation: seeds 101+, 95% percentile-bootstrap CIs (2000 resamples), two-sided Wilcoxon signed-rank tests, and Holm-Bonferroni step-down adjustment. Includes stronger baseline (<code>front</code>), fair local-priority variants (<code>greedy_prio</code>, <code>front_prio</code>), stale vs live-threat plan-once ablations, and multi-terrain evaluation across <code>[7, 11, 21, 42, 99]</code>.
          </p>
        </Collapsible>

        {/* Honest limitations */}
        <Collapsible id="sec-limits" title="Honest limitations & caveats" defaultOpen={true}>
          <ul className="list-disc space-y-1.5 pl-5 text-[13px] text-slate-300">
            <li>No real core dataset in <code>data/raw/</code> yet; calibration and ML metrics are synthetic dry-runs pending Phase C.</li>
            <li>Firebreak min-cut planner rarely activates because active suppression contains the fire before settlements hit <code>burnProb ≥ 0.03</code>; kept behind a flag.</li>
            <li>Domain-wide weather (no spatial wind field); off-road movement budgets rather than road-network routing; units cannot be burned over.</li>
            <li>Ensemble ablation results (persistence vs known weather) are reported candidly on the Results tab and in <code>reports/ablations.md</code>.</li>
            <li>Holdout SHAP values are sampled globally (<code>reports/shap_sample.json</code>, no spatial coordinates or identifiers) for the interactive beeswarm; per-cell interactive inspection shows exact multiplicative physics CA factors rather than fabricated per-cell SHAP values.</li>
          </ul>
        </Collapsible>
      </div>
    </div>
  );
}
