"use client";
import React, { useRef } from "react";
import { exportCsv, exportSvgPng } from "./exportUtils";
import { IconDot, IconTriangle, SyntheticMark } from "../ui";

export interface CsvExportSpec {
  headers: string[];
  rows: Array<Array<string | number | null | undefined>>;
}

interface Props {
  title: string;
  subtitle?: string;
  source?: "real" | "benchmark" | "synthetic" | string;
  legend?: React.ReactNode;
  controls?: React.ReactNode;
  csv?: CsvExportSpec;
  children: (svgRef: React.RefObject<SVGSVGElement | null>) => React.ReactNode;
  className?: string;
}

export default function ChartFrame({
  title,
  subtitle,
  source = "synthetic",
  legend,
  controls,
  csv,
  children,
  className = "",
}: Props) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const isReal = source === "real";
  const isBenchmark = source === "benchmark";

  return (
    <div className={`fl-card relative flex flex-col gap-2.5 p-3.5 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-[14px] font-semibold text-slate-100">{title}</h4>
          {subtitle && <p className="text-[12px] text-slate-400">{subtitle}</p>}
        </div>
        <div className="no-print flex flex-wrap items-center gap-1.5">
          {!isReal && (
            <span
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wider uppercase ${
                isBenchmark
                  ? "border border-[#4ea1d9]/45 bg-[#0d1d2b]/85 text-[#bfe4fc]"
                  : "border border-[#e5a93c]/40 bg-[#271c08]/85 text-[#fce1ad]"
              }`}
            >
              <IconTriangle size={8} /> {isBenchmark ? "BENCHMARK (synth)" : "SYNTHETIC"}
            </span>
          )}
          {controls}
          <button
            type="button"
            onClick={() => exportSvgPng(svgRef.current, title, source, subtitle)}
            aria-label={`Export ${title} chart as PNG`}
            className="rounded-[6px] border border-slate-700 bg-slate-800/90 px-2 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700 hover:text-white"
          >
            PNG
          </button>
          {csv && (
            <button
              type="button"
              onClick={() => exportCsv(title, csv.headers, csv.rows, source)}
              aria-label={`Export ${title} data as CSV`}
              className="rounded-[6px] border border-slate-700 bg-slate-800/90 px-2 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700 hover:text-white"
            >
              CSV
            </button>
          )}
        </div>
      </div>

      {legend && <div>{legend}</div>}

      <div className="relative min-w-0" data-cursor="chart">
        {children(svgRef)}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-1.5 text-[11px] text-[var(--ea-text-muted)]">
        {isReal ? (
          <span className="inline-flex items-center gap-1 text-[#38b8a6]">
            <IconDot size={8} /> REAL DATA
          </span>
        ) : (
          <SyntheticMark source={source} />
        )}
        <span>Interactive · Arrow keys / hover inspect</span>
      </div>
    </div>
  );
}
