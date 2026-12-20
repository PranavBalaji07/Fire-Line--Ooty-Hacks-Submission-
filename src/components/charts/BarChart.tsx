"use client";
import React, { useMemo, useState } from "react";
import ChartFrame from "./ChartFrame";

export interface BarDatum {
  id: string;
  label: string;
  value: number;
  ci?: [number, number];
  color: string;
  note?: string;
}

interface Props {
  title: string;
  subtitle?: string;
  source?: "real" | "synthetic" | string;
  data: BarDatum[];
  unit?: string;
  orientation?: "horizontal" | "vertical";
  labelWidth?: number;
  maxValue?: number;
  highlightId?: string;
  formatVal?: (v: number) => string;
}

export default function BarChart({
  title,
  subtitle,
  source = "synthetic",
  data,
  unit = "",
  orientation = "horizontal",
  labelWidth = 152,
  maxValue,
  highlightId,
  formatVal = (v) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, "")),
}: Props) {
  const [focusIdx, setFocusIdx] = useState<number | null>(null);

  const computedMax = useMemo(() => {
    if (maxValue !== undefined && maxValue > 0) return maxValue;
    let m = 1;
    for (const d of data) {
      if (d.value > m) m = d.value;
      if (d.ci && d.ci[1] > m) m = d.ci[1];
    }
    return m * 1.1;
  }, [data, maxValue]);

  const csvRows = useMemo(
    () =>
      data.map((d) => [
        d.label,
        Number(d.value.toFixed(3)),
        d.ci ? Number(d.ci[0].toFixed(3)) : "",
        d.ci ? Number(d.ci[1].toFixed(3)) : "",
        d.note ?? "",
      ]),
    [data],
  );

  const onKey = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (!data.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      e.preventDefault();
      setFocusIdx((i) => Math.min(data.length - 1, (i ?? -1) + 1));
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      e.preventDefault();
      setFocusIdx((i) => Math.max(0, (i ?? data.length) - 1));
    } else if (e.key === "Escape") {
      setFocusIdx(null);
    }
  };

  if (orientation === "vertical") {
    const W = 500;
    const H = 210;
    const padL = 44;
    const padR = 16;
    const padT = 18;
    const padB = 46;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const slotW = data.length ? plotW / data.length : plotW;
    const barW = Math.min(44, Math.max(10, slotW * 0.62));
    const scY = (v: number) => padT + plotH - (Math.max(0, v) / computedMax) * plotH;

    return (
      <ChartFrame
        title={title}
        subtitle={subtitle}
        source={source}
        csv={{ headers: ["label", `value${unit ? ` (${unit})` : ""}`, "ci_low", "ci_high", "note"], rows: csvRows }}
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
              {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                const y = scY(t * computedMax);
                return (
                  <g key={t}>
                    <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="#263248" strokeDasharray={t === 0 ? undefined : "3 3"} />
                    <text x={padL - 5} y={y + 3.5} textAnchor="end" fontSize={10} fill="#94a3b8" className="tnum">
                      {formatVal(t * computedMax)}
                    </text>
                  </g>
                );
              })}
              {data.map((d, i) => {
                const cx = padL + slotW * i + slotW / 2;
                const yTop = scY(d.value);
                const bh = Math.max(1, padT + plotH - yTop);
                const active = focusIdx === i;
                return (
                  <g
                    key={d.id}
                    onMouseEnter={() => setFocusIdx(i)}
                    onMouseLeave={() => setFocusIdx(null)}
                  >
                    <rect
                      x={cx - barW / 2}
                      y={yTop}
                      width={barW}
                      height={bh}
                      rx={3}
                      fill={d.color}
                      stroke={active ? "#ffffff" : highlightId === d.id ? "#fde68a" : "none"}
                      strokeWidth={active ? 1.8 : 1.2}
                    />
                    {d.ci && (
                      <g stroke="#f8fafc" strokeWidth={1.3}>
                        <line x1={cx} x2={cx} y1={scY(d.ci[0])} y2={scY(d.ci[1])} />
                        <line x1={cx - 4} x2={cx + 4} y1={scY(d.ci[0])} y2={scY(d.ci[0])} />
                        <line x1={cx - 4} x2={cx + 4} y1={scY(d.ci[1])} y2={scY(d.ci[1])} />
                      </g>
                    )}
                    <text x={cx} y={Math.max(11, yTop - 4)} textAnchor="middle" fontSize={9.5} fill="#e2e8f0" className="tnum">
                      {formatVal(d.value)}
                    </text>
                    <text x={cx} y={H - 22} textAnchor="middle" fontSize={9.5} fill="#cbd5e1">
                      {d.label.length > 14 ? `${d.label.slice(0, 13)}…` : d.label}
                    </text>
                  </g>
                );
              })}
            </svg>
            {focusIdx !== null && data[focusIdx] && (
              <div className="pointer-events-none mt-1 text-[12px] text-slate-200">
                <b>{data[focusIdx].label}</b>: <span className="tnum">{formatVal(data[focusIdx].value)}{unit}</span>
                {data[focusIdx].ci && (
                  <span className="tnum text-slate-400">
                    {" "}
                    [95% CI {formatVal(data[focusIdx].ci![0])}–{formatVal(data[focusIdx].ci![1])}]
                  </span>
                )}
                {data[focusIdx].note && <span className="ml-1 text-slate-400">· {data[focusIdx].note}</span>}
              </div>
            )}
          </div>
        )}
      </ChartFrame>
    );
  }

  // Horizontal bars
  const rowH = 24;
  const W = 500;
  const padT = 12;
  const padB = 26;
  const padR = 64;
  const H = Math.max(84, padT + padB + data.length * rowH);
  const plotW = W - labelWidth - padR;
  const scX = (v: number) => labelWidth + (Math.max(0, v) / computedMax) * plotW;

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      source={source}
      csv={{ headers: ["label", `value${unit ? ` (${unit})` : ""}`, "ci_low", "ci_high", "note"], rows: csvRows }}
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
            {[0, 0.25, 0.5, 0.75, 1].map((t) => {
              const x = scX(t * computedMax);
              return (
                <g key={t}>
                  <line x1={x} x2={x} y1={padT - 4} y2={H - padB + 2} stroke="#263248" strokeDasharray={t === 0 ? undefined : "3 3"} />
                  <text x={x} y={H - 8} textAnchor="middle" fontSize={10} fill="#94a3b8" className="tnum">
                    {formatVal(t * computedMax)}
                  </text>
                </g>
              );
            })}
            {data.map((d, i) => {
              const y = padT + i * rowH;
              const active = focusIdx === i;
              const bw = Math.max(1.5, scX(d.value) - labelWidth);
              const labelX = Math.min(W - 4, scX(d.ci ? d.ci[1] : d.value) + 6);
              return (
                <g
                  key={d.id}
                  onMouseEnter={() => setFocusIdx(i)}
                  onMouseLeave={() => setFocusIdx(null)}
                >
                  {active && (
                    <rect x={0} y={y - 2} width={W} height={rowH - 2} rx={3} fill="rgba(148,163,184,0.12)" />
                  )}
                  <text x={labelWidth - 8} y={y + 12} textAnchor="end" fontSize={10.5} fill={highlightId === d.id ? "#fed7aa" : "#cbd5e1"} fontWeight={highlightId === d.id ? 700 : 400}>
                    {d.label.length > 24 ? `${d.label.slice(0, 23)}…` : d.label}
                  </text>
                  <rect
                    x={labelWidth}
                    y={y + 2}
                    width={bw}
                    height={14}
                    rx={3}
                    fill={d.color}
                    stroke={active ? "#ffffff" : "none"}
                    strokeWidth={1.3}
                  />
                  {d.ci && (
                    <g stroke="#f8fafc" strokeWidth={1.3}>
                      <line x1={scX(d.ci[0])} x2={scX(d.ci[1])} y1={y + 9} y2={y + 9} />
                      <line x1={scX(d.ci[0])} x2={scX(d.ci[0])} y1={y + 5} y2={y + 13} />
                      <line x1={scX(d.ci[1])} x2={scX(d.ci[1])} y1={y + 5} y2={y + 13} />
                    </g>
                  )}
                  <text x={labelX} y={y + 12} fontSize={10} fill="#e2e8f0" className="tnum">
                    {formatVal(d.value)}{unit}
                  </text>
                </g>
              );
            })}
          </svg>
          {focusIdx !== null && data[focusIdx] && (
            <div className="pointer-events-none mt-1 text-[12px] text-slate-200">
              <b>{data[focusIdx].label}</b>: <span className="tnum">{formatVal(data[focusIdx].value)}{unit}</span>
              {data[focusIdx].ci && (
                <span className="tnum text-slate-400">
                  {" "}
                  [95% CI {formatVal(data[focusIdx].ci![0])}–{formatVal(data[focusIdx].ci![1])}]
                </span>
              )}
              {data[focusIdx].note && <span className="ml-1 text-slate-400">· {data[focusIdx].note}</span>}
            </div>
          )}
        </div>
      )}
    </ChartFrame>
  );
}
