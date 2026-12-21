"use client";
import { useEffect, useRef } from "react";
import { useFx } from "./FxProvider";

interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
}

const MAX_PARTICLES = 60;

interface Props {
  windDirDeg?: number;
  windSpeed?: number;
  className?: string;
}

/**
 * Pooled ember particle trail (max 60 particles, zero per-frame allocations).
 * Intended strictly for the Overview hero surface; pauses when offscreen or hidden.
 */
export default function EmberTrail({ windDirDeg = 90, windSpeed = 6, className = "" }: Props) {
  const { reduceEffects, quality, finePointer } = useFx();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const windRef = useRef({ dir: windDirDeg, speed: windSpeed });
  useEffect(() => {
    windRef.current = { dir: windDirDeg, speed: windSpeed };
  }, [windDirDeg, windSpeed]);

  const enabled = !reduceEffects && quality !== "low";

  useEffect(() => {
    if (!enabled) return;
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;

    // Pre-allocate fixed pool of 60 particles (zero per-frame heap allocation)
    const pool: Particle[] = Array.from({ length: MAX_PARTICLES }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 1,
      size: 1.5,
    }));
    let cursorIdx = 0;
    let visible = true;
    let raf = 0;
    let alive = true;
    let lastTs = performance.now();
    let ambientTimer = 0;

    const resize = () => {
      const r = cv.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.max(1, Math.round(r.width * dpr));
      cv.height = Math.max(1, Math.round(r.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const spawn = (x: number, y: number, fast: boolean) => {
      const p = pool[cursorIdx];
      cursorIdx = (cursorIdx + 1) % MAX_PARTICLES;
      const rad = (windRef.current.dir * Math.PI) / 180;
      const wScale = Math.min(18, 4 + windRef.current.speed * 1.4);
      p.active = true;
      p.x = x;
      p.y = y;
      p.vx = Math.sin(rad) * wScale * 0.65 + (Math.random() - 0.5) * (fast ? 26 : 12);
      p.vy = -14 - Math.random() * 24 + -Math.cos(rad) * wScale * 0.15;
      p.life = 0;
      p.maxLife = 0.7 + Math.random() * 1.1;
      p.size = 1.2 + Math.random() * 2.1;
    };

    const onMove = (e: PointerEvent) => {
      if (!finePointer || !visible) return;
      const r = cv.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
        spawn(e.clientX - r.left, e.clientY - r.top, true);
      }
    };

    const io = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 },
    );
    io.observe(cv);
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onMove, { passive: true });

    const tick = (now: number) => {
      if (!alive) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      if (visible && !document.hidden) {
        const r = cv.getBoundingClientRect();
        ctx.clearRect(0, 0, r.width, r.height);

        ambientTimer += dt;
        if (ambientTimer > 0.22) {
          ambientTimer = 0;
          spawn(Math.random() * r.width, r.height * (0.45 + Math.random() * 0.55), false);
        }

        for (let i = 0; i < MAX_PARTICLES; i++) {
          const p = pool[i];
          if (!p.active) continue;
          p.life += dt;
          if (p.life >= p.maxLife) {
            p.active = false;
            continue;
          }
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          const t = p.life / p.maxLife;
          const alpha = (1 - t) * (1 - t) * 0.62;
          ctx.fillStyle = t < 0.35
            ? `rgba(255, 168, 92, ${alpha.toFixed(3)})`
            : `rgba(242, 106, 46, ${(alpha * 0.85).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (1 - 0.35 * t), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      io.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onMove);
    };
  }, [enabled, finePointer]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none select-none ${className}`}
    />
  );
}
