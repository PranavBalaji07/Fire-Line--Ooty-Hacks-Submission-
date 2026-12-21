"use client";
import React, { useMemo, useState } from "react";
import ChartFrame from "./ChartFrame";
import { Legend, UNIT_STATUS_META } from "../ui";

export interface GanttUnit {
  id: number;
  type: string;
  /** statusCode per step (0 idle, 1 moving, 2 suppressing, 3 cooldown). */
  states: number[];
}

interface Props {
  title: string;
  subtitle?: string;
  source?: "real" | "synthetic" | string;
  units: GanttUnit[];
  cursorStep?: number;
  controls?: React.ReactNode;
  onSelectUnit?: (unitId: number) => void;
  onSeekStep?: (step: number) => void;
}

export default function Gantt({
  title,
  subtitle,
  source = "synthetic",
  units,
  cursorStep,
  controls,
  onSelectUnit,
  onSeekStep,
}: Props) {
  const [hover, setHover] = useState<{ unitIdx: number; step: number } | null>(null);
  const nSteps = Math.max(...units.map((u) => u.states.length), 1);

  const spansByUnit = useMemo(() => {
    return units.map((u) => {
      const spans: Array<{ s: number; e: number; code: number }> = [];
      let start = 0;
      let cur = u.states[0] ?? 0;
      for (let t = 1; t < u.states.length; t++) {
        if (u.states[t] !== cur) {
          spans.push({ s: start, e: t, code: cur });
          start = t;
          cur = u.states[t];
        }
      }
      if (u.states.length) spans.push({ s: start, e: u.states.length, code: cur });
      return spans;
    });
  }, [units]);

  const csvRows = useMemo(() => {
    const out: Array<Array<string | number>> = [];
    units.forEach((u, ui) => {
      for (const sp of spansByUnit[ui]) {
        out.push([
          u.id,
          u.type,
          sp.s,
          sp.e - 1,
          UNIT_STATUS_META[sp.code]?.label ?? String(sp.code),
        ]);
      }
    });
    return out;
  }, [units, spansByUnit]);

  const W = 620;
  const labelW = 92;
  const padR = 14;
  const padT = 10;
  const padB = 26;
  const rowH = 22;
  const plotW = W - labelW - padR;
  const H = Math.max(82, padT + padB + units.length * rowH);
  const scX = (t: number) => labelW + (t / Math.max(1, nSteps)) * plotW;

  const ticks = Array.from({ length: 6 }, (_, k) => Math.round((k / 5) * (nSteps - 1)));

  return (
    <ChartFrame
      title={title}
      subtitle={subtitle}
      source={source}
      controls={controls}
      legend={
        <Legend
          items={UNIT_STATUS_META.map((m) => ({
            label: `${m.short} - ${m.label}`,
            color: m.color,
            shape: m.code === 3 ? "hatch" : "square",
          }))}
        />
      }
      csv={{ headers: ["unit_id", "type", "start_step", "end_step", "status"], rows: csvRows }}
    >
      {(svgRef) => (
        <div className="relative">
          <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={title}>
            <defs>
              <pattern id="fl-cd-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="5" height="5" fill="#7c3aed" fillOpacity={0.5} />
                <line x1="0" y1="0" x2="0" y2="5" stroke="#ddd6fe" strokeWidth="1.5" strokeOpacity={0.65} />
              </pattern>
            </defs>

            {units.map((u, ui) => {
              const y = padT + ui * rowH;
              return (
                <g key={u.id}>
                  <text
                    x={labelW - 8}
                    y={y + 13}
                    textAnchor="end"
                    fontSize={10}
                    fill="#cbd5e1"
                    className={onSelectUnit ? "cursor-pointer hover:fill-white" : undefined}
                    onClick={() => onSelectUnit?.(u.id)}
                  >
                    U{u.id} · {u.type}
                  </text>
                  <rect x={labelW} y={y + 2} width={plotW} height={15} rx={3} fill="#0f172a" stroke="#1e293b" />
                  {spansByUnit[ui].map((sp, k) => {
                    const x0 = scX(sp.s);
                    const w = Math.max(1.2, scX(sp.e) - x0);
                    const fill =
                      sp.code === 3
                        ? "url(#fl-cd-hatch)"
                        : sp.code === 0
                          ? "#334155"
                          : UNIT_STATUS_META[sp.code]?.color ?? "#64748b";
                    return (
                      <rect
                        key={k}
                        x={x0}
                        y={y + 2.5}
                        width={w}
                        height={14}
                        rx={1.5}
                        fill={fill}
                        className="cursor-pointer"
                        onMouseMove={(e) => {
                          const rect = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
                          if (!rect) return;
                          const px = ((e.clientX - rect.left) / rect.width) * W;
                          const stp = Math.max(0, Math.min(nSteps - 1, Math.floor(((px - labelW) / plotW) * nSteps)));
                          setHover({ unitIdx: ui, step: stp });
                        }}
                        onMouseLeave={() => setHover(null)}
                        onClick={() => {
                          onSelectUnit?.(u.id);
                          onSeekStep?.(sp.s);
                        }}
                      />
                    );
                  })}
                </g>
              );
            })}

            {ticks.map((t, i) => (
              <text key={i} x={scX(t)} y={H - 8} textAnchor="middle" fontSize={10} fill="#94a3b8" className="tnum">
                t={t}
              </text>
            ))}

            {cursorStep !== undefined && cursorStep >= 0 && cursorStep < nSteps && (
              <line
                x1={scX(cursorStep)}
                x2={scX(cursorStep)}
                y1={padT - 2}
                y2={H - padB + 4}
                stroke="#ffffff"
                strokeWidth={1.6}
                strokeDasharray="3 2"
              />
            )}
          </svg>
          {hover && units[hover.unitIdx] && (
            <div className="mt-1 text-[12px] text-slate-200">
              <b>Unit {units[hover.unitIdx].id} ({units[hover.unitIdx].type})</b> at step{" "}
              <b className="tnum">{hover.step}</b>:{" "}
              {UNIT_STATUS_META[units[hover.unitIdx].states[hover.step] ?? 0]?.label}
            </div>
          )}
        </div>
      )}
    </ChartFrame>
  );
}
