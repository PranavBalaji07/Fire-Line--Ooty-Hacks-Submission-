"use client";
import { useEffect, useRef } from "react";
import { SPRINGS, stepSpring } from "../ui/motion";
import { useFx } from "./FxProvider";

type CursorMode = "default" | "interactive" | "map" | "grab" | "grabbing" | "chart" | "hidden";

/** Imperative channel so MapCanvas can feed live readout text into the cursor ring without React re-renders. */
const readoutBus = {
  text: "",
  cb: null as ((txt: string) => void) | null,
};

export function setCursorReadout(txt: string): void {
  readoutBus.text = txt;
  if (readoutBus.cb) readoutBus.cb(txt);
}

/**
 * Global fine-pointer FX layer:
 * - Exact tracking dot + spring-following outer ring
 * - Context modes (map crosshair + readout, interactive expand, grab/grabbing, chart, native I-beam in inputs)
 * - Magnetic pull on [data-magnetic="true"] controls
 * - Shared spotlight gradient on .ea-spotlight-grid / .ea-spotlight-card
 * - 3D tilt on [data-tilt-card="true"]
 * - Ember click ripple on primary actions
 * Zero React re-renders per frame; pauses automatically when tab is hidden.
 */
export default function CursorLayer() {
  const { finePointer, reduceEffects, quality } = useFx();
  const active = finePointer && !reduceEffects && quality !== "low";
  const allowHeavyFx = finePointer && !reduceEffects && quality === "high";

  const dotRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const readoutRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active) return;

    let targetX = -100;
    let targetY = -100;
    let ringX = -100;
    let ringY = -100;
    let velX = 0;
    let velY = 0;
    let ringSize = 30;
    let mode: CursorMode = "default";
    let down = false;
    let activeMagnet: HTMLElement | null = null;
    let activeTilt: HTMLElement | null = null;
    let lastTs = performance.now();
    let raf = 0;
    let alive = true;

    readoutBus.cb = (txt: string) => {
      if (readoutRef.current) {
        readoutRef.current.textContent = txt;
      }
    };

    const clearMagnet = () => {
      if (activeMagnet) {
        activeMagnet.style.transform = "";
        activeMagnet = null;
      }
    };

    const clearTilt = () => {
      if (activeTilt) {
        activeTilt.style.transform = "";
        activeTilt = null;
      }
    };

    const onMove = (e: PointerEvent) => {
      targetX = e.clientX;
      targetY = e.clientY;
      const el = e.target as HTMLElement | null;

      if (dotRef.current) {
        dotRef.current.style.transform = `translate3d(${targetX}px, ${targetY}px, 0) translate(-50%, -50%)`;
      }

      if (!el) {
        mode = "default";
        clearMagnet();
        clearTilt();
        return;
      }

      // Spotlight tracking on any parent grid
      const grid = el.closest(".ea-spotlight-grid") as HTMLElement | null;
      if (grid && allowHeavyFx) {
        const cards = grid.querySelectorAll<HTMLElement>(".ea-spotlight-card");
        cards.forEach((card) => {
          const r = card.getBoundingClientRect();
          card.style.setProperty("--spot-x", `${(targetX - r.left).toFixed(1)}px`);
          card.style.setProperty("--spot-y", `${(targetY - r.top).toFixed(1)}px`);
        });
      }

      // 3D tilt tracking on KPI & decision cards
      const tiltEl = allowHeavyFx ? (el.closest('[data-tilt-card="true"]') as HTMLElement | null) : null;
      if (tiltEl !== activeTilt) clearTilt();
      if (tiltEl) {
        const r = tiltEl.getBoundingClientRect();
        const nx = (targetX - r.left) / Math.max(1, r.width) - 0.5;
        const ny = (targetY - r.top) / Math.max(1, r.height) - 0.5;
        tiltEl.style.transform = `perspective(820px) rotateX(${(-ny * 5.2).toFixed(2)}deg) rotateY(${(nx * 5.2).toFixed(2)}deg) translateZ(0)`;
        activeTilt = tiltEl;
      }

      // Native I-beam cursor in form inputs
      if (el.closest("input, textarea, select, [contenteditable='true']")) {
        mode = "hidden";
        clearMagnet();
        return;
      }

      // Context mode detection
      const ctxEl = el.closest("[data-cursor]") as HTMLElement | null;
      const ctxAttr = ctxEl?.dataset.cursor;
      if (ctxAttr === "map") {
        mode = down ? "grabbing" : "map";
        clearMagnet();
        return;
      }
      if (ctxAttr === "grab") {
        mode = down ? "grabbing" : "grab";
        clearMagnet();
        return;
      }
      if (ctxAttr === "chart") {
        mode = "chart";
        clearMagnet();
        return;
      }

      // Magnetic attraction on controls
      const magEl = el.closest('[data-magnetic="true"]') as HTMLElement | null;
      if (magEl !== activeMagnet) clearMagnet();
      if (magEl && allowHeavyFx) {
        const r = magEl.getBoundingClientRect();
        const dx = Math.max(-5, Math.min(5, (targetX - (r.left + r.width / 2)) * 0.18));
        const dy = Math.max(-4, Math.min(4, (targetY - (r.top + r.height / 2)) * 0.18));
        magEl.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
        activeMagnet = magEl;
        targetX = targetX * 0.65 + (r.left + r.width / 2) * 0.35;
        targetY = targetY * 0.65 + (r.top + r.height / 2) * 0.35;
      }

      if (el.closest("button, a, [role='tab'], [role='switch'], [role='button']")) {
        mode = "interactive";
      } else {
        mode = "default";
      }
    };

    const onDown = (e: PointerEvent) => {
      down = true;
      const el = e.target as HTMLElement | null;
      if (!el) return;
      if (el.closest("button, [role='switch'], [role='tab']")) {
        const ripple = document.createElement("div");
        ripple.className = "ea-ripple-ring";
        ripple.style.left = `${e.clientX}px`;
        ripple.style.top = `${e.clientY}px`;
        document.body.appendChild(ripple);
        window.setTimeout(() => ripple.remove(), 500);
      }
    };

    const onUp = () => {
      down = false;
      if (mode === "grabbing") mode = "grab";
    };

    const onLeave = () => {
      mode = "hidden";
      clearMagnet();
      clearTilt();
    };

    const tick = (now: number) => {
      if (!alive) return;
      if (!document.hidden) {
        const dt = (now - lastTs) / 1000;
        const [nx, nvx] = stepSpring(ringX, velX, targetX, SPRINGS.snappy, dt);
        const [ny, nvy] = stepSpring(ringY, velY, targetY, SPRINGS.snappy, dt);
        ringX = nx;
        ringY = ny;
        velX = nvx;
        velY = nvy;

        const targetSize =
          mode === "interactive"
            ? 42
            : mode === "map"
              ? 36
              : mode === "grabbing"
                ? 24
                : mode === "chart"
                  ? 22
                  : 28;
        ringSize += (targetSize - ringSize) * 0.22;

        if (ringRef.current) {
          const op = mode === "hidden" ? "0" : "1";
          ringRef.current.style.opacity = op;
          ringRef.current.style.width = `${ringSize.toFixed(1)}px`;
          ringRef.current.style.height = `${ringSize.toFixed(1)}px`;
          ringRef.current.style.transform = `translate3d(${ringX.toFixed(1)}px, ${ringY.toFixed(1)}px, 0) translate(-50%, -50%)`;
          ringRef.current.style.borderRadius =
            mode === "map" ? "6px" : mode === "chart" ? "2px" : "9999px";
          ringRef.current.style.borderColor =
            mode === "interactive"
              ? "rgba(242, 106, 46, 0.82)"
              : mode === "map"
                ? "rgba(78, 161, 217, 0.85)"
                : mode === "chart"
                  ? "rgba(155, 130, 243, 0.85)"
                  : "rgba(238, 241, 246, 0.42)";
        }
        if (dotRef.current) {
          dotRef.current.style.opacity = mode === "hidden" ? "0" : "1";
        }
        if (readoutRef.current) {
          const show = mode === "map" && Boolean(readoutBus.text);
          readoutRef.current.style.opacity = show ? "1" : "0";
          if (show) {
            readoutRef.current.style.transform = `translate3d(${(ringX + 24).toFixed(1)}px, ${(ringY + 18).toFixed(1)}px, 0)`;
          }
        }
      }
      lastTs = now;
      raf = requestAnimationFrame(tick);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    raf = requestAnimationFrame(tick);

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      readoutBus.cb = null;
      clearMagnet();
      clearTilt();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointerleave", onLeave);
    };
  }, [active, allowHeavyFx]);

  if (!active) return null;

  return (
    <div aria-hidden="true" className="no-print pointer-events-none fixed inset-0 z-[90]">
      <div
        ref={ringRef}
        className="fixed top-0 left-0 border transition-[border-color,border-radius] duration-150"
        style={{
          width: 28,
          height: 28,
          borderRadius: 9999,
          opacity: 0,
          borderWidth: 1.25,
          borderColor: "rgba(238, 241, 246, 0.42)",
          willChange: "transform",
        }}
      />
      <div
        ref={dotRef}
        className="fixed top-0 left-0 h-1.5 w-1.5 rounded-full bg-[#f26a2e]"
        style={{ opacity: 0, willChange: "transform" }}
      />
      <div
        ref={readoutRef}
        className="fixed top-0 left-0 rounded-[5px] border border-white/15 bg-[#0a0c12]/90 px-1.5 py-0.5 font-mono text-[11px] leading-tight text-slate-200 shadow-lg"
        style={{ opacity: 0, willChange: "transform" }}
      />
    </div>
  );
}
