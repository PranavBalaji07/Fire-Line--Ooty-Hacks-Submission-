"use client";
import React, { useMemo, useState } from "react";
import ChartFrame from "./ChartFrame";

interface Props {
  title: string;
  subtitle?: string;
  source?: "real" | "synthetic" | string;
  rowLabels: string[];
  colLabels: string[];
  /** Matrix values[row][col]; lower is better if invertColor=true. */
  values: number[][];
  unit?: string;
  invertColor?: boolean;
  formatCell?: (v: number) => string;
  rowNotes?: string[];
  controls?: React.ReactNode;
}

function heatColor(norm: number): string {
  // Colour-blind-safe teal-blue -> slate -> orange ramp
  const t = Math.max(0, Math.min(1, norm));
  if (t < 0.5) {
    const k = t * 2;
    const r = Math.round(20 + (51 - 20) * k);
    const g = Math.round(134 + (65 - 134) * k);
    const b = Math.round(145 + (85 - 145) * k);
    return `rgb(${r},${g},${b})`;
  }
  const k = (t - 0.5) * 2;
  const r = Math.round(51 + (234 - 51) * k);
  const g = Math.round(65 + (88 - 65) * k);
  const b = Math.round(85 + (12 - 85) * k);
  return `rgb(${r},${g},${b})`;
}

export default function Heatmap({
  title,
  subtitle,
  source = "synthetic",
  rowLabels,
  colLabels,
  values,
  unit = "",
  invertColor = false,
  formatCell = (v) => v.toFixed(0),
  rowNotes,
  controls,
}: Props) {
  const [active, setActive] = useState<{ r: number; c: number } | null>(null);

  const [vMin, vMax] = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const row of values) {
      for (const v of row) {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (!Number.isFinite(lo)) return [0, 1];
    return [lo, Math.max(lo + 1e-6, hi)];
  }, [values]);

  const csvRows = useMemo(
    () => rowLabels.map((rl, r) => [rl, ...colLabels.map((_, c) => Number((values[r]?.[c] ?? 0).toFixed(2))), rowNotes?.[r] ?? ""]),
    [rowLabels, colLabels, values, rowNotes],
  );

  const labelW = 112;
  const noteW = rowNotes ? 196 : 12;
  const cellW = Math.max(58, Math.min(82, Math.floor(390 / Math.max(1, colLabels.length))));
  const cellH = 30;
  const padT = 26;
  const W = labelW + colLabels.length * cellW + noteW;
  const H = padT + rowLabels.length * cellH + 16;

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      source={source}
      controls={controls}
      csv={{ headers: ["row", ...colLabels, ...(rowNotes ? ["summary"] : [])], rows: csvRows }}
    >
      {(svgRef) => (
        <div className="overflow-x-auto">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            className="w-full min-w-[460px]"
            role="img"
            aria-label={title}
          >
            {colLabels.map((cl, c) => (
              <text
                key={cl}
                x={labelW + c * cellW + cellW / 2}
                y={16}
                textAnchor="middle"
                fontSize={10.5}
                fill="#cbd5e1"
                fontWeight={600}
              >
                {cl}
              </text>
            ))}
            {rowLabels.map((rl, r) => (
              <g key={rl}>
                <text x={labelW - 8} y={padT + r * cellH + cellH / 2 + 3.5} textAnchor="end" fontSize={10.5} fill="#e2e8f0">
                  {rl}
                </text>
                {colLabels.map((_, c) => {
                  const val = values[r]?.[c] ?? 0;
                  const rawNorm = (val - vMin) / (vMax - vMin);
                  // heatColor(0) = teal, heatColor(1) = orange; invertColor=true => lower is better (teal)
                  const norm = invertColor ? rawNorm : 1 - rawNorm;
                  const isAct = active?.r === r && active?.c === c;
                  return (
                    <g
                      key={c}
                      onMouseEnter={() => setActive({ r, c })}
                      onMouseLeave={() => setActive(null)}
                    >
                      <rect
                        x={labelW + c * cellW + 1.5}
                        y={padT + r * cellH + 1.5}
                        width={cellW - 3}
                        height={cellH - 3}
                        rx={4}
                        fill={heatColor(norm)}
                        stroke={isAct ? "#ffffff" : "#0f172a"}
                        strokeWidth={isAct ? 2 : 1}
                      />
                      <text
                        x={labelW + c * cellW + cellW / 2}
                        y={padT + r * cellH + cellH / 2 + 3.5}
                        textAnchor="middle"
                        fontSize={10.5}
                        fill="#f8fafc"
                        fontWeight={600}
                        className="tnum"
                      >
                        {formatCell(val)}
                      </text>
                    </g>
                  );
                })}
                {rowNotes && (
                  <text
                    x={labelW + colLabels.length * cellW + 8}
                    y={padT + r * cellH + cellH / 2 + 3.5}
                    fontSize={9.5}
                    fill="#94a3b8"
                    className="tnum"
                  >
                    {rowNotes[r]}
                  </text>
                )}
              </g>
            ))}
          </svg>
          {active && (
            <div className="mt-1 text-[12px] text-slate-200">
              <b>{rowLabels[active.r]}</b> × <b>{colLabels[active.c]}</b>:{" "}
              <span className="tnum">{formatCell(values[active.r][active.c])}{unit}</span>
            </div>
          )}
        </div>
      )}
    </ChartFrame>
  );
}
