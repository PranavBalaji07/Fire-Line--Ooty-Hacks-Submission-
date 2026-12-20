"use client";
import React, { useMemo, useState } from "react";
import ChartFrame from "./ChartFrame";
import { Legend } from "../ui";

export interface LineSeries {
  id: string;
  label: string;
  color: string;
  values: number[];
  dash?: string;
  unit?: string;
}

export interface BandOverlay {
  min: number[];
  max: number[];
  color: string;
  label?: string;
}

interface Props {
  title: string;
  subtitle?: string;
  source?: "real" | "synthetic" | string;
  xValues?: number[];
  xLabel?: string;
  yLabel?: string;
  yUnit?: string;
  series: LineSeries[];
  band?: BandOverlay;
  cursorIndex?: number;
  height?: number;
  filled?: boolean;
  onSelectIndex?: (idx: number) => void;
  formatX?: (x: number) => string;
  formatY?: (y: number) => string;
}

export default function LineChart({
  title,
  subtitle,
  source = "synthetic",
  xValues,
  xLabel,
  yLabel,
  yUnit = "",
  series,
  band,
  cursorIndex,
  height = 190,
  filled = false,
  onSelectIndex,
  formatX = (v) => String(v),
  formatY = (v) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, "")),
}: Props) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const maxLen = Math.max(
    ...series.map((s) => s.values.length),
    band ? band.max.length : 0,
    1,
  );
  const xs = useMemo(
    () => xValues ?? Array.from({ length: maxLen }, (_, i) => i),
    [xValues, maxLen],
  );

  const W = 520;
  const H = height;
  const padL = 46;
  const padR = 16;
  const padT = 14;
  const padB = xLabel ? 34 : 24;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  let yMax = 1;
  for (const s of series) for (const v of s.values) if (v > yMax) yMax = v;
  if (band) for (const v of band.max) if (v > yMax) yMax = v;
  yMax *= 1.08;

  const scX = (i: number) => padL + (maxLen > 1 ? (i / (maxLen - 1)) * plotW : 0);
  const scY = (v: number) => padT + plotH - (Math.max(0, v) / yMax) * plotH;

  const activeIdx = hoverIdx !== null ? Math.min(maxLen - 1, Math.max(0, hoverIdx)) : null;

  const bandPath = (() => {
    if (!band || band.min.length < 2) return "";
    const top = band.max
      .map((v, i) => `${i === 0 ? "M" : "L"}${scX(i).toFixed(1)},${scY(v).toFixed(1)}`)
      .join(" ");
    const bot = [...band.min]
      .reverse()
      .map((v, ri) => {
        const i = band.min.length - 1 - ri;
        return `L${scX(i).toFixed(1)},${scY(v).toFixed(1)}`;
      })
      .join(" ");
    return `${top} ${bot} Z`;
  })();

  const csvRows = useMemo(
    () =>
      xs.map((x, i) => [x, ...series.map((s) => (s.values[i] !== undefined ? Number(s.values[i].toFixed(3)) : ""))]),
    [xs, series],
  );

  const handleMove = (e: React.MouseEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHoverIdx(Math.round(ratio * (maxLen - 1)));
  };

  const handleKey = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (maxLen <= 1) return;
    const base = hoverIdx ?? cursorIndex ?? 0;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      const next = Math.min(maxLen - 1, base + 1);
      setHoverIdx(next);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      const next = Math.max(0, base - 1);
      setHoverIdx(next);
    } else if (e.key === "Enter" && hoverIdx !== null && onSelectIndex) {
      onSelectIndex(hoverIdx);
    } else if (e.key === "Escape") {
      setHoverIdx(null);
    }
  };

  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  const xTickCount = Math.min(6, Math.max(2, maxLen));
  const xTicks = Array.from({ length: xTickCount }, (_, k) =>
    Math.round((k / Math.max(1, xTickCount - 1)) * (maxLen - 1)),
  );

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      source={source}
      legend={
        <Legend
          items={[
            ...series.map((s) => ({ label: s.label, color: s.color, shape: "line" as const })),
            ...(band?.label ? [{ label: band.label, color: band.color, shape: "square" as const }] : []),
          ]}
        />
      }
      csv={{
        headers: [xLabel ?? "step", ...series.map((s) => `${s.label}${s.unit ? ` (${s.unit})` : ""}`)],
        rows: csvRows,
      }}
    >
      {(svgRef) => (
        <div className="relative">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            className="w-full overflow-visible"
            tabIndex={0}
            role="img"
            aria-label={`${title}. ${series.map((s) => `${s.label} max ${formatY(Math.max(...s.values, 0))}${s.unit ?? yUnit}`).join(", ")}.`}
            onKeyDown={handleKey}
            onBlur={() => setHoverIdx(null)}
          >
            {/* Horizontal grid & Y axis ticks */}
            {yTicks.map((t) => {
              const val = t * yMax;
              const y = scY(val);
              return (
                <g key={t}>
                  <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="#263248" strokeDasharray={t === 0 ? undefined : "3 3"} />
                  <text x={padL - 6} y={y + 3.5} textAnchor="end" fontSize={10} fill="#94a3b8" className="tnum">
                    {formatY(val)}
                  </text>
                </g>
              );
            })}
            {yLabel && (
              <text
                x={12}
                y={padT + plotH / 2}
                transform={`rotate(-90 12 ${padT + plotH / 2})`}
                textAnchor="middle"
                fontSize={10}
                fill="#94a3b8"
              >
                {yLabel}
              </text>
            )}

            {/* X axis ticks */}
            {xTicks.map((i, idx) => (
              <text
                key={`${i}-${idx}`}
                x={scX(i)}
                y={H - (xLabel ? 15 : 6)}
                textAnchor="middle"
                fontSize={10}
                fill="#94a3b8"
                className="tnum"
              >
                {formatX(xs[i] ?? i)}
              </text>
            ))}
            {xLabel && (
              <text x={padL + plotW / 2} y={H - 2} textAnchor="middle" fontSize={10} fill="#94a3b8">
                {xLabel}
              </text>
            )}

            {/* Optional uncertainty band */}
            {band && bandPath && <path d={bandPath} fill={band.color} fillOpacity={0.18} stroke="none" />}

            {/* Series paths */}
            {series.map((s) => {
              if (!s.values.length) return null;
              const linePts = s.values
                .map((v, i) => `${scX(i).toFixed(1)},${scY(v).toFixed(1)}`)
                .join(" ");
              const areaPts = `${scX(0).toFixed(1)},${scY(0).toFixed(1)} ${linePts} ${scX(s.values.length - 1).toFixed(1)},${scY(0).toFixed(1)}`;
              return (
                <g key={s.id}>
                  {filled && <polygon points={areaPts} fill={s.color} fillOpacity={0.14} />}
                  <polyline
                    fill="none"
                    stroke={s.color}
                    strokeWidth={2}
                    strokeDasharray={s.dash}
                    strokeLinejoin="round"
                    points={linePts}
                  />
                </g>
              );
            })}

            {/* Scrubber-synced cursor */}
            {cursorIndex !== undefined && cursorIndex >= 0 && cursorIndex < maxLen && (
              <line
                x1={scX(cursorIndex)}
                x2={scX(cursorIndex)}
                y1={padT}
                y2={padT + plotH}
                stroke="#f8fafc"
                strokeOpacity={0.65}
                strokeWidth={1.3}
                strokeDasharray="3 2"
              />
            )}

            {/* Active hover / keyboard index marker */}
            {activeIdx !== null && (
              <g>
                <line
                  x1={scX(activeIdx)}
                  x2={scX(activeIdx)}
                  y1={padT}
                  y2={padT + plotH}
                  stroke="#fbbf24"
                  strokeOpacity={0.6}
                  strokeWidth={1}
                />
                {series.map((s) => {
                  const v = s.values[activeIdx];
                  if (v === undefined) return null;
                  return (
                    <circle
                      key={s.id}
                      cx={scX(activeIdx)}
                      cy={scY(v)}
                      r={3.5}
                      fill={s.color}
                      stroke="#0f172a"
                      strokeWidth={1.5}
                    />
                  );
                })}
              </g>
            )}

            {/* Interactive overlay hit box */}
            <rect
              x={padL}
              y={padT}
              width={plotW}
              height={plotH}
              fill="transparent"
              className="cursor-crosshair"
              onMouseMove={handleMove}
              onMouseLeave={() => setHoverIdx(null)}
              onClick={() => {
                if (activeIdx !== null && onSelectIndex) onSelectIndex(activeIdx);
              }}
            />
          </svg>

          {activeIdx !== null && (
            <div
              className="pointer-events-none absolute top-2 left-14 z-10 rounded-[7px] border border-slate-600 bg-slate-950/95 px-2.5 py-1 text-[11px] text-slate-100 shadow-lg"
            >
              <div className="tnum font-semibold text-slate-200">{formatX(xs[activeIdx] ?? activeIdx)}</div>
              {series.map((s) => (
                <div key={s.id} className="tnum flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} aria-hidden="true" />
                  <span className="text-slate-300">{s.label}:</span>
                  <b>
                    {s.values[activeIdx] !== undefined ? formatY(s.values[activeIdx]) : "–"}
                    {s.unit ?? yUnit}
                  </b>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </ChartFrame>
  );
}
