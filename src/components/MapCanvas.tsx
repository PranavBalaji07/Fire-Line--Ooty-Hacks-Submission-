"use client";
import { useEffect, useRef } from "react";
import type { Playback, WorldData } from "./types";

export interface Layers { terrain: boolean; fuel: boolean; risk: boolean; forecast: boolean; fire: boolean; wind: boolean; units: boolean }
const S = 8;
const G = 64;
const FUEL_RGB: Array<[number, number, number]> = [[96, 112, 128], [190, 196, 96], [128, 150, 82], [48, 98, 58], [196, 140, 220]];
const STATUS_COL = ["#94a3b8", "#38bdf8", "#facc15", "#a78bfa"];

interface Props {
  world: WorldData;
  pb: Playback | null;
  frame: number;
  layers: Layers;
  selectedCell: number | null;
  selectedUnit: number | null;
  pickMode: boolean;
  ignitions: Array<[number, number]>;
  onCell: (cell: number) => void;
  onUnit: (id: number) => void;
}

export default function MapCanvas({ world, pb, frame, layers, selectedCell, selectedUnit, pickMode, ignitions, onCell, onUnit }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const f = pb ? Math.min(frame, pb.frames.length - 1) : 0;

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d")!;
    const off = document.createElement("canvas");
    off.width = G; off.height = G;
    const octx = off.getContext("2d")!;
    const img = octx.createImageData(G, G);
    const L = world.layers;
    let emin = Infinity, emax = -Infinity;
    for (const e of L.elevation) { emin = Math.min(emin, e); emax = Math.max(emax, e); }
    const state = pb ? pb.frames[f] : null;
    let fc: Uint8Array | null = null;
    if (pb) for (const q of pb.forecasts) if (q.t <= f) fc = q.data;
    for (let i = 0; i < G * G; i++) {
      const y = (i / G) | 0, x = i % G;
      const e = (L.elevation[i] - emin) / (emax - emin);
      const xl = x > 0 ? L.elevation[i - 1] : L.elevation[i], yl = y > 0 ? L.elevation[i - G] : L.elevation[i];
      const shade = 0.75 + Math.max(-0.35, Math.min(0.35, ((L.elevation[i] - xl) + (L.elevation[i] - yl)) / 40));
      let r = 30, g = 41, b = 59;
      if (layers.fuel) { [r, g, b] = FUEL_RGB[L.fuel[i]]; }
      else if (layers.terrain) { r = 60 + 120 * e; g = 70 + 110 * e; b = 60 + 90 * e; }
      if (layers.terrain) { const k = layers.fuel ? shade : 1; r *= k; g *= k; b *= k; if (!layers.fuel) { r *= shade; g *= shade; b *= shade; } }
      if (layers.risk) { const a = 0.75 * L.risk[i]; r = r * (1 - a) + 255 * a; g = g * (1 - a) + (210 - 160 * L.risk[i]) * a; b = b * (1 - a) + 30 * a; }
      if (layers.forecast && fc && state && state[i] === 0) { const a = Math.min(0.85, (fc[i] / 255) * 0.9); r = r * (1 - a) + 217 * a; g = g * (1 - a) + 70 * a; b = b * (1 - a) + 239 * a; }
      if (layers.fire && state) {
        const s = state[i];
        if (s === 1) { r = 255; g = 90 + ((i * 7) % 60); b = 10; }
        else if (s === 2) { r = r * 0.25 + 20; g = g * 0.25 + 18; b = b * 0.25 + 18; }
        else if (s === 3) { r = 56; g = 189; b = 248; }
        else if (s === 4) { r = 245; g = 245; b = 235; }
      }
      img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 255;
    }
    octx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off, 0, 0, G * S, G * S);

    // settlements and bases
    ctx.lineWidth = 1.5;
    for (const [sy, sx, r] of world.settlements) {
      ctx.strokeStyle = "rgba(244,114,182,0.9)";
      ctx.beginPath(); ctx.arc((sx + 0.5) * S, (sy + 0.5) * S, (r + 0.8) * S, 0, 7); ctx.stroke();
    }
    ctx.fillStyle = "#fff"; ctx.font = "bold 10px sans-serif";
    for (const [by, bx] of world.bases) { ctx.strokeStyle = "#fff"; ctx.strokeRect((bx - 1) * S, (by - 1) * S, 3 * S, 3 * S); ctx.fillText("BASE", (bx - 1) * S, (by - 1) * S - 2); }
    if (pb) for (const c of pb.res.recording.ignitions) { const y = (c / G) | 0, x = c % G; ctx.fillStyle = "#fde047"; ctx.fillText("✹", x * S - 2, y * S + 10); }
    for (const [y, x] of ignitions) { ctx.strokeStyle = "#fde047"; ctx.strokeRect(x * S - 2, y * S - 2, S + 4, S + 4); }

    // wind arrows
    if (layers.wind && pb) {
      const w = pb.res.recording.weather[Math.min(f, pb.res.recording.weather.length - 1)];
      const rad = (w.dir * Math.PI) / 180, dx = Math.sin(rad), dy = -Math.cos(rad);
      const len = Math.min(26, 6 + w.speed * 2.2);
      ctx.strokeStyle = "rgba(255,255,255,0.75)"; ctx.fillStyle = "rgba(255,255,255,0.75)"; ctx.lineWidth = 1.2;
      for (let gy = 4; gy < G; gy += 12) for (let gx = 4; gx < G; gx += 12) {
        const cx = gx * S, cy = gy * S, ex = cx + dx * len, ey = cy + dy * len;
        ctx.beginPath(); ctx.moveTo(cx - dx * len / 2, cy - dy * len / 2); ctx.lineTo(ex - dx * len / 2, ey - dy * len / 2); ctx.stroke();
        const hx = ex - dx * len / 2, hy = ey - dy * len / 2;
        ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx - dx * 6 + dy * 3.5, hy - dy * 6 - dx * 3.5); ctx.lineTo(hx - dx * 6 - dy * 3.5, hy - dy * 6 + dx * 3.5); ctx.fill();
      }
    }

    // units
    if (layers.units && pb) {
      const tr = pb.res.recording.track[Math.min(f, pb.res.recording.track.length - 1)];
      pb.res.recording.units.forEach((u, i) => {
        const y = tr[i * 5], x = tr[i * 5 + 1], st = tr[i * 5 + 2], ty = tr[i * 5 + 3], tx = tr[i * 5 + 4];
        const px = (x + 0.5) * S, py = (y + 0.5) * S;
        if (ty >= 0) {
          ctx.strokeStyle = selectedUnit === u.id ? "#fff" : "rgba(250,250,250,0.35)"; ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo((tx + 0.5) * S, (ty + 0.5) * S); ctx.stroke(); ctx.setLineDash([]);
          ctx.beginPath(); ctx.arc((tx + 0.5) * S, (ty + 0.5) * S, 3, 0, 7); ctx.stroke();
        }
        ctx.fillStyle = STATUS_COL[st]; ctx.strokeStyle = selectedUnit === u.id ? "#fff" : "#0f172a"; ctx.lineWidth = selectedUnit === u.id ? 2.5 : 1.5;
        ctx.beginPath();
        if (u.type === "engine") ctx.arc(px, py, 6, 0, 7); else ctx.rect(px - 5.5, py - 5.5, 11, 11);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = "#0f172a"; ctx.font = "bold 9px sans-serif"; ctx.fillText(String(u.id), px - 2.5, py + 3);
      });
    }
    if (selectedCell !== null) {
      const y = (selectedCell / G) | 0, x = selectedCell % G;
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.strokeRect(x * S - 1, y * S - 1, S + 2, S + 2);
    }
  }, [world, pb, f, layers, selectedCell, selectedUnit, ignitions]);

  const click = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * G, py = ((e.clientY - r.top) / r.height) * G;
    if (pb && layers.units && !pickMode) {
      const tr = pb.res.recording.track[Math.min(f, pb.res.recording.track.length - 1)];
      let best = -1, bd = 1.2;
      pb.res.recording.units.forEach((u, i) => { const d = Math.hypot(tr[i * 5 + 1] + 0.5 - px, tr[i * 5] + 0.5 - py); if (d < bd) { bd = d; best = u.id; } });
      if (best >= 0) { onUnit(best); return; }
    }
    onCell(Math.max(0, Math.min(G - 1, Math.floor(py))) * G + Math.max(0, Math.min(G - 1, Math.floor(px))));
  };

  return <canvas ref={ref} width={G * S} height={G * S} onClick={click} className={`w-full rounded-lg border border-slate-700 ${pickMode ? "cursor-crosshair" : "cursor-pointer"}`} style={{ aspectRatio: "1 / 1", imageRendering: "pixelated" }} />;
}
