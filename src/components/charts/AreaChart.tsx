"use client";
import LineChart, { type BandOverlay, type LineSeries } from "./LineChart";

export default function AreaChart(props: {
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
  onSelectIndex?: (idx: number) => void;
  formatX?: (x: number) => string;
  formatY?: (y: number) => string;
}) {
  return <LineChart {...props} filled />;
}
