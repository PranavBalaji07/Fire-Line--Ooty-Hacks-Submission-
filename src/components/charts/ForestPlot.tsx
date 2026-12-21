"use client";
import React, { useEffect, useMemo, useState } from "react";
import { crossHighlightBus } from "../fx/hoverBus";
import ChartFrame from "./ChartFrame";
import { fmtP, Legend } from "../ui";

export interface ForestRow {
  id: string;
  label: string;
  meanDiff: number;
  ci: [number, number];
  pAdj?: number;
  winRate?: number;
  note?: string;
}

interface Props {
  title: string;
  subtitle?: string;
  source?: "real" | "synthetic" | string;
  rows: ForestRow[];
  unit?: string;
  positiveLabel?: string;
  negativeLabel?: string;
  controls?: React.ReactNode;
}

export default function ForestPlot({
  title,
  subtitle,
  source = "synthetic",
  rows,
  unit = "ha",
  positiveLabel = "Better (fewer ha burned)",
  negativeLabel = "Worse (more ha burned)",
  controls,
}: Props) {
  const [focusIdx, setFocusIdx] = useState<number | null>(null);
  const [linkedId, setLinkedId] = useState<string | null>(null);

  useEffect(() => {
    return crossHighlightBus.subscribe(() => setLinkedId(crossHighlightBus.getState().linkedId));
  }, []);

  const [minX, maxX] = useMemo(() => {
    let lo = -50;
    let hi = 50;
    for (const r of rows) {
      if (r.ci[0] < lo) lo = r.ci[0];
      if (r.ci[1] > hi) hi = r.ci[1];
      if (r.meanDiff < lo) lo = r.meanDiff;
      if (r.meanDiff > hi) hi = r.meanDiff;
    }
    const pad = Math.max(20, (hi - lo) * 0.1);
    return [lo - pad, hi + pad];
  }, [rows]);

  const W = 620;
  const labelW = 165;
  const rightW = 148;
  const plotW = W - labelW - rightW;
  const rowH = 26;
  const padT = 22;
  const padB = 34;
  const H = Math.max(110, padT + padB + rows.length * rowH);
  const scX = (v: number) => labelW + ((v - minX) / Math.max(1, maxX - minX)) * plotW;
  const zeroX = scX(0);

  const csvRows = useMemo(
    () =>
      rows.map((r) => [
        r.label,
        Number(r.meanDiff.toFixed(2)),
        Number(r.ci[0].toFixed(2)),
        Number(r.ci[1].toFixed(2)),
        r.pAdj !== undefined ? Number(r.pAdj.toFixed(5)) : "",
        r.winRate !== undefined ? Number((r.winRate * 100).toFixed(1)) : "",
      ]),
    [rows],
  );

  const onKey = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (!rows.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setFocusIdx((i) => Math.min(rows.length - 1, (i ?? -1) + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setFocusIdx((i) => Math.max(0, (i ?? rows.length) - 1));
    } else if (e.key === "Escape") {
      setFocusIdx(null);
    }
  };

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => minX + t * (maxX - minX));

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      source={source}
      controls={controls}
      legend={
        <Legend
          items={[
            { label: `${positiveLabel} (sig.)`, color: "#2dd4bf", shape: "circle" },
            { label: "Inconclusive / CI crosses 0", color: "#94a3b8", shape: "square" },
            { label: negativeLabel, color: "#f472b6", shape: "diamond" },
          ]}
        />
      }
      csv={{
        headers: ["method", `mean_diff_${unit}`, "ci_low", "ci_high", "p_adj", "win_rate_pct"],
        rows: csvRows,
      }}
    >
      {(svgRef) => (
        <div className="relative">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            className="w-full"
            tabIndex={0}
            role="img"
            aria-label={title}
            onKeyDown={onKey}
            onBlur={() => setFocusIdx(null)}
          >
            {/* Axis ticks & vertical zero line */}
            {ticks.map((v, idx) => {
              const x = scX(v);
              return (
                <g key={idx}>
                  <line x1={x} x2={x} y1={padT - 6} y2={H - padB + 4} stroke="#263248" strokeDasharray="3 3" />
                  <text x={x} y={H - 15} textAnchor="middle" fontSize={10} fill="#94a3b8" className="tnum">
                    {v > 0 ? `+${Math.round(v)}` : Math.round(v)}
                  </text>
                </g>
              );
            })}
            <line x1={zeroX} x2={zeroX} y1={padT - 8} y2={H - padB + 4} stroke="#cbd5e1" strokeWidth={1.5} strokeDasharray="4 2" />
            <text x={zeroX} y={11} textAnchor="middle" fontSize={9.5} fill="#cbd5e1">
              0 (no diff)
            </text>
            <text x={labelW + plotW / 2} y={H - 3} textAnchor="middle" fontSize={9.5} fill="#94a3b8">
              Mean difference ({unit}) with 95% bootstrap CI · right of 0 favors method
            </text>

            {rows.map((r, i) => {
              const cy = padT + i * rowH + rowH / 2;
              const sigPos = r.ci[0] > 0 && (r.pAdj === undefined || r.pAdj <= 0.05);
              const sigNeg = r.ci[1] < 0 && (r.pAdj === undefined || r.pAdj <= 0.05);
              const col = sigPos ? "#2dd4bf" : sigNeg ? "#f472b6" : "#94a3b8";
              const active = focusIdx === i || linkedId === r.id;
              const dimmed = (focusIdx !== null || linkedId !== null) && !active;
              const mx = scX(r.meanDiff);
              const loX = scX(r.ci[0]);
              const hiX = scX(r.ci[1]);
              return (
                <g
                  key={r.id}
                  opacity={dimmed ? 0.42 : 1}
                  style={{ transition: "opacity 120ms ease" }}
                  onMouseEnter={() => {
                    setFocusIdx(i);
                    crossHighlightBus.setLinkedId(r.id);
                  }}
                  onMouseLeave={() => {
                    setFocusIdx(null);
                    crossHighlightBus.setLinkedId(null);
                  }}
                >
                  {active && (
                    <rect x={0} y={cy - rowH / 2 + 1} width={W} height={rowH - 2} rx={3} fill="rgba(148,163,184,0.1)" />
                  )}
                  <text x={labelW - 8} y={cy + 3.5} textAnchor="end" fontSize={10.5} fill="#e2e8f0">
                    {r.label.length > 26 ? `${r.label.slice(0, 25)}…` : r.label}
                  </text>
                  <line x1={loX} x2={hiX} y1={cy} y2={cy} stroke={col} strokeWidth={2.2} />
                  <line x1={loX} x2={loX} y1={cy - 4.5} y2={cy + 4.5} stroke={col} strokeWidth={1.6} />
                  <line x1={hiX} x2={hiX} y1={cy - 4.5} y2={cy + 4.5} stroke={col} strokeWidth={1.6} />
                  {sigNeg ? (
                    <polygon
                      points={`${mx},${cy - 5} ${mx + 5},${cy} ${mx},${cy + 5} ${mx - 5},${cy}`}
                      fill={col}
                      stroke="#0f172a"
                      strokeWidth={1.2}
                    />
                  ) : sigPos ? (
                    <circle cx={mx} cy={cy} r={4.5} fill={col} stroke="#0f172a" strokeWidth={1.2} />
                  ) : (
                    <rect x={mx - 4} y={cy - 4} width={8} height={8} fill={col} stroke="#0f172a" strokeWidth={1.2} />
                  )}
                  <text x={W - rightW + 8} y={cy + 3.5} fontSize={9.8} fill="#cbd5e1" className="tnum">
                    {r.meanDiff >= 0 ? "+" : ""}
                    {r.meanDiff.toFixed(0)} [{r.ci[0].toFixed(0)}, {r.ci[1].toFixed(0)}]
                  </text>
                  {r.pAdj !== undefined && (
                    <text
                      x={W - 4}
                      y={cy + 3.5}
                      textAnchor="end"
                      fontSize={9.5}
                      fill={r.pAdj <= 0.05 ? "#5eead4" : "#64748b"}
                      className="tnum"
                    >
                      p={fmtP(r.pAdj)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
          {focusIdx !== null && rows[focusIdx] && (
            <div className="mt-1 text-[12px] text-slate-200">
              <b>{rows[focusIdx].label}</b>:{" "}
              <span className="tnum">
                {rows[focusIdx].meanDiff >= 0 ? "+" : ""}
                {rows[focusIdx].meanDiff.toFixed(1)} {unit} [95% CI {rows[focusIdx].ci[0].toFixed(1)},{" "}
                {rows[focusIdx].ci[1].toFixed(1)}]
              </span>
              {rows[focusIdx].winRate !== undefined && (
                <span className="tnum ml-2 text-slate-300">
                  win {(rows[focusIdx].winRate! * 100).toFixed(0)}%
                </span>
              )}
              {rows[focusIdx].pAdj !== undefined && (
                <span className="tnum ml-2 text-teal-300">
                  p_adj={fmtP(rows[focusIdx].pAdj)}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </ChartFrame>
  );
}
