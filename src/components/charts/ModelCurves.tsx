"use client";
import React from "react";
import ChartFrame from "./ChartFrame";
import { Legend, STRATEGY_COLORS } from "../ui";

export interface ModelCurvesDoc {
  source: "real" | "benchmark" | "synthetic";
  holdout_mode: string;
  base_rate: number;
  calibration_raw: Array<{ pred: number; obs: number }>;
  calibration_cal: Array<{ pred: number; obs: number }>;
  pr_curve: Array<{ recall: number; precision: number }>;
  feature_importance: Array<{ feature: string; gain: number }>;
}

export function CalibrationCurveChart({ curves, source }: { curves: ModelCurvesDoc; source: string }) {
  const w = 360;
  const h = 230;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 34;
  const pw = w - padL - padR;
  const ph = h - padT - padB;

  const maxXY = Math.max(
    0.15,
    ...curves.calibration_cal.flatMap((p) => [p.pred, p.obs]),
    ...curves.calibration_raw.map((p) => p.obs),
  );
  const rawMax = Math.max(1, maxXY);
  const sx = (v: number) => padL + (v / rawMax) * pw;
  const sy = (v: number) => padT + ph - (v / rawMax) * ph;

  const line = (pts: Array<{ pred: number; obs: number }>) =>
    pts.map((p) => `${sx(p.pred).toFixed(1)},${sy(p.obs).toFixed(1)}`).join(" ");

  return (
    <ChartFrame
      title="Calibration / reliability (holdout)"
      subtitle="Raw LightGBM vs isotonic calibrated probabilities"
      source={source}
      legend={
        <Legend
          items={[
            { label: "Calibrated", color: STRATEGY_COLORS.teal, shape: "line" },
            { label: "Raw (class-weighted)", color: STRATEGY_COLORS.B, shape: "line" },
            { label: "Perfect calibration", color: "#98a2b3", shape: "line" },
          ]}
        />
      }
      csv={{
        headers: ["series", "mean_predicted", "observed_freq"],
        rows: [
          ...curves.calibration_raw.map((p) => ["raw", p.pred, p.obs]),
          ...curves.calibration_cal.map((p) => ["calibrated", p.pred, p.obs]),
        ],
      }}
    >
      {(svgRef) => (
        <svg ref={svgRef} viewBox={`0 0 ${w} ${h}`} className="w-full" role="img" aria-label="Calibration reliability curve">
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const v = t * rawMax;
            return (
              <g key={t}>
                <line x1={padL} y1={sy(v)} x2={w - padR} y2={sy(v)} stroke="rgba(255,255,255,0.08)" />
                <text x={padL - 6} y={sy(v) + 3} fontSize={9} fill="#98a2b3" textAnchor="end" className="tnum font-mono">
                  {v.toFixed(2)}
                </text>
                <text x={sx(v)} y={h - padB + 13} fontSize={9} fill="#98a2b3" textAnchor="middle" className="tnum font-mono">
                  {v.toFixed(2)}
                </text>
              </g>
            );
          })}
          <line x1={sx(0)} y1={sy(0)} x2={sx(rawMax)} y2={sy(rawMax)} stroke="#98a2b3" strokeDasharray="4 3" strokeWidth={1.1} />
          <polyline fill="none" stroke={STRATEGY_COLORS.B} strokeWidth={1.75} points={line(curves.calibration_raw)} />
          <polyline fill="none" stroke={STRATEGY_COLORS.teal} strokeWidth={2.2} points={line(curves.calibration_cal)} />
          {curves.calibration_cal.map((p, i) => (
            <circle key={i} cx={sx(p.pred)} cy={sy(p.obs)} r={3} fill={STRATEGY_COLORS.teal} />
          ))}
          <text x={padL + pw / 2} y={h - 6} fontSize={10} fill="#98a2b3" textAnchor="middle">
            Mean predicted probability
          </text>
        </svg>
      )}
    </ChartFrame>
  );
}

export function PrecisionRecallChart({ curves, source }: { curves: ModelCurvesDoc; source: string }) {
  const w = 360;
  const h = 230;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 34;
  const pw = w - padL - padR;
  const ph = h - padT - padB;

  const sx = (v: number) => padL + v * pw;
  const sy = (v: number) => padT + ph - v * ph;
  const maxP = Math.max(0.25, ...curves.pr_curve.map((p) => p.precision));
  const syP = (v: number) => padT + ph - (v / maxP) * ph;
  const pts = curves.pr_curve.map((p) => `${sx(p.recall).toFixed(1)},${syP(p.precision).toFixed(1)}`).join(" ");

  return (
    <ChartFrame
      title="Precision-recall curve (holdout)"
      subtitle={`Calibrated LightGBM · base rate ${(100 * curves.base_rate).toFixed(2)}%`}
      source={source}
      legend={
        <Legend
          items={[
            { label: "Calibrated PR", color: STRATEGY_COLORS.purple, shape: "line" },
            { label: "Base rate", color: "#98a2b3", shape: "line" },
          ]}
        />
      }
      csv={{
        headers: ["recall", "precision"],
        rows: curves.pr_curve.map((p) => [p.recall, p.precision]),
      }}
    >
      {(svgRef) => (
        <svg ref={svgRef} viewBox={`0 0 ${w} ${h}`} className="w-full" role="img" aria-label="Precision-recall curve">
          {[0, 0.25, 0.5, 0.75, 1].map((t) => (
            <g key={t}>
              <line x1={padL} y1={sy(t)} x2={w - padR} y2={sy(t)} stroke="rgba(255,255,255,0.08)" />
              <text x={padL - 6} y={sy(t) + 3} fontSize={9} fill="#98a2b3" textAnchor="end" className="tnum font-mono">
                {(t * maxP).toFixed(2)}
              </text>
              <text x={sx(t)} y={h - padB + 13} fontSize={9} fill="#98a2b3" textAnchor="middle" className="tnum font-mono">
                {t.toFixed(2)}
              </text>
            </g>
          ))}
          <line
            x1={padL}
            y1={syP(curves.base_rate)}
            x2={w - padR}
            y2={syP(curves.base_rate)}
            stroke="#98a2b3"
            strokeDasharray="4 3"
          />
          <polyline fill="none" stroke={STRATEGY_COLORS.purple} strokeWidth={2.2} points={pts} />
          <text x={padL + pw / 2} y={h - 6} fontSize={10} fill="#98a2b3" textAnchor="middle">
            Recall
          </text>
        </svg>
      )}
    </ChartFrame>
  );
}
