"use client";
import { useEffect, useRef } from "react";

export interface CellSpreadNeighbour {
  k: number;
  dy: number;
  dx: number;
  ny: number;
  nx: number;
  inBounds: boolean;
  bearing: number;
  p: number;
  tan: number;
  targetFuel: string;
}

export interface CellSpreadResponse {
  source: "real" | "benchmark" | "synthetic";
  riskSource: "model" | "heuristic";
  cell: {
    y: number;
    x: number;
    elevation: number;
    slope: number;
    fuel: string;
    flam: number;
    risk: number;
  };
  weather: { speed: number; dir: number; temp: number; rh: number; moisture: number };
  neighbours: CellSpreadNeighbour[];
}

/**
 * Debounced cached fetcher for /api/cell-spread so hovering across the map draws
 * real engine spread-probability arrows without spamming the API.
 */
export function useCellSpreadCache(
  scenarioId: string,
  worldSource?: "export" | "procedural",
) {
  const cacheRef = useRef(new Map<string, CellSpreadResponse>());
  const timerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    cacheRef.current.clear();
  }, [scenarioId, worldSource]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      abortRef.current?.abort();
    };
  }, []);

  const request = (
    y: number,
    x: number,
    wx: { speed: number; dir: number; temp: number; rh: number },
    onData: (res: CellSpreadResponse | null) => void,
  ) => {
    const key = `${scenarioId}:${worldSource ?? "d"}:${y}:${x}:${wx.speed.toFixed(1)}:${Math.round(wx.dir)}:${Math.round(wx.temp)}:${Math.round(wx.rh)}`;
    const hit = cacheRef.current.get(key);
    if (hit) {
      onData(hit);
      return;
    }
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const qs = new URLSearchParams({
        scenario: scenarioId,
        y: String(y),
        x: String(x),
        speed: wx.speed.toFixed(2),
        dir: wx.dir.toFixed(1),
        temp: wx.temp.toFixed(1),
        rh: wx.rh.toFixed(1),
      });
      if (worldSource) qs.set("worldSource", worldSource);
      fetch(`/api/cell-spread?${qs.toString()}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: CellSpreadResponse | null) => {
          if (!data) return;
          if (cacheRef.current.size > 400) {
            const first = cacheRef.current.keys().next().value;
            if (first !== undefined) cacheRef.current.delete(first);
          }
          cacheRef.current.set(key, data);
          onData(data);
        })
        .catch(() => {
          // ignore aborted requests
        });
    }, 90);
  };

  const cancel = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    abortRef.current?.abort();
  };

  return { request, cancel };
}
