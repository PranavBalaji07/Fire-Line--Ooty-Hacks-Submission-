"use client";
import React, { useMemo } from "react";
import { cellToLatLon } from "../fx/mapPointer";
import type { RectLike } from "../fx/popoverPlace";
import type { PlaybackDerived } from "./mapHelpers";
import { forecastAtFrame, GRID_SIZE as G } from "./mapHelpers";
import type { Playback, WorldData } from "../types";
import { compass, HoverPopover, IconCopy, IconFlame, IconPin, UNIT_STATUS_META } from "../ui";

export interface RegionStats {
  y0: number;
  x0: number;
  y1: number;
  x1: number;
  cells: number;
  burnedFrac: number;
  meanRisk: number;
  fuelMix: Array<{ name: string; count: number }>;
}

interface Props {
  open: boolean;
  pinned: boolean;
  anchor: RectLike | null;
  cell: number | null;
  unitId: number | null;
  region: RegionStats | null;
  frontSize: number | null;
  world: WorldData;
  pb: Playback | null;
  derived: PlaybackDerived | null;
  frame: number;
  riskRange: [number, number];
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onPin?: () => void;
  onClose?: () => void;
  onCopyCoords?: (y: number, x: number) => void;
  onSetIgnition?: (y: number, x: number) => void;
}

export function computeRegionStats(
  aCell: number,
  bCell: number,
  world: WorldData,
  state: Uint8Array | null,
): RegionStats {
  const ay = (aCell / G) | 0;
  const ax = aCell % G;
  const by = (bCell / G) | 0;
  const bx = bCell % G;
  const y0 = Math.min(ay, by);
  const y1 = Math.max(ay, by);
  const x0 = Math.min(ax, bx);
  const x1 = Math.max(ax, bx);
  let cells = 0;
  let burned = 0;
  let riskSum = 0;
  const fuelCounts = new Map<number, number>();
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * G + x;
      cells++;
      if (state && (state[i] === 1 || state[i] === 2)) burned++;
      riskSum += world.layers.risk[i];
      const f = world.layers.fuel[i];
      fuelCounts.set(f, (fuelCounts.get(f) ?? 0) + 1);
    }
  }
  const fuelMix = Array.from(fuelCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([code, count]) => ({ name: world.fuelNames[code] ?? String(code), count }));
  return {
    y0,
    x0,
    y1,
    x1,
    cells,
    burnedFrac: cells ? burned / cells : 0,
    meanRisk: cells ? riskSum / cells : 0,
    fuelMix,
  };
}

export function MapTilePopover({
  open,
  pinned,
  anchor,
  cell,
  unitId,
  region,
  frontSize,
  world,
  pb,
  derived,
  frame,
  riskRange,
  onMouseEnter,
  onMouseLeave,
  onPin,
  onClose,
  onCopyCoords,
  onSetIgnition,
}: Props) {
  const info = useMemo(() => {
    if (cell === null) return null;
    const y = (cell / G) | 0;
    const x = cell % G;
    const f = pb ? Math.min(frame, pb.frames.length - 1) : 0;
    const stateCode = pb ? pb.frames[f][cell] : 0;
    const stateName = world.stateNames[stateCode] ?? "unburned";
    const fuelName = world.fuelNames[world.layers.fuel[cell]] ?? "unknown";
    const elev = world.layers.elevation[cell];
    const slope = world.layers.slope[cell];
    const aspect = world.layers.aspect?.[cell];
    const load = world.layers.load[cell];
    const flam = world.layers.flam[cell];
    const risk = world.layers.risk[cell];
    const normRisk =
      world.layers.fuel[cell] === 0
        ? 0
        : Math.max(0, Math.min(1, (risk - riskRange[0]) / Math.max(1e-6, riskRange[1] - riskRange[0])));
    const latLon = cellToLatLon(y, x, world.meta?.bbox_wgs84 ?? null, G);
    const fc = pb ? forecastAtFrame(pb, f) : null;
    const burnProb = fc ? Math.round((fc.data[cell] / 255) * 100) : null;
    const arrRaw = fc?.arrival?.[cell];
    const arrivalTxt =
      arrRaw === undefined ? "n/a" : arrRaw === 255 ? ">H" : `${Math.round(arrRaw)} min`;
    const ignitedAt = derived && derived.ignitedStep[cell] >= 0 ? derived.ignitedStep[cell] : null;
    const timeSinceIgn = ignitedAt !== null && f >= ignitedAt ? `${(f - ignitedAt) * 10} min` : null;

    // Nearest unit + ETA + any decision targeting this cell
    let nearest: { id: number; type: string; status: string; etaSteps: number; distCells: number } | null = null;
    let unitCard: { id: number; type: string; status: string; target: string; cdRem: number; travelKm: number; reason: string } | null = null;
    let cellDecision: string | null = null;

    if (pb) {
      const tr = pb.res.recording.track[Math.min(f, pb.res.recording.track.length - 1)];
      const units = pb.res.recording.units;
      let bestDist = Infinity;
      for (let idx = 0; idx < units.length; idx++) {
        const u = units[idx];
        const uy = tr[idx * 5];
        const ux = tr[idx * 5 + 1];
        const stCode = tr[idx * 5 + 2];
        const stLabel = UNIT_STATUS_META[stCode]?.label ?? "Idle";
        const d = Math.hypot(uy - y, ux - x);
        if (d < bestDist) {
          bestDist = d;
          const spd = Math.max(0.5, world.unitTypes[u.type]?.speed ?? 2.5);
          nearest = { id: u.id, type: u.type, status: stLabel, etaSteps: Math.ceil(d / spd), distCells: d };
        }
        if (unitId !== null && u.id === unitId) {
          const ty = tr[idx * 5 + 3];
          const tx = tr[idx * 5 + 4];
          const dec = [...pb.res.recording.decisions]
            .reverse()
            .find((dc) => dc.t <= f && dc.unitId === u.id);
          unitCard = {
            id: u.id,
            type: u.type,
            status: stLabel,
            target: ty >= 0 ? `(${ty}, ${tx})` : "none",
            cdRem: derived ? derived.cooldownRem[f * derived.nUnits + idx] : 0,
            travelKm: derived ? derived.cumDist[f * derived.nUnits + idx] * 0.1 : 0,
            reason: dec ? `t=${dec.t}: ${dec.reason}` : "No dispatch decision yet.",
          };
        }
      }
      const hitDec = [...pb.res.recording.decisions]
        .reverse()
        .find((dc) => dc.t <= f && dc.y === y && dc.x === x);
      if (hitDec) cellDecision = `U${hitDec.unitId} t=${hitDec.t}: ${hitDec.reason}`;
    }

    // Settlement / Base check
    const settlementIdx = world.settlements.findIndex(([sy, sx, sr]) => Math.hypot(sy - y, sx - x) <= sr + 0.8);
    const baseIdx = world.bases.findIndex(([by, bx]) => Math.hypot(by - y, bx - x) <= 1.2);
    const stagedCount =
      baseIdx >= 0 && pb
        ? (() => {
            const [by, bx] = world.bases[baseIdx];
            const tr = pb.res.recording.track[Math.min(f, pb.res.recording.track.length - 1)];
            let c = 0;
            pb.res.recording.units.forEach((_, idx) => {
              if (Math.hypot(tr[idx * 5] - by, tr[idx * 5 + 1] - bx) <= 1.5) c++;
            });
            return c;
          })()
        : 0;

    return {
      y,
      x,
      stateCode,
      stateName,
      fuelName,
      elev,
      slope,
      aspect,
      load,
      flam,
      risk,
      normRisk,
      latLon,
      burnProb,
      arrivalTxt,
      timeSinceIgn,
      nearest,
      unitCard,
      cellDecision,
      settlementIdx,
      baseIdx,
      stagedCount,
      valueAtRisk: world.layers.value[cell],
    };
  }, [cell, unitId, world, pb, derived, frame, riskRange]);

  const title = region
    ? `Region (${region.y0},${region.x0}) to (${region.y1},${region.x1})`
    : info?.unitCard
      ? `Unit ${info.unitCard.id} (${info.unitCard.type})`
      : info
        ? `Cell (${info.y}, ${info.x})${info.settlementIdx >= 0 ? ` · S${info.settlementIdx + 1}` : info.baseIdx >= 0 ? ` · Base ${info.baseIdx + 1}` : ""}`
        : "";

  return (
    <HoverPopover
      open={open && Boolean(region || info)}
      pinned={pinned}
      anchor={anchor}
      title={title}
      showConnector
      width={284}
      estimatedHeight={region ? 160 : info?.unitCard ? 190 : 285}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onClose={onClose}
    >
      {region ? (
        <div className="space-y-1.5 text-[11px]">
          <div className="tnum grid grid-cols-2 gap-x-3 gap-y-1">
            <span className="text-[var(--ea-text-muted)]">Cells</span>
            <span className="text-right font-mono font-semibold">{region.cells} ({region.cells} ha)</span>
            <span className="text-[var(--ea-text-muted)]">Burned fraction</span>
            <span className="text-right font-mono text-[#f26a2e]">{(region.burnedFrac * 100).toFixed(1)}%</span>
            <span className="text-[var(--ea-text-muted)]">Mean risk</span>
            <span className="text-right font-mono">{region.meanRisk.toFixed(4)}</span>
          </div>
          <div className="border-t border-white/10 pt-1">
            <div className="mb-0.5 text-[10px] tracking-wider text-[var(--ea-text-muted)] uppercase">Fuel mix</div>
            <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
              {region.fuelMix.map((fm) => (
                <span key={fm.name} className="rounded bg-white/8 px-1.5 py-0.5">
                  {fm.name}: {Math.round((fm.count / Math.max(1, region.cells)) * 100)}%
                </span>
              ))}
            </div>
          </div>
        </div>
      ) : info?.unitCard ? (
        <div className="space-y-1.5 text-[11px]">
          <div className="tnum grid grid-cols-2 gap-x-2 gap-y-1">
            <span className="text-[var(--ea-text-muted)]">Status</span>
            <span className="text-right font-medium text-slate-100">{info.unitCard.status}</span>
            <span className="text-[var(--ea-text-muted)]">Target</span>
            <span className="text-right font-mono">{info.unitCard.target}</span>
            <span className="text-[var(--ea-text-muted)]">Cooldown</span>
            <span className="text-right font-mono">{info.unitCard.cdRem} steps</span>
            <span className="text-[var(--ea-text-muted)]">Travelled</span>
            <span className="text-right font-mono">{info.unitCard.travelKm.toFixed(2)} km</span>
          </div>
          <div className="border-t border-white/10 pt-1 text-[11px] text-sky-200">{info.unitCard.reason}</div>
        </div>
      ) : info ? (
        <div className="space-y-1.5 text-[11px]">
          {info.latLon && (
            <div className="font-mono text-[10px] text-[var(--ea-text-muted)]">
              ~{info.latLon.lat.toFixed(4)} N, {info.latLon.lon.toFixed(4)} E
            </div>
          )}

          <div className="tnum grid grid-cols-2 gap-x-2 gap-y-0.5 border-t border-white/10 pt-1">
            <span className="text-[var(--ea-text-muted)]">Terrain</span>
            <span className="text-right font-mono">
              {info.elev.toFixed(0)} m · {info.slope.toFixed(1)} deg{info.aspect !== undefined ? ` · ${compass(info.aspect)}` : ""}
            </span>
            <span className="text-[var(--ea-text-muted)]">Fuel</span>
            <span className="text-right font-mono">
              {info.fuelName} · load {info.load.toFixed(2)} · flam {info.flam.toFixed(2)}
            </span>
            <span className="text-[var(--ea-text-muted)]">Risk ({world.riskSource ?? "heuristic"})</span>
            <span className="text-right font-mono">
              {Math.round(info.normRisk * 100)}% (p={info.risk.toFixed(4)})
            </span>
            <span className="text-[var(--ea-text-muted)]">Fire state</span>
            <span className="text-right font-mono font-semibold" style={{ color: info.stateCode === 1 ? "#f26a2e" : info.stateCode === 3 ? "#4ea1d9" : "#eef1f6" }}>
              {info.stateName}{info.timeSinceIgn ? ` (${info.timeSinceIgn})` : ""}
            </span>
            {frontSize !== null && info.stateCode === 1 && (
              <>
                <span className="text-[var(--ea-text-muted)]">Connected front</span>
                <span className="text-right font-mono text-[#ff8c42]">{frontSize} cells</span>
              </>
            )}
            <span className="text-[var(--ea-text-muted)]">Burn prob / arr</span>
            <span className="text-right font-mono">
              {info.burnProb !== null ? `${info.burnProb}%` : "n/a"} · {info.arrivalTxt}
            </span>
            {(info.settlementIdx >= 0 || info.baseIdx >= 0) && (
              <>
                <span className="text-[var(--ea-text-muted)]">{info.settlementIdx >= 0 ? "Value at risk" : "Staged units"}</span>
                <span className="text-right font-mono">
                  {info.settlementIdx >= 0 ? info.valueAtRisk.toFixed(1) : info.stagedCount}
                </span>
              </>
            )}
            {info.nearest && (
              <>
                <span className="text-[var(--ea-text-muted)]">Nearest unit</span>
                <span className="text-right font-mono">
                  U{info.nearest.id} ({info.nearest.status}, ~{info.nearest.etaSteps} st)
                </span>
              </>
            )}
          </div>

          {info.cellDecision && (
            <div className="border-t border-white/10 pt-1 text-[10px] text-sky-200">{info.cellDecision}</div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-white/10 pt-1.5 text-[10px] text-[var(--ea-text-muted)]">
            <span className="inline-flex items-center gap-1">
              <span className="rounded bg-white/10 px-1 font-mono">Enter</span> pin
              <span className="rounded bg-white/10 px-1 font-mono">Shift+Arr</span> x5
            </span>
            <div className="flex items-center gap-1">
              {onPin && !pinned && (
                <button
                  type="button"
                  onClick={onPin}
                  className="inline-flex items-center gap-0.5 rounded border border-white/15 px-1.5 py-0.5 text-slate-200 hover:bg-white/10"
                >
                  <IconPin size={10} /> Pin
                </button>
              )}
              {onCopyCoords && (
                <button
                  type="button"
                  onClick={() => onCopyCoords(info.y, info.x)}
                  className="inline-flex items-center gap-0.5 rounded border border-white/15 px-1.5 py-0.5 text-slate-200 hover:bg-white/10"
                >
                  <IconCopy size={10} /> Copy
                </button>
              )}
              {onSetIgnition && (
                <button
                  type="button"
                  onClick={() => onSetIgnition(info.y, info.x)}
                  className="inline-flex items-center gap-0.5 rounded border border-[#f26a2e]/50 px-1.5 py-0.5 text-[#ffd2bc] hover:bg-[#f26a2e]/20"
                >
                  <IconFlame size={10} /> Ignite
                </button>
              )}
            </div>
          </div>
          {world.source !== "real" && (
            <div className="text-[9px] tracking-wider text-[#e5a93c] uppercase">SYNTHETIC DATA</div>
          )}
        </div>
      ) : null}
    </HoverPopover>
  );
}
