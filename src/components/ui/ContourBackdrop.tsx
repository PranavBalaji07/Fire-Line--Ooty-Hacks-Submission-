"use client";
import React, { useEffect, useRef } from "react";

interface Props {
  elevation?: number[];
  grid?: number;
  levels?: number;
  opacity?: number;
  className?: string;
  parallaxStrength?: number;
  reduceEffects?: boolean;
}

/**
 * Marching-squares topographic contour backdrop rendered directly from the active
 * world's real elevation array. Draws once per elevation array change to canvas.
 */
export default function ContourBackdrop({
  elevation,
  grid = 64,
  levels = 10,
  opacity = 0.22,
  className = "",
  parallaxStrength = 0,
  reduceEffects = false,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;

    const w = 1024;
    const h = 1024;
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    ctx.clearRect(0, 0, w, h);

    if (!elevation || elevation.length !== grid * grid) {
      // Subtle geometric latitude grid fallback while world loads
      ctx.strokeStyle = "rgba(152, 162, 179, 0.16)";
      ctx.lineWidth = 1;
      for (let i = 1; i < 12; i++) {
        const y = (i / 12) * h;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      return;
    }

    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < elevation.length; i++) {
      const v = elevation[i];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const span = Math.max(1e-3, max - min);
    const sx = w / (grid - 1);
    const sy = h / (grid - 1);

    const interp = (a: number, b: number, thr: number) => {
      const d = b - a;
      if (Math.abs(d) < 1e-6) return 0.5;
      return Math.max(0, Math.min(1, (thr - a) / d));
    };

    for (let li = 1; li < levels; li++) {
      const thr = min + (li / levels) * span;
      const major = li % 3 === 0;
      ctx.strokeStyle = major
        ? "rgba(242, 106, 46, 0.30)"
        : "rgba(152, 162, 179, 0.28)";
      ctx.lineWidth = major ? 1.25 : 0.75;
      ctx.beginPath();

      for (let y = 0; y < grid - 1; y++) {
        for (let x = 0; x < grid - 1; x++) {
          const tl = elevation[y * grid + x];
          const tr = elevation[y * grid + x + 1];
          const br = elevation[(y + 1) * grid + x + 1];
          const bl = elevation[(y + 1) * grid + x];

          const mask =
            (tl >= thr ? 8 : 0) |
            (tr >= thr ? 4 : 0) |
            (br >= thr ? 2 : 0) |
            (bl >= thr ? 1 : 0);
          if (mask === 0 || mask === 15) continue;

          const top: [number, number] = [(x + interp(tl, tr, thr)) * sx, y * sy];
          const right: [number, number] = [(x + 1) * sx, (y + interp(tr, br, thr)) * sy];
          const bot: [number, number] = [(x + interp(bl, br, thr)) * sx, (y + 1) * sy];
          const left: [number, number] = [x * sx, (y + interp(tl, bl, thr)) * sy];

          const seg = (a: [number, number], b: [number, number]) => {
            ctx.moveTo(a[0], a[1]);
            ctx.lineTo(b[0], b[1]);
          };

          switch (mask) {
            case 1:
            case 14:
              seg(left, bot);
              break;
            case 2:
            case 13:
              seg(bot, right);
              break;
            case 3:
            case 12:
              seg(left, right);
              break;
            case 4:
            case 11:
              seg(top, right);
              break;
            case 5:
              seg(left, top);
              seg(bot, right);
              break;
            case 6:
            case 9:
              seg(top, bot);
              break;
            case 7:
            case 8:
              seg(left, top);
              break;
            case 10:
              seg(left, bot);
              seg(top, right);
              break;
            default:
              break;
          }
        }
      }
      ctx.stroke();
    }
  }, [elevation, grid, levels]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || reduceEffects || parallaxStrength <= 0) {
      if (cv) cv.style.transform = "scale(1.04)";
      return;
    }
    const mq = window.matchMedia("(pointer: fine)");
    if (!mq.matches) return;
    const onMove = (e: PointerEvent) => {
      const nx = e.clientX / window.innerWidth - 0.5;
      const ny = e.clientY / window.innerHeight - 0.5;
      const tx = -nx * parallaxStrength;
      const ty = -ny * parallaxStrength;
      cv.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(1.06)`;
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [parallaxStrength, reduceEffects]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none select-none object-cover ${className}`}
      style={{ opacity, transition: "transform 180ms cubic-bezier(0, 0, 0.2, 1)" }}
    />
  );
}
