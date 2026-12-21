"use client";
import type { LayerConfig } from "./mapHelpers";
import { crossHighlightBus, type LegendHighlightKind } from "../fx/hoverBus";
import { Legend, Slider, Toggle, UNIT_STATUS_META, type LegendItem } from "../ui";

interface Props {
  layers: LayerConfig;
  riskSource?: "model" | "heuristic";
  riskRange?: [number, number];
  onChange: (next: LayerConfig) => void;
}

const LAYER_META: ReadonlyArray<{
  key: keyof Omit<LayerConfig, "opacity">;
  label: string;
  opacityKey?: keyof LayerConfig["opacity"];
  swatch: string;
}> = [
  { key: "terrain", label: "Terrain hillshade", opacityKey: "terrain", swatch: "#7c8c78" },
  { key: "fuel", label: "Fuel classes", opacityKey: "fuel", swatch: "#4a7a56" },
  { key: "risk", label: "Risk layer", opacityKey: "risk", swatch: "#f59e0b" },
  { key: "forecast", label: "Forecast burn-prob", opacityKey: "forecast", swatch: "#c084fc" },
  { key: "arrival", label: "Arrival contours", opacityKey: "arrival", swatch: "#38bdf8" },
  { key: "fire", label: "Fire & suppression", opacityKey: "fire", swatch: "#f97316" },
  { key: "wind", label: "Wind flow field", swatch: "#f8fafc" },
  { key: "units", label: "Units & paths", swatch: "#fbbf24" },
  { key: "grid", label: "Coordinate grid", swatch: "#64748b" },
];

export default function LayerPanel({ layers, riskSource, riskRange, onChange }: Props) {
  const toggle = (key: keyof Omit<LayerConfig, "opacity">) => {
    onChange({ ...layers, [key]: !layers[key] });
  };
  const setOpacity = (key: keyof LayerConfig["opacity"], val: number) => {
    onChange({ ...layers, opacity: { ...layers.opacity, [key]: val } });
  };

  // Dynamic legend reflects active layers
  const legendItems: LegendItem[] = [];
  if (layers.fire) {
    legendItems.push(
      { label: "Burning", color: "#fb923c", shape: "square" },
      { label: "Burnt char", color: "#3b3533", shape: "square" },
      { label: "Suppressed", color: "#38bdf8", shape: "hatch" },
      { label: "Firebreak", color: "#ecf0e8", shape: "square" },
    );
  }
  if (layers.forecast) {
    legendItems.push({ label: "Burn prob 0–100%", color: "#c084fc", shape: "square" });
  }
  if (layers.arrival) {
    legendItems.push(
      { label: "30m", color: "#38bdf8", shape: "line" },
      { label: "1h", color: "#fbbf24", shape: "line" },
      { label: "2h", color: "#f472b6", shape: "line" },
    );
  }
  if (layers.units) {
    legendItems.push(
      { label: "Engine", color: "#e2e8f0", shape: "circle" },
      { label: "Crew", color: "#e2e8f0", shape: "diamond" },
    );
  }
  legendItems.push({ label: "Settlement", color: "#f472b6", shape: "circle" });

  return (
    <div className="space-y-3">
      <div className="space-y-2.5">
        {LAYER_META.map((m) => {
          const label =
            m.key === "risk"
              ? riskSource === "model"
                ? "ML ignition risk"
                : "Heuristic risk"
              : m.label;
          const active = layers[m.key];
          return (
            <div key={m.key} className="space-y-1">
              <Toggle
                label={label}
                checked={active}
                swatch={m.swatch}
                onChange={() => toggle(m.key)}
              />
              {active && m.opacityKey && (
                <div className="pl-4">
                  <Slider
                    label="Opacity"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={layers.opacity[m.opacityKey]}
                    format={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => setOpacity(m.opacityKey!, v)}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Normalised risk legend bar showing both display scale and true probability range */}
      {layers.risk && (
        <div className="fl-card-subtle space-y-1 p-2">
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
            <span>{riskSource === "model" ? "ML risk (normalised)" : "Heuristic risk (norm.)"}</span>
            <span className="tnum text-slate-400">0–100% range</span>
          </div>
          <div
            className="h-2 w-full rounded-full"
            style={{
              background: "linear-gradient(90deg, #e5be3c 0%, #ea8f45 50%, #f2508e 100%)",
            }}
            aria-hidden="true"
          />
          <div className="tnum flex justify-between text-[10px] text-slate-400">
            <span>p = {(riskRange?.[0] ?? 0).toFixed(4)}</span>
            <span>true range</span>
            <span>p = {(riskRange?.[1] ?? 1).toFixed(4)}</span>
          </div>
        </div>
      )}

      {/* Continuous burn-prob legend ramp when active */}
      {layers.forecast && (
        <div className="fl-card-subtle space-y-1 p-2">
          <div className="flex items-center justify-between text-[11px] text-slate-300">
            <span>Forecast burn probability</span>
            <span className="tnum text-slate-400">0% – 100%</span>
          </div>
          <div
            className="h-2 w-full rounded-full"
            style={{
              background:
                "linear-gradient(90deg, rgba(167,110,250,0.12) 0%, #a855f7 50%, #e84cd2 100%)",
            }}
            aria-hidden="true"
          />
          <div className="tnum flex justify-between text-[10px] text-slate-400">
            <span>0%</span>
            <span>50%</span>
            <span>100%</span>
          </div>
        </div>
      )}

      {/* Dynamic legend (hover an item to highlight matching cells on the map) */}
      <div className="fl-card-subtle space-y-2 p-2.5">
        <div className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
          Active legend (hover to isolate)
        </div>
        <div className="flex flex-wrap gap-1.5">
          {legendItems.map((it) => {
            const kind: LegendHighlightKind =
              it.label === "Burning"
                ? "burning"
                : it.label === "Burnt char"
                  ? "burnt"
                  : it.label === "Suppressed"
                    ? "suppressed"
                    : it.label === "Firebreak"
                      ? "firebreak"
                      : it.label === "Settlement"
                        ? "settlement"
                        : null;
            return (
              <span
                key={it.label}
                tabIndex={kind ? 0 : undefined}
                onMouseEnter={kind ? () => crossHighlightBus.setLegend(kind) : undefined}
                onMouseLeave={kind ? () => crossHighlightBus.setLegend(null) : undefined}
                onFocus={kind ? () => crossHighlightBus.setLegend(kind) : undefined}
                onBlur={kind ? () => crossHighlightBus.setLegend(null) : undefined}
                className={kind ? "cursor-pointer rounded px-1 py-0.5 transition hover:bg-white/10" : ""}
              >
                <Legend items={[it]} />
              </span>
            );
          })}
        </div>
        {layers.units && (
          <div className="flex flex-wrap gap-x-2.5 gap-y-1 border-t border-slate-800 pt-1.5 text-[11px] text-slate-400">
            {UNIT_STATUS_META.map((s) => (
              <span key={s.key} className="inline-flex items-center gap-1" style={{ color: s.color }}>
                <span aria-hidden="true" className="font-mono font-bold">{s.short}</span>
                <span className="text-slate-300">{s.label}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
