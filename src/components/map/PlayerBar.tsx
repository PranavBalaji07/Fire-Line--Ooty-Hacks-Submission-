"use client";
import { useEffect, useRef, useState } from "react";
import type { TimelineEvent } from "./mapHelpers";
import type { Playback } from "../types";
import {
  Badge,
  compass,
  hhmm,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconReset,
  IconStepBack,
  SegmentedControl,
} from "../ui";

const SPEEDS = [0.5, 1, 2, 4] as const;

interface Props {
  pbA: Playback | null;
  pbB: Playback | null;
  frame: number;
  maxFrame: number;
  playing: boolean;
  speed: number;
  loop: boolean;
  events: TimelineEvent[];
  weatherNow?: { speed: number; dir: number; rh: number; temp: number };
  onPlayToggle: () => void;
  onStep: (delta: number) => void;
  onSeek: (f: number) => void;
  onReset: () => void;
  onSpeedChange: (s: number) => void;
  onLoopToggle: () => void;
}

export default function PlayerBar({
  pbA,
  pbB,
  frame,
  maxFrame,
  playing,
  speed,
  loop,
  events,
  weatherNow,
  onPlayToggle,
  onStep,
  onSeek,
  onReset,
  onSpeedChange,
  onLoopToggle,
}: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const previewCvRef = useRef<HTMLCanvasElement>(null);
  const [hoverInfo, setHoverInfo] = useState<{ pct: number; step: number; event?: TimelineEvent } | null>(null);
  const disabled = !pbA && !pbB;
  const safeMax = Math.max(1, maxFrame);
  const clampedFrame = Math.min(frame, maxFrame);
  const pctNow = (clampedFrame / safeMax) * 100;

  // Lazy preview thumbnail rendered directly from recorded frame pixels
  useEffect(() => {
    const cv = previewCvRef.current;
    const refPb = pbB ?? pbA;
    if (!cv || !hoverInfo || !refPb) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const st = refPb.frames[Math.min(hoverInfo.step, refPb.frames.length - 1)];
    const img = ctx.createImageData(64, 64);
    const d = img.data;
    for (let i = 0; i < 4096; i++) {
      const s = st[i];
      const o = i * 4;
      if (s === 1) { d[o] = 242; d[o + 1] = 106; d[o + 2] = 46; }
      else if (s === 2) { d[o] = 52; d[o + 1] = 56; d[o + 2] = 66; }
      else if (s === 3) { d[o] = 78; d[o + 1] = 161; d[o + 2] = 217; }
      else if (s === 4) { d[o] = 225; d[o + 1] = 229; d[o + 2] = 235; }
      else { d[o] = 20; d[o + 1] = 26; d[o + 2] = 36; }
      d[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [hoverInfo, pbA, pbB]);

  const onTrackMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disabled || !trackRef.current) return;
    const rect = trackRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const step = Math.round(ratio * maxFrame);
    const snapTol = Math.max(1, Math.round(maxFrame * 0.018));
    const nearEvent = events.find((ev) => Math.abs(ev.t - step) <= snapTol);
    setHoverInfo({ pct: ratio * 100, step, event: nearEvent });
  };

  const handleScrub = (rawStep: number, shiftKey = false) => {
    if (!shiftKey && events.length > 0) {
      const snapTol = Math.max(1, Math.round(maxFrame * 0.015));
      const near = events.find((ev) => Math.abs(ev.t - rawStep) <= snapTol);
      if (near) {
        onSeek(Math.min(maxFrame, Math.max(0, near.t)));
        return;
      }
    }
    onSeek(rawStep);
  };

  return (
    <div className="fl-card space-y-2.5 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={disabled}
            onClick={onReset}
            aria-label="Reset to step 0"
            title="Reset (step 0)"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[7px] border border-white/15 bg-white/5 text-slate-200 transition hover:bg-white/10 disabled:opacity-40"
          >
            <IconStepBack size={14} />
          </button>
          <button
            type="button"
            disabled={disabled || frame <= 0}
            onClick={() => onStep(-1)}
            aria-label="Step backward 1"
            title="Step -1 (Left arrow)"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[7px] border border-white/15 bg-white/5 text-slate-200 transition hover:bg-white/10 disabled:opacity-40"
          >
            <IconPrev size={14} />
          </button>
          <button
            type="button"
            data-magnetic="true"
            disabled={disabled}
            onClick={onPlayToggle}
            aria-label={playing ? "Pause playback" : "Start playback"}
            title="Play/Pause (Space)"
            className="inline-flex min-w-[90px] items-center justify-center gap-1.5 rounded-[7px] bg-[#f26a2e] px-3 py-1.5 text-[12px] font-semibold text-[#080a0f] transition hover:brightness-110 disabled:opacity-40"
          >
            {playing ? <><IconPause size={13} /> Pause</> : <><IconPlay size={13} /> Play</>}
          </button>
          <button
            type="button"
            disabled={disabled || frame >= maxFrame}
            onClick={() => onStep(1)}
            aria-label="Step forward 1"
            title="Step +1 (Right arrow)"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[7px] border border-white/15 bg-white/5 text-slate-200 transition hover:bg-white/10 disabled:opacity-40"
          >
            <IconNext size={14} />
          </button>
        </div>

        <SegmentedControl
          ariaLabel="Playback speed"
          size="xs"
          value={String(speed)}
          onChange={(v) => onSpeedChange(Number(v))}
          options={SPEEDS.map((s) => ({ value: String(s), label: `${s}×` }))}
        />

        <button
          type="button"
          disabled={disabled}
          aria-pressed={loop}
          onClick={onLoopToggle}
          title="Toggle loop playback"
          className={`inline-flex items-center gap-1 rounded-[7px] border px-2.5 py-1 text-[12px] font-medium transition disabled:opacity-40 ${
            loop
              ? "border-[#38b8a6]/60 bg-[#0b2321]/70 text-[#a9f2e6]"
              : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10"
          }`}
        >
          <IconReset size={12} /> Loop
        </button>

        <div className="ml-auto flex flex-wrap items-center gap-2 text-[13px]">
          <span className="tnum font-medium text-slate-100">
            step <b>{clampedFrame}</b>/{maxFrame} · {hhmm(clampedFrame)}
          </span>
          {weatherNow && (
            <Badge tone="neutral" className="tnum">
              wind {weatherNow.speed.toFixed(1)} m/s → {compass(weatherNow.dir)} ({Math.round(weatherNow.dir)}°) · RH {weatherNow.rh}% · {weatherNow.temp}°C
            </Badge>
          )}
        </div>
      </div>

      {/* Scrubber with event markers & hover preview */}
      <div
        ref={trackRef}
        className="relative pt-3 pb-4"
        onMouseMove={onTrackMove}
        onMouseLeave={() => setHoverInfo(null)}
      >
        {/* Hover preview thumbnail + telemetry tooltip (below track so step/wind readout stays unobstructed) */}
        {hoverInfo && !disabled && (
          <div
            className="pointer-events-none absolute top-full z-40 mt-1 flex -translate-x-1/2 items-center gap-2 rounded-[8px] border border-white/15 bg-[#090b10]/96 p-1.5 text-[11px] whitespace-nowrap text-slate-100 shadow-2xl backdrop-blur-md"
            style={{ left: `${Math.max(14, Math.min(86, hoverInfo.pct))}%` }}
          >
            <canvas
              ref={previewCvRef}
              width={64}
              height={64}
              aria-hidden="true"
              className="h-12 w-12 shrink-0 rounded-[4px] border border-white/15"
              style={{ imageRendering: "pixelated" }}
            />
            <div className="space-y-0.5 pr-1">
              <div className="tnum font-mono font-semibold">
                t={hoverInfo.step} ({hhmm(hoverInfo.step)})
              </div>
              <div className="tnum flex gap-2 text-[10px]">
                {pbA && <span className="text-[#4ea1d9]">A: {pbA.burned[Math.min(hoverInfo.step, pbA.burned.length - 1)]} ha</span>}
                {pbB && <span className="text-[#f26a2e]">B: {pbB.burned[Math.min(hoverInfo.step, pbB.burned.length - 1)]} ha</span>}
              </div>
              {hoverInfo.event && (
                <div className="text-[10px] font-medium" style={{ color: hoverInfo.event.color }}>
                  snap: {hoverInfo.event.label}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Base track & progress */}
        <div className="relative h-2 rounded-full bg-slate-800">
          <div
            className="h-full rounded-full bg-gradient-to-r from-sky-500/80 to-orange-500/90"
            style={{ width: `${pctNow}%` }}
          />
          <input
            type="range"
            aria-label="Simulation timeline scrubber"
            min={0}
            max={maxFrame}
            value={clampedFrame}
            disabled={disabled}
            onChange={(e) => handleScrub(Number(e.target.value), false)}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          />
          {/* Playhead thumb */}
          {!disabled && (
            <div
              className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-orange-500 shadow"
              style={{ left: `${pctNow}%` }}
            />
          )}
        </div>

        {/* Event markers row */}
        {!disabled && (
          <div className="relative mt-1.5 h-3">
            {events.map((ev, i) => {
              const leftPct = Math.max(0, Math.min(100, (ev.t / safeMax) * 100));
              const isDot = ev.kind === "replan";
              return (
                <button
                  key={`${ev.kind}-${ev.t}-${i}`}
                  type="button"
                  onClick={() => onSeek(Math.min(maxFrame, ev.t))}
                  title={`${ev.label} (${hhmm(ev.t)})`}
                  aria-label={`Jump to ${ev.label}`}
                  className="absolute top-0 -translate-x-1/2 transition-transform hover:scale-125"
                  style={{ left: `${leftPct}%` }}
                >
                  <span
                    className={`block ${isDot ? "h-1.5 w-1.5 rounded-full" : "h-2.5 w-1.5 rounded-sm"}`}
                    style={{ backgroundColor: ev.color }}
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>

      {!disabled && events.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1"><span className="h-2 w-1.5 rounded-sm bg-orange-400" aria-hidden="true" /> Ignition</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-1.5 rounded-sm bg-sky-400" aria-hidden="true" /> First dispatch / A contained</span>
          <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-violet-400" aria-hidden="true" /> Replans</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-1.5 rounded-sm bg-yellow-400" aria-hidden="true" /> Wind shift</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-1.5 rounded-sm bg-teal-400" aria-hidden="true" /> B contained</span>
        </div>
      )}
    </div>
  );
}
