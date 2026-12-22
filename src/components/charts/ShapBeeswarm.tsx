"use client";
import React, { useMemo, useState } from "react";
import ChartFrame from "./ChartFrame";
import { STRATEGY_COLORS } from "../ui";

export interface ShapFeatureRow {
  feature: string;
  mean_abs_shap: number;
  points: Array<[number, number]>; // [shap_val, normalised_feature_val_0_to_1]
}

export interface ShapSampleDoc {
  source: "real" | "benchmark" | "synthetic";
  n_rows: number;
  note?: string;
  features: ShapFeatureRow[];
}

function valueColor(norm: number): string {
  // Colour-blind safe steel-blue (low) -> slate/violet (mid) -> ember orange (high)
  const t = Math.max(0, Math.min(1, norm));
  if (t < 0.5) {
    const u = t * 2;
    const r = Math.round(78 + (155 - 78) * u);
    const g = Math.round(161 + (130 - 161) * u);
    const b = Math.round(217 + (243 - 217) * u);
    return `rgb(${r},${g},${b})`;
  }
  const u = (t - 0.5) * 2;
  const r = Math.round(155 + (242 - 155) * u);
  const g = Math.round(130 + (106 - 130) * u);
  const b = Math.round(243 + (46 - 243) * u);
  return `rgb(${r},${g},${b})`;
}

export default function ShapBeeswarm({ data, source }: { data: ShapSampleDoc; source: string }) {
  const [hover, setHover] = useState<{ feat: string; shap: number; val: number; x: number; y: number } | null>(null);

  const { maxAbs, w, h, padL, padR, rowH } = useMemo(() => {
    let m = 0.05;
    for (const f of data.features) {
      for (const [sv] of f.points) {
        const a = Math.abs(sv);
        if (a > m) m = a;
      }
    }
    const rH = 34;
    return {
      maxAbs: m * 1.08,
      w: 580,
      h: Math.max(180, 44 + data.features.length * rH),
      padL: 132,
      padR: 72,
      rowH: rH,
    };
  }, [data]);

  const plotW = w - padL - padR;
  const xOf = (sv: number) => padL + ((sv + maxAbs) / (2 * maxAbs)) * plotW;

  const csvRows = data.features.map((f) => [f.feature, f.mean_abs_shap, f.points.length]);

  return (
    <ChartFrame
      title="Interactive SHAP beeswarm (holdout sample)"
      subtitle={`${data.n_rows} sampled holdout rows, top ${data.features.length} features (no spatial IDs)`}
      source={source}
      legend={
        <div className="flex items-center gap-2 text-[11px] text-[var(--ea-text-muted)]">
          <span>Low feature value</span>
          <span
            aria-hidden="true"
            className="inline-block h-2 w-24 rounded-full"
            style={{ background: "linear-gradient(90deg, #4ea1d9 0%, #9b82f3 50%, #f26a2e 100%)" }}
          />
          <span>High feature value</span>
        </div>
      }
      csv={{ headers: ["feature", "mean_abs_shap", "n_points"], rows: csvRows }}
    >
      {(svgRef) => (
        <div className="relative">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${w} ${h}`}
            className="w-full"
            role="img"
            aria-label={`SHAP beeswarm plot across ${data.features.length} features`}
          >
            {/* Zero reference line */}
            <line
              x1={xOf(0)}
              y1={14}
              x2={xOf(0)}
              y2={h - 24}
              stroke="rgba(255,255,255,0.28)"
              strokeDasharray="3 3"
            />
            {[-0.5, 0, 0.5].map((frac) => {
              const v = frac * maxAbs * 1.6;
              if (Math.abs(v) > maxAbs) return null;
              return (
                <text
                  key={frac}
                  x={xOf(v)}
                  y={h - 8}
                  fontSize={10}
                  fill="#98a2b3"
                  textAnchor="middle"
                  className="tnum font-mono"
                >
                  {v.toFixed(2)}
                </text>
              );
            })}

            {data.features.map((feat, fi) => {
              const cy = 28 + fi * rowH;
              return (
                <g key={feat.feature}>
                  <line
                    x1={padL}
                    y1={cy}
                    x2={w - padR}
                    y2={cy}
                    stroke="rgba(255,255,255,0.06)"
                  />
                  <text
                    x={padL - 8}
                    y={cy + 3.5}
                    fontSize={11}
                    fill="#e2e8f0"
                    textAnchor="end"
                  >
                    {feat.feature}
                  </text>
                  <text
                    x={w - padR + 8}
                    y={cy + 3.5}
                    fontSize={10}
                    fill={STRATEGY_COLORS.baseline}
                    className="tnum font-mono"
                  >
                    {feat.mean_abs_shap.toFixed(3)}
                  </text>
                  {feat.points.map(([sv, vn], pi) => {
                    const jitter = (((pi * 37 + fi * 13) % 19) - 9) * 0.95;
                    const px = xOf(sv);
                    const py = cy + jitter;
                    return (
                      <circle
                        key={pi}
                        cx={px}
                        cy={py}
                        r={2.45}
                        fill={valueColor(vn)}
                        fillOpacity={0.78}
                        onMouseEnter={() => setHover({ feat: feat.feature, shap: sv, val: vn, x: px, y: py })}
                        onMouseLeave={() => setHover(null)}
                      />
                    );
                  })}
                </g>
              );
            })}
            <text x={w - padR + 8} y={13} fontSize={9} fill="#98a2b3">
              mean|SHAP|
            </text>
          </svg>

          {hover && (
            <div
              className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full rounded-[6px] border border-white/20 bg-[#090b10]/96 px-2 py-1 font-mono text-[11px] text-slate-100 shadow-lg"
              style={{
                left: `${(hover.x / w) * 100}%`,
                top: `${Math.max(10, ((hover.y - 6) / h) * 100)}%`,
              }}
            >
              <div><b>{hover.feat}</b></div>
              <div>SHAP {hover.shap >= 0 ? "+" : ""}{hover.shap.toFixed(4)}</div>
              <div>val (norm): {(hover.val * 100).toFixed(0)}%</div>
            </div>
          )}
        </div>
      )}
    </ChartFrame>
  );
}
