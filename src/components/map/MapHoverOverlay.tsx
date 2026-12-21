"use client";
import React, { useEffect, useRef } from "react";
import { crossHighlightBus } from "../fx/hoverBus";
import { GRID_SIZE as G, CELL_COUNT } from "./mapHelpers";
import type { CellSpreadResponse } from "./useCellSpread";
import type { Playback, WorldData } from "../types";

export interface OverlayState {
  cell: number | null;
  frontCells: number[];
  spread: CellSpreadResponse | null;
  region: { a: number; b: number } | null;
  zoom: number;
  panX: number;
  panY: number;
  cssSize: number;
  dpr: number;
  accentColor: string;
  frame: number;
}

interface Props {
  world: WorldData;
  pb: Playback | null;
  getState: () => OverlayState;
  subscribe: (fn: () => void) => () => void;
  quality: "high" | "medium" | "low";
  reduceEffects: boolean;
}

/**
 * Separate overlay canvas stacked directly above MapCanvas.
 * Handles tile lift (1.3x + shadow + top-left rim light), neighbour wave & radius-3 ripple,
 * focus dim (12%), connected fire-front travelling glow, spread arrows, legend highlight,
 * decision chosen/alt target markers, and Alt+drag region rectangle.
 */
export function MapHoverOverlay({
  world,
  pb,
  getState,
  subscribe,
  quality,
  reduceEffects,
}: Props) {
  const cvRef = useRef<HTMLCanvasElement>(null);
  const dimAlphaRef = useRef(0);
  const liftSpringRef = useRef(0);
  const visibleRef = useRef(true);
  const propsRef = useRef({ world, pb, getState, quality, reduceEffects });
  useEffect(() => {
    propsRef.current = { world, pb, getState, quality, reduceEffects };
  });

  // Pause overlay drawing when offscreen via IntersectionObserver
  useEffect(() => {
    const cv = cvRef.current;
    if (!cv || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        visibleRef.current = entries.some((e) => e.isIntersecting);
      },
      { threshold: 0.01 },
    );
    io.observe(cv);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    let needsDraw = true;

    const wake = () => {
      needsDraw = true;
    };

    const unsubMain = subscribe(wake);
    const unsubCross = crossHighlightBus.subscribe(wake);

    const draw = (now: number) => {
      rafId = requestAnimationFrame(draw);
      if (document.hidden || !visibleRef.current) return;

      const cv = cvRef.current;
      if (!cv) return;
      const dt = Math.min(64, Math.max(1, now - lastTs));
      lastTs = now;

      const { world: w, pb: p, getState: gs, quality: q, reduceEffects: red } = propsRef.current;
      const s = gs();
      const ch = crossHighlightBus.getState();
      const hasLegend = ch.legend !== null;
      const hasDecision = ch.decisionTargets.length > 0;
      const hasTarget = s.cell !== null || s.region !== null || hasLegend || hasDecision;

      // Animate focus dim (12% restored over ~200 ms) and tile lift spring
      const targetDim = s.cell !== null || hasLegend ? 0.12 : 0;
      const targetLift = s.cell !== null ? 1 : 0;
      if (red || q === "low") {
        dimAlphaRef.current = targetDim;
        liftSpringRef.current = targetLift;
      } else {
        const rate = dt / 180;
        dimAlphaRef.current += (targetDim - dimAlphaRef.current) * Math.min(1, rate * 2.2);
        liftSpringRef.current += (targetLift - liftSpringRef.current) * Math.min(1, rate * 3.4);
      }

      const animating =
        Math.abs(dimAlphaRef.current - targetDim) > 0.004 ||
        Math.abs(liftSpringRef.current - targetLift) > 0.006 ||
        (s.frontCells.length > 0 && !red && q === "high");

      if (!needsDraw && !animating && !hasTarget) return;
      needsDraw = false;

      const pxSize = Math.max(1, Math.round(s.cssSize * s.dpr));
      if (cv.width !== pxSize || cv.height !== pxSize) {
        cv.width = pxSize;
        cv.height = pxSize;
      }
      const ctx = cv.getContext("2d");
      if (!ctx) return;

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);

      if (dimAlphaRef.current < 0.003 && !hasTarget) return;

      ctx.save();
      ctx.scale(s.dpr, s.dpr);

      // Focus dim across map while hovering a tile or legend entry
      if (dimAlphaRef.current > 0.003) {
        ctx.fillStyle = `rgba(4, 6, 10, ${dimAlphaRef.current.toFixed(3)})`;
        ctx.fillRect(0, 0, s.cssSize, s.cssSize);
      }

      ctx.translate(s.panX, s.panY);
      ctx.scale(s.zoom, s.zoom);

      const cellPx = s.cssSize / G;
      const stateArr = p ? p.frames[Math.min(s.frame, p.frames.length - 1)] : null;

      // Legend hover highlight: light up matching cells across map
      if (hasLegend && ch.legend) {
        ctx.save();
        const kind = ch.legend;
        if (kind === "settlement") {
          ctx.strokeStyle = "#f26a2e";
          ctx.fillStyle = "rgba(244, 114, 182, 0.35)";
          ctx.lineWidth = 2.2 / Math.sqrt(s.zoom);
          w.settlements.forEach(([sy, sx, sr]) => {
            ctx.beginPath();
            ctx.arc((sx + 0.5) * cellPx, (sy + 0.5) * cellPx, (sr + 1.1) * cellPx, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          });
        } else if (kind === "base") {
          ctx.strokeStyle = "#4ea1d9";
          ctx.fillStyle = "rgba(78, 161, 217, 0.38)";
          ctx.lineWidth = 2 / Math.sqrt(s.zoom);
          w.bases.forEach(([by, bx]) => {
            ctx.beginPath();
            ctx.arc((bx + 0.5) * cellPx, (by + 0.5) * cellPx, cellPx * 1.4, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          });
        } else if (kind === "risk") {
          ctx.fillStyle = "rgba(245, 190, 60, 0.42)";
          let rmax = 0;
          for (let i = 0; i < CELL_COUNT; i++) if (w.layers.fuel[i] !== 0 && w.layers.risk[i] > rmax) rmax = w.layers.risk[i];
          const thr = rmax * 0.6;
          for (let i = 0; i < CELL_COUNT; i++) {
            if (w.layers.fuel[i] !== 0 && w.layers.risk[i] >= thr) {
              ctx.fillRect((i % G) * cellPx, ((i / G) | 0) * cellPx, cellPx, cellPx);
            }
          }
        } else if (stateArr) {
          const matchCode =
            kind === "burning" ? 1 : kind === "burnt" ? 2 : kind === "suppressed" ? 3 : kind === "firebreak" ? 4 : -1;
          if (matchCode >= 0) {
            ctx.fillStyle =
              matchCode === 1 ? "rgba(255, 140, 66, 0.62)" : matchCode === 3 ? "rgba(78, 161, 217, 0.72)" : matchCode === 4 ? "rgba(241, 245, 249, 0.75)" : "rgba(180, 188, 204, 0.48)";
            for (let i = 0; i < CELL_COUNT; i++) {
              if (stateArr[i] === matchCode) {
                ctx.fillRect((i % G) * cellPx, ((i / G) | 0) * cellPx, cellPx, cellPx);
              }
            }
          }
        }
        ctx.restore();
      }

      // Decision card target highlights (chosen + best alternative)
      if (hasDecision) {
        ctx.save();
        for (const dtgt of ch.decisionTargets) {
          const px = (dtgt.x + 0.5) * cellPx;
          const py = (dtgt.y + 0.5) * cellPx;
          const isChosen = dtgt.role === "chosen";
          ctx.strokeStyle = isChosen ? "#38b8a6" : "#9b82f3";
          ctx.fillStyle = isChosen ? "rgba(56, 184, 166, 0.28)" : "rgba(155, 130, 243, 0.24)";
          ctx.lineWidth = (isChosen ? 2.4 : 1.8) / Math.sqrt(s.zoom);
          if (!isChosen) ctx.setLineDash([3, 2]);
          ctx.beginPath();
          ctx.arc(px, py, Math.max(8, cellPx * 1.45), 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.restore();
      }

      // Connected fire-front travelling glow when hovering a burning cell
      if (s.frontCells.length > 0 && s.cell !== null) {
        ctx.save();
        const wave = red || q !== "high" ? 0.55 : 0.45 + 0.3 * Math.sin(now * 0.008);
        ctx.fillStyle = `rgba(255, 140, 66, ${(0.22 + wave * 0.25).toFixed(3)})`;
        ctx.strokeStyle = `rgba(255, 224, 160, ${(0.55 + wave * 0.35).toFixed(3)})`;
        ctx.lineWidth = 1.1 / Math.sqrt(s.zoom);
        for (let i = 0; i < s.frontCells.length; i++) {
          const fc = s.frontCells[i];
          const fx = (fc % G) * cellPx;
          const fy = ((fc / G) | 0) * cellPx;
          ctx.fillRect(fx, fy, cellPx, cellPx);
          ctx.strokeRect(fx, fy, cellPx, cellPx);
        }
        ctx.restore();
      }

      // Hovered tile reaction: neighbour ripple (high tier only) + lifted tile (high/medium) + outline
      if (s.cell !== null) {
        const hy = (s.cell / G) | 0;
        const hx = s.cell % G;
        const lift = liftSpringRef.current;
        const isBurning = stateArr ? stateArr[s.cell] === 1 : false;

        // Radius-3 ripple + 8-neighbour 0.1x lift on high tier only
        if (!red && q === "high") {
          for (let dy = -3; dy <= 3; dy++) {
            for (let dx = -3; dx <= 3; dx++) {
              if (dy === 0 && dx === 0) continue;
              const ny = hy + dy;
              const nx = hx + dx;
              if (ny < 0 || nx < 0 || ny >= G || nx >= G) continue;
              const dist = Math.hypot(dy, dx);
              if (dist > 3.1) continue;
              const isAdj = Math.abs(dy) <= 1 && Math.abs(dx) <= 1;
              const fade = Math.max(0, 1 - dist / 3.2) * lift;
              if (isAdj) {
                const sc = 1 + 0.1 * lift;
                const sz = cellPx * sc;
                const px = (nx + 0.5) * cellPx - sz * 0.5;
                const py = (ny + 0.5) * cellPx - sz * 0.5;
                ctx.fillStyle = `rgba(255, 255, 255, ${(0.085 * fade).toFixed(3)})`;
                ctx.fillRect(px, py, sz, sz);
              } else {
                ctx.fillStyle = `rgba(255, 255, 255, ${(0.04 * fade).toFixed(3)})`;
                ctx.fillRect(nx * cellPx, ny * cellPx, cellPx, cellPx);
              }
            }
          }
        }

        // Lifted center tile (1.3x scale on high/medium, crisp outline only on low/reduced)
        const sc = red || q === "low" ? 1 : 1 + 0.3 * lift;
        const sz = cellPx * sc;
        const px = (hx + 0.5) * cellPx - sz * 0.5;
        const py = (hy + 0.5) * cellPx - sz * 0.5;

        if (!red && q !== "low") {
          // Soft cast shadow away from fixed top-left light source
          ctx.fillStyle = `rgba(0, 0, 0, ${(0.42 * lift).toFixed(3)})`;
          ctx.fillRect(px + 2.5 * lift, py + 3.0 * lift, sz, sz);
          // Slight brightening plate
          ctx.fillStyle = isBurning
            ? `rgba(255, 130, 50, ${(0.28 * lift).toFixed(3)})`
            : `rgba(238, 241, 246, ${(0.18 * lift).toFixed(3)})`;
          ctx.fillRect(px, py, sz, sz);
          // Top-left rim light
          ctx.strokeStyle = `rgba(255, 255, 255, ${(0.78 * lift).toFixed(3)})`;
          ctx.lineWidth = 1.25 / Math.sqrt(s.zoom);
          ctx.beginPath();
          ctx.moveTo(px, py + sz);
          ctx.lineTo(px, py);
          ctx.lineTo(px + sz, py);
          ctx.stroke();
        }

        // Strategy / burning accent outline
        ctx.strokeStyle = isBurning ? "#ff8c42" : s.accentColor;
        ctx.lineWidth = (isBurning ? 2.2 : 1.8) / Math.sqrt(s.zoom);
        ctx.strokeRect(px, py, sz, sz);

        // 8 outgoing real spread-probability arrows
        const sp = s.spread;
        if (sp && sp.cell.y === hy && sp.cell.x === hx) {
          const cx = (hx + 0.5) * cellPx;
          const cy = (hy + 0.5) * cellPx;
          for (const nb of sp.neighbours) {
            if (!nb.inBounds || nb.p <= 0.002) continue;
            const len = Math.max(cellPx * 0.55, Math.min(cellPx * 2.4, cellPx * (0.55 + nb.p * 3.8)));
            const dLen = Math.hypot(nb.dx, nb.dy);
            const ux = nb.dx / dLen;
            const uy = nb.dy / dLen;
            const ex = cx + ux * len;
            const ey = cy + uy * len;
            const alpha = Math.max(0.35, Math.min(1, 0.32 + nb.p * 1.4));
            ctx.globalAlpha = alpha;
            ctx.strokeStyle = nb.p > 0.25 ? "#f26a2e" : nb.p > 0.1 ? "#e5a93c" : "#4ea1d9";
            ctx.fillStyle = ctx.strokeStyle;
            ctx.lineWidth = Math.max(1.2, (1.2 + nb.p * 2.5) / Math.sqrt(s.zoom));
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.lineTo(ex, ey);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(ex, ey, Math.max(1.8, 2.4 / Math.sqrt(s.zoom)), 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = 1;
        }
      }

      // Region drag-select rectangle (Alt+drag)
      if (s.region) {
        const y0 = Math.min((s.region.a / G) | 0, (s.region.b / G) | 0);
        const y1 = Math.max((s.region.a / G) | 0, (s.region.b / G) | 0);
        const x0 = Math.min(s.region.a % G, s.region.b % G);
        const x1 = Math.max(s.region.a % G, s.region.b % G);
        const rx = x0 * cellPx;
        const ry = y0 * cellPx;
        const rw = (x1 - x0 + 1) * cellPx;
        const rh = (y1 - y0 + 1) * cellPx;
        ctx.fillStyle = "rgba(78, 161, 217, 0.18)";
        ctx.strokeStyle = "#4ea1d9";
        ctx.lineWidth = 1.6 / Math.sqrt(s.zoom);
        ctx.setLineDash([4, 2]);
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeRect(rx, ry, rw, rh);
        ctx.setLineDash([]);
      }

      ctx.restore();
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      unsubMain();
      unsubCross();
    };
  }, [subscribe]);

  return (
    <canvas
      ref={cvRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}
