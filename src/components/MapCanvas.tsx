"use client";
import React, { useEffect, useRef } from "react";
import {
  CELL_COUNT,
  forecastAtFrame,
  GRID_SIZE as G,
  type LayerConfig,
  type PlaybackDerived,
} from "./map/mapHelpers";
import type { Playback, WorldData } from "./types";
import { compass, UNIT_STATUS_META } from "./ui";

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
  [82, 96, 114],   // 0 non-burnable (slate rock/water)
  [178, 184, 88],  // 1 grass
  [118, 144, 78],  // 2 shrub
  [44, 94, 58],    // 3 forest
  [184, 132, 206], // 4 settlement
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
  for (let i = 0; i < CELL_COUNT; i++) {
    const ev = L.elevation[i];
    if (ev < emin) emin = ev;
    if (ev > emax) emax = ev;
  }
  const eRange = Math.max(1, emax - emin);

  for (let i = 0; i < CELL_COUNT; i++) {
    const y = (i / G) | 0;
    const x = i % G;
    const e = (L.elevation[i] - emin) / eRange;

    // Soft NW-lit hillshade using central differences
    const xl = x > 0 ? L.elevation[i - 1] : L.elevation[i];
    const xr = x < G - 1 ? L.elevation[i + 1] : L.elevation[i];
    const yu = y > 0 ? L.elevation[i - G] : L.elevation[i];
    const yd = y < G - 1 ? L.elevation[i + G] : L.elevation[i];
    const gx = (xr - xl) * 0.5;
    const gy = (yd - yu) * 0.5;
    const shade = 0.8 + Math.max(-0.32, Math.min(0.32, (-gx - gy) / 38));

    let r = 24;
    let g = 34;
    let b = 50;

    if (layers.terrain) {
      const ta = layers.opacity.terrain;
      const tr = (54 + 124 * e) * shade;
      const tg = (66 + 114 * e) * shade;
      const tb = (62 + 94 * e) * shade;
      r = r * (1 - ta) + tr * ta;
      g = g * (1 - ta) + tg * ta;
      b = b * (1 - ta) + tb * ta;
    }

    if (layers.fuel) {
      const fa = layers.opacity.fuel;
      const [fr, fg, fb] = FUEL_RGB[L.fuel[i]] ?? FUEL_RGB[0];
      const sh = layers.terrain ? shade : 1;
      r = r * (1 - fa) + fr * sh * fa;
      g = g * (1 - fa) + fg * sh * fa;
      b = b * (1 - fa) + fb * sh * fa;
    }

    if (layers.risk) {
      const rk = L.risk[i];
      const ra = Math.min(0.9, rk * layers.opacity.risk);
      // Colour-blind-safe warm amber-to-magenta susceptibility ramp
      const rr = 250;
      const rg = 204 - 148 * rk;
      const rb = 36 + 74 * rk * rk;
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
  className = "",
  hideTooltip = false,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const staticRef = useRef<HTMLCanvasElement | null>(null);
  const dynRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef<{ css: number; dpr: number }>({ css: 512, dpr: 1 });
  const localHoverRef = useRef<number | null>(null);
  const reducedMotionRef = useRef(false);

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

  // Track prefers-reduced-motion
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotionRef.current = mq.matches;
    const onChange = (e: MediaQueryListEvent) => {
      reducedMotionRef.current = e.matches;
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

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

        // Subtle animated ember core & soft glow for burning cells
        ctx.fillStyle = `rgba(255, 237, 213, ${0.42 + 0.3 * pulse})`;
        for (let i = 0; i < CELL_COUNT; i++) {
          if (state[i] === 1) {
            const x = ((i % G) + 0.5) * cellPx;
            const y = (((i / G) | 0) + 0.5) * cellPx;
            ctx.beginPath();
            ctx.arc(x, y, Math.max(1.2, cellPx * (0.22 + 0.08 * pulse)), 0, Math.PI * 2);
            ctx.fill();
          }
        }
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

      // 9. Wind arrows field (larger sparse arrows scaled by speed)
      if (ly.wind && p) {
        const wxList = p.res.recording.weather;
        const wNow = wxList[Math.min(f, wxList.length - 1)];
        const wNxt = wxList[Math.min(nextF, wxList.length - 1)];
        // Smooth shortest-arc wind interpolation during playback
        const dAng = ((((wNxt.dir - wNow.dir) % 360) + 540) % 360) - 180;
        const dirDeg = wNow.dir + dAng * frac;
        const spd = wNow.speed + (wNxt.speed - wNow.speed) * frac;
        const rad = (dirDeg * Math.PI) / 180;
        const dx = Math.sin(rad);
        const dy = -Math.cos(rad);
        const len = Math.max(12, Math.min(34, 10 + spd * 2.1));

        ctx.save();
        ctx.strokeStyle = "rgba(248, 250, 252, 0.72)";
        ctx.fillStyle = "rgba(248, 250, 252, 0.78)";
        ctx.lineWidth = 1.6;
        for (let gy = 10; gy < G; gy += 15) {
          for (let gx = 10; gx < G; gx += 15) {
            const cx = gx * cellPx;
            const cy = gy * cellPx;
            const sx0 = cx - (dx * len) / 2;
            const sy0 = cy - (dy * len) / 2;
            const ex = cx + (dx * len) / 2;
            const ey = cy + (dy * len) / 2;
            ctx.beginPath();
            ctx.moveTo(sx0, sy0);
            ctx.lineTo(ex, ey);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(ex, ey);
            ctx.lineTo(ex - dx * 6.5 + dy * 3.8, ey - dy * 6.5 - dx * 3.8);
            ctx.lineTo(ex - dx * 6.5 - dy * 3.8, ey - dy * 6.5 + dx * 3.8);
            ctx.closePath();
            ctx.fill();
          }
        }
        ctx.restore();
      }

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
          const isSel = selU === u.id;

          ctx.save();
          ctx.strokeStyle = isSel ? "#ffffff" : "rgba(248, 250, 252, 0.45)";
          ctx.fillStyle = isSel ? "#ffffff" : "rgba(248, 250, 252, 0.55)";
          ctx.lineWidth = isSel ? 2 : 1.2;
          ctx.setLineDash([4, 3]);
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
            ctx.arc(px, py, 13, 0, Math.PI * 2);
            ctx.stroke();
          }

          // Cooldown radial arc
          if (cdFrac > 0) {
            ctx.strokeStyle = "#a78bfa";
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.arc(px, py, 10.5, -Math.PI / 2, -Math.PI / 2 + cdFrac * Math.PI * 2);
            ctx.stroke();
          }

          // Unit body (engine = circle, crew = diamond)
          ctx.fillStyle = stMeta.color;
          ctx.strokeStyle = "#0f172a";
          ctx.lineWidth = 2;
          ctx.beginPath();
          if (u.type === "engine") {
            ctx.arc(px, py, 7.5, 0, Math.PI * 2);
          } else {
            ctx.moveTo(px, py - 8.5);
            ctx.lineTo(px + 8.5, py);
            ctx.lineTo(px, py + 8.5);
            ctx.lineTo(px - 8.5, py);
            ctx.closePath();
          }
          ctx.fill();
          ctx.stroke();

          // Unit ID label
          ctx.fillStyle = "#0f172a";
          ctx.font = "800 9px ui-sans-serif, system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(String(u.id), px, py + 0.5);

          // Tiny status glyph badge on corner
          ctx.fillStyle = "#0f172a";
          ctx.beginPath();
          ctx.arc(px + 7.5, py - 7.5, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = stMeta.color;
          ctx.font = "700 7px ui-sans-serif, system-ui, sans-serif";
          ctx.fillText(stMeta.short, px + 7.5, py - 7.2);
          ctx.restore();
        });
      }

      // 11. Selected & mirrored hovered cell highlights
      const hovC = hBus ? hBus.getCell() : localHoverRef.current;
      if (hovC !== null) {
        const hy = (hovC / G) | 0;
        const hx = hovC % G;
        ctx.save();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(hx * cellPx, hy * cellPx, cellPx, cellPx);
        ctx.restore();
      }
      if (selC !== null) {
        const sy = (selC / G) | 0;
        const sx = selC % G;
        ctx.save();
        ctx.strokeStyle = "#fde047";
        ctx.lineWidth = 2.2;
        ctx.strokeRect(sx * cellPx - 1, sy * cellPx - 1, cellPx + 2, cellPx + 2);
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

  // Lightweight canvas animation loop for ember flicker / suppressing pulse when visible
  useEffect(() => {
    let rafId = 0;
    const hasBurning = pb ? pb.burning[Math.min(frame, pb.burning.length - 1)] > 0 : false;
    const shouldAnimate = !reducedMotionRef.current && Boolean(pb) && (hasBurning || frameBus?.isPlaying());
    if (!shouldAnimate) return;

    let last = 0;
    const loop = (ts: number) => {
      if (ts - last >= 50) { // ~20fps ambient glow when paused; frameBus drives 60fps during playback
        last = ts;
        if (!frameBus?.isPlaying()) drawRef.current(ts);
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [pb, frame, frameBus]);

  const cellFromEvent = (e: React.MouseEvent<HTMLCanvasElement>): { px: number; py: number; cell: number } => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * G;
    const py = ((e.clientY - r.top) / r.height) * G;
    const cx = Math.max(0, Math.min(G - 1, Math.floor(px)));
    const cy = Math.max(0, Math.min(G - 1, Math.floor(py)));
    return { px, py, cell: cy * G + cx };
  };

  const updateTooltip = (cell: number | null, clientX?: number, clientY?: number) => {
    const tip = tooltipRef.current;
    const wrap = wrapRef.current;
    if (!tip || !wrap) return;
    if (cell === null || hideTooltip || clientX === undefined || clientY === undefined) {
      tip.style.opacity = "0";
      return;
    }
    const { world: w, pb: p, frameBus: fBus, frame: propF } = propsRef.current;
    const f = p ? Math.min(p.frames.length - 1, Math.floor(fBus ? fBus.getFrame() : propF)) : 0;
    const y = (cell / G) | 0;
    const x = cell % G;
    const fc = p ? forecastAtFrame(p, f) : null;
    const stName = p ? w.stateNames[p.frames[f][cell]] : "unburned";
    const bp = fc ? `${Math.round((fc.data[cell] / 255) * 100)}%` : "–";
    const arrRaw = fc?.arrival?.[cell];
    const arrTxt =
      arrRaw === undefined ? "–" : arrRaw === 255 ? ">H" : `${Math.round(arrRaw)} min`;

    tip.textContent =
      `(${y}, ${x}) · ${w.fuelNames[w.layers.fuel[cell]]} · ${stName}\n` +
      `elev ${w.layers.elevation[cell]} m · slope ${w.layers.slope[cell]}° · flam ${w.layers.flam[cell].toFixed(2)}\n` +
      `risk ${w.layers.risk[cell].toFixed(2)} · burnProb ${bp} · arr ${arrTxt}`;

    const wr = wrap.getBoundingClientRect();
    const ox = Math.min(wr.width - 230, Math.max(6, clientX - wr.left + 12));
    const oy = Math.min(wr.height - 64, Math.max(6, clientY - wr.top + 12));
    tip.style.transform = `translate(${ox}px, ${oy}px)`;
    tip.style.opacity = "1";
  };

  const handleMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { cell } = cellFromEvent(e);
    localHoverRef.current = cell;
    if (hoverBus) hoverBus.setCell(cell);
    else drawRef.current(performance.now());
    updateTooltip(cell, e.clientX, e.clientY);
  };

  const handleLeave = () => {
    localHoverRef.current = null;
    if (hoverBus) hoverBus.setCell(null);
    else drawRef.current(performance.now());
    updateTooltip(null);
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { px, py, cell } = cellFromEvent(e);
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
    onCell(cell);
  };

  return (
    <div
      ref={wrapRef}
      className={`relative aspect-square w-full overflow-hidden rounded-[10px] border border-slate-700/90 bg-slate-950 ${className}`}
      style={accentColor ? { boxShadow: `inset 0 0 0 1px ${accentColor}44` } : undefined}
    >
      <canvas
        ref={canvasRef}
        onClick={handleClick}
        onMouseMove={handleMove}
        onMouseLeave={handleLeave}
        aria-label={badgeText ? `Wildfire simulation map for ${badgeText}` : "Wildfire simulation map"}
        role="img"
        className={`block h-full w-full ${pickMode ? "cursor-crosshair" : "cursor-pointer"}`}
      />
      {!hideTooltip && (
        <div
          ref={tooltipRef}
          className="pointer-events-none absolute top-0 left-0 z-20 rounded-[8px] border border-slate-600/90 bg-slate-950/92 px-2.5 py-1.5 font-mono text-[11px] leading-snug whitespace-pre text-slate-100 opacity-0 shadow-xl transition-opacity duration-75"
        />
      )}
      {ghostFrame && ghostLabel && (
        <div className="pointer-events-none absolute top-2 right-14 z-10 rounded border border-white/50 bg-slate-950/80 px-1.5 py-0.5 text-[11px] font-medium text-slate-100">
          -- {ghostLabel}
        </div>
      )}
    </div>
  );
}
