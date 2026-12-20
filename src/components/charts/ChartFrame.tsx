"use client";
import React, { useRef } from "react";
import { exportCsv, exportSvgPng } from "./exportUtils";
import { SyntheticMark } from "../ui";

export interface CsvExportSpec {
  headers: string[];
  rows: Array<Array<string | number | null | undefined>>;
}

interface Props {
  title: string;
  subtitle?: string;
  source?: "real" | "synthetic" | string;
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

  return (
    <div className={`fl-card relative flex flex-col gap-2.5 p-3.5 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-[14px] font-semibold text-slate-100">{title}</h4>
          {subtitle && <p className="text-[12px] text-slate-400">{subtitle}</p>}
        </div>
        <div className="no-print flex flex-wrap items-center gap-1.5">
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

      <div className="relative min-w-0">
        {children(svgRef)}
        {!isReal && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-1.5 right-2 rounded bg-amber-950/75 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-amber-300/80 uppercase"
          >
            SYNTHETIC
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-1.5 text-[11px] text-slate-400">
        {isReal ? (
          <span className="text-teal-300/90">● REAL DATA</span>
        ) : (
          <SyntheticMark source={source} />
        )}
        <span>Interactive · Arrow keys / hover inspect</span>
      </div>
    </div>
  );
}
