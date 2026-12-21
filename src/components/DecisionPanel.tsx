"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DecisionLog } from "@/lib/fireline/runner";
import { crossHighlightBus } from "./fx/hoverBus";
import { forecastAtFrame, GRID_SIZE as G } from "./map/mapHelpers";
import type { Playback, WorldData } from "./types";
import { Badge, Card, EmptyState, hhmm, IconInfo, SegmentedControl, STRATEGY_COLORS, STRATEGY_LABELS } from "./ui";

interface ParsedCF {
  D0: number;
  Da: number;
  travel?: number;
  cost: number;
  mb: number;
  altY?: number;
  altX?: number;
  altMB?: number;
  whyLost?: string;
}

/**
 * Parses counterfactual fields emitted by src/lib/fireline/counterfactual.ts:
 * "Unit 0 -> (32,14): D0=18.4 Da=12.1 travel=3.2 cost=2.9 MB=5.58; alt (31,16) MB=4.12 lost (saved 1.46 fewer damage units)"
 */
function parseCFReason(reason: string): ParsedCF | null {
  const m = reason.match(/D0=([0-9.]+)\s+Da=([0-9.]+)(?:\s+travel=([0-9.]+))?\s+cost=([0-9.]+)\s+MB=(-?[0-9.]+)/);
  if (!m) return null;
  const alt = reason.match(/alt\s*\((\d+),(\d+)\)\s*MB=(-?[0-9.]+)\s*lost\s*\(([^)]+)\)/);
  return {
    D0: Number(m[1]),
    Da: Number(m[2]),
    travel: m[3] !== undefined ? Number(m[3]) : undefined,
    cost: Number(m[4]),
    mb: Number(m[5]),
    altY: alt ? Number(alt[1]) : undefined,
    altX: alt ? Number(alt[2]) : undefined,
    altMB: alt ? Number(alt[3]) : undefined,
    whyLost: alt ? alt[4] : undefined,
  };
}

function MiniMapCrop({
  world,
  pb,
  decision,
  alt,
  accent,
}: {
  world: WorldData;
  pb: Playback;
  decision: DecisionLog;
  alt?: { y: number; x: number };
  accent: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const f = Math.min(decision.t, pb.frames.length - 1);
    const state = pb.frames[f];
    const fc = forecastAtFrame(pb, f);
    const uIdx = pb.res.recording.units.findIndex((u) => u.id === decision.unitId);
    const tr = pb.res.recording.track[Math.min(f, pb.res.recording.track.length - 1)];
    const uy = uIdx >= 0 ? tr[uIdx * 5] : decision.y;
    const ux = uIdx >= 0 ? tr[uIdx * 5 + 1] : decision.x;

    const cy = Math.round((uy + decision.y) / 2);
    const cx = Math.round((ux + decision.x) / 2);
    const half = 9;
    const span = half * 2 + 1;
    const y0 = Math.max(0, Math.min(G - span, cy - half));
    const x0 = Math.max(0, Math.min(G - span, cx - half));
    const S = cv.width / span;

    for (let dy = 0; dy < span; dy++) {
      for (let dx = 0; dx < span; dx++) {
        const i = (y0 + dy) * G + (x0 + dx);
        const fuel = world.layers.fuel[i];
        let r = fuel === 3 ? 44 : fuel === 2 ? 96 : fuel === 1 ? 132 : fuel === 4 ? 140 : 60;
        let g = fuel === 3 ? 84 : fuel === 2 ? 118 : fuel === 1 ? 138 : fuel === 4 ? 104 : 72;
        let b = fuel === 3 ? 52 : fuel === 2 ? 68 : fuel === 1 ? 72 : fuel === 4 ? 156 : 86;
        if (fc && state[i] === 0 && fc.data[i] > 10) {
          const a = Math.min(0.75, (fc.data[i] / 255) * 0.8);
          r = r * (1 - a) + 185 * a;
          g = g * (1 - a) + 85 * a;
          b = b * (1 - a) + 235 * a;
        }
        const st = state[i];
        if (st === 1) {
          r = 255;
          g = 128;
          b = 20;
        } else if (st === 2) {
          r = 36;
          g = 32;
          b = 34;
        } else if (st === 3) {
          r = 56;
          g = 189;
          b = 248;
        } else if (st === 4) {
          r = 232;
          g = 236;
          b = 228;
        }
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(dx * S, dy * S, S + 0.5, S + 0.5);
      }
    }

    const toPx = (y: number, x: number) => [(x - x0 + 0.5) * S, (y - y0 + 0.5) * S] as const;
    const [upx, upy] = toPx(uy, ux);
    const [tpx, tpy] = toPx(decision.y, decision.x);

    // Alt runner-up marker
    if (alt) {
      const [apx, apy] = toPx(alt.y, alt.x);
      ctx.strokeStyle = "#fde047";
      ctx.setLineDash([2, 2]);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(apx, apy, 4.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Vector from unit to target
    ctx.strokeStyle = "#ffffff";
    ctx.setLineDash([3, 2]);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(upx, upy);
    ctx.lineTo(tpx, tpy);
    ctx.stroke();
    ctx.setLineDash([]);

    // Target reticle
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(tpx, tpy, 5, 0, Math.PI * 2);
    ctx.stroke();

    // Unit dot
    ctx.fillStyle = "#38bdf8";
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(upx, upy, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }, [world, pb, decision, alt, accent]);

  return (
    <canvas
      ref={ref}
      width={88}
      height={88}
      className="h-[88px] w-[88px] shrink-0 rounded-[7px] border border-slate-700"
      aria-label={`Local map crop for unit ${decision.unitId} targeting (${decision.y}, ${decision.x})`}
    />
  );
}

function DecisionCard({
  world,
  pb,
  decision,
  accent,
  onSelectUnit,
}: {
  world: WorldData;
  pb: Playback;
  decision: DecisionLog;
  accent: string;
  onSelectUnit: (id: number) => void;
}) {
  const cf = parseCFReason(decision.reason);
  const unitInfo = pb.res.recording.units.find((u) => u.id === decision.unitId);
  const alt = cf?.altY !== undefined && cf?.altX !== undefined ? { y: cf.altY, x: cf.altX } : undefined;
  const maxD = cf ? Math.max(cf.D0, cf.Da, 0.01) : 1;

  return (
    <div
      className="fl-card-subtle ea-row flex gap-3 p-3"
      onMouseEnter={() => {
        const tgts: Array<{ y: number; x: number; role: "chosen" | "alt" }> = [
          { y: decision.y, x: decision.x, role: "chosen" },
        ];
        if (alt) tgts.push({ y: alt.y, x: alt.x, role: "alt" });
        crossHighlightBus.setDecisionTargets(tgts);
      }}
      onMouseLeave={() => crossHighlightBus.clearDecisionTargets()}
    >
      <MiniMapCrop world={world} pb={pb} decision={decision} alt={alt} accent={accent} />
      <div className="min-w-0 flex-1 space-y-1.5 text-[12px]">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() => onSelectUnit(decision.unitId)}
            className="font-semibold text-slate-100 hover:text-orange-300"
          >
            Unit {decision.unitId}{" "}
            <span className="font-normal text-slate-400">({unitInfo?.type ?? "unit"})</span> → ({decision.y},{" "}
            {decision.x})
          </button>
          <Badge tone={decision.kind === "hold" ? "purple" : "neutral"}>
            {decision.kind}
          </Badge>
        </div>

        {cf ? (
          <div className="space-y-1.5">
            {/* D0 -> Da damage bar */}
            <div className="space-y-1">
              <div className="tnum flex justify-between text-[11px] text-slate-300">
                <span>Expected damage: D0={cf.D0.toFixed(1)} → Da={cf.Da.toFixed(1)}</span>
                <span className="font-semibold text-teal-300">MB {cf.mb.toFixed(2)}</span>
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-1.5">
                  <span className="w-5 text-[10px] text-slate-400">D0</span>
                  <div className="h-2 flex-1 overflow-hidden rounded bg-slate-800">
                    <div className="h-full bg-slate-400" style={{ width: `${(cf.D0 / maxD) * 100}%` }} />
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-5 text-[10px] text-slate-400">Da</span>
                  <div className="h-2 flex-1 overflow-hidden rounded bg-slate-800">
                    <div className="h-full bg-teal-400" style={{ width: `${(cf.Da / maxD) * 100}%` }} />
                  </div>
                </div>
              </div>
            </div>
            <div className="tnum flex flex-wrap gap-x-3 text-[11px] text-slate-400">
              {cf.travel !== undefined && <span>travel: <b className="text-slate-200">{cf.travel.toFixed(1)} steps</b></span>}
              <span>cost: <b className="text-slate-200">{cf.cost.toFixed(2)}</b></span>
              <span>saved: <b className="text-teal-300">{(cf.D0 - cf.Da).toFixed(2)}</b></span>
            </div>
            {alt && cf.whyLost && (
              <div className="rounded border border-amber-500/30 bg-amber-950/25 px-2 py-1 text-[11px] text-amber-100/90">
                <span className="font-semibold text-amber-300">Runner-up ({alt.y},{alt.x})</span>{" "}
                {cf.altMB !== undefined && <span className="tnum">MB={cf.altMB.toFixed(2)}</span>} · lost:{" "}
                {cf.whyLost}
              </div>
            )}
          </div>
        ) : (
          <p className="leading-snug text-slate-200">{decision.reason}</p>
        )}
      </div>
    </div>
  );
}

interface Props {
  world: WorldData;
  pbA: Playback | null;
  pbB: Playback | null;
  stratA: string;
  stratB: string;
  frame: number;
  onSeek: (step: number) => void;
  onSelectUnit: (unitId: number) => void;
}

export default function DecisionPanel({
  world,
  pbA,
  pbB,
  stratA,
  stratB,
  frame,
  onSeek,
  onSelectUnit,
}: Props) {
  const [mode, setMode] = useState<"B" | "A" | "compare">("B");
  const [unitFilter, setUnitFilter] = useState<string>("all");
  const [selectedT, setSelectedT] = useState<number | null>(null);

  const primary = mode === "A" ? pbA ?? pbB : pbB ?? pbA;
  const allSteps = useMemo(() => {
    const s = new Set<number>();
    if (mode === "compare" || mode === "A") pbA?.res.recording.decisions.forEach((d) => s.add(d.t));
    if (mode === "compare" || mode === "B") pbB?.res.recording.decisions.forEach((d) => s.add(d.t));
    return Array.from(s).sort((a, b) => a - b);
  }, [pbA, pbB, mode]);

  // Default to the latest replan step <= current scrubber frame
  const activeT = useMemo(() => {
    if (selectedT !== null && allSteps.includes(selectedT)) return selectedT;
    let best: number | null = null;
    for (const t of allSteps) {
      if (t <= frame) best = t;
      else break;
    }
    return best ?? allSteps[0] ?? null;
  }, [selectedT, allSteps, frame]);

  const unitOptions = useMemo(() => {
    const ref = pbB ?? pbA;
    if (!ref) return [];
    return ref.res.recording.units;
  }, [pbA, pbB]);

  if (!pbA && !pbB) return null;

  const filterDecs = (pb: Playback | null) => {
    if (!pb || activeT === null) return [];
    return pb.res.recording.decisions.filter(
      (d) => d.t === activeT && (unitFilter === "all" || String(d.unitId) === unitFilter),
    );
  };

  const fcA = pbA && activeT !== null ? forecastAtFrame(pbA, activeT) : null;
  const fcB = pbB && activeT !== null ? forecastAtFrame(pbB, activeT) : null;

  return (
    <Card as="section" className="space-y-3" id="decision-intelligence-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[16px] font-semibold text-slate-100">Decision intelligence</h3>
          <p className="text-[12px] text-slate-400">
            Replan-by-replan unit target rationale, local map crops, counterfactual D0 → Da bars, and ensemble uncertainty
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            ariaLabel="Decision view strategy"
            size="xs"
            value={mode}
            onChange={(v) => {
              setMode(v);
              setSelectedT(null);
            }}
            options={[
              { value: "B", label: `B · ${STRATEGY_LABELS[stratB] ?? stratB}`, color: STRATEGY_COLORS.B },
              { value: "A", label: `A · ${STRATEGY_LABELS[stratA] ?? stratA}`, color: STRATEGY_COLORS.A },
              { value: "compare", label: "Compare A vs B" },
            ]}
          />
          <select
            aria-label="Filter decisions by unit"
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value)}
            className="rounded-[7px] border border-slate-700 bg-slate-900 px-2 py-1 text-[12px] text-slate-200"
          >
            <option value="all">All units</option>
            {unitOptions.map((u) => (
              <option key={u.id} value={String(u.id)}>
                Unit {u.id} ({u.type})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Replan timeline chips */}
      {allSteps.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-y border-slate-800 py-2">
          <span className="mr-1 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
            Replans:
          </span>
          <div className="flex max-w-full flex-wrap gap-1">
            {allSteps.slice(0, 28).map((t) => {
              const isAct = t === activeT;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setSelectedT(t);
                    onSeek(t);
                  }}
                  className={`tnum rounded-[6px] border px-2 py-0.5 text-[11px] font-medium transition ${
                    isAct
                      ? "border-orange-400 bg-orange-500 text-slate-950"
                      : "border-slate-700 bg-slate-800/80 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  t={t}
                </button>
              );
            })}
            {allSteps.length > 28 && (
              <span className="self-center text-[11px] text-slate-400">
                +{allSteps.length - 28} more
              </span>
            )}
          </div>
        </div>
      ) : (
        <EmptyState
          icon={<IconInfo size={20} />}
          title="No dispatch decisions recorded"
          description="Either the selected strategy performs no intervention or all units stayed idle."
        />
      )}

      {/* Selected replan cards */}
      {activeT !== null && (
        mode === "compare" ? (
          <div className="ea-spotlight-grid grid gap-4 xl:grid-cols-2">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge tone="a" className="font-bold">A · {STRATEGY_LABELS[stratA] ?? stratA} at t={activeT} ({hhmm(activeT)})</Badge>
                {fcA && (
                  <Badge tone="purple" title="Ensemble forecast uncertainty (coefficient of variation)">
                    Spread CV {(fcA.uncertainty * 100).toFixed(0)}%
                  </Badge>
                )}
              </div>
              {filterDecs(pbA).length > 0 && pbA ? (
                <div className="space-y-2">
                  {filterDecs(pbA).map((d, i) => (
                    <DecisionCard key={i} world={world} pb={pbA} decision={d} accent={STRATEGY_COLORS.A} onSelectUnit={onSelectUnit} />
                  ))}
                </div>
              ) : (
                <div className="fl-card-subtle p-3 text-[12px] text-slate-400">
                  No new decision emitted by A at t={activeT}.
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge tone="b" className="font-bold">B · {STRATEGY_LABELS[stratB] ?? stratB} at t={activeT} ({hhmm(activeT)})</Badge>
                {fcB && (
                  <Badge tone="purple" title="Ensemble forecast uncertainty (coefficient of variation)">
                    Spread CV {(fcB.uncertainty * 100).toFixed(0)}%
                  </Badge>
                )}
              </div>
              {filterDecs(pbB).length > 0 && pbB ? (
                <div className="space-y-2">
                  {filterDecs(pbB).map((d, i) => (
                    <DecisionCard key={i} world={world} pb={pbB} decision={d} accent={STRATEGY_COLORS.B} onSelectUnit={onSelectUnit} />
                  ))}
                </div>
              ) : (
                <div className="fl-card-subtle p-3 text-[12px] text-slate-400">
                  No new decision emitted by B at t={activeT}.
                </div>
              )}
            </div>
          </div>
        ) : primary ? (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={mode === "A" ? "a" : "b"} className="font-bold">
                  {mode === "A" ? `A · ${STRATEGY_LABELS[stratA] ?? stratA}` : `B · ${STRATEGY_LABELS[stratB] ?? stratB}`}
                </Badge>
                <span className="tnum text-[13px] font-medium text-slate-200">
                  Step t={activeT} ({hhmm(activeT)} elapsed)
                </span>
              </div>
              {(mode === "A" ? fcA : fcB) && (
                <Badge tone="purple" title="Coefficient of variation of newly burned cells across ensemble members">
                  Ensemble spread CV {(((mode === "A" ? fcA : fcB)!.uncertainty) * 100).toFixed(0)}%
                  {(mode === "A" ? fcA : fcB)!.meanNew !== undefined && (
                    <span className="text-violet-200/80">
                      {" "}· E[new]={((mode === "A" ? fcA : fcB)!.meanNew!).toFixed(1)}
                    </span>
                  )}
                </Badge>
              )}
            </div>

            <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
              {filterDecs(primary).map((d, i) => (
                <DecisionCard
                  key={`${activeT}-${d.unitId}-${i}`}
                  world={world}
                  pb={primary}
                  decision={d}
                  accent={mode === "A" ? STRATEGY_COLORS.A : STRATEGY_COLORS.B}
                  onSelectUnit={onSelectUnit}
                />
              ))}
              {filterDecs(primary).length === 0 && (
                <div className="fl-card-subtle p-3 text-[12px] text-slate-400 md:col-span-2 xl:col-span-3">
                  No decisions match the current filter at t={activeT}.
                </div>
              )}
            </div>
          </div>
        ) : null
      )}

      <p className="text-[11px] text-slate-400">
        Note: Counterfactual strategies (<code>cf</code>) emit exact <code>D0 → Da</code> damage savings, travel cost, <code>MB</code>, and runner-up comparisons. Other strategies display their native dispatch reason string without fabricated counterfactual numbers.
      </p>
    </Card>
  );
}
