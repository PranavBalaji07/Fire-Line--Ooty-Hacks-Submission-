"use client";
import { useMemo, useState } from "react";
import { AreaChart, Gantt, LineChart, Sparkline, type GanttUnit } from "./charts";
import type { PlaybackDerived } from "./map/mapHelpers";
import type { Playback } from "./types";
import { Badge, Card, hhmm, IconTriangle, SegmentedControl, STRATEGY_COLORS, STRATEGY_LABELS } from "./ui";

type SortKey = "label" | "burnedHa" | "peakFire" | "containmentStep" | "travelKm" | "actions" | "cellsTreated" | "valueLost";

interface Props {
  pbA: Playback | null;
  pbB: Playback | null;
  derivedA: PlaybackDerived | null;
  derivedB: PlaybackDerived | null;
  stratA: string;
  stratB: string;
  frame: number;
  source: "real" | "benchmark" | "synthetic" | string;
  onSeek: (step: number) => void;
  onSelectUnit: (unitId: number) => void;
}

export default function TelemetryPanel({
  pbA,
  pbB,
  derivedA,
  derivedB,
  stratA,
  stratB,
  frame,
  source,
  onSeek,
  onSelectUnit,
}: Props) {
  const [ganttSide, setGanttSide] = useState<"A" | "B">("B");
  const [sortKey, setSortKey] = useState<SortKey>("burnedHa");
  const [sortAsc, setSortAsc] = useState(true);

  const labelA = `A · ${STRATEGY_LABELS[stratA] ?? stratA}`;
  const labelB = `B · ${STRATEGY_LABELS[stratB] ?? stratB}`;

  const activeGanttPb = ganttSide === "B" ? pbB ?? pbA : pbA ?? pbB;
  const ganttUnits = useMemo<GanttUnit[]>(() => {
    if (!activeGanttPb) return [];
    const { units, track } = activeGanttPb.res.recording;
    return units.map((u, i) => ({
      id: u.id,
      type: u.type,
      states: track.map((tr) => tr[i * 5 + 2] ?? 0),
    }));
  }, [activeGanttPb]);

  // Forecast CV (ensemble uncertainty) series aligned to playback steps
  const uncertaintySeries = useMemo(() => {
    const ref = pbB ?? pbA;
    if (!ref || !ref.forecasts.length) return null;
    const n = ref.frames.length;
    const vals: number[] = [];
    let cur = 0;
    let fi = 0;
    for (let t = 0; t < n; t++) {
      while (fi < ref.forecasts.length && ref.forecasts[fi].t <= t) {
        cur = ref.forecasts[fi].uncertainty * 100;
        fi++;
      }
      vals.push(cur);
    }
    return vals;
  }, [pbA, pbB]);

  const rows = useMemo(() => {
    const list: Array<{
      id: "A" | "B";
      label: string;
      color: string;
      burnedHa: number;
      burnedNow: number;
      peakFire: number;
      containmentStep: number;
      contained: boolean;
      travelKm: number;
      actions: number;
      cellsTreated: number;
      valueLost: number;
      burnedSeries: number[];
      frontSeries: number[];
    }> = [];
    if (pbA) {
      const m = pbA.res.metrics;
      list.push({
        id: "A",
        label: labelA,
        color: STRATEGY_COLORS.A,
        burnedHa: m.burnedHa,
        burnedNow: pbA.burned[Math.min(frame, pbA.burned.length - 1)],
        peakFire: m.peakFire,
        containmentStep: m.containmentStep,
        contained: m.contained,
        travelKm: m.travelKm,
        actions: m.actions,
        cellsTreated: m.cellsTreated,
        valueLost: m.valueLost,
        burnedSeries: pbA.burned,
        frontSeries: pbA.burning,
      });
    }
    if (pbB) {
      const m = pbB.res.metrics;
      list.push({
        id: "B",
        label: labelB,
        color: STRATEGY_COLORS.B,
        burnedHa: m.burnedHa,
        burnedNow: pbB.burned[Math.min(frame, pbB.burned.length - 1)],
        peakFire: m.peakFire,
        containmentStep: m.containmentStep,
        contained: m.contained,
        travelKm: m.travelKm,
        actions: m.actions,
        cellsTreated: m.cellsTreated,
        valueLost: m.valueLost,
        burnedSeries: pbB.burned,
        frontSeries: pbB.burning,
      });
    }
    return [...list].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      const cmp = typeof av === "string" ? av.localeCompare(String(bv)) : Number(av) - Number(bv);
      return sortAsc ? cmp : -cmp;
    });
  }, [pbA, pbB, labelA, labelB, frame, sortKey, sortAsc]);

  if (!pbA && !pbB) return null;

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortAsc((a) => !a);
    else {
      setSortKey(k);
      setSortAsc(k !== "actions" && k !== "cellsTreated");
    }
  };
  const sortArrow = (k: SortKey) => (sortKey === k ? (sortAsc ? " ↑" : " ↓") : "");

  return (
    <section aria-label="Live telemetry" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <h3 className="text-[16px] font-semibold text-slate-100">Live telemetry</h3>
        <span className="text-[12px] text-slate-400">
          All charts sync with timeline step {frame} ({hhmm(frame)}) · click chart points to jump
        </span>
      </div>

      {/* Burned area & Active front */}
      <div className="grid gap-4 xl:grid-cols-2">
        <AreaChart
          title="Burned area vs time"
          subtitle="Cumulative hectares burned (lower is better)"
          source={source}
          xLabel="Simulation step (10 min/step)"
          yLabel="Hectares"
          yUnit=" ha"
          cursorIndex={frame}
          formatX={(t) => `t=${t}`}
          formatY={(v) => v.toFixed(0)}
          onSelectIndex={onSeek}
          series={[
            ...(pbA ? [{ id: "a", label: labelA, color: STRATEGY_COLORS.A, values: pbA.burned, unit: " ha" }] : []),
            ...(pbB ? [{ id: "b", label: labelB, color: STRATEGY_COLORS.B, values: pbB.burned, unit: " ha" }] : []),
          ]}
        />

        <LineChart
          title="Active fire front vs time"
          subtitle="Currently burning cells per step (reaches 0 at containment)"
          source={source}
          xLabel="Simulation step (10 min/step)"
          yLabel="Burning cells"
          cursorIndex={frame}
          formatX={(t) => `t=${t}`}
          formatY={(v) => v.toFixed(0)}
          onSelectIndex={onSeek}
          series={[
            ...(pbA ? [{ id: "a", label: labelA, color: STRATEGY_COLORS.A, values: pbA.burning, unit: " cells" }] : []),
            ...(pbB ? [{ id: "b", label: labelB, color: STRATEGY_COLORS.B, values: pbB.burning, unit: " cells" }] : []),
          ]}
        />
      </div>

      {/* Travel km, suppression actions, and optional forecast uncertainty */}
      <div className="grid gap-4 xl:grid-cols-2">
        <LineChart
          title="Cumulative travel & suppression actions"
          subtitle="Fleet distance travelled (km, solid) vs suppression actions (dashed)"
          source={source}
          xLabel="Simulation step (10 min/step)"
          yLabel="Cumulative count / km"
          cursorIndex={frame}
          formatX={(t) => `t=${t}`}
          formatY={(v) => v.toFixed(0)}
          onSelectIndex={onSeek}
          series={[
            ...(derivedA ? [{ id: "dist-a", label: "A travel (km)", color: STRATEGY_COLORS.A, values: derivedA.totalTravelKm, unit: " km" }] : []),
            ...(derivedB ? [{ id: "dist-b", label: "B travel (km)", color: STRATEGY_COLORS.B, values: derivedB.totalTravelKm, unit: " km" }] : []),
            ...(derivedA ? [{ id: "act-a", label: "A actions", color: "#7dd3fc", dash: "4 3", values: derivedA.totalActions, unit: "" }] : []),
            ...(derivedB ? [{ id: "act-b", label: "B actions", color: "#fdba74", dash: "4 3", values: derivedB.totalActions, unit: "" }] : []),
          ]}
        />

        {uncertaintySeries ? (
          <LineChart
            title="Ensemble forecast uncertainty (CV %)"
            subtitle={`Coefficient of variation of predicted new burns (${pbB ? labelB : labelA})`}
            source={source}
            xLabel="Simulation step (10 min/step)"
            yLabel="CV %"
            yUnit="%"
            cursorIndex={frame}
            formatX={(t) => `t=${t}`}
            formatY={(v) => v.toFixed(0)}
            onSelectIndex={onSeek}
            series={[
              {
                id: "cv",
                label: "Forecast CV (%)",
                color: STRATEGY_COLORS.purple,
                values: uncertaintySeries,
                unit: "%",
              },
            ]}
          />
        ) : (
          <Card className="flex items-center justify-center p-6 text-center text-[13px] text-slate-400">
            No ensemble forecast uncertainty recorded for the selected strategies (heuristic/greedy strategies do not run Monte-Carlo forecasts).
          </Card>
        )}
      </div>

      {/* Unit timeline Gantt */}
      {ganttUnits.length > 0 && (
        <Gantt
          title={`Unit timeline (${ganttSide === "B" && pbB ? labelB : labelA})`}
          subtitle="Click a unit label or bar to inspect the unit and seek the timeline"
          source={source}
          units={ganttUnits}
          cursorStep={frame}
          onSelectUnit={onSelectUnit}
          onSeekStep={onSeek}
          controls={
            pbA && pbB ? (
              <SegmentedControl
                ariaLabel="Unit timeline strategy"
                size="xs"
                value={ganttSide}
                onChange={setGanttSide}
                options={[
                  { value: "A", label: "A", color: STRATEGY_COLORS.A },
                  { value: "B", label: "B", color: STRATEGY_COLORS.B },
                ]}
              />
            ) : undefined
          }
        />
      )}

      {/* Sortable strategy summary table with inline sparklines */}
      <Card className="space-y-2 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-[14px] font-semibold text-slate-100">Strategy run summary</h4>
          <Badge tone={source === "real" ? "real" : source === "benchmark" ? "benchmark" : "synthetic"}>
            {source === "real"
              ? "REAL DATA"
              : source === "benchmark"
                ? <span className="inline-flex items-center gap-1"><IconTriangle size={9} /> ORGANISER BENCHMARK (synthetic)</span>
                : <span className="inline-flex items-center gap-1"><IconTriangle size={9} /> SYNTHETIC DATA</span>}
          </Badge>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead className="border-b border-slate-700 text-slate-400">
              <tr>
                <th className="py-1.5 pr-3">
                  <button type="button" onClick={() => toggleSort("label")} className="font-semibold hover:text-white">
                    Strategy{sortArrow("label")}
                  </button>
                </th>
                <th className="px-2 py-1.5">Burned trend</th>
                <th className="px-2 py-1.5">Front trend</th>
                <th className="px-2 py-1.5 text-right">
                  <button type="button" onClick={() => toggleSort("burnedHa")} className="font-semibold hover:text-white">
                    Final ha{sortArrow("burnedHa")}
                  </button>
                </th>
                <th className="px-2 py-1.5 text-right">
                  <button type="button" onClick={() => toggleSort("peakFire")} className="font-semibold hover:text-white">
                    Peak front{sortArrow("peakFire")}
                  </button>
                </th>
                <th className="px-2 py-1.5 text-right">
                  <button type="button" onClick={() => toggleSort("containmentStep")} className="font-semibold hover:text-white">
                    Contain.{sortArrow("containmentStep")}
                  </button>
                </th>
                <th className="px-2 py-1.5 text-right">
                  <button type="button" onClick={() => toggleSort("travelKm")} className="font-semibold hover:text-white">
                    Travel km{sortArrow("travelKm")}
                  </button>
                </th>
                <th className="px-2 py-1.5 text-right">
                  <button type="button" onClick={() => toggleSort("cellsTreated")} className="font-semibold hover:text-white">
                    Treated{sortArrow("cellsTreated")}
                  </button>
                </th>
                <th className="py-1.5 pl-2 text-right">
                  <button type="button" onClick={() => toggleSort("valueLost")} className="font-semibold hover:text-white">
                    Value lost{sortArrow("valueLost")}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="tnum border-b border-slate-800/80 last:border-b-0">
                  <td className="py-2 pr-3 font-medium text-slate-100">
                    <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: r.color }} aria-hidden="true" />
                    {r.label}
                  </td>
                  <td className="px-2 py-2">
                    <Sparkline values={r.burnedSeries} color={r.color} fill label={`${r.label} burned area trend`} />
                  </td>
                  <td className="px-2 py-2">
                    <Sparkline values={r.frontSeries} color={r.color} label={`${r.label} active front trend`} />
                  </td>
                  <td className="px-2 py-2 text-right font-bold" style={{ color: r.color }}>
                    {r.burnedHa.toFixed(0)} <span className="font-normal text-slate-400">({r.burnedNow} now)</span>
                  </td>
                  <td className="px-2 py-2 text-right text-slate-200">{r.peakFire}</td>
                  <td className="px-2 py-2 text-right text-slate-200">
                    {r.contained ? `${hhmm(r.containmentStep)} (t=${r.containmentStep})` : "no"}
                  </td>
                  <td className="px-2 py-2 text-right text-slate-200">{r.travelKm.toFixed(1)}</td>
                  <td className="px-2 py-2 text-right text-slate-200">
                    {r.cellsTreated} <span className="text-slate-400">({r.actions})</span>
                  </td>
                  <td className="py-2 pl-2 text-right text-slate-200">{r.valueLost.toFixed(0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </section>
  );
}
