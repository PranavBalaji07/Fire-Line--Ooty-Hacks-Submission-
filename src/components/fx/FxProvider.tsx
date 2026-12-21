"use client";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

export type ThemeMode = "dark" | "high-contrast";
export type QualityTier = "high" | "medium" | "low";
export type QualityOverride = "auto" | QualityTier;

interface FxContextValue {
  theme: ThemeMode;
  setTheme: (t: ThemeMode) => void;
  reduceEffects: boolean;
  setReduceEffects: (v: boolean) => void;
  quality: QualityTier;
  qualityOverride: QualityOverride;
  setQualityOverride: (m: QualityOverride) => void;
  finePointer: boolean;
  systemReducedMotion: boolean;
  p95FrameMs: number;
}

const FxContext = createContext<FxContextValue>({
  theme: "dark",
  setTheme: () => {},
  reduceEffects: false,
  setReduceEffects: () => {},
  quality: "high",
  qualityOverride: "auto",
  setQualityOverride: () => {},
  finePointer: false,
  systemReducedMotion: false,
  p95FrameMs: 16,
});

const STORAGE_THEME = "fireline.ui.theme";
const STORAGE_REDUCE = "fireline.ui.reduceEffects";
const STORAGE_QUALITY = "fireline.ui.qualityOverride";

function readStorage<T extends string>(key: string, fallback: T): T {
  try {
    const v = window.localStorage.getItem(key);
    return (v as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}

export function FxProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>("dark");
  const [userReduce, setUserReduce] = useState<boolean>(false);
  const [systemReducedMotion, setSystemReducedMotion] = useState<boolean>(false);
  const [finePointer, setFinePointer] = useState<boolean>(false);
  const [qualityOverride, setQualityOverrideState] = useState<QualityOverride>("auto");
  const [autoQuality, setAutoQuality] = useState<QualityTier>("high");
  const [p95FrameMs, setP95FrameMs] = useState<number>(16.7);
  const samplesRef = useRef<number[]>([]);
  const slowStreakRef = useRef<number>(0);

  // Hydrate persisted preferences asynchronously (avoids synchronous setState in effect)
  useEffect(() => {
    const id = window.setTimeout(() => {
      const savedTheme = readStorage<ThemeMode>(STORAGE_THEME, "dark");
      if (savedTheme === "dark" || savedTheme === "high-contrast") setThemeState(savedTheme);
      const savedReduce = readStorage<string>(STORAGE_REDUCE, "false");
      setUserReduce(savedReduce === "true");
      const savedQ = readStorage<QualityOverride>(STORAGE_QUALITY, "auto");
      if (savedQ === "auto" || savedQ === "high" || savedQ === "medium" || savedQ === "low") {
        setQualityOverrideState(savedQ);
      }
      const mqReduce = window.matchMedia("(prefers-reduced-motion: reduce)");
      const mqFine = window.matchMedia("(pointer: fine)");
      setSystemReducedMotion(mqReduce.matches);
      setFinePointer(mqFine.matches);
    }, 0);

    const mqReduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const mqFine = window.matchMedia("(pointer: fine)");
    const onReduce = (e: MediaQueryListEvent) => setSystemReducedMotion(e.matches);
    const onFine = (e: MediaQueryListEvent) => setFinePointer(e.matches);
    mqReduce.addEventListener("change", onReduce);
    mqFine.addEventListener("change", onFine);
    return () => {
      window.clearTimeout(id);
      mqReduce.removeEventListener("change", onReduce);
      mqFine.removeEventListener("change", onFine);
    };
  }, []);

  const setTheme = useCallback((t: ThemeMode) => {
    setThemeState(t);
    try {
      window.localStorage.setItem(STORAGE_THEME, t);
    } catch {
      // ignore storage errors
    }
  }, []);

  const setReduceEffects = useCallback((v: boolean) => {
    setUserReduce(v);
    try {
      window.localStorage.setItem(STORAGE_REDUCE, String(v));
    } catch {
      // ignore storage errors
    }
  }, []);

  const setQualityOverride = useCallback((m: QualityOverride) => {
    setQualityOverrideState(m);
    if (m === "auto") {
      setAutoQuality("high");
      slowStreakRef.current = 0;
    }
    try {
      window.localStorage.setItem(STORAGE_QUALITY, m);
    } catch {
      // ignore storage errors
    }
  }, []);

  const reduceEffects = userReduce || systemReducedMotion;
  const quality: QualityTier = reduceEffects
    ? "low"
    : qualityOverride === "auto"
      ? autoQuality
      : qualityOverride;

  // Apply dataset flags to <html>
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.reduceEffects = String(reduceEffects);
    root.dataset.quality = quality;
    const enableCustomCursor = finePointer && !reduceEffects && quality !== "low";
    root.dataset.customCursor = String(enableCustomCursor);
    return () => {
      root.dataset.customCursor = "false";
    };
  }, [theme, reduceEffects, quality, finePointer]);

  // Automatic frame-time monitor: downgrades if p95 > 24 ms for 2 consecutive seconds
  useEffect(() => {
    if (reduceEffects || qualityOverride !== "auto") return;
    let raf = 0;
    let lastTs = performance.now();
    let windowStart = lastTs;
    let alive = true;

    const tick = (now: number) => {
      if (!alive) return;
      if (!document.hidden) {
        const dt = now - lastTs;
        if (dt > 0 && dt < 200) {
          samplesRef.current.push(dt);
        }
        if (now - windowStart >= 1000) {
          const arr = samplesRef.current;
          if (arr.length >= 15) {
            const sorted = arr.slice().sort((a, b) => a - b);
            const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
            setP95FrameMs(p95);
            if (p95 > 24) {
              slowStreakRef.current++;
              if (slowStreakRef.current >= 2) {
                slowStreakRef.current = 0;
                setAutoQuality((cur) => (cur === "high" ? "medium" : "low"));
              }
            } else {
              slowStreakRef.current = 0;
            }
          }
          samplesRef.current = [];
          windowStart = now;
        }
      }
      lastTs = now;
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, [reduceEffects, qualityOverride]);

  const value = useMemo<FxContextValue>(
    () => ({
      theme,
      setTheme,
      reduceEffects,
      setReduceEffects,
      quality,
      qualityOverride,
      setQualityOverride,
      finePointer,
      systemReducedMotion,
      p95FrameMs,
    }),
    [theme, setTheme, reduceEffects, setReduceEffects, quality, qualityOverride, setQualityOverride, finePointer, systemReducedMotion, p95FrameMs],
  );

  return <FxContext.Provider value={value}>{children}</FxContext.Provider>;
}

export function useFx() {
  return useContext(FxContext);
}
