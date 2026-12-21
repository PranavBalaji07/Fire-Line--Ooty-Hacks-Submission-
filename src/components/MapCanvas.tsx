"use client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cellToScreenRect, clientToCell, HoverIntentController, setCursorReadout, useFx } from "./fx";
import {
  CELL_COUNT,
  forecastAtFrame,
  GRID_SIZE as G,
  type LayerConfig,
  type PlaybackDerived,
} from "./map/mapHelpers";
import { MapHoverOverlay, type OverlayState } from "./map/MapHoverOverlay";
import { MapContextMenu, type ContextMenuState } from "./map/MapOverlays";
import { computeRegionStats, MapTilePopover, type RegionStats } from "./map/MapTilePopover";
import { useCellSpreadCache, type CellSpreadResponse } from "./map/useCellSpread";
import type { Playback, WorldData } from "./types";
import { compass, UNIT_STATUS_META } from "./ui";

function findConnectedFront(state: Uint8Array | null, startCell: number): number[] {
  if (!state || state[startCell] !== 1) return [];
  const seen = new Uint8Array(CELL_COUNT);
  const q: number[] = [startCell];
  seen[startCell] = 1;
  const out: number[] = [];
  let head = 0;
  while (head < q.length && out.length < 256) {
    const c = q[head++];
    out.push(c);
    const y = (c / G) | 0;
    const x = c % G;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dy === 0 && dx === 0) continue;
        const ny = y + dy;
        const nx = x + dx;
        if (ny < 0 || nx < 0 || ny >= G || nx >= G) continue;
        const ni = ny * G + nx;
        if (!seen[ni] && state[ni] === 1) {
          seen[ni] = 1;
          q.push(ni);
        }
      }
    }
  }
  return out;
}

/** Imperative pub/sub bus so playback and mirrored hover stay 60fps with zero page re-renders. */
export interface FrameBus {
  getFrame: () => number;
  isPlaying: () => boolean;
  subscribe: (fn: () => void) => () => void;
}
export interface HoverBus {
  getCell: () => number | null;
  setCell: (cell: number | null) => void;
  subscribe: (fn: () => void) => () => void;
}

const FUEL_RGB: ReadonlyArray<readonly [number, number, number]> = [
  [36, 44, 58],    // 0 non-burnable (slate rock/water)
  [92, 102, 76],   // 1 grass (restrained sage)
  [60, 78, 64],    // 2 shrub (muted pine-olive)
  [36, 62, 56],    // 3 forest (deep pine-slate)
  [122, 86, 134],  // 4 settlement (muted plum)
];

const ISOCHRONES = [
  { steps: 3, label: "30m", color: "#38bdf8", dash: [] as number[] },
  { steps: 6, label: "1h", color: "#fbbf24", dash: [4, 2] },
  { steps: 12, label: "2h", color: "#f472b6", dash: [2, 3] },
] as const;

interface Props {
  world: WorldData;
  pb: Playback | null;
  derived: PlaybackDerived | null;
  frame: number;
  frameBus?: FrameBus;
  hoverBus?: HoverBus;
  layers: LayerConfig;
  selectedCell: number | null;
  selectedUnit: number | null;
  pickMode: boolean;
  ignitions: Array<[number, number]>;
  ghostFrame?: Uint8Array | null;
  ghostLabel?: string;
  accentColor?: string;
  badgeText?: string;
  onCell: (cell: number) => void;
  onUnit: (id: number) => void;
  onSetIgnition?: (y: number, x: number) => void;
  className?: string;
  /** When true, omits the internal tooltip (e.g. for bottom layer of swipe stack). */
  hideTooltip?: boolean;
}

function buildStaticCanvas(world: WorldData, layers: LayerConfig): HTMLCanvasElement {
  const off = document.createElement("canvas");
  off.width = G;
  off.height = G;
  const ctx = off.getContext("2d")!;
  const img = ctx.createImageData(G, G);
  const L = world.layers;

  let emin = Infinity;
  let emax = -Infinity;
  let rmin = Infinity;
  let rmax = -Infinity;
  for (let i = 0; i < CELL_COUNT; i++) {
    const ev = L.elevation[i];
    if (ev < emin) emin = ev;
    if (ev > emax) emax = ev;
    if (L.fuel[i] !== 0) {
      const rv = L.risk[i];
      if (rv < rmin) rmin = rv;
      if (rv > rmax) rmax = rv;
    }
  }
  if (!Number.isFinite(rmin) || !Number.isFinite(rmax)) {
    rmin = 0;
    rmax = 1;
  }
  const eRange = Math.max(1, emax - emin);
  const rRange = Math.max(1e-6, rmax - rmin);

  const CONTOUR_BANDS = 10;

  for (let i = 0; i < CELL_COUNT; i++) {
    const y = (i / G) | 0;
    const x = i % G;
    const e = (L.elevation[i] - emin) / eRange;

    // Restrained NW-lit hillshade using central differences
    const xl = x > 0 ? L.elevation[i - 1] : L.elevation[i];
    const xr = x < G - 1 ? L.elevation[i + 1] : L.elevation[i];
    const yu = y > 0 ? L.elevation[i - G] : L.elevation[i];
    const yd = y < G - 1 ? L.elevation[i + G] : L.elevation[i];
    const gx = (xr - xl) * 0.5;
    const gy = (yd - yu) * 0.5;
    const shade = 0.88 + Math.max(-0.34, Math.min(0.34, (-gx - gy) / 30));

    let r = 20;
    let g = 26;
    let b = 36;

    if (layers.terrain) {
      const ta = layers.opacity.terrain;
      // Restrained hypsometric slate-stone ramp: deep charcoal valley -> mineral ridge
      const tr = (30 + 114 * e) * shade;
      const tg = (38 + 116 * e) * shade;
      const tb = (50 + 112 * e) * shade;
      r = r * (1 - ta) + tr * ta;
      g = g * (1 - ta) + tg * ta;
      b = b * (1 - ta) + tb * ta;
    }

    if (layers.fuel) {
      const fa = layers.opacity.fuel * 0.68;
      const [fr, fg, fb] = FUEL_RGB[L.fuel[i]] ?? FUEL_RGB[0];
      const sh = layers.terrain ? shade : 1;
      r = r * (1 - fa) + fr * sh * fa;
      g = g * (1 - fa) + fg * sh * fa;
      b = b * (1 - fa) + fb * sh * fa;
    }

    // Subtle topographic contour lines directly from elevation strata
    if (layers.terrain) {
      const band = Math.floor(e * CONTOUR_BANDS);
      const bandW = x > 0 ? Math.floor(((L.elevation[i - 1] - emin) / eRange) * CONTOUR_BANDS) : band;
      const bandN = y > 0 ? Math.floor(((L.elevation[i - G] - emin) / eRange) * CONTOUR_BANDS) : band;
      if (band !== bandW || band !== bandN) {
        const ca = 0.16 * layers.opacity.terrain;
        r = r * (1 - ca) + 218 * ca;
        g = g * (1 - ca) + 226 * ca;
        b = b * (1 - ca) + 236 * ca;
      }
    }

    if (layers.risk && L.fuel[i] !== 0) {
      // Normalise risk to its own burnable range so small probabilities (e.g. 0..0.04) stay legible
      const rn = Math.max(0, Math.min(1, (L.risk[i] - rmin) / rRange));
      const ra = Math.min(0.88, (0.14 + 0.72 * rn) * layers.opacity.risk);
      // Colour-blind-safe amber -> ember -> rose ramp
      const rr = 229 + 13 * rn;
      const rg = 190 - 110 * rn;
      const rb = 60 + 82 * rn * rn;
      r = r * (1 - ra) + rr * ra;
      g = g * (1 - ra) + rg * ra;
      b = b * (1 - ra) + rb * ra;
    }

    const idx = i * 4;
    img.data[idx] = Math.max(0, Math.min(255, r));
    img.data[idx + 1] = Math.max(0, Math.min(255, g));
    img.data[idx + 2] = Math.max(0, Math.min(255, b));
    img.data[idx + 3] = 255;
  }

  ctx.putImageData(img, 0, 0);
  return off;
}

export default function MapCanvas({
  world,
  pb,
  derived,
  frame,
  frameBus,
  hoverBus,
  layers,
  selectedCell,
  selectedUnit,
  pickMode,
  ignitions,
  ghostFrame = null,
  ghostLabel,
  accentColor,
  badgeText,
  onCell,
  onUnit,
  onSetIgnition,
  className = "",
  hideTooltip = false,
}: Props) {
  const { quality, reduceEffects } = useFx();
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const staticRef = useRef<HTMLCanvasElement | null>(null);
  const dynRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef<{ css: number; dpr: number }>({ css: 512, dpr: 1 });
  const localHoverRef = useRef<number | null>(null);
  const hoverPxRef = useRef<{ x: number; y: number } | null>(null);
  const hoveredUnitRef = useRef<number | null>(null);
  const reducedMotionRef = useRef(false);
  const qualityRef = useRef(quality);
  const spreadRef = useRef<CellSpreadResponse | null>(null);
  const frontCellsRef = useRef<number[]>([]);
  const viewRef = useRef({ zoom: 1, panX: 0, panY: 0, panVx: 0, panVy: 0 });
  const dragRef = useRef<null | { kind: "pan" | "measure" | "region"; startX: number; startY: number; startPanX: number; startPanY: number; startCell: number; curCell: number }>(null);
  const measureRef = useRef<null | { a: number; b: number }>(null);
  const regionRef = useRef<null | { a: number; b: number }>(null);
  const kbdCellRef = useRef<number>(32 * G + 32);
  const overlaySubsRef = useRef(new Set<() => void>());
  const hoverCtrlRef = useRef<HoverIntentController<number> | null>(null);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [popState, setPopState] = useState<{
    open: boolean;
    pinned: boolean;
    cell: number | null;
    unitId: number | null;
    region: RegionStats | null;
    anchor: { left: number; top: number; width: number; height: number } | null;
  }>({ open: false, pinned: false, cell: null, unitId: null, region: null, anchor: null });
  const cellSpread = useCellSpreadCache(world.scenario.id, world.scenario.worldSource);

  const riskRange = useMemo<[number, number]>(() => {
    let mn = Infinity;
    let mx = -Infinity;
    for (let i = 0; i < CELL_COUNT; i++) {
      if (world.layers.fuel[i] !== 0) {
        const rv = world.layers.risk[i];
        if (rv < mn) mn = rv;
        if (rv > mx) mx = rv;
      }
    }
    return Number.isFinite(mn) && Number.isFinite(mx) ? [mn, mx] : [0, 1];
  }, [world]);

  // Keep latest props in refs so rAF / frameBus callbacks never trigger React re-renders
  const propsRef = useRef({
    world,
    pb,
    derived,
    frame,
    layers,
    selectedCell,
    selectedUnit,
    ignitions,
    ghostFrame,
    ghostLabel,
    accentColor,
    badgeText,
    frameBus,
    hoverBus,
  });

  useEffect(() => {
    propsRef.current = {
      world,
      pb,
      derived,
      frame,
      layers,
      selectedCell,
      selectedUnit,
      ignitions,
      ghostFrame,
      ghostLabel,
      accentColor,
      badgeText,
      frameBus,
      hoverBus,
    };
  });

  const notifyOverlay = useCallback(() => {
    overlaySubsRef.current.forEach((fn) => fn());
  }, []);

  const getOverlayState = useCallback((): OverlayState => {
    const { pb: p, frameBus: fBus, frame: propF, accentColor: ac } = propsRef.current;
    const f = p ? Math.min(p.frames.length - 1, Math.floor(fBus ? fBus.getFrame() : propF)) : 0;
    return {
      cell: localHoverRef.current,
      frontCells: frontCellsRef.current,
      spread: spreadRef.current,
      region: regionRef.current,
      zoom: viewRef.current.zoom,
      panX: viewRef.current.panX,
      panY: viewRef.current.panY,
      cssSize: sizeRef.current.css,
      dpr: sizeRef.current.dpr,
      accentColor: ac ?? "#4ea1d9",
      frame: f,
    };
  }, []);

  const subscribeOverlay = useCallback((fn: () => void) => {
    overlaySubsRef.current.add(fn);
    return () => {
      overlaySubsRef.current.delete(fn);
    };
  }, []);

  useEffect(() => {
    const ctrl = new HoverIntentController<number>();
    hoverCtrlRef.current = ctrl;
    const unsub = ctrl.subscribe((st) => {
      const activeCell = st.pinnedKey ?? st.popupKey;
      const show = activeCell !== null && !hideTooltip;
      const rect = canvasRef.current?.getBoundingClientRect();
      const anchor =
        show && activeCell !== null && rect
          ? cellToScreenRect(
              (activeCell / G) | 0,
              activeCell % G,
              rect,
              viewRef.current.zoom,
              viewRef.current.panX,
              viewRef.current.panY,
              G,
            )
          : null;
      setPopState((prev) => {
        if (
          prev.open === show &&
          prev.pinned === (st.pinnedKey !== null) &&
          prev.cell === activeCell &&
          prev.region === null
        ) {
          return prev;
        }
        return {
          open: show,
          pinned: st.pinnedKey !== null,
          cell: activeCell,
          unitId: hoveredUnitRef.current,
          region: null,
          anchor,
        };
      });
      notifyOverlay();
    });
    return () => {
      unsub();
      ctrl.dispose();
    };
  }, [hideTooltip, notifyOverlay]);

  // Pre-allocated wind particle pool (zero allocations per frame)
  const windPoolRef = useRef<Array<{ x: number; y: number; life: number }>>(
    Array.from({ length: 64 }, (_, i) => ({
      x: ((i * 19 + 7) % 64) / 64,
      y: ((i * 37 + 13) % 64) / 64,
      life: (i % 16) / 16,
    })),
  );

  // Track prefers-reduced-motion & FX context
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotionRef.current = mq.matches || reduceEffects;
    qualityRef.current = quality;
    const onChange = (e: MediaQueryListEvent) => {
      reducedMotionRef.current = e.matches || reduceEffects;
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [reduceEffects, quality]);

  // Recompute static offscreen canvas ONLY when world or static layers/opacities change
  useEffect(() => {
    staticRef.current = buildStaticCanvas(world, layers);
  }, [
    world,
    layers.terrain,
    layers.fuel,
    layers.risk,
    layers.opacity.terrain,
    layers.opacity.fuel,
    layers.opacity.risk,
    layers,
  ]);

  // Core imperative draw function
  const drawRef = useRef<(timeMs: number) => void>(() => {});
  useEffect(() => {
    drawRef.current = (timeMs: number) => {
      const cv = canvasRef.current;
      const staticCv = staticRef.current;
      if (!cv || !staticCv) return;

      const {
        world: w,
        pb: p,
        derived: dv,
        frame: propF,
        layers: ly,
        selectedCell: selC,
        selectedUnit: selU,
        ignitions: igns,
        ghostFrame: ghost,
        frameBus: fBus,
        hoverBus: hBus,
      } = propsRef.current;

      const cssSize = sizeRef.current.css;
      const dpr = sizeRef.current.dpr;
      const pxSize = Math.max(1, Math.round(cssSize * dpr));
      if (cv.width !== pxSize || cv.height !== pxSize) {
        cv.width = pxSize;
        cv.height = pxSize;
      }
      const ctx = cv.getContext("2d");
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);

      const view = viewRef.current;
      const clampPan = () => {
        const maxPan = Math.max(0, cssSize * (view.zoom - 1));
        view.panX = Math.max(-maxPan, Math.min(0, view.panX));
        view.panY = Math.max(-maxPan, Math.min(0, view.panY));
      };
      clampPan();

      ctx.save();
      ctx.translate(view.panX, view.panY);
      ctx.scale(view.zoom, view.zoom);

      const cellPx = cssSize / G;
      const rawF = fBus ? fBus.getFrame() : propF;
      const maxF = p ? Math.max(0, p.frames.length - 1) : 0;
      const f = p ? Math.max(0, Math.min(maxF, Math.floor(rawF))) : 0;
      const frac = p ? Math.max(0, Math.min(1, rawF - f)) : 0;
      const nextF = p ? Math.min(maxF, f + 1) : 0;
      const state = p ? p.frames[f] : null;
      const fc = p ? forecastAtFrame(p, f) : null;
      const pulse = reducedMotionRef.current ? 0.5 : 0.5 + 0.5 * Math.sin(timeMs * 0.006);

      // 1. Prepare dynamic 64x64 pixel layer on cached offscreen canvas
      if (!dynRef.current) {
        dynRef.current = document.createElement("canvas");
        dynRef.current.width = G;
        dynRef.current.height = G;
      }
      const dynCv = dynRef.current;
      const dctx = dynCv.getContext("2d")!;
      dctx.clearRect(0, 0, G, G);
      dctx.drawImage(staticCv, 0, 0);

      const needsPixelOverlay =
        (ly.forecast && fc && state) || (ly.fire && state);
      if (needsPixelOverlay) {
        const img = dctx.getImageData(0, 0, G, G);
        const data = img.data;
        const fcAlphaScale = ly.opacity.forecast;
        const fireAlpha = ly.opacity.fire;

        for (let i = 0; i < CELL_COUNT; i++) {
          const idx = i * 4;
          let r = data[idx];
          let g = data[idx + 1];
          let b = data[idx + 2];

          // Forecast burn probability (colour-blind-safe magenta/violet ramp)
          if (ly.forecast && fc && state && state[i] === 0) {
            const prob = fc.data[i] / 255;
            if (prob > 0.02) {
              const a = Math.min(0.88, prob * fcAlphaScale * 1.05);
              // violet -> magenta ramp
              const fr = 167 + 65 * prob;
              const fg = 110 - 50 * prob;
              const fb = 250 - 20 * prob;
              r = r * (1 - a) + fr * a;
              g = g * (1 - a) + fg * a;
              b = b * (1 - a) + fb * a;
            }
          }

          // Fire state pixels
          if (ly.fire && state) {
            const s = state[i];
            if (s === 1) {
              // Burning cell with animated ember glow
              const flick = reducedMotionRef.current
                ? 0.5
                : 0.5 + 0.5 * Math.sin(timeMs * 0.011 + i * 1.7);
              const fr = 255;
              const fg = 92 + 108 * flick;
              const fb = 12 + 34 * flick * flick;
              r = r * (1 - fireAlpha) + fr * fireAlpha;
              g = g * (1 - fireAlpha) + fg * fireAlpha;
              b = b * (1 - fireAlpha) + fb * fireAlpha;
            } else if (s === 2) {
              // Burnt-out dark char with fading ember trail over 12 steps
              const age = dv && dv.burntStep[i] >= 0 ? Math.max(0, f - dv.burntStep[i]) : 99;
              const trail = age < 14 ? Math.max(0, 1 - age / 14) : 0;
              const br = r * 0.22 + 22 + 78 * trail * trail;
              const bg = g * 0.22 + 20 + 26 * trail * trail;
              const bb = b * 0.22 + 24 + 8 * trail * trail;
              r = r * (1 - fireAlpha) + br * fireAlpha;
              g = g * (1 - fireAlpha) + bg * fireAlpha;
              b = b * (1 - fireAlpha) + bb * fireAlpha;
            } else if (s === 3) {
              // Suppressed (water blue)
              r = r * (1 - fireAlpha * 0.88) + 38 * fireAlpha * 0.88;
              g = g * (1 - fireAlpha * 0.88) + 158 * fireAlpha * 0.88;
              b = b * (1 - fireAlpha * 0.88) + 230 * fireAlpha * 0.88;
            } else if (s === 4) {
              // Firebreak (high-contrast pale barrier)
              r = r * (1 - fireAlpha) + 236 * fireAlpha;
              g = g * (1 - fireAlpha) + 240 * fireAlpha;
              b = b * (1 - fireAlpha) + 232 * fireAlpha;
            }
          }

          data[idx] = Math.max(0, Math.min(255, r));
          data[idx + 1] = Math.max(0, Math.min(255, g));
          data[idx + 2] = Math.max(0, Math.min(255, b));
        }
        dctx.putImageData(img, 0, 0);
      }

      // Blit pixel canvas crisp at DPR
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(dynCv, 0, 0, cssSize, cssSize);
      ctx.imageSmoothingEnabled = true;

      // 2. Vector patterns for suppressed (water hatch), firebreaks, and ember outer glow
      if (ly.fire && state) {
        ctx.save();
        // Water-hatch for suppressed cells
        ctx.strokeStyle = `rgba(224, 242, 254, ${0.52 * ly.opacity.fire})`;
        ctx.lineWidth = Math.max(0.8, cellPx * 0.14);
        ctx.beginPath();
        for (let i = 0; i < CELL_COUNT; i++) {
          if (state[i] === 3) {
            const x = (i % G) * cellPx;
            const y = ((i / G) | 0) * cellPx;
            ctx.moveTo(x + cellPx * 0.15, y + cellPx * 0.85);
            ctx.lineTo(x + cellPx * 0.85, y + cellPx * 0.15);
          }
        }
        ctx.stroke();

        // Firebreak distinct diagonal cross-line barrier
        ctx.strokeStyle = `rgba(15, 23, 42, ${0.72 * ly.opacity.fire})`;
        ctx.lineWidth = Math.max(0.9, cellPx * 0.18);
        ctx.beginPath();
        for (let i = 0; i < CELL_COUNT; i++) {
          if (state[i] === 4) {
            const x = (i % G) * cellPx;
            const y = ((i / G) | 0) * cellPx;
            ctx.moveTo(x, y);
            ctx.lineTo(x + cellPx, y + cellPx);
            ctx.moveTo(x + cellPx, y);
            ctx.lineTo(x, y + cellPx);
          }
        }
        ctx.stroke();

        // Animated ember core & visible glow so early small fires read at a glance
        const showBloom = !reducedMotionRef.current && qualityRef.current === "high";
        ctx.fillStyle = showBloom
          ? `rgba(242, 106, 46, ${0.24 + 0.14 * pulse})`
          : "rgba(242, 106, 46, 0.22)";
        for (let i = 0; i < CELL_COUNT; i++) {
          if (state[i] === 1) {
            const x = ((i % G) + 0.5) * cellPx;
            const y = (((i / G) | 0) + 0.5) * cellPx;
            ctx.beginPath();
            ctx.arc(x, y, Math.max(3.6, cellPx * (showBloom ? 0.92 + 0.28 * pulse : 0.85)), 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.fillStyle = `rgba(255, 237, 213, ${0.52 + 0.28 * pulse})`;
        for (let i = 0; i < CELL_COUNT; i++) {
          if (state[i] === 1) {
            const x = ((i % G) + 0.5) * cellPx;
            const y = (((i / G) | 0) + 0.5) * cellPx;
            ctx.beginPath();
            ctx.arc(x, y, Math.max(1.6, cellPx * (0.28 + 0.08 * pulse)), 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }

      // 2b. Ensemble uncertainty shading (muted-violet diagonal ticks where forecast CV > 0.35)
      if (ly.forecast && fc && state && fc.uncertainty > 0.35) {
        ctx.save();
        const uAlpha = Math.min(0.45, (fc.uncertainty - 0.25) * 0.48);
        ctx.strokeStyle = `rgba(155, 130, 243, ${uAlpha.toFixed(3)})`;
        ctx.lineWidth = Math.max(0.6, cellPx * 0.1);
        ctx.beginPath();
        for (let i = 0; i < CELL_COUNT; i += 2) {
          if (state[i] === 0 && fc.data[i] > 28 && fc.data[i] < 190) {
            const x = (i % G) * cellPx;
            const y = ((i / G) | 0) * cellPx;
            ctx.moveTo(x, y + cellPx);
            ctx.lineTo(x + cellPx, y);
          }
        }
        ctx.stroke();
        ctx.restore();
      }

      // 3. Optional ghost perimeter overlay (for What-if before/after)
      if (ghost) {
        ctx.save();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.88)";
        ctx.lineWidth = Math.max(1.2, cellPx * 0.22);
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        for (let i = 0; i < CELL_COUNT; i++) {
          const inGhost = ghost[i] === 1 || ghost[i] === 2;
          if (!inGhost) continue;
          const y = (i / G) | 0;
          const x = i % G;
          const px = x * cellPx;
          const py = y * cellPx;
          if (y === 0 || (ghost[i - G] !== 1 && ghost[i - G] !== 2)) {
            ctx.moveTo(px, py);
            ctx.lineTo(px + cellPx, py);
          }
          if (y === G - 1 || (ghost[i + G] !== 1 && ghost[i + G] !== 2)) {
            ctx.moveTo(px, py + cellPx);
            ctx.lineTo(px + cellPx, py + cellPx);
          }
          if (x === 0 || (ghost[i - 1] !== 1 && ghost[i - 1] !== 2)) {
            ctx.moveTo(px, py);
            ctx.lineTo(px, py + cellPx);
          }
          if (x === G - 1 || (ghost[i + 1] !== 1 && ghost[i + 1] !== 2)) {
            ctx.moveTo(px + cellPx, py);
            ctx.lineTo(px + cellPx, py + cellPx);
          }
        }
        ctx.stroke();
        ctx.restore();
      }

      // 4. Arrival-time isochrone contours (30 min, 1 h, 2 h) when API supplies arrival times
      if (ly.arrival && fc?.arrival && state) {
        const arr = fc.arrival;
        const horizon = fc.horizon ?? 12;
        ctx.save();
        ctx.globalAlpha = ly.opacity.arrival;
        ctx.lineWidth = Math.max(1.2, cellPx * 0.2);

        for (const iso of ISOCHRONES) {
          if (iso.steps > horizon) continue;
          const thr = iso.steps * 10; // arrival encoded as steps * 10
          ctx.strokeStyle = iso.color;
          ctx.setLineDash(iso.dash);
          ctx.beginPath();
          for (let y = 0; y < G; y++) {
            for (let x = 0; x < G; x++) {
              const i = y * G + x;
              const inside = state[i] === 0 && arr[i] <= thr;
              if (!inside) continue;
              const px = x * cellPx;
              const py = y * cellPx;
              if (y > 0 && state[i - G] === 0 && arr[i - G] > thr) {
                ctx.moveTo(px, py);
                ctx.lineTo(px + cellPx, py);
              }
              if (y < G - 1 && state[i + G] === 0 && arr[i + G] > thr) {
                ctx.moveTo(px, py + cellPx);
                ctx.lineTo(px + cellPx, py + cellPx);
              }
              if (x > 0 && state[i - 1] === 0 && arr[i - 1] > thr) {
                ctx.moveTo(px, py);
                ctx.lineTo(px, py + cellPx);
              }
              if (x < G - 1 && state[i + 1] === 0 && arr[i + 1] > thr) {
                ctx.moveTo(px + cellPx, py);
                ctx.lineTo(px + cellPx, py + cellPx);
              }
            }
          }
          ctx.stroke();
        }
        ctx.restore();
      }

      // 5. Optional coordinate grid overlay
      if (ly.grid) {
        ctx.save();
        ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        for (let k = 8; k < G; k += 8) {
          const pPos = k * cellPx;
          ctx.moveTo(pPos, 0);
          ctx.lineTo(pPos, cssSize);
          ctx.moveTo(0, pPos);
          ctx.lineTo(cssSize, pPos);
        }
        ctx.stroke();
        ctx.fillStyle = "rgba(226, 232, 240, 0.7)";
        ctx.font = "600 9px ui-monospace, monospace";
        for (let k = 8; k < G; k += 16) {
          ctx.fillText(String(k), k * cellPx + 2, 10);
          ctx.fillText(String(k), 2, k * cellPx - 2);
        }
        ctx.restore();
      }

      // 6. Settlements (outlined rounded polygon + name tag)
      w.settlements.forEach(([sy, sx, sr], idx) => {
        const cx = (sx + 0.5) * cellPx;
        const cy = (sy + 0.5) * cellPx;
        const rad = (sr + 0.9) * cellPx;
        ctx.save();
        ctx.beginPath();
        const sides = 8;
        for (let s = 0; s < sides; s++) {
          const ang = (s / sides) * Math.PI * 2 + Math.PI / 8;
          const vx = cx + Math.cos(ang) * rad;
          const vy = cy + Math.sin(ang) * rad;
          if (s === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.fillStyle = "rgba(244, 114, 182, 0.14)";
        ctx.strokeStyle = "rgba(244, 114, 182, 0.92)";
        ctx.lineWidth = 1.6;
        ctx.fill();
        ctx.stroke();

        // Dark pill tag
        const label = `S${idx + 1}`;
        ctx.font = "700 10px ui-sans-serif, system-ui, sans-serif";
        const tw = ctx.measureText(label).width;
        const lx = cx - tw / 2 - 4;
        const lyPos = Math.max(4, cy - rad - 15);
        ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
        ctx.strokeStyle = "rgba(244, 114, 182, 0.7)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(lx, lyPos, tw + 8, 14, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#fce7f3";
        ctx.fillText(label, lx + 4, lyPos + 10.5);
        ctx.restore();
      });

      // 7. Bases as flag markers
      w.bases.forEach(([by, bx], idx) => {
        const px = (bx + 0.5) * cellPx;
        const py = (by + 0.5) * cellPx;
        ctx.save();
        ctx.fillStyle = "rgba(15, 23, 42, 0.8)";
        ctx.strokeStyle = "#f8fafc";
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.roundRect(px - 6, py - 6, 12, 12, 3);
        ctx.fill();
        ctx.stroke();
        // Flag pole & pennant
        ctx.strokeStyle = "#e2e8f0";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(px - 2, py + 4);
        ctx.lineTo(px - 2, py - 4.5);
        ctx.stroke();
        ctx.fillStyle = "#38bdf8";
        ctx.beginPath();
        ctx.moveTo(px - 2, py - 4.5);
        ctx.lineTo(px + 4.5, py - 2.2);
        ctx.lineTo(px - 2, py);
        ctx.closePath();
        ctx.fill();

        const label = `BASE ${idx + 1}`;
        ctx.font = "700 9px ui-sans-serif, system-ui, sans-serif";
        const tw = ctx.measureText(label).width;
        const tagY = py - 19;
        ctx.fillStyle = "rgba(15, 23, 42, 0.86)";
        ctx.beginPath();
        ctx.roundRect(px - tw / 2 - 3, Math.max(2, tagY), tw + 6, 12, 3);
        ctx.fill();
        ctx.fillStyle = "#f1f5f9";
        ctx.fillText(label, px - tw / 2, Math.max(11, tagY + 9));
        ctx.restore();
      });

      // 8. Ignitions (initial & user-picked)
      if (p) {
        for (const c of p.res.recording.ignitions) {
          const iy = (c / G) | 0;
          const ix = c % G;
          const px = (ix + 0.5) * cellPx;
          const py = (iy + 0.5) * cellPx;
          ctx.save();
          ctx.strokeStyle = "#fde047";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          for (let a = 0; a < 4; a++) {
            const ang = (a * Math.PI) / 4;
            ctx.moveTo(px - Math.cos(ang) * 5, py - Math.sin(ang) * 5);
            ctx.lineTo(px + Math.cos(ang) * 5, py + Math.sin(ang) * 5);
          }
          ctx.stroke();
          ctx.restore();
        }
      }
      for (const [iy, ix] of igns) {
        ctx.save();
        ctx.strokeStyle = "#fde047";
        ctx.lineWidth = 2;
        ctx.strokeRect(ix * cellPx - 1, iy * cellPx - 1, cellPx + 2, cellPx + 2);
        ctx.restore();
      }

      // 9. Wind flow streamlines (uniform arrow grid removed; flowing particles rendered in step 11a)

      // 10. Units (icons, status ring, glyph, cooldown arc, dashed path + arrowhead, suppressing pulse)
      if (ly.units && p) {
        const track = p.res.recording.track;
        const tr = track[Math.min(f, track.length - 1)];
        const trNext = track[Math.min(nextF, track.length - 1)];
        const units = p.res.recording.units;
        const nU = units.length;

        // First pass: planned dashed paths with arrowheads
        units.forEach((u, i) => {
          const y0 = tr[i * 5];
          const x0 = tr[i * 5 + 1];
          const y1 = trNext[i * 5];
          const x1 = trNext[i * 5 + 1];
          const ty = tr[i * 5 + 3];
          const tx = tr[i * 5 + 4];
          if (ty < 0) return;

          const px = ((x0 + (x1 - x0) * frac) + 0.5) * cellPx;
          const py = ((y0 + (y1 - y0) * frac) + 0.5) * cellPx;
          const tpx = (tx + 0.5) * cellPx;
          const tpy = (ty + 0.5) * cellPx;
          const isSel = selU === u.id || hoveredUnitRef.current === u.id;

          ctx.save();
          ctx.strokeStyle = isSel ? "#ffffff" : "rgba(248, 250, 252, 0.45)";
          ctx.fillStyle = isSel ? "#ffffff" : "rgba(248, 250, 252, 0.55)";
          ctx.lineWidth = isSel ? 2.1 : 1.2;
          ctx.setLineDash([4, 3]);
          if (isSel && !reducedMotionRef.current) {
            ctx.lineDashOffset = -(timeMs * 0.028);
          }
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(tpx, tpy);
          ctx.stroke();
          ctx.setLineDash([]);

          // Arrowhead at target end
          const dLen = Math.hypot(tpx - px, tpy - py);
          if (dLen > 12) {
            const ux = (tpx - px) / dLen;
            const uy = (tpy - py) / dLen;
            const ax = tpx - ux * 5;
            const ay = tpy - uy * 5;
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(ax - ux * 6 + uy * 3.5, ay - uy * 6 - ux * 3.5);
            ctx.lineTo(ax - ux * 6 - uy * 3.5, ay - uy * 6 + ux * 3.5);
            ctx.closePath();
            ctx.fill();
          }

          // Target reticle
          ctx.beginPath();
          ctx.arc(tpx, tpy, isSel ? 5 : 3.5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        });

        // Second pass: unit markers
        units.forEach((u, i) => {
          const y0 = tr[i * 5];
          const x0 = tr[i * 5 + 1];
          const y1 = trNext[i * 5];
          const x1 = trNext[i * 5 + 1];
          const st = tr[i * 5 + 2];
          const stMeta = UNIT_STATUS_META[st] ?? UNIT_STATUS_META[0];
          const px = ((x0 + (x1 - x0) * frac) + 0.5) * cellPx;
          const py = ((y0 + (y1 - y0) * frac) + 0.5) * cellPx;
          const isSel = selU === u.id;
          const cdFrac = dv ? dv.cooldownFrac[f * nU + i] : 0;

          ctx.save();
          // Suppressing pulse animation
          if (st === 2 && !reducedMotionRef.current) {
            const pRad = 9 + pulse * 10;
            ctx.strokeStyle = `rgba(251, 191, 36, ${0.85 * (1 - pulse)})`;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(px, py, pRad, 0, Math.PI * 2);
            ctx.stroke();
          }

          // Selection halo
          if (isSel) {
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.arc(px, py, 15.5, 0, Math.PI * 2);
            ctx.stroke();
          }

          // Cooldown radial arc
          if (cdFrac > 0) {
            ctx.strokeStyle = "#9b82f3";
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.arc(px, py, 12.6, -Math.PI / 2, -Math.PI / 2 + cdFrac * Math.PI * 2);
            ctx.stroke();
          }

          // Unit body (engine = circle, crew = diamond; enlarged for early-run legibility)
          ctx.fillStyle = stMeta.color;
          ctx.strokeStyle = "#080a0f";
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          if (u.type === "engine") {
            ctx.arc(px, py, 9.2, 0, Math.PI * 2);
          } else {
            ctx.moveTo(px, py - 10.6);
            ctx.lineTo(px + 10.6, py);
            ctx.lineTo(px, py + 10.6);
            ctx.lineTo(px - 10.6, py);
            ctx.closePath();
          }
          ctx.fill();
          ctx.stroke();

          // Unit ID label
          ctx.fillStyle = "#080a0f";
          ctx.font = "800 9.5px ui-sans-serif, system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(String(u.id), px, py + 0.5);

          // Tiny status glyph badge on corner
          ctx.fillStyle = "#080a0f";
          ctx.beginPath();
          ctx.arc(px + 9, py - 9, 4.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = stMeta.color;
          ctx.font = "700 7px ui-sans-serif, system-ui, sans-serif";
          ctx.fillText(stMeta.short, px + 9, py - 8.7);
          ctx.restore();
        });
      }

      // 11. Selected & mirrored hovered cell highlights + spread-probability arrows + wind particles + measure line
      // 11a. Pooled wind-flow particle field (density + speed follow wind; bends around cursor)
      if (ly.wind && p) {
        const wxList = p.res.recording.weather;
        const wNow = wxList[Math.min(f, wxList.length - 1)];
        const wNxt = wxList[Math.min(nextF, wxList.length - 1)];
        const dAng = ((((wNxt.dir - wNow.dir) % 360) + 540) % 360) - 180;
        const dirDeg = wNow.dir + dAng * frac;
        const spd = wNow.speed + (wNxt.speed - wNow.speed) * frac;
        const rad = (dirDeg * Math.PI) / 180;
        const stepMag = 0.0008 + spd * 0.00024;
        const vx = Math.sin(rad) * stepMag;
        const vy = -Math.cos(rad) * stepMag;
        const obs = hoverPxRef.current;
        const pool = windPoolRef.current;
        const animateWind = !reducedMotionRef.current && qualityRef.current !== "low";
        const activeCount = Math.min(pool.length, Math.max(18, Math.round(16 + spd * 4.5)));
        const trailMul = Math.max(8, Math.min(18, 7 + spd * 1.1));

        ctx.save();
        ctx.strokeStyle = animateWind ? "rgba(210, 236, 255, 0.56)" : "rgba(210, 236, 255, 0.42)";
        ctx.fillStyle = "rgba(226, 244, 255, 0.72)";
        ctx.lineWidth = Math.max(1.05, 1.3 / Math.sqrt(view.zoom));
        ctx.lineCap = "round";
        ctx.beginPath();
        for (let k = 0; k < activeCount; k++) {
          const pt = pool[k];
          let dx = vx;
          let dy = vy;
          if (animateWind && obs) {
            const ox = pt.x - obs.x / cssSize;
            const oy = pt.y - obs.y / cssSize;
            const d2 = ox * ox + oy * oy;
            if (d2 > 1e-5 && d2 < 0.018) {
              const rep = (0.018 - d2) * 0.055;
              const d = Math.sqrt(d2);
              dx += (ox / d) * rep;
              dy += (oy / d) * rep;
            }
          }
          const px0 = pt.x * cssSize;
          const py0 = pt.y * cssSize;
          if (animateWind) {
            pt.x = (pt.x + dx + 1) % 1;
            pt.y = (pt.y + dy + 1) % 1;
            pt.life += 0.01;
          }
          const px1 = px0 + dx * cssSize * trailMul;
          const py1 = py0 + dy * cssSize * trailMul;
          if (Math.hypot(px1 - px0, py1 - py0) < 42) {
            ctx.moveTo(px0, py0);
            ctx.lineTo(px1, py1);
          }
        }
        ctx.stroke();
        // Tiny dot heads show flow direction without a uniform arrow grid
        ctx.beginPath();
        for (let k = 0; k < activeCount; k++) {
          const pt = pool[k];
          const hx = pt.x * cssSize + vx * cssSize * (animateWind ? trailMul - 1 : trailMul);
          const hy = pt.y * cssSize + vy * cssSize * (animateWind ? trailMul - 1 : trailMul);
          ctx.moveTo(hx + 1.4, hy);
          ctx.arc(hx, hy, 1.35 / Math.sqrt(view.zoom), 0, Math.PI * 2);
        }
        ctx.fill();
        ctx.restore();
      }

      // Active hover, lifted tile, ripple, front glow, and spread arrows are rendered on MapHoverOverlay

      // 11c. Rubber-band measurement tool (Shift+drag)
      const ms = measureRef.current;
      if (ms) {
        const ay = (ms.a / G) | 0;
        const ax = ms.a % G;
        const by = (ms.b / G) | 0;
        const bx = ms.b % G;
        const x1 = (ax + 0.5) * cellPx;
        const y1 = (ay + 0.5) * cellPx;
        const x2 = (bx + 0.5) * cellPx;
        const y2 = (by + 0.5) * cellPx;
        const distCells = Math.hypot(bx - ax, by - ay);
        const distM = Math.round(distCells * (w.meta?.cell_m ?? 100));
        const engSteps = (distCells / (w.unitTypes.engine?.speed ?? 5)).toFixed(1);
        const crewSteps = (distCells / (w.unitTypes.crew?.speed ?? 2.5)).toFixed(1);
        ctx.save();
        ctx.strokeStyle = "#38b8a6";
        ctx.lineWidth = 2 / Math.sqrt(view.zoom);
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "#38b8a6";
        ctx.beginPath();
        ctx.arc(x1, y1, 3.5 / Math.sqrt(view.zoom), 0, Math.PI * 2);
        ctx.arc(x2, y2, 3.5 / Math.sqrt(view.zoom), 0, Math.PI * 2);
        ctx.fill();

        const label = `${distM} m | eng ${engSteps}st | crew ${crewSteps}st`;
        ctx.font = `600 ${Math.max(9, 10 / Math.sqrt(view.zoom))}px ui-monospace, monospace`;
        const tw = ctx.measureText(label).width;
        const mx = (x1 + x2) / 2 - tw / 2 - 4;
        const my = (y1 + y2) / 2 - 18;
        ctx.fillStyle = "rgba(8, 10, 15, 0.9)";
        ctx.strokeStyle = "#38b8a6";
        ctx.lineWidth = 1 / Math.sqrt(view.zoom);
        ctx.beginPath();
        ctx.roundRect(mx, my, tw + 8, 15, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#adf3e8";
        ctx.fillText(label, mx + 4, my + 11);
        ctx.restore();
      }

      if (selC !== null) {
        const sy = (selC / G) | 0;
        const sx = selC % G;
        ctx.save();
        ctx.strokeStyle = "#fde047";
        ctx.lineWidth = 2.2 / Math.sqrt(view.zoom);
        ctx.strokeRect(sx * cellPx - 1, sy * cellPx - 1, cellPx + 2, cellPx + 2);
        ctx.restore();
      }

      // Restore world transform before drawing screen-space HUD (compass, scale, minimap)
      ctx.restore();

      // Minimap viewport rectangle when zoomed > 1.05x
      if (view.zoom > 1.05) {
        const mm = Math.min(84, cssSize * 0.18);
        const mx = cssSize - mm - 10;
        const my = cssSize - mm - 34;
        ctx.save();
        ctx.fillStyle = "rgba(8, 10, 15, 0.85)";
        ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
        ctx.lineWidth = 1;
        ctx.fillRect(mx, my, mm, mm);
        ctx.drawImage(staticCv, mx, my, mm, mm);
        ctx.strokeRect(mx, my, mm, mm);
        const vw = mm / view.zoom;
        const vx = mx + (-view.panX / (cssSize * view.zoom)) * mm;
        const vy = my + (-view.panY / (cssSize * view.zoom)) * mm;
        ctx.strokeStyle = "#f26a2e";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(vx, vy, vw, vw);
        ctx.restore();
      }

      // 12. Compass rose (top-right)
      {
        const rx = cssSize - 26;
        const ry = 26;
        ctx.save();
        ctx.fillStyle = "rgba(15, 23, 42, 0.78)";
        ctx.strokeStyle = "rgba(148, 163, 184, 0.45)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(rx, ry, 18, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // N needle
        ctx.fillStyle = "#f97316";
        ctx.beginPath();
        ctx.moveTo(rx, ry - 12);
        ctx.lineTo(rx - 4, ry + 1);
        ctx.lineTo(rx + 4, ry + 1);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "#94a3b8";
        ctx.beginPath();
        ctx.moveTo(rx, ry + 12);
        ctx.lineTo(rx - 3.5, ry + 1);
        ctx.lineTo(rx + 3.5, ry + 1);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "#f8fafc";
        ctx.font = "800 8px ui-sans-serif, system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("N", rx, ry - 13);
        ctx.restore();
      }

      // 13. Scale bar ("500 m" = 5 cells at 100 m/cell, bottom-left)
      {
        const cells = 5;
        const barW = cells * cellPx;
        const bx = 12;
        const by = cssSize - 16;
        ctx.save();
        ctx.fillStyle = "rgba(15, 23, 42, 0.8)";
        ctx.beginPath();
        ctx.roundRect(bx - 5, by - 16, barW + 10, 22, 4);
        ctx.fill();
        ctx.strokeStyle = "#f8fafc";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(bx, by - 3);
        ctx.lineTo(bx, by);
        ctx.lineTo(bx + barW, by);
        ctx.lineTo(bx + barW, by - 3);
        ctx.stroke();
        ctx.fillStyle = "#f1f5f9";
        ctx.font = "700 10px ui-monospace, monospace";
        ctx.textAlign = "center";
        ctx.fillText(`${cells * (w.meta?.cell_m ?? 100)} m`, bx + barW / 2, by - 6);
        ctx.restore();
      }

      // 14. Optional compact arrival isochrone legend pill (bottom-right)
      if (ly.arrival && fc?.arrival) {
        const lx = cssSize - 118;
        const lyPos = cssSize - 28;
        ctx.save();
        ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
        ctx.beginPath();
        ctx.roundRect(lx, lyPos, 110, 18, 4);
        ctx.fill();
        ctx.font = "600 9px ui-monospace, monospace";
        let ox = lx + 6;
        for (const iso of ISOCHRONES) {
          ctx.strokeStyle = iso.color;
          ctx.lineWidth = 2;
          ctx.setLineDash(iso.dash);
          ctx.beginPath();
          ctx.moveTo(ox, lyPos + 9);
          ctx.lineTo(ox + 10, lyPos + 9);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = "#e2e8f0";
          ctx.fillText(iso.label, ox + 12, lyPos + 12);
          ox += 35;
        }
        ctx.restore();
      }

      // 15. Optional wind direction pill + forecast CV uncertainty pill (top-left)
      if ((ly.wind && p) || (ly.forecast && fc && fc.uncertainty > 0)) {
        const wNow = p ? p.res.recording.weather[Math.min(f, p.res.recording.weather.length - 1)] : null;
        const parts: string[] = [];
        if (ly.wind && wNow) parts.push(`${wNow.speed.toFixed(1)} m/s → ${compass(wNow.dir)}`);
        if (ly.forecast && fc && fc.uncertainty > 0) parts.push(`±CV ${Math.round(fc.uncertainty * 100)}%`);
        const label = parts.join(" · ");
        ctx.save();
        ctx.font = "700 10px ui-monospace, monospace";
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = "rgba(15, 23, 42, 0.84)";
        ctx.strokeStyle = ly.forecast && fc && fc.uncertainty > 0.6 ? "rgba(167, 139, 250, 0.7)" : "rgba(148, 163, 184, 0.35)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(8, 8, tw + 14, 20, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#f8fafc";
        ctx.fillText(label, 15, 21.5);
        ctx.restore();
      }

      ctx.restore();
    };
  }, []);

  // Measure container cleanly with ResizeObserver for crisp DPR rendering
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.max(240, Math.round(el.getBoundingClientRect().width));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      sizeRef.current = { css: w, dpr };
      drawRef.current(performance.now());
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Redraw immediately when React props change
  useEffect(() => {
    drawRef.current(performance.now());
  }, [world, pb, derived, frame, layers, selectedCell, selectedUnit, ignitions, ghostFrame]);

  // Subscribe to imperative frameBus & hoverBus for zero-re-render 60fps updates
  useEffect(() => {
    const unsubs: Array<() => void> = [];
    if (frameBus) {
      unsubs.push(frameBus.subscribe(() => drawRef.current(performance.now())));
    }
    if (hoverBus) {
      unsubs.push(hoverBus.subscribe(() => drawRef.current(performance.now())));
    }
    return () => unsubs.forEach((fn) => fn());
  }, [frameBus, hoverBus]);

  // Lightweight canvas animation loop for ember flicker / wind particles / route dash when visible
  useEffect(() => {
    let rafId = 0;
    const hasBurning = pb ? pb.burning[Math.min(frame, pb.burning.length - 1)] > 0 : false;
    const shouldAnimate =
      !reducedMotionRef.current &&
      quality !== "low" &&
      Boolean(pb) &&
      (hasBurning || layers.wind || hoveredUnitRef.current !== null || frameBus?.isPlaying());
    if (!shouldAnimate) return;

    let last = 0;
    const loop = (ts: number) => {
      if (!document.hidden && ts - last >= 45) {
        last = ts;
        if (!frameBus?.isPlaying()) drawRef.current(ts);
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [pb, frame, frameBus, layers.wind, quality]);

  const cellFromClient = (clientX: number, clientY: number) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return clientToCell(clientX, clientY, r, v.zoom, v.panX, v.panY, G);
  };

  const resetView = () => {
    viewRef.current = { zoom: 1, panX: 0, panY: 0, panVx: 0, panVy: 0 };
    measureRef.current = null;
    regionRef.current = null;
    drawRef.current(performance.now());
    notifyOverlay();
  };

  const updateCursorReadout = (cell: number | null) => {
    if (cell === null || hideTooltip) {
      setCursorReadout("");
      return;
    }
    const { world: w } = propsRef.current;
    const y = (cell / G) | 0;
    const x = cell % G;
    setCursorReadout(`(${y},${x}) ${Math.round(w.layers.elevation[cell])}m ${w.fuelNames[w.layers.fuel[cell]]}`);
  };

  const handleMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === "touch") return;
    const { px, py, cell, lx, ly } = cellFromClient(e.clientX, e.clientY);
    hoverPxRef.current = { x: lx, y: ly };
    const prevCell = localHoverRef.current;
    localHoverRef.current = cell;

    // Handle active drag (pan, measure, or Alt+drag region select)
    const drag = dragRef.current;
    if (drag) {
      if (drag.kind === "pan") {
        viewRef.current.panX = drag.startPanX + (e.clientX - drag.startX);
        viewRef.current.panY = drag.startPanY + (e.clientY - drag.startY);
        drawRef.current(performance.now());
      } else if (drag.kind === "measure") {
        drag.curCell = cell;
        measureRef.current = { a: drag.startCell, b: cell };
        drawRef.current(performance.now());
      } else {
        drag.curCell = cell;
        regionRef.current = { a: drag.startCell, b: cell };
      }
      notifyOverlay();
      return;
    }

    // Check unit hover for animated route highlight + unit popover card
    const { pb: p, layers: lyCfg, frameBus: fBus, frame: propF, world: w } = propsRef.current;
    const f = p ? Math.min(p.frames.length - 1, Math.floor(fBus ? fBus.getFrame() : propF)) : 0;
    const stateArr = p ? p.frames[Math.min(f, p.frames.length - 1)] : null;
    let hUnit: number | null = null;
    if (p && lyCfg.units) {
      const tr = p.res.recording.track[Math.min(f, p.res.recording.track.length - 1)];
      let bd = 1.4;
      p.res.recording.units.forEach((u, i) => {
        const d = Math.hypot(tr[i * 5 + 1] + 0.5 - px, tr[i * 5] + 0.5 - py);
        if (d < bd) { bd = d; hUnit = u.id; }
      });
    }
    hoveredUnitRef.current = hUnit;

    // Connected fire-front highlight when hovering a burning cell
    frontCellsRef.current = stateArr && stateArr[cell] === 1 ? findConnectedFront(stateArr, cell) : [];

    // Feed pointer velocity & cell to shared hover-intent controller
    hoverCtrlRef.current?.pointerMove(e.clientX, e.clientY);
    if (prevCell !== cell) {
      const isAdj = prevCell !== null && Math.abs(((prevCell / G) | 0) - ((cell / G) | 0)) <= 2 && Math.abs((prevCell % G) - (cell % G)) <= 2;
      hoverCtrlRef.current?.enter(cell, { adjacent: isAdj });
      if (hoverBus) hoverBus.setCell(cell);
      updateCursorReadout(cell);
      notifyOverlay();

      const wx = p?.res.recording.weather[Math.min(f, p.res.recording.weather.length - 1)] ?? w.scenario.weather;
      const cy = (cell / G) | 0;
      const cx = cell % G;
      cellSpread.request(cy, cx, wx, (res) => {
        spreadRef.current = res;
        notifyOverlay();
      });
    }
  };

  const handleLeave = () => {
    localHoverRef.current = null;
    hoverPxRef.current = null;
    hoveredUnitRef.current = null;
    dragRef.current = null;
    spreadRef.current = null;
    frontCellsRef.current = [];
    cellSpread.cancel();
    hoverCtrlRef.current?.leave();
    if (hoverBus) hoverBus.setCell(null);
    updateCursorReadout(null);
    notifyOverlay();
  };

  const handleMouseDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || e.pointerType === "touch") return;
    const { cell } = cellFromClient(e.clientX, e.clientY);
    if (e.altKey) {
      dragRef.current = {
        kind: "region",
        startX: e.clientX,
        startY: e.clientY,
        startPanX: viewRef.current.panX,
        startPanY: viewRef.current.panY,
        startCell: cell,
        curCell: cell,
      };
      regionRef.current = { a: cell, b: cell };
      notifyOverlay();
      return;
    }
    if (e.shiftKey) {
      dragRef.current = {
        kind: "measure",
        startX: e.clientX,
        startY: e.clientY,
        startPanX: viewRef.current.panX,
        startPanY: viewRef.current.panY,
        startCell: cell,
        curCell: cell,
      };
      measureRef.current = { a: cell, b: cell };
      drawRef.current(performance.now());
      return;
    }
    if (viewRef.current.zoom > 1.05) {
      dragRef.current = {
        kind: "pan",
        startX: e.clientX,
        startY: e.clientY,
        startPanX: viewRef.current.panX,
        startPanY: viewRef.current.panY,
        startCell: cell,
        curCell: cell,
      };
    }
  };

  const handleMouseUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (d?.kind === "region" && regionRef.current) {
      const { pb: p, frameBus: fBus, frame: propF, world: w } = propsRef.current;
      const f = p ? Math.min(p.frames.length - 1, Math.floor(fBus ? fBus.getFrame() : propF)) : 0;
      const stats = computeRegionStats(regionRef.current.a, regionRef.current.b, w, p ? p.frames[f] : null);
      if (stats.cells > 1 && !hideTooltip) {
        const rect = canvasRef.current?.getBoundingClientRect();
        const anchor = rect
          ? cellToScreenRect((d.curCell / G) | 0, d.curCell % G, rect, viewRef.current.zoom, viewRef.current.panX, viewRef.current.panY, G)
          : null;
        setPopState({ open: true, pinned: true, cell: d.curCell, unitId: null, region: stats, anchor });
      }
      notifyOverlay();
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!canvasRef.current) return;
    e.preventDefault();
    const r = canvasRef.current.getBoundingClientRect();
    const lx = e.clientX - r.left;
    const ly = e.clientY - r.top;
    const v = viewRef.current;
    const nextZoom = Math.max(1, Math.min(5, v.zoom * (e.deltaY < 0 ? 1.18 : 0.85)));
    const scale = nextZoom / v.zoom;
    v.panX = lx - (lx - v.panX) * scale;
    v.panY = ly - (ly - v.panY) * scale;
    v.zoom = nextZoom;
    drawRef.current(performance.now());
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.shiftKey) return;
    const { px, py, cell } = cellFromClient(e.clientX, e.clientY);
    const { pb: p, layers: ly, frameBus: fBus, frame: propF } = propsRef.current;
    const f = p ? Math.min(p.frames.length - 1, Math.floor(fBus ? fBus.getFrame() : propF)) : 0;
    if (p && ly.units && !pickMode) {
      const tr = p.res.recording.track[Math.min(f, p.res.recording.track.length - 1)];
      let best = -1;
      let bd = 1.4;
      p.res.recording.units.forEach((u, i) => {
        const d = Math.hypot(tr[i * 5 + 1] + 0.5 - px, tr[i * 5] + 0.5 - py);
        if (d < bd) {
          bd = d;
          best = u.id;
        }
      });
      if (best >= 0) {
        onUnit(best);
        return;
      }
    }
    kbdCellRef.current = cell;
    onCell(cell);
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const { cell } = cellFromClient(e.clientX, e.clientY);
    setCtxMenu({
      screenX: e.clientX,
      screenY: e.clientY,
      cellY: (cell / G) | 0,
      cellX: cell % G,
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const c = kbdCellRef.current;
    let cy = (c / G) | 0;
    let cx = c % G;
    const step = e.shiftKey ? 5 : 1;
    if (e.key === "ArrowUp") cy = Math.max(0, cy - step);
    else if (e.key === "ArrowDown") cy = Math.min(G - 1, cy + step);
    else if (e.key === "ArrowLeft") cx = Math.max(0, cx - step);
    else if (e.key === "ArrowRight") cx = Math.min(G - 1, cx + step);
    else if (e.key === "+" || e.key === "=") {
      viewRef.current.zoom = Math.min(5, viewRef.current.zoom * 1.25);
      drawRef.current(performance.now());
      notifyOverlay();
      e.preventDefault();
      return;
    } else if (e.key === "-") {
      viewRef.current.zoom = Math.max(1, viewRef.current.zoom * 0.8);
      drawRef.current(performance.now());
      notifyOverlay();
      e.preventDefault();
      return;
    } else if (e.key === "0") {
      resetView();
      e.preventDefault();
      return;
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onCell(c);
      hoverCtrlRef.current?.pin(c);
      return;
    } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      const r = canvasRef.current?.getBoundingClientRect();
      setCtxMenu({
        screenX: (r?.left ?? 100) + ((cx + 0.5) / G) * (r?.width ?? 300),
        screenY: (r?.top ?? 100) + ((cy + 0.5) / G) * (r?.height ?? 300),
        cellY: cy,
        cellX: cx,
      });
      return;
    } else if (e.key === "Escape") {
      measureRef.current = null;
      regionRef.current = null;
      setCtxMenu(null);
      hoverCtrlRef.current?.unpin();
      hoverCtrlRef.current?.forceCloseHover();
      setPopState((p) => ({ ...p, open: false, pinned: false, region: null }));
      drawRef.current(performance.now());
      notifyOverlay();
      return;
    } else {
      return;
    }
    e.preventDefault();
    const next = cy * G + cx;
    kbdCellRef.current = next;
    localHoverRef.current = next;
    const { pb: p, frameBus: fBus, frame: propF, world: w } = propsRef.current;
    const f = p ? Math.min(p.frames.length - 1, Math.floor(fBus ? fBus.getFrame() : propF)) : 0;
    const stateArr = p ? p.frames[Math.min(f, p.frames.length - 1)] : null;
    frontCellsRef.current = stateArr && stateArr[next] === 1 ? findConnectedFront(stateArr, next) : [];
    hoverCtrlRef.current?.enter(next, { immediate: true });
    if (hoverBus) hoverBus.setCell(next);
    const wx = p?.res.recording.weather[Math.min(f, p.res.recording.weather.length - 1)] ?? w.scenario.weather;
    cellSpread.request(cy, cx, wx, (res) => {
      spreadRef.current = res;
      notifyOverlay();
    });
    notifyOverlay();
  };

  return (
    <div
      ref={wrapRef}
      data-cursor="map"
      className={`relative aspect-square w-full overflow-hidden rounded-[10px] border border-white/15 bg-[#07090e] ${className}`}
      style={accentColor ? { boxShadow: `inset 0 0 0 1px ${accentColor}44` } : undefined}
    >
      <canvas
        ref={canvasRef}
        tabIndex={0}
        onClick={(e) => {
          handleClick(e);
          if (!e.shiftKey && !e.altKey) {
            const { cell } = cellFromClient(e.clientX, e.clientY);
            hoverCtrlRef.current?.pin(cell);
          }
        }}
        onDoubleClick={resetView}
        onPointerDown={handleMouseDown}
        onPointerUp={handleMouseUp}
        onPointerMove={handleMove}
        onPointerLeave={handleLeave}
        onWheel={handleWheel}
        onContextMenu={handleContextMenu}
        onKeyDown={handleKeyDown}
        aria-label={badgeText ? `Wildfire simulation map for ${badgeText}. Use arrow keys to move tile cursor (Shift jumps 5), Enter to pin popover, plus/minus to zoom, zero to reset, Shift+drag to measure, Alt+drag to select region.` : "Wildfire simulation map"}
        role="application"
        className={`block h-full w-full focus:outline-none ${pickMode ? "cursor-crosshair" : "cursor-pointer"}`}
      />
      <MapHoverOverlay
        world={world}
        pb={pb}
        getState={getOverlayState}
        subscribe={subscribeOverlay}
        quality={quality}
        reduceEffects={reduceEffects}
      />
      <div className="sr-only" aria-live="polite">
        {popState.open && popState.cell !== null
          ? `Cell ${(popState.cell / G) | 0}, ${popState.cell % G}: ${world.fuelNames[world.layers.fuel[popState.cell]]}, elevation ${Math.round(world.layers.elevation[popState.cell])} m, risk ${world.layers.risk[popState.cell].toFixed(4)}`
          : ""}
      </div>
      {!hideTooltip && (
        <MapTilePopover
          open={popState.open}
          pinned={popState.pinned}
          anchor={popState.anchor}
          cell={popState.cell}
          unitId={popState.unitId}
          region={popState.region}
          frontSize={popState.open && popState.cell !== null && pb ? findConnectedFront(pb.frames[Math.min(frame, pb.frames.length - 1)], popState.cell).length || null : null}
          world={world}
          pb={pb}
          derived={derived}
          frame={frame}
          riskRange={riskRange}
          onMouseEnter={() => hoverCtrlRef.current?.enterPopup()}
          onMouseLeave={() => hoverCtrlRef.current?.leavePopup()}
          onPin={() => hoverCtrlRef.current?.pin()}
          onClose={() => {
            regionRef.current = null;
            hoverCtrlRef.current?.unpin();
            hoverCtrlRef.current?.forceCloseHover();
            setPopState((s) => ({ ...s, open: false, pinned: false, region: null }));
            notifyOverlay();
          }}
          onCopyCoords={(y, x) => {
            navigator.clipboard?.writeText(`(${y}, ${x})`).catch(() => {});
          }}
          onSetIgnition={onSetIgnition}
        />
      )}
      {ghostFrame && ghostLabel && (
        <div className="pointer-events-none absolute top-2 right-14 z-10 rounded border border-white/50 bg-[#080a0f]/85 px-1.5 py-0.5 text-[11px] font-medium text-slate-100">
          -- {ghostLabel}
        </div>
      )}
      <MapContextMenu
        menu={ctxMenu}
        onClose={() => setCtxMenu(null)}
        onInspect={(y, x) => onCell(y * G + x)}
        onSetIgnition={onSetIgnition}
        onCopyCoords={(y, x) => {
          navigator.clipboard?.writeText(`(${y}, ${x})`).catch(() => {});
        }}
        onResetZoom={resetView}
      />
    </div>
  );
}
