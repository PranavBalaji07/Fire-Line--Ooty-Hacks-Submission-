"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { explainCell } from "@/lib/fireline/explain";
import MapCanvas, { type FrameBus, type HoverBus } from "./MapCanvas";
import LayerPanel from "./map/LayerPanel";
import PlayerBar from "./map/PlayerBar";
import DecisionPanel from "./DecisionPanel";
import TelemetryPanel from "./TelemetryPanel";
import {
  buildTimelineEvents,
  DEFAULT_LAYERS,
  derivePlayback,
  forecastAtFrame,
  loadSavedLayers,
  saveLayers,
  type LayerConfig,
} from "./map/mapHelpers";
import {
  buildPlayback,
  type LastRunSnapshot,
  type Playback,
  type ReplayIndex,
  type ReplayIndexEntry,
  type RunStatus,
  type SimResponse,
  type WorldData,
} from "./types";
import {
  Badge,
  Card,
  compass,
  DockLayout,
  EmptyState,
  hhmm,
  IconActivity,
  IconCheck,
  IconFlame,
  IconNext,
  IconPlay,
  IconPrev,
  IconTriangle,
  IconX,
  SegmentedControl,
  Skeleton,
  STRATEGY_COLORS,
  STRATEGY_LABELS,
  UNIT_STATUS_META,
} from "./ui";

type Shift = { t: number; speed: number; dir: number };
const SPEEDS = [0.5, 1, 2, 4] as const;
const BASE_STEPS_PER_SEC = 7.5; // 1x speed (~19s for 144 steps)

const inp =
  "w-full rounded-[7px] border border-slate-600/90 bg-slate-900 px-2.5 py-1.5 text-[13px] text-slate-100 transition hover:border-slate-500";
const btn =
  "rounded-[7px] px-3 py-1.5 text-[13px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40";

async function simulate(body: object): Promise<SimResponse> {
  const r = await fetch("/api/simulate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`simulate failed: ${r.status}`);
  return r.json();
}

function inputsMatch(
  a: Array<{ name: string; sha256: string }> | undefined,
  b: Array<{ name: string; sha256: string }> | undefined,
): boolean {
  const norm = (arr: Array<{ name: string; sha256: string }> = []) =>
    [...arr]
      .sort((x, y) => x.name.localeCompare(y.name))
      .map((x) => `${x.name}:${x.sha256}`)
      .join("|");
  return norm(a) === norm(b);
}

function findReplay(
  index: ReplayIndex | null,
  world: WorldData | null,
  scenario: string,
  strategy: string,
  seed: number,
  fleet: Record<string, number>,
  shifts: Shift[],
  ignitions: Array<[number, number]>,
): ReplayIndexEntry | null {
  if (!index || !world || shifts.length > 0 || ignitions.length > 0) return null;
  const hit = index.replays.find(
    (e) =>
      e.scenario === scenario &&
      e.strategy === strategy &&
      e.seed === seed &&
      Object.keys({ ...e.fleet, ...fleet }).every((k) => (e.fleet[k] ?? 0) === (fleet[k] ?? 0)),
  );
  if (!hit) return null;
  // Detect stale replays: verify source, riskSource & input SHA-256 hashes match active world
  if (
    hit.source !== (world.source ?? "synthetic") ||
    hit.riskSource !== (world.riskSource ?? "heuristic") ||
    !inputsMatch(hit.inputs, world.meta?.inputs)
  ) {
    return null;
  }
  return hit;
}

// LocalStorage-backed layer store compatible with React 19 useSyncExternalStore
let cachedLayers: LayerConfig | null = null;
const layerListeners = new Set<() => void>();
function getLayersClient(): LayerConfig {
  if (!cachedLayers) cachedLayers = loadSavedLayers();
  return cachedLayers;
}
function getLayersServer(): LayerConfig {
  return DEFAULT_LAYERS;
}
function subscribeLayers(cb: () => void) {
  layerListeners.add(cb);
  return () => {
    layerListeners.delete(cb);
  };
}
function updateStoredLayers(next: LayerConfig) {
  cachedLayers = next;
  saveLayers(next);
  layerListeners.forEach((cb) => cb());
}

export interface SimHandle {
  run: () => void;
  setScenario: (scenarioId: string) => void;
  setStrategy: (side: "A" | "B", strategy: string) => void;
  toggleLayer: (layer: keyof Omit<LayerConfig, "opacity">) => void;
  seek: (step: number) => void;
  ensureRunAndSeek: (step: number) => void;
}

export interface SimViewProps {
  onStatusChange?: (status: RunStatus) => void;
  onScenarioChange?: (id: string, name: string) => void;
  onRunComplete?: (snapshot: LastRunSnapshot) => void;
  onErrorToast?: (title: string, detail?: string, retry?: () => void) => void;
  handleRef?: React.RefObject<SimHandle | null>;
}

export default function SimView({
  onStatusChange,
  onScenarioChange,
  onRunComplete,
  onErrorToast,
  handleRef,
}: SimViewProps = {}) {
  const [world, setWorld] = useState<WorldData | null>(null);
  const [replayIndex, setReplayIndex] = useState<ReplayIndex | null>(null);
  const [scenarioId, setScenarioId] = useState("default");
  const [seed, setSeed] = useState(101);
  const [fleet, setFleet] = useState<Record<string, number>>({ engine: 4, crew: 3 });
  const [stratA, setStratA] = useState("front");
  const [stratB, setStratB] = useState("mpc");
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [wind, setWind] = useState({ speed: 10, dir: 180 });
  const [ignitions, setIgnitions] = useState<Array<[number, number]>>([]);
  const [pick, setPick] = useState(false);

  const [pbA, setPbA] = useState<Playback | null>(null);
  const [pbB, setPbB] = useState<Playback | null>(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [loop, setLoop] = useState(false);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const layers = useSyncExternalStore(subscribeLayers, getLayersClient, getLayersServer);
  const [layersOpen, setLayersOpen] = useState(true);
  const [compareMode, setCompareMode] = useState<"side" | "swipe">("side");
  const [swipePct, setSwipePct] = useState(50);
  const [focusPanel, setFocusPanel] = useState<"A" | "B">("B");

  const [selCell, setSelCell] = useState<number | null>(null);
  const [selUnit, setSelUnit] = useState<number | null>(null);
  const [wi, setWi] = useState({ addEngine: 2, addCrew: 0, shiftOn: false, t: 30, speed: 10, dir: 180 });
  const [wiRes, setWiRes] = useState<null | { base: Playback; mod: Playback }>(null);
  const [wiGhostOn, setWiGhostOn] = useState(false);
  const [wiLoading, setWiLoading] = useState(false);

  // Imperative frameBus & hoverBus: 60fps canvas animation without full React re-renders
  const playheadRef = useRef(0);
  const playingRef = useRef(false);
  const speedRef = useRef(1);
  const loopRef = useRef(false);
  const maxFrameRef = useRef(0);
  const frameSubsRef = useRef(new Set<() => void>());
  const hoverCellRef = useRef<number | null>(null);
  const hoverSubsRef = useRef(new Set<() => void>());

  const frameBus = useMemo<FrameBus>(
    () => ({
      getFrame: () => playheadRef.current,
      isPlaying: () => playingRef.current,
      subscribe: (fn) => {
        frameSubsRef.current.add(fn);
        return () => {
          frameSubsRef.current.delete(fn);
        };
      },
    }),
    [],
  );

  const hoverBus = useMemo<HoverBus>(
    () => ({
      getCell: () => hoverCellRef.current,
      setCell: (cell) => {
        if (hoverCellRef.current === cell) return;
        hoverCellRef.current = cell;
        hoverSubsRef.current.forEach((fn) => fn());
      },
      subscribe: (fn) => {
        hoverSubsRef.current.add(fn);
        return () => {
          hoverSubsRef.current.delete(fn);
        };
      },
    }),
    [],
  );

  const emitFrame = useCallback(() => {
    frameSubsRef.current.forEach((fn) => fn());
  }, []);

  const maxFrame = Math.max(pbA?.frames.length ?? 1, pbB?.frames.length ?? 1) - 1;

  useEffect(() => {
    playingRef.current = playing;
    speedRef.current = speed;
    loopRef.current = loop;
    maxFrameRef.current = maxFrame;
  }, [playing, speed, loop, maxFrame]);

  // Derived per-playback caches (ember trail age, cooldown arcs, travel km, actions)
  const derivedA = useMemo(() => (pbA && world ? derivePlayback(pbA, world) : null), [pbA, world]);
  const derivedB = useMemo(() => (pbB && world ? derivePlayback(pbB, world) : null), [pbB, world]);
  const derivedMod = useMemo(() => (wiRes && world ? derivePlayback(wiRes.mod, world) : null), [wiRes, world]);

  // Timeline event markers
  const timelineEvents = useMemo(
    () => buildTimelineEvents(pbA, pbB, shifts),
    [pbA, pbB, shifts],
  );

  // Load optional precomputed replay index once
  useEffect(() => {
    let alive = true;
    fetch("/replays/index.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: ReplayIndex | null) => {
        if (alive && j?.replays) setReplayIndex(j);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Load world for scenarioId
  useEffect(() => {
    let alive = true;
    fetch(`/api/world?scenario=${scenarioId}`)
      .then((r) => r.json())
      .then((w: WorldData) => {
        if (!alive) return;
        setWorld(w);
        setFleet({ ...w.scenario.fleet });
        setPbA(null);
        setPbB(null);
        setShifts([]);
        setIgnitions([]);
        setFrame(0);
        playheadRef.current = 0;
        setPlaying(false);
        setWiRes(null);
        setSelCell(null);
        setSelUnit(null);
        onScenarioChange?.(w.scenario.id, w.scenario.name);
        onStatusChange?.("idle");
      })
      .catch((e) => {
        if (alive) {
          setErr(String(e));
          onStatusChange?.("error");
        }
      });
    return () => {
      alive = false;
    };
  }, [scenarioId, onScenarioChange, onStatusChange]);

  const seekTo = useCallback(
    (nextF: number, pause = false) => {
      const clamped = Math.max(0, Math.min(maxFrameRef.current, nextF));
      playheadRef.current = clamped;
      setFrame(Math.floor(clamped));
      if (pause) setPlaying(false);
      emitFrame();
    },
    [emitFrame],
  );

  const runRef = useRef<((sh: Shift[], keepFrame?: boolean) => Promise<void>) | null>(null);

  const run = useCallback(
    async (sh: Shift[], keepFrame = false) => {
      setLoading(true);
      setErr(null);
      onStatusChange?.("running");
      try {
        const fetchOne = async (strategy: string): Promise<SimResponse> => {
          const hit = findReplay(replayIndex, world, scenarioId, strategy, seed, fleet, sh, ignitions);
          if (hit) {
            const rr = await fetch(`/replays/${hit.file}`);
            if (rr.ok) {
              const doc = (await rr.json()) as SimResponse;
              return {
                ...doc,
                source: doc.source ?? hit.source,
                riskSource: doc.riskSource ?? hit.riskSource,
                replayMeta: doc.replayMeta ?? {
                  isReplay: true,
                  generatedAt: hit.generatedAt,
                  gitCommit: hit.gitCommit,
                  worldHash: hit.worldHash,
                  inputs: hit.inputs,
                },
              };
            }
          }
          return simulate({
            scenario: scenarioId,
            strategy,
            seed,
            fleet,
            shifts: sh,
            ignitions,
          });
        };
        const [a, b] = await Promise.all([fetchOne(stratA), fetchOne(stratB)]);
        const builtA = buildPlayback(a);
        const builtB = buildPlayback(b);
        setPbA(builtA);
        setPbB(builtB);
        if (!keepFrame) {
          playheadRef.current = 0;
          setFrame(0);
        }
        onStatusChange?.("done");
        onRunComplete?.({
          scenarioId,
          scenarioName: world?.scenarios.find((s) => s.id === scenarioId)?.name ?? scenarioId,
          seed,
          stratA,
          stratB,
          metricsA: a.metrics,
          metricsB: b.metrics,
          burnedA: builtA.burned,
          burnedB: builtB.burned,
          source: b.source ?? a.source ?? world?.source ?? "synthetic",
          riskSource: b.riskSource ?? a.riskSource ?? world?.riskSource ?? "heuristic",
          responseDelay: b.meta.responseDelay,
          maxSteps: Math.max(builtA.frames.length, builtB.frames.length) - 1,
          completedAt: new Date().toISOString(),
        });
        emitFrame();
      } catch (e) {
        const msg = String(e);
        setErr(msg);
        onStatusChange?.("error");
        onErrorToast?.("Simulation failed", msg, () => void runRef.current?.(sh, keepFrame));
      } finally {
        setLoading(false);
      }
    },
    [scenarioId, seed, fleet, stratA, stratB, ignitions, replayIndex, onStatusChange, onRunComplete, onErrorToast, world, emitFrame],
  );

  useEffect(() => {
    runRef.current = run;
  }, [run]);

  // Expose imperative handle for Dashboard command palette / guided tour (no setState in effect!)
  useEffect(() => {
    if (!handleRef) return;
    handleRef.current = {
      run: () => void run(shifts),
      setScenario: (id) => setScenarioId(id),
      setStrategy: (side, st) => {
        if (side === "A") setStratA(st);
        else setStratB(st);
      },
      toggleLayer: (ly) => {
        const cur = getLayersClient();
        updateStoredLayers({ ...cur, [ly]: !cur[ly] });
      },
      seek: (step) => seekTo(step, true),
      ensureRunAndSeek: (step) => {
        if (!pbA && !pbB && world) {
          void run([]).then(() => {
            playheadRef.current = step;
            setFrame(step);
            emitFrame();
          });
        } else {
          seekTo(step, true);
        }
      },
    };
    return () => {
      handleRef.current = null;
    };
  }, [handleRef, run, shifts, seekTo, pbA, pbB, world, emitFrame]);

  // 60fps requestAnimationFrame playback loop (only updates React `frame` on integer step change!)
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    let lastTs = performance.now();
    let lastIntFrame = Math.floor(playheadRef.current);

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      const mf = maxFrameRef.current;
      let next = playheadRef.current + dt * BASE_STEPS_PER_SEC * speedRef.current;
      if (next >= mf) {
        if (loopRef.current && mf > 0) {
          next = 0;
        } else {
          playheadRef.current = mf;
          setFrame(mf);
          emitFrame();
          setPlaying(false);
          return;
        }
      }
      playheadRef.current = next;
      emitFrame();
      const intF = Math.floor(next);
      if (intF !== lastIntFrame) {
        lastIntFrame = intF;
        setFrame(intF);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, emitFrame]);

  // Keyboard shortcuts for player & layers (Space, Left/Right, [ / ], L, 1/2, Esc)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing =
        el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.isContentEditable);
      if (typing) return;

      // Only handle playback shortcuts when Simulation view is visible
      const simContainer = document.getElementById("sim-view-root");
      if (!simContainer || simContainer.offsetParent === null) return;

      if (e.key === " ") {
        if (pbA || pbB) {
          e.preventDefault();
          setPlaying((p) => {
            if (!p && playheadRef.current >= maxFrameRef.current) {
              playheadRef.current = 0;
              setFrame(0);
            }
            return !p;
          });
        }
      } else if (e.key === "ArrowLeft" && (pbA || pbB)) {
        e.preventDefault();
        seekTo(Math.floor(playheadRef.current) - 1, true);
      } else if (e.key === "ArrowRight" && (pbA || pbB)) {
        e.preventDefault();
        seekTo(Math.floor(playheadRef.current) + 1, true);
      } else if (e.key === "[") {
        setSpeed((s) => {
          const idx = SPEEDS.indexOf(s as (typeof SPEEDS)[number]);
          return SPEEDS[Math.max(0, (idx < 0 ? 1 : idx) - 1)];
        });
      } else if (e.key === "]") {
        setSpeed((s) => {
          const idx = SPEEDS.indexOf(s as (typeof SPEEDS)[number]);
          return SPEEDS[Math.min(SPEEDS.length - 1, (idx < 0 ? 1 : idx) + 1)];
        });
      } else if (e.key === "l" || e.key === "L") {
        setLayersOpen((o) => !o);
      } else if (e.key === "1") {
        setFocusPanel("A");
      } else if (e.key === "2") {
        setFocusPanel("B");
      } else if (e.key === "Escape") {
        setPick(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pbA, pbB, seekTo]);

  const applyWindNow = async () => {
    const sh = [...shifts, { t: frame, speed: wind.speed, dir: wind.dir }];
    setShifts(sh);
    await run(sh, true);
    setPlaying(true);
  };

  const runWhatIf = async () => {
    setWiLoading(true);
    setErr(null);
    try {
      const mk = (f: Record<string, number>, sh: Shift[]) =>
        simulate({ scenario: scenarioId, strategy: stratB, seed, fleet: f, shifts: sh, ignitions });
      const modFleet = { engine: fleet.engine + wi.addEngine, crew: fleet.crew + wi.addCrew };
      const modShifts = wi.shiftOn ? [...shifts, { t: wi.t, speed: wi.speed, dir: wi.dir }] : shifts;
      const [base, mod] = await Promise.all([mk(fleet, shifts), mk(modFleet, modShifts)]);
      setWiRes({ base: buildPlayback(base), mod: buildPlayback(mod) });
      setWiGhostOn(true);
    } catch (e) {
      setErr(String(e));
    } finally {
      setWiLoading(false);
    }
  };

  const onCell = useCallback(
    (c: number) => {
      if (pick) {
        const y = (c / 64) | 0;
        const x = c % 64;
        setIgnitions((p) => [...p.slice(-2), [y, x]]);
        setPick(false);
        return;
      }
      setSelCell(c);
      setSelUnit(null);
    },
    [pick],
  );

  const onUnit = useCallback((id: number) => {
    setSelUnit(id);
    setSelCell(null);
  }, []);

  const weatherNow =
    pbB?.res.recording.weather[Math.min(frame, pbB.res.recording.weather.length - 1)] ??
    pbA?.res.recording.weather[Math.min(frame, pbA.res.recording.weather.length - 1)];

  const cellInfo = useMemo(() => {
    if (!world || selCell === null) return null;
    const L = world.layers;
    const wx = weatherNow ?? {
      speed: world.scenario.weather.speed,
      dir: world.scenario.weather.dir,
      temp: world.scenario.weather.temp,
      rh: world.scenario.weather.rh,
      moisture: 0.1,
    };
    return { c: selCell, ex: explainCell(L, world.physics, wx, selCell), wx };
  }, [world, selCell, weatherNow]);

  const riskRange = useMemo<[number, number] | undefined>(() => {
    if (!world) return undefined;
    let mn = Infinity;
    let mx = -Infinity;
    const { fuel, risk } = world.layers;
    for (let i = 0; i < risk.length; i++) {
      if (fuel[i] !== 0) {
        if (risk[i] < mn) mn = risk[i];
        if (risk[i] > mx) mx = risk[i];
      }
    }
    if (!Number.isFinite(mn) || !Number.isFinite(mx)) return undefined;
    return [mn, mx];
  }, [world]);

  // Live difference ribbon text
  const diffRibbon = useMemo(() => {
    if (!pbA || !pbB) return null;
    const fA = Math.min(frame, pbA.burned.length - 1);
    const fB = Math.min(frame, pbB.burned.length - 1);
    const bA = pbA.burned[fA];
    const bB = pbB.burned[fB];
    const d = bA - bB; // positive => B burned fewer ha
    const mins = frame * 10;
    const nameA = STRATEGY_LABELS[stratA] ?? stratA;
    const nameB = STRATEGY_LABELS[stratB] ?? stratB;
    if (d === 0) {
      return { tone: "neutral" as const, text: `A and B are tied at ${bA} ha burned at t = ${mins} min` };
    }
    if (d > 0) {
      return {
        tone: "good" as const,
        text: `B (${nameB}) has burned ${d} ha fewer than A (${nameA}) at t = ${mins} min`,
      };
    }
    return {
      tone: "warn" as const,
      text: `A (${nameA}) has burned ${Math.abs(d)} ha fewer than B (${nameB}) at t = ${mins} min`,
    };
  }, [pbA, pbB, frame, stratA, stratB]);

  if (!world) {
    return (
      <div className="grid gap-4 lg:grid-cols-[290px_1fr]">
        <Card className="space-y-3">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-24 w-full" />
        </Card>
        <div className="space-y-4">
          <Skeleton className="h-20 w-full" />
          <div className="grid gap-4 xl:grid-cols-2">
            <Skeleton className="aspect-square w-full" />
            <Skeleton className="aspect-square w-full" />
          </div>
        </div>
      </div>
    );
  }

  const renderPanel = (
    key: "A" | "B",
    label: string,
    strat: string,
    setStrat: (s: string) => void,
    pb: Playback | null,
    dv: ReturnType<typeof derivePlayback> | null,
  ) => {
    const f = pb ? Math.min(frame, pb.frames.length - 1) : 0;
    const m = pb?.res.metrics;
    const decisions = pb ? pb.res.recording.decisions.filter((d) => d.t <= f) : [];
    const unitDecision = selUnit !== null ? [...decisions].reverse().find((d) => d.unitId === selUnit) : null;
    const tr = pb && selUnit !== null ? pb.res.recording.track[f] : null;
    const uIdx = pb && selUnit !== null ? pb.res.recording.units.findIndex((u) => u.id === selUnit) : -1;
    const done = pb && f >= pb.frames.length - 1;
    const accent = key === "A" ? STRATEGY_COLORS.A : STRATEGY_COLORS.B;
    const isFocused = focusPanel === key;
    const stMeta =
      uIdx >= 0 && tr ? UNIT_STATUS_META[tr[uIdx * 5 + 2]] ?? UNIT_STATUS_META[0] : null;
    const effectivePb = key === "B" && wiGhostOn && wiRes ? wiRes.mod : pb;
    const effectiveDerived = key === "B" && wiGhostOn && wiRes ? derivedMod : dv;
    const ghostFrame =
      key === "B" && wiGhostOn && wiRes
        ? wiRes.base.frames[Math.min(f, wiRes.base.frames.length - 1)]
        : null;
    const fcNow = effectivePb ? forecastAtFrame(effectivePb, f) : null;

    return (
      <Card
        as="article"
        className={`min-w-0 space-y-2.5 p-3 transition ${
          isFocused ? (key === "A" ? "border-sky-500/70" : "border-orange-500/70") : ""
        }`}
      >
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Badge tone={key === "A" ? "a" : "b"} className="shrink-0 font-bold">
              {label}
            </Badge>
            <select
              aria-label={`Strategy ${key}`}
              className={`${inp} min-w-0 flex-1 truncate py-1`}
              value={strat}
              onChange={(e) => setStrat(e.target.value)}
            >
              {Object.entries(world.strategies).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          {(effectivePb?.res.replayMeta?.isReplay || (key === "B" && wiGhostOn && wiRes) || fcNow) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {effectivePb?.res.replayMeta?.isReplay && (
                <Badge
                  tone="neutral"
                  title={`Loaded from precomputed /replays (generated ${effectivePb.res.replayMeta.generatedAt}, commit ${effectivePb.res.replayMeta.gitCommit})`}
                >
                  <span className="inline-flex items-center gap-1">
                    <IconActivity size={11} /> instant replay · {new Date(effectivePb.res.replayMeta.generatedAt).toLocaleDateString()}
                  </span>
                </Badge>
              )}
              {effectivePb?.res.replayMeta?.isReplay && (
                <Badge tone={effectivePb.res.source === "real" ? "real" : effectivePb.res.source === "benchmark" ? "benchmark" : "synthetic"}>
                  {effectivePb.res.source === "real"
                    ? "REAL"
                    : effectivePb.res.source === "benchmark"
                      ? <span className="inline-flex items-center gap-1"><IconTriangle size={9} /> BENCHMARK (synth)</span>
                      : <span className="inline-flex items-center gap-1"><IconTriangle size={9} /> SYNTHETIC</span>}
                </Badge>
              )}
              {key === "B" && wiGhostOn && wiRes && (
                <Badge tone="purple">What-if active</Badge>
              )}
              {fcNow && (
                <Badge tone="purple" title="Ensemble forecast coefficient of variation">
                  CV {(fcNow.uncertainty * 100).toFixed(0)}%
                </Badge>
              )}
            </div>
          )}
        </div>

        <MapCanvas
          world={world}
          pb={effectivePb}
          derived={effectiveDerived}
          frame={frame}
          frameBus={frameBus}
          hoverBus={hoverBus}
          layers={layers}
          selectedCell={selCell}
          selectedUnit={selUnit}
          pickMode={pick}
          ignitions={ignitions}
          ghostFrame={ghostFrame}
          ghostLabel={ghostFrame ? "baseline B perimeter" : undefined}
          accentColor={accent}
          badgeText={`${key} · ${STRATEGY_LABELS[strat] ?? strat}`}
          onCell={onCell}
          onUnit={onUnit}
          onSetIgnition={(y, x) => setIgnitions((prev) => [...prev.slice(-2), [y, x]])}
        />

        <div className="grid grid-cols-4 gap-2 text-center">
          <Stat k="Burned" v={pb ? `${pb.burned[f]} ha` : "–"} color={accent} />
          <Stat k="Active front" v={pb ? String(pb.burning[f]) : "–"} />
          <Stat
            k="Status"
            v={pb ? (pb.burning[f] === 0 ? `${hhmm(f)} contained` : done ? "uncontained" : "active") : "-"}
            color={pb && pb.burning[f] === 0 ? STRATEGY_COLORS.teal : undefined}
          />
          <Stat k="Units" v={pb ? String(pb.res.recording.units.length) : "–"} />
        </div>

        {m && (
          <div className="fl-card-subtle grid grid-cols-3 gap-x-3 gap-y-1 p-2 text-[12px] text-slate-300">
            <span>Final: <b className="tnum text-slate-100">{m.burnedHa.toFixed(0)} ha</b></span>
            <span>Peak front: <b className="tnum">{m.peakFire}</b></span>
            <span>Contain: <b className="tnum">{m.contained ? hhmm(m.containmentStep) : "no"}</b></span>
            <span>Travel: <b className="tnum">{m.travelKm.toFixed(1)} km</b></span>
            <span>Treated: <b className="tnum">{m.cellsTreated}</b> ({m.actions} acts)</span>
            <span>Value lost: <b className="tnum">{m.valueLost.toFixed(0)}</b></span>
          </div>
        )}

        {pb && selUnit !== null && uIdx >= 0 && tr && stMeta && dv && (
          <div className="rounded-[8px] border border-sky-500/50 bg-sky-950/40 p-2.5 text-[12px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-100">
                Unit {selUnit} ({pb.res.recording.units[uIdx].type}) · ({tr[uIdx * 5]}, {tr[uIdx * 5 + 1]})
              </span>
              <Badge tone="neutral">
                <span style={{ color: stMeta.color }} className="font-mono font-bold" aria-hidden="true">{stMeta.short}</span>
                {stMeta.label}
              </Badge>
            </div>
            <div className="tnum mt-1 flex flex-wrap gap-x-3 text-slate-300">
              <span>Target: <b>{tr[uIdx * 5 + 3] >= 0 ? `(${tr[uIdx * 5 + 3]}, ${tr[uIdx * 5 + 4]})` : "none"}</b></span>
              <span>Cooldown: <b>{dv.cooldownRem[f * dv.nUnits + uIdx]} steps</b></span>
              <span>Travelled: <b>{(dv.cumDist[f * dv.nUnits + uIdx] * 0.1).toFixed(2)} km</b></span>
            </div>
            <div className="mt-1 text-sky-200">
              {unitDecision
                ? `t=${unitDecision.t}: ${unitDecision.reason}`
                : "No dispatch decision yet (waiting for response delay or idle)."}
            </div>
          </div>
        )}

        <details className="rounded-[8px] border border-white/10 bg-[#080a0f]/75 p-2 text-[12px] leading-snug text-slate-300">
          <summary className="cursor-pointer text-[11px] font-semibold tracking-wide text-slate-400 uppercase select-none">
            Dispatch log (up to t={f} · {decisions.length})
          </summary>
          <div className="mt-1.5 max-h-32 overflow-auto">
            {decisions.length === 0 && <div className="text-slate-400">No decisions yet</div>}
            {decisions
              .slice(-10)
              .reverse()
              .map((d, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => onUnit(d.unitId)}
                  className="block w-full rounded px-1 py-0.5 text-left hover:bg-slate-800/80 hover:text-white"
                >
                  <span className="tnum mr-1 text-slate-400">t={d.t}</span>
                  {d.reason}
                </button>
              ))}
          </div>
        </details>
      </Card>
    );
  };

  const delta = (a: number, b: number) => `${b - a >= 0 ? "+" : ""}${(b - a).toFixed(0)}`;

  return (
    <div id="sim-view-root" className="grid gap-4 lg:grid-cols-[290px_1fr]">
      {/* Left sidebar (hidden in presenter mode) */}
      <aside className="presenter-hide space-y-3">
        <Card className="space-y-3 p-3.5 text-[13px]">
          <Field label="Scenario">
            <select
              className={inp}
              value={scenarioId}
              onChange={(e) => setScenarioId(e.target.value)}
            >
              {world.scenarios.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[12px] text-slate-400">
              {world.scenarios.find((s) => s.id === scenarioId)?.description}
            </p>
          </Field>

          <Field label="Seed (identical for A & B)">
            <input
              className={`${inp} tnum`}
              type="number"
              value={seed}
              onChange={(e) => setSeed(Number(e.target.value))}
            />
          </Field>

          <div className="grid grid-cols-2 gap-2">
            <Field label="Fire engines">
              <input
                className={`${inp} tnum`}
                type="number"
                min={0}
                max={12}
                value={fleet.engine}
                onChange={(e) => setFleet({ ...fleet, engine: Number(e.target.value) })}
              />
            </Field>
            <Field label="Hand crews">
              <input
                className={`${inp} tnum`}
                type="number"
                min={0}
                max={12}
                value={fleet.crew}
                onChange={(e) => setFleet({ ...fleet, crew: Number(e.target.value) })}
              />
            </Field>
          </div>
          <p className="text-[12px] text-slate-400">
            Engine: {world.unitTypes.engine.speed} cells/step, cap {world.unitTypes.engine.capacity}, cd{" "}
            {world.unitTypes.engine.cooldown}. Crew: {world.unitTypes.crew.speed} cells/step, cap{" "}
            {world.unitTypes.crew.capacity}, cd {world.unitTypes.crew.cooldown}.
          </p>

          <Field
            label={`Ignition ${
              ignitions.length
                ? ignitions.map(([y, x]) => `(${y},${x})`).join(" ")
                : "(scenario default)"
            }`}
          >
            <div className="flex gap-2">
              <button
                type="button"
                className={`${btn} flex-1 ${
                  pick
                    ? "bg-amber-400 text-slate-950"
                    : "border border-slate-600 bg-slate-800 text-slate-100 hover:bg-slate-700"
                }`}
                onClick={() => setPick(!pick)}
              >
                {pick ? "Click map…" : "Pick on map"}
              </button>
              <button
                type="button"
                className={`${btn} border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700`}
                onClick={() => setIgnitions([])}
              >
                Clear
              </button>
            </div>
          </Field>

          <div className="fl-card-subtle space-y-2 p-2.5">
            <div className="text-[12px] font-semibold text-slate-200">
              Wind shift override ({world.scenario.weather.speed} m/s →{" "}
              {compass(world.scenario.weather.dir)} base)
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Speed (m/s)">
                <input
                  className={`${inp} tnum`}
                  type="number"
                  min={0}
                  max={30}
                  value={wind.speed}
                  onChange={(e) => setWind({ ...wind, speed: Number(e.target.value) })}
                />
              </Field>
              <Field label={`Toward ${compass(wind.dir)} (°)`}>
                <input
                  className={`${inp} tnum`}
                  type="number"
                  min={0}
                  max={359}
                  value={wind.dir}
                  onChange={(e) => setWind({ ...wind, dir: Number(e.target.value) })}
                />
              </Field>
            </div>
            <button
              type="button"
              className={`${btn} w-full bg-orange-600 text-white hover:bg-orange-500`}
              disabled={!pbA || loading}
              title={!pbA ? "Run a simulation first before shifting wind mid-episode" : "Apply wind shift at current step"}
              onClick={applyWindNow}
            >
              Shift wind at t={frame} &amp; continue
            </button>
            {shifts.length > 0 && (
              <div className="text-[12px] text-slate-400">
                Active: {shifts.map((s) => `t=${s.t}: ${s.speed}m/s→${compass(s.dir)}`).join("; ")}{" "}
                <button type="button" className="text-sky-300 underline" onClick={() => setShifts([])}>
                  clear
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            className={`${btn} inline-flex w-full items-center justify-center gap-1.5 bg-[#38b8a6] py-2 font-semibold text-[#080a0f] hover:brightness-110`}
            disabled={loading}
            onClick={() => run(shifts)}
          >
            {loading ? "Simulating..." : <><IconPlay size={13} /> Run both strategies</>}
          </button>
          {err && (
            <div className="rounded-[8px] border border-pink-500/50 bg-pink-950/60 p-2 text-[12px] text-pink-200">
              {err}
            </div>
          )}
        </Card>

        {/* Collapsible Layers panel (shortcut: L) */}
        <Card className="p-3.5">
          <button
            type="button"
            onClick={() => setLayersOpen((o) => !o)}
            className="flex w-full items-center justify-between text-left text-[13px] font-semibold text-slate-100"
            aria-expanded={layersOpen}
          >
            <span>Map layers &amp; legend</span>
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
              <IconNext size={12} className={layersOpen ? "rotate-90 transition-transform" : "transition-transform"} /> (L)
            </span>
          </button>
          {layersOpen && (
            <div className="mt-3">
              <LayerPanel
                layers={layers}
                riskSource={world.riskSource}
                riskRange={riskRange}
                onChange={updateStoredLayers}
              />
            </div>
          )}
        </Card>
      </aside>

      {/* Main simulation stage */}
      <section className="min-w-0 space-y-4">
        <PlayerBar
          pbA={pbA}
          pbB={pbB}
          frame={frame}
          maxFrame={maxFrame}
          playing={playing}
          speed={speed}
          loop={loop}
          events={timelineEvents}
          weatherNow={weatherNow}
          onPlayToggle={() => {
            if (!playing && playheadRef.current >= maxFrame) seekTo(0);
            setPlaying((p) => !p);
          }}
          onStep={(d) => seekTo(Math.floor(playheadRef.current) + d, true)}
          onSeek={(f) => seekTo(f, true)}
          onReset={() => seekTo(0, true)}
          onSpeedChange={setSpeed}
          onLoopToggle={() => setLoop((l) => !l)}
        />

        {/* Compare mode + live difference ribbon */}
        {(pbA || pbB) && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            {diffRibbon ? (
              <Badge tone={diffRibbon.tone} className="tnum px-3 py-1 text-[13px] font-semibold">
                {diffRibbon.text}
              </Badge>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <SegmentedControl
                ariaLabel="Map comparison mode"
                size="xs"
                value={compareMode}
                onChange={setCompareMode}
                options={[
                  { value: "side", label: "Side-by-side" },
                  { value: "swipe", label: "Swipe compare" },
                ]}
              />
            </div>
          </div>
        )}

        {!pbA && (
          <EmptyState
            icon={<IconFlame size={22} className="text-[#f26a2e]" />}
            title="Ready to simulate"
            description={`Choose strategies A and B and press "Run both strategies". Both panels share identical seeds, ignitions, weather, and per-cell random numbers. Dispatch starts after the ${world.scenario.responseDelay}-step (${hhmm(world.scenario.responseDelay)}) mobilisation delay.`}
            action={
              <button
                type="button"
                disabled={loading}
                onClick={() => run(shifts)}
                className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#f26a2e] px-4 py-2 text-[13px] font-semibold text-[#080a0f] hover:brightness-110"
              >
                {loading ? "Simulating..." : <><IconPlay size={13} /> Run default comparison</>}
              </button>
            }
          />
        )}

        {compareMode === "side" ? (
          <div className="grid gap-4 md:grid-cols-2">
            {renderPanel("A", "A · baseline", stratA, setStratA, pbA, derivedA)}
            {renderPanel("B", "B · candidate", stratB, setStratB, pbB, derivedB)}
          </div>
        ) : (
          <Card className="space-y-3 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <Badge tone="a"><IconPrev size={11} /> Left: A · {STRATEGY_LABELS[stratA] ?? stratA} ({pbA ? `${pbA.burned[Math.min(frame, pbA.burned.length - 1)]} ha` : "-"})</Badge>
              <Badge tone="b">Right: B · {STRATEGY_LABELS[stratB] ?? stratB} ({pbB ? `${pbB.burned[Math.min(frame, pbB.burned.length - 1)]} ha` : "-"}) <IconNext size={11} /></Badge>
            </div>
            <div className="relative mx-auto w-full max-w-[720px]">
              <MapCanvas
                world={world}
                pb={pbB}
                derived={derivedB}
                frame={frame}
                frameBus={frameBus}
                hoverBus={hoverBus}
                layers={layers}
                selectedCell={selCell}
                selectedUnit={selUnit}
                pickMode={pick}
                ignitions={ignitions}
                accentColor={STRATEGY_COLORS.B}
                badgeText={`B · ${STRATEGY_LABELS[stratB] ?? stratB}`}
                onCell={onCell}
                onUnit={onUnit}
              />
              <div
                className="pointer-events-none absolute inset-0"
                style={{ clipPath: `inset(0 ${100 - swipePct}% 0 0)` }}
              >
                <MapCanvas
                  world={world}
                  pb={pbA}
                  derived={derivedA}
                  frame={frame}
                  frameBus={frameBus}
                  hoverBus={hoverBus}
                  layers={layers}
                  selectedCell={selCell}
                  selectedUnit={selUnit}
                  pickMode={pick}
                  ignitions={ignitions}
                  accentColor={STRATEGY_COLORS.A}
                  badgeText={`A · ${STRATEGY_LABELS[stratA] ?? stratA}`}
                  onCell={onCell}
                  onUnit={onUnit}
                  hideTooltip
                />
              </div>
              {/* Divider line */}
              <div
                className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-white shadow"
                style={{ left: `${swipePct}%` }}
                aria-hidden="true"
              >
                <div className="absolute top-1/2 left-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center gap-0.5 rounded-full border-2 border-white bg-[#0a0c12] text-white shadow-lg">
                  <IconPrev size={10} />
                  <IconNext size={10} />
                </div>
              </div>
              <input
                type="range"
                aria-label="Swipe comparison divider position"
                min={0}
                max={100}
                value={swipePct}
                onChange={(e) => setSwipePct(Number(e.target.value))}
                className="absolute inset-0 z-20 h-full w-full cursor-ew-resize opacity-0"
              />
            </div>
          </Card>
        )}

        {/* Rearrangeable workspace dock (saved in localStorage) */}
        <DockLayout
          storageKey="fireline.sim.dock.v1"
          items={[
            {
              id: "telemetry",
              label: "Telemetry & Unit Gantt",
              content: (
                <TelemetryPanel
                  pbA={pbA}
                  pbB={pbB}
                  derivedA={derivedA}
                  derivedB={derivedB}
                  stratA={stratA}
                  stratB={stratB}
                  frame={frame}
                  source={pbB?.res.source ?? pbA?.res.source ?? world.source ?? "synthetic"}
                  onSeek={(s) => seekTo(s, true)}
                  onSelectUnit={onUnit}
                />
              ),
            },
            {
              id: "decisions",
              label: "Decision Intelligence",
              content: (
                <DecisionPanel
                  world={world}
                  pbA={pbA}
                  pbB={pbB}
                  stratA={stratA}
                  stratB={stratB}
                  frame={frame}
                  onSeek={(s) => seekTo(s, true)}
                  onSelectUnit={onUnit}
                />
              ),
            },
          ]}
        />

        {/* Pinned cell inspector card */}
        {cellInfo && (
          <Card className="space-y-2 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-100">
                Pinned cell ({(cellInfo.c / 64) | 0}, {cellInfo.c % 64}) — physics ignition factors
              </span>
              <button
                type="button"
                onClick={() => setSelCell(null)}
                className="inline-flex items-center gap-1 text-[12px] text-slate-400 hover:text-white"
              >
                Clear pin <IconX size={12} />
              </button>
            </div>
            <div className="tnum grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] text-slate-300 md:grid-cols-4">
              <span>Fuel: <b>{world.fuelNames[world.layers.fuel[cellInfo.c]]}</b></span>
              <span>Elevation: <b>{world.layers.elevation[cellInfo.c]} m</b></span>
              <span>Slope: <b>{world.layers.slope[cellInfo.c]}°</b></span>
              <span>Flammability: <b>{world.layers.flam[cellInfo.c].toFixed(2)}</b></span>
              <span>Value at risk: <b>{world.layers.value[cellInfo.c]}</b></span>
              <span>{world.riskSource === "model" ? "ML ignition risk" : "Heuristic risk"}: <b>{world.layers.risk[cellInfo.c]}</b></span>
              {pbB &&
                (() => {
                  const q = forecastAtFrame(pbB, Math.min(frame, pbB.frames.length - 1));
                  const arr = q?.arrival?.[cellInfo.c];
                  return (
                    <>
                      <span>Burn prob (B): <b>{q ? `${Math.round((q.data[cellInfo.c] / 255) * 100)}%` : "n/a"}</b></span>
                      <span>Arrival (B): <b>{arr === undefined ? "n/a" : arr === 255 ? ">H" : `${Math.round(arr)} min`}</b></span>
                    </>
                  );
                })()}
            </div>
            {cellInfo.ex ? (
              <div className="space-y-1">
                <p className="text-[12px] text-slate-400">
                  Per-step ignition probability from most dangerous neighbour ({cellInfo.ex.fromDir}):{" "}
                  <b className="tnum text-orange-300">{(cellInfo.ex.p * 100).toFixed(1)}%</b>. Exact
                  multiplicative physics CA factors (note: only global SHAP summary plots are
                  published on the Method &amp; data tab — no per-cell SHAP values are stored).
                </p>
                {cellInfo.ex.factors.map((fac) => (
                  <div key={fac.name} className="flex items-center gap-2 text-[12px]">
                    <span className="w-20 text-slate-300">{fac.name}</span>
                    <div className="relative h-3 flex-1 rounded bg-slate-800">
                      <div className="absolute top-0 h-3 w-px bg-slate-500" style={{ left: "50%" }} />
                      <div
                        className={`absolute top-0 h-3 rounded ${fac.log >= 0 ? "bg-orange-500" : "bg-sky-400"}`}
                        style={{
                          left: fac.log >= 0 ? "50%" : `${50 + Math.max(-1, fac.log / 3) * 50}%`,
                          width: `${Math.min(1, Math.abs(fac.log) / 3) * 50}%`,
                        }}
                      />
                    </div>
                    <span className="tnum w-14 text-right">
                      ×{fac.value < 0.01 ? fac.value.toExponential(1) : fac.value.toFixed(2)}
                    </span>
                    <span className="hidden w-72 truncate text-slate-400 md:inline" title={fac.note}>
                      {fac.note}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-slate-400">Non-burnable cell.</p>
            )}
          </Card>
        )}

        {/* Collapsible Counterfactual what-if (enhanced with ghost perimeter overlay) */}
        <details open={Boolean(wiRes)} className="fl-card presenter-hide p-3.5 text-[13px]">
          <summary className="cursor-pointer font-semibold text-slate-100 select-none">
            What-if counterfactual replay (candidate B on the same seed)
          </summary>
          <div className="mt-2.5 space-y-2">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="+ engines">
              <input className={`${inp} tnum w-20`} type="number" min={0} max={8} value={wi.addEngine} onChange={(e) => setWi({ ...wi, addEngine: Number(e.target.value) })} />
            </Field>
            <Field label="+ crews">
              <input className={`${inp} tnum w-20`} type="number" min={0} max={8} value={wi.addCrew} onChange={(e) => setWi({ ...wi, addCrew: Number(e.target.value) })} />
            </Field>
            <label className="flex items-center gap-1.5 pb-1.5 text-[12px] text-slate-300">
              <input type="checkbox" checked={wi.shiftOn} onChange={() => setWi({ ...wi, shiftOn: !wi.shiftOn })} />
              wind shift at t=
            </label>
            <Field label="t">
              <input className={`${inp} tnum w-20`} type="number" min={0} value={wi.t} onChange={(e) => setWi({ ...wi, t: Number(e.target.value) })} />
            </Field>
            <Field label="m/s">
              <input className={`${inp} tnum w-20`} type="number" value={wi.speed} onChange={(e) => setWi({ ...wi, speed: Number(e.target.value) })} />
            </Field>
            <Field label="toward °">
              <input className={`${inp} tnum w-20`} type="number" value={wi.dir} onChange={(e) => setWi({ ...wi, dir: Number(e.target.value) })} />
            </Field>
            <button
              type="button"
              className={`${btn} bg-violet-600 text-white hover:bg-violet-500`}
              disabled={wiLoading}
              onClick={runWhatIf}
            >
              {wiLoading ? "Running…" : "Run what-if"}
            </button>
          </div>
          {wiRes && (
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  <Badge tone={wiRes.mod.res.metrics.burnedHa <= wiRes.base.res.metrics.burnedHa ? "good" : "bad"} className="tnum">
                    Burned Δ {delta(wiRes.base.res.metrics.burnedHa, wiRes.mod.res.metrics.burnedHa)} ha
                  </Badge>
                  <Badge tone={wiRes.mod.res.metrics.containmentStep <= wiRes.base.res.metrics.containmentStep ? "good" : "bad"} className="tnum">
                    Containment Δ {delta(wiRes.base.res.metrics.containmentStep, wiRes.mod.res.metrics.containmentStep)} steps
                  </Badge>
                  <Badge tone={wiRes.mod.res.metrics.valueLost <= wiRes.base.res.metrics.valueLost ? "good" : "bad"} className="tnum">
                    Value Δ {delta(wiRes.base.res.metrics.valueLost, wiRes.mod.res.metrics.valueLost)}
                  </Badge>
                </div>
                <SegmentedControl
                  ariaLabel="What-if map overlay"
                  size="xs"
                  value={wiGhostOn ? "whatif" : "normal"}
                  onChange={(v) => setWiGhostOn(v === "whatif")}
                  options={[
                    { value: "normal", label: "Normal B" },
                    { value: "whatif", label: "What-if + ghost perimeter" },
                  ]}
                />
              </div>
              <table className="tnum w-full max-w-xl text-left text-[12px]">
                <thead className="text-slate-400">
                  <tr>
                    <th className="py-1">Metric</th>
                    <th className="py-1">Baseline B</th>
                    <th className="py-1">What-if</th>
                    <th className="py-1">Δ</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-slate-800"><td className="py-1">Burned (ha)</td><td>{wiRes.base.res.metrics.burnedHa.toFixed(0)}</td><td>{wiRes.mod.res.metrics.burnedHa.toFixed(0)}</td><td className="font-bold">{delta(wiRes.base.res.metrics.burnedHa, wiRes.mod.res.metrics.burnedHa)}</td></tr>
                  <tr className="border-t border-slate-800"><td className="py-1">Containment</td><td>{hhmm(wiRes.base.res.metrics.containmentStep)} (t={wiRes.base.res.metrics.containmentStep})</td><td>{hhmm(wiRes.mod.res.metrics.containmentStep)} (t={wiRes.mod.res.metrics.containmentStep})</td><td className="font-bold">{delta(wiRes.base.res.metrics.containmentStep, wiRes.mod.res.metrics.containmentStep)} steps</td></tr>
                  <tr className="border-t border-slate-800"><td className="py-1">Travel (km)</td><td>{wiRes.base.res.metrics.travelKm.toFixed(1)}</td><td>{wiRes.mod.res.metrics.travelKm.toFixed(1)}</td><td className="font-bold">{delta(wiRes.base.res.metrics.travelKm, wiRes.mod.res.metrics.travelKm)}</td></tr>
                  <tr className="border-t border-slate-800"><td className="py-1">Value lost</td><td>{wiRes.base.res.metrics.valueLost.toFixed(0)}</td><td>{wiRes.mod.res.metrics.valueLost.toFixed(0)}</td><td className="font-bold">{delta(wiRes.base.res.metrics.valueLost, wiRes.mod.res.metrics.valueLost)}</td></tr>
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[12px] text-slate-400">
            Single-seed counterfactual: fire is chaotic, so a single delta is illustrative, not statistically meaningful. Use Results for paired statistics.
          </p>
          </div>
        </details>
      </section>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[12px] text-slate-400">{label}</span>
      {children}
    </label>
  );
}

function Stat({ k, v, color }: { k: string; v: string; color?: string }) {
  return (
    <div className="fl-card-subtle p-1.5">
      <div className="text-[11px] text-slate-400 uppercase">{k}</div>
      <div className="tnum text-[13px] font-bold text-slate-100" style={color ? { color } : undefined}>
        {v}
      </div>
    </div>
  );
}
