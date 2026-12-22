"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import BlackoutView from "./BlackoutView";
import CommandPalette, { type PaletteAction } from "./CommandPalette";
import GuidedTour from "./GuidedTour";
import MethodView from "./MethodView";
import OverviewView from "./OverviewView";
import ResultsView from "./ResultsView";
import SimView, { type SimHandle } from "./SimView";
import type { LastRunSnapshot, ResultsApiResponse, RunStatus, TabId, WorldData } from "./types";
import { useFx, type QualityOverride } from "./fx";
import {
  Badge,
  ContourBackdrop,
  dataSourceTone,
  formatDataSourceLabel,
  IconCommand,
  IconContrast,
  IconDot,
  IconFlame,
  IconPresenter,
  IconSpark,
  IconTriangle,
  Modal,
  Tabs,
  ToastStack,
  withViewTransition,
  type TabItem,
  type ToastMessage,
} from "./ui";

const TABS: ReadonlyArray<TabItem<TabId>> = [
  { id: "overview", label: "Overview" },
  { id: "sim", label: "Simulation" },
  { id: "blackout", label: "Blackout" },
  { id: "results", label: "Results" },
  { id: "method", label: "Method & data" },
];

const VALID_TABS = new Set<TabId>(["overview", "sim", "blackout", "results", "method"]);

function readHashTab(): TabId {
  if (typeof window === "undefined") return "overview";
  const h = window.location.hash.replace(/^#/, "").split("?")[0] as TabId;
  return VALID_TABS.has(h) ? h : "overview";
}

const hashListeners = new Set<() => void>();
function subscribeHash(cb: () => void) {
  hashListeners.add(cb);
  window.addEventListener("hashchange", cb);
  return () => {
    hashListeners.delete(cb);
    window.removeEventListener("hashchange", cb);
  };
}
function notifyHash() {
  hashListeners.forEach((cb) => cb());
}

function FirelineLogo() {
  return (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] border border-[#f26a2e]/55 bg-[#12151f] text-[#f26a2e] shadow-[0_0_16px_-6px_rgba(242,106,46,0.65)]">
      <IconFlame size={18} />
    </div>
  );
}

const STATUS_BADGE = {
  idle: { tone: "neutral" as const, dot: "bg-slate-400", label: "idle" },
  running: { tone: "warn" as const, dot: "bg-amber-400 animate-pulse", label: "running" },
  done: { tone: "good" as const, dot: "bg-teal-400", label: "done" },
  error: { tone: "bad" as const, dot: "bg-pink-400", label: "error" },
};

export default function Dashboard() {
  const tab = useSyncExternalStore(subscribeHash, readHashTab, () => "overview" as TabId);
  const { theme, setTheme, reduceEffects, setReduceEffects, quality, qualityOverride, setQualityOverride } = useFx();
  const [meta, setMeta] = useState<{ source: "real" | "benchmark" | "synthetic"; riskSource: "model" | "heuristic"; db: string }>({
    source: "synthetic",
    riskSource: "heuristic",
    db: "offline-file-mode",
  });
  const [world, setWorld] = useState<WorldData | null>(null);
  const [results, setResults] = useState<ResultsApiResponse | null>(null);
  const [hasMetrics, setHasMetrics] = useState(false);
  const [hasDataQuality, setHasDataQuality] = useState(false);
  const [loadingWorld, setLoadingWorld] = useState(true);
  const [loadingResults, setLoadingResults] = useState(true);

  const [scenarioName, setScenarioName] = useState("Default");
  const [runStatus, setRunStatus] = useState<RunStatus>("idle");
  const [lastRun, setLastRun] = useState<LastRunSnapshot | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [presenter, setPresenter] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [tourStep, setTourStep] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastIdRef = useRef(1);
  const simHandleRef = useRef<SimHandle | null>(null);
  const [bootstrapKey, setBootstrapKey] = useState(0);

  const pushToast = useCallback((tone: ToastMessage["tone"], title: string, detail?: string, retry?: () => void) => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, tone, title, detail, retry }]);
    if (tone !== "error") {
      setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 3500);
    }
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const retryBootstrap = useCallback(() => setBootstrapKey((n) => n + 1), []);

  const navigate = useCallback((next: TabId) => {
    if (typeof window !== "undefined") {
      withViewTransition(() => {
        const target = `#${next}`;
        if (window.location.hash !== target) {
          window.history.replaceState(null, "", target);
        }
        notifyHash();
      }, reduceEffects);
    }
  }, [reduceEffects]);

  useEffect(() => {
    let alive = true;
    fetch("/api/health")
      .then((r) => r.json())
      .then((d) => {
        if (alive && d?.source) {
          setMeta({
            source: d.source,
            riskSource: d.riskSource ?? "heuristic",
            db: d.db ?? "offline-file-mode",
          });
        }
      })
      .catch(() => {
        if (alive) pushToast("error", "Health check failed", "Could not reach /api/health", retryBootstrap);
      });

    fetch("/api/world?scenario=default")
      .then((r) => r.json())
      .then((w: WorldData) => {
        if (alive) {
          setWorld(w);
          setScenarioName((prev) => prev || w.scenario.name);
        }
      })
      .catch(() => {
        if (alive) pushToast("error", "World load failed", "Could not reach /api/world", retryBootstrap);
      })
      .finally(() => { if (alive) setLoadingWorld(false); });

    fetch("/api/results")
      .then((r) => r.json())
      .then((j: ResultsApiResponse) => {
        if (alive) setResults(j);
      })
      .catch(() => {
        if (alive) pushToast("error", "Results load failed", "Could not reach /api/results", retryBootstrap);
      })
      .finally(() => { if (alive) setLoadingResults(false); });

    fetch("/api/reports/ignition_metrics.json")
      .then((r) => { if (alive) setHasMetrics(r.ok); })
      .catch(() => {});

    fetch("/api/reports/data_quality.json")
      .then((r) => { if (alive) setHasDataQuality(r.ok); })
      .catch(() => {});

    return () => { alive = false; };
  }, [bootstrapKey, pushToast, retryBootstrap]);

  // Apply guided-tour step transitions
  const goToTourStep = useCallback(
    (s: number) => {
      setTourStep(s);
      if (s === 0) {
        navigate("method");
        setTimeout(() => document.getElementById("sec-dq")?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
      } else if (s === 1) {
        navigate("method");
        setTimeout(() => document.getElementById("sec-model")?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
      } else if (s === 2) {
        navigate("sim");
        simHandleRef.current?.ensureRunAndSeek(12);
      } else if (s === 3) {
        navigate("sim");
        simHandleRef.current?.ensureRunAndSeek(24);
        setTimeout(() => document.getElementById("decision-intelligence-panel")?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 180);
      } else if (s === 4) {
        navigate("results");
      }
    },
    [navigate],
  );

  const startTour = useCallback(() => {
    setTourOpen(true);
    goToTourStep(0);
  }, [goToTourStep]);

  // Global shortcuts: Ctrl/Cmd+K command palette, '?' shortcuts help
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      const el = e.target as HTMLElement | null;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
      if (typing) return;
      if (e.key === "?" || (e.shiftKey && e.key === "/")) {
        e.preventDefault();
        setHelpOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const handleStatusChange = useCallback((s: RunStatus) => setRunStatus(s), []);
  const handleScenarioChange = useCallback((_id: string, name: string) => setScenarioName(name), []);
  const handleRunComplete = useCallback((snap: LastRunSnapshot) => {
    setLastRun(snap);
    pushToast("success", "Simulation complete", `${snap.scenarioName} · B=${snap.metricsB.burnedHa.toFixed(0)} ha vs A=${snap.metricsA.burnedHa.toFixed(0)} ha`);
  }, [pushToast]);
  const handleSimError = useCallback((title: string, detail?: string, retry?: () => void) => {
    pushToast("error", title, detail, retry);
  }, [pushToast]);

  const invokeSim = useCallback(
    (action: "run" | "scenario" | "strategy" | "toggleLayer", value: string) => {
      navigate("sim");
      const h = simHandleRef.current;
      if (!h) return;
      if (action === "run") h.run();
      else if (action === "scenario") h.setScenario(value);
      else if (action === "strategy") h.setStrategy("B", value);
      else if (action === "toggleLayer") {
        h.toggleLayer(value as Parameters<SimHandle["toggleLayer"]>[0]);
      }
    },
    [navigate],
  );

  const paletteActions = useMemo<PaletteAction[]>(() => {
    return [
      { id: "run-sim", group: "Simulation", label: "Run simulation (A vs B)", keywords: "play start execute" },
      { id: "start-tour", group: "Demo", label: "Start guided tour (5 steps)", keywords: "demo walkthrough" },
      { id: "toggle-presenter", group: "Demo", label: presenter ? "Exit presenter mode" : "Enter presenter mode", keywords: "zoom font hide controls" },
      { id: "open-help", group: "Help", label: "Show keyboard shortcuts (?)" },
      ...TABS.map((t) => ({ id: `tab:${t.id}`, group: "Navigation", label: `Go to ${t.label}` })),
      ...(world?.scenarios ?? []).map((sc) => ({
        id: `scn:${sc.id}`,
        group: "Scenario",
        label: `Switch scenario: ${sc.name}`,
        keywords: sc.id,
      })),
      ...["front", "greedy", "mpc", "cf", "risk", "mpc_noens"].map((st) => ({
        id: `stratb:${st}`,
        group: "Strategy B",
        label: `Set candidate B → ${st}`,
      })),
      ...(["terrain", "fuel", "risk", "forecast", "arrival", "fire", "wind", "units", "grid"] as const).map((ly) => ({
        id: `layer:${ly}`,
        group: "Map layer",
        label: `Toggle layer: ${ly}`,
      })),
    ];
  }, [presenter, world]);

  const handlePaletteSelect = useCallback(
    (id: string) => {
      if (id === "run-sim") invokeSim("run", "");
      else if (id === "start-tour") startTour();
      else if (id === "toggle-presenter") setPresenter((p) => !p);
      else if (id === "open-help") setHelpOpen(true);
      else if (id.startsWith("tab:")) navigate(id.slice(4) as TabId);
      else if (id.startsWith("scn:")) invokeSim("scenario", id.slice(4));
      else if (id.startsWith("stratb:")) invokeSim("strategy", id.slice(7));
      else if (id.startsWith("layer:")) invokeSim("toggleLayer", id.slice(6));
    },
    [invokeSim, startTour, navigate],
  );

  const isReal = meta.source === "real";
  const isBenchmark = meta.source === "benchmark";
  const badgeLabel = formatDataSourceLabel(meta.source);
  const stBadge = STATUS_BADGE[runStatus];

  return (
    <div className={`relative min-h-screen ${presenter ? "presenter-mode" : ""}`}>
      <ContourBackdrop
        elevation={world?.layers.elevation}
        opacity={theme === "high-contrast" ? 0.08 : 0.14}
        parallaxStrength={12}
        reduceEffects={reduceEffects || quality === "low"}
        className="pointer-events-none fixed inset-0 h-full w-full"
      />
      <header className="relative z-40 border-b border-white/10 bg-[#080a0f]/82 backdrop-blur-md lg:sticky lg:top-0">
        <div className="mx-auto flex max-w-[1720px] flex-col gap-2.5 px-4 py-2.5 lg:flex-row lg:items-center lg:justify-between lg:px-6">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <button
              type="button"
              data-magnetic="true"
              onClick={() => navigate("overview")}
              className="flex items-center gap-2.5 text-left"
              aria-label="FIRELINE Home"
            >
              <FirelineLogo />
              <div className="leading-tight">
                <span className="block text-[15px] font-semibold tracking-[0.06em] text-[var(--ea-text)] uppercase">
                  Fire<span className="text-[#f26a2e]">line</span>
                </span>
                <span className="hidden text-[11px] tracking-wider text-[var(--ea-text-muted)] uppercase sm:block">
                  Containment Observatory
                </span>
              </div>
            </button>

            <div className="flex flex-wrap items-center gap-1.5">
              <Badge
                tone={dataSourceTone(meta.source)}
                className="font-bold tracking-wider uppercase"
                popoverContent={
                  <div className="space-y-1.5 text-[11px]">
                    <div className="font-semibold text-slate-100">
                      {isReal
                        ? "Verified real-world dataset"
                        : isBenchmark
                          ? "Organiser-supplied synthetic benchmark"
                          : "Synthetic dry-run dataset"}
                    </div>
                    <p className="text-[var(--ea-text-muted)]">
                      {isReal
                        ? "Loaded from data/export/world.json with source = real."
                        : isBenchmark
                          ? "Loaded from data/export/world.json with source = benchmark (PS 01 The Blackout: Wind Shift; official brief notes Synthetic benchmark only). Do not cite as real-world wildfire accuracy."
                          : "No real dataset is loaded. Outputs verify pipeline wiring and must not be cited as real wildfire accuracy."}
                    </p>
                    {world?.meta?.inputs && world.meta.inputs.length > 0 && (
                      <div className="border-t border-white/10 pt-1 font-mono text-[10px] text-slate-300">
                        <div className="mb-0.5 text-[var(--ea-text-muted)] uppercase">SHA-256 inputs</div>
                        {world.meta.inputs.slice(0, 3).map((inp) => (
                          <div key={inp.name} className="truncate">
                            {inp.name}: {inp.sha256.slice(0, 12)}...
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                }
              >
                {isReal ? <IconDot size={9} /> : <IconTriangle size={9} />}
                {badgeLabel}
              </Badge>
              <Badge
                tone={meta.riskSource === "model" ? "purple" : "neutral"}
                popoverContent={
                  <div className="space-y-1 text-[11px]">
                    <div className="font-semibold text-slate-100">
                      Risk source: {meta.riskSource === "model" ? "Calibrated ML model" : "Heuristic proxy"}
                    </div>
                    <p className="text-[var(--ea-text-muted)]">
                      {meta.riskSource === "model"
                        ? "LightGBM ignition probabilities calibrated with isotonic regression and exported to data/export/world.json."
                        : "Deterministic susceptibility proxy used when no ignition training labels are supplied."}
                    </p>
                  </div>
                }
              >
                risk: {meta.riskSource === "model" ? "ML model" : "heuristic"}
              </Badge>
              <Badge tone="neutral" title="Active scenario">
                {scenarioName}
              </Badge>
              <Badge
                tone={stBadge.tone}
                title="Simulation run status"
                className={runStatus === "running" ? "ea-live-glow" : ""}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${stBadge.dot}`} aria-hidden="true" />
                {stBadge.label}
              </Badge>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 lg:justify-end">
            <Tabs items={TABS} value={tab} onChange={navigate} />
            <div className="no-print flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-magnetic="true"
                onClick={startTour}
                className="rounded-[8px] border border-[#f26a2e]/55 bg-[#29140c]/75 px-2.5 py-1.5 text-[12px] font-medium text-[#ffd2bc] transition hover:bg-[#3a1c10]"
              >
                Tour
              </button>
              <button
                type="button"
                aria-pressed={presenter}
                onClick={() => setPresenter((p) => !p)}
                title="Enlarge typography and hide editing controls"
                className={`inline-flex items-center gap-1 rounded-[8px] border px-2 py-1.5 text-[12px] font-medium transition ${
                  presenter
                    ? "border-[#38b8a6]/70 bg-[#0b2321]/80 text-[#a9f2e6]"
                    : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
                }`}
              >
                <IconPresenter size={13} />
                <span className="hidden xl:inline">Presenter</span>
              </button>
              <button
                type="button"
                aria-pressed={reduceEffects}
                onClick={() => setReduceEffects(!reduceEffects)}
                title="Disable cursor FX, tilt, parallax, blur and particles"
                className={`inline-flex items-center gap-1 rounded-[8px] border px-2 py-1.5 text-[12px] font-medium transition ${
                  reduceEffects
                    ? "border-[#e5a93c]/70 bg-[#261d0b]/80 text-[#fbe2b1]"
                    : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
                }`}
              >
                <IconSpark size={13} />
                <span className="hidden xl:inline">{reduceEffects ? "Effects off" : "Effects"}</span>
              </button>
              <button
                type="button"
                aria-pressed={theme === "high-contrast"}
                onClick={() => setTheme(theme === "high-contrast" ? "dark" : "high-contrast")}
                aria-label="Toggle high-contrast theme"
                title={theme === "high-contrast" ? "Switch to dark theme" : "Switch to high-contrast theme"}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-[8px] border transition ${
                  theme === "high-contrast"
                    ? "border-white/70 bg-white text-black"
                    : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
                }`}
              >
                <IconContrast size={14} />
              </button>
              <select
                aria-label="Graphics quality tier"
                title="Graphics quality tier (auto downgrades when p95 > 24 ms)"
                value={qualityOverride}
                onChange={(e) => setQualityOverride(e.target.value as QualityOverride)}
                className="h-8 rounded-[8px] border border-white/15 bg-[#0e1119] px-1.5 font-mono text-[11px] text-slate-300"
              >
                <option value="auto">Q: {quality} (auto)</option>
                <option value="high">Q: high</option>
                <option value="medium">Q: medium</option>
                <option value="low">Q: low</option>
              </select>
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                aria-label="Open command palette"
                title="Command palette (Ctrl/Cmd+K)"
                className="inline-flex h-8 items-center gap-1 rounded-[8px] border border-white/15 bg-white/5 px-2 text-[11px] font-medium text-slate-300 transition hover:bg-white/10 hover:text-white"
              >
                <IconCommand size={13} />
                <span>K</span>
              </button>
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                aria-label="Keyboard shortcuts help"
                title="Keyboard shortcuts (?)"
                className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-white/15 bg-white/5 text-[12px] font-bold text-slate-300 transition hover:bg-white/10 hover:text-white"
              >
                ?
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1720px] p-4 lg:px-6">
        <div className={tab === "overview" ? "" : "hidden"}>
          <OverviewView
            world={world}
            results={results}
            lastRun={lastRun}
            loadingWorld={loadingWorld}
            loadingResults={loadingResults}
            hasMetrics={hasMetrics}
            hasDataQuality={hasDataQuality}
            onRunDemo={startTour}
            onNavigate={navigate}
          />
        </div>
        <div className={tab === "sim" ? "" : "hidden"}>
          <SimView
            onStatusChange={handleStatusChange}
            onScenarioChange={handleScenarioChange}
            onRunComplete={handleRunComplete}
            onErrorToast={handleSimError}
            handleRef={simHandleRef}
          />
        </div>
        {tab === "blackout" && <BlackoutView elevation={world?.layers.elevation} fuel={world?.layers.fuel} />}
        {tab === "results" && <ResultsView />}
        {tab === "method" && <MethodView />}
      </main>

      <footer className="no-print mx-auto max-w-[1700px] px-4 py-4 text-[12px] text-[var(--ea-text-muted)] lg:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3">
          <span>
            64×64 grid · 100 m cells · 10-min steps · offline mode ({meta.db})
          </span>
          <span className="inline-flex items-center gap-1">
            {isReal
              ? <><IconDot size={9} /> REAL DATA active</>
              : isBenchmark
                ? <><IconTriangle size={9} /> ORGANISER BENCHMARK (synthetic) active - PS 01 brief: synthetic benchmark only</>
                : <><IconTriangle size={9} /> SYNTHETIC DATA active - all metrics are dry-run pipeline outputs</>}
          </span>
        </div>
      </footer>

      <GuidedTour
        open={tourOpen}
        step={tourStep}
        onStepChange={goToTourStep}
        onClose={() => setTourOpen(false)}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelect={handlePaletteSelect}
        actions={paletteActions}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />

      <Modal open={helpOpen} onClose={() => setHelpOpen(false)} title="Keyboard shortcuts">
        <div className="space-y-3 text-[13px] text-slate-300">
          <p className="text-slate-400">
            All tabs, playback controls, tour steps, and dialogs support full keyboard operation.
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
            <dt><kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">Ctrl/Cmd+K</kbd></dt>
            <dd>Open command palette</dd>
            <dt><kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">?</kbd></dt>
            <dd>Open or close this shortcuts dialog</dd>
            <dt><kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">←</kbd> / <kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">→</kbd></dt>
            <dd>Move between tabs, step playback ±1, or step guided tour</dd>
            <dt><kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">Space</kbd></dt>
            <dd>Play / pause simulation playback</dd>
            <dt><kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">[</kbd> / <kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">]</kbd></dt>
            <dd>Decrease / increase playback speed (0.5×–4×)</dd>
            <dt><kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">L</kbd></dt>
            <dd>Toggle map layers panel</dd>
            <dt><kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">1</kbd> / <kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">2</kbd></dt>
            <dd>Focus strategy A or B panel</dd>
            <dt><kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">Arrows</kbd></dt>
            <dd>Move cell cursor across focused 64x64 map</dd>
            <dt><kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">+</kbd> / <kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">-</kbd> / <kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">0</kbd></dt>
            <dd>Zoom map in, zoom out, or reset view</dd>
            <dt><kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">Shift+Drag</kbd></dt>
            <dd>Measure distance and unit travel steps on map (or bypass timeline snap)</dd>
            <dt><kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">Shift+F10</kbd></dt>
            <dd>Open cell context menu (same as right-click)</dd>
            <dt><kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">Esc</kbd></dt>
            <dd>Close dialog, command palette, context menu, tour, or ignition pick mode</dd>
          </dl>
        </div>
      </Modal>
    </div>
  );
}
