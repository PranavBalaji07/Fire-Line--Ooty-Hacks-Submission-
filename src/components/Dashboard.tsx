"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import CommandPalette, { type PaletteAction } from "./CommandPalette";
import GuidedTour from "./GuidedTour";
import MethodView from "./MethodView";
import OverviewView from "./OverviewView";
import ResultsView from "./ResultsView";
import SimView, { type SimHandle } from "./SimView";
import type { LastRunSnapshot, ResultsApiResponse, RunStatus, TabId, WorldData } from "./types";
import { Badge, Modal, Tabs, ToastStack, type TabItem, type ToastMessage } from "./ui";

const TABS: ReadonlyArray<TabItem<TabId>> = [
  { id: "overview", label: "Overview" },
  { id: "sim", label: "Simulation" },
  { id: "results", label: "Results" },
  { id: "method", label: "Method & data" },
];

const VALID_TABS = new Set<TabId>(["overview", "sim", "results", "method"]);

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
    <svg width={28} height={28} viewBox="0 0 32 32" aria-hidden="true" className="shrink-0">
      <rect x={1} y={1} width={30} height={30} rx={8} fill="#0f172a" stroke="#f97316" strokeWidth={1.5} />
      <path
        d="M16 5.5c2.2 3.2 6.5 6.4 6.5 11.4a6.5 6.5 0 1 1-13 0c0-2.5 1.3-4.6 2.8-6.4-.1 1.7.7 3 1.8 3.6.3-3.1 1-5.8 1.9-8.6Z"
        fill="#f97316"
      />
      <path
        d="M16 14.5c1.1 1.5 2.7 3 2.7 4.8a2.7 2.7 0 0 1-5.4 0c0-1.6 1.2-3.2 2.7-4.8Z"
        fill="#fef3c7"
      />
    </svg>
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
  const [meta, setMeta] = useState<{ source: "real" | "synthetic"; riskSource: "model" | "heuristic"; db: string }>({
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
      const target = `#${next}`;
      if (window.location.hash !== target) {
        window.history.replaceState(null, "", target);
      }
      notifyHash();
    }
  }, []);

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
  const stBadge = STATUS_BADGE[runStatus];

  return (
    <div className={`min-h-screen ${presenter ? "presenter-mode" : ""}`}>
      <header className="sticky top-0 z-40 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1700px] flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center lg:justify-between lg:px-6">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <button
              type="button"
              onClick={() => navigate("overview")}
              className="flex items-center gap-2 text-left"
              aria-label="FIRELINE Home"
            >
              <FirelineLogo />
              <div className="leading-tight">
                <span className="block text-[16px] font-bold tracking-tight text-slate-100">
                  FIRE<span className="text-orange-400">LINE</span>
                </span>
                <span className="hidden text-[12px] text-slate-400 sm:block">
                  Containment Intelligence
                </span>
              </div>
            </button>

            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={isReal ? "real" : "synthetic"} className="font-bold tracking-wide uppercase">
                <span aria-hidden="true">{isReal ? "●" : "▲"}</span>
                {isReal ? "REAL DATA" : "SYNTHETIC DATA"}
              </Badge>
              <Badge tone={meta.riskSource === "model" ? "purple" : "neutral"}>
                risk: {meta.riskSource === "model" ? "ML model" : "heuristic"}
              </Badge>
              <Badge tone="neutral" title="Active scenario">
                {scenarioName}
              </Badge>
              <Badge tone={stBadge.tone} title="Simulation run status">
                <span className={`h-1.5 w-1.5 rounded-full ${stBadge.dot}`} aria-hidden="true" />
                {stBadge.label}
              </Badge>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 lg:justify-end">
            <Tabs items={TABS} value={tab} onChange={navigate} />
            <div className="no-print flex items-center gap-1.5">
              <button
                type="button"
                onClick={startTour}
                className="rounded-[8px] border border-orange-500/60 bg-orange-950/50 px-2.5 py-1.5 text-[12px] font-semibold text-orange-200 transition hover:bg-orange-900/60"
              >
                Tour
              </button>
              <button
                type="button"
                aria-pressed={presenter}
                onClick={() => setPresenter((p) => !p)}
                title="Enlarge fonts and hide editing controls"
                className={`rounded-[8px] border px-2.5 py-1.5 text-[12px] font-medium transition ${
                  presenter
                    ? "border-teal-500/70 bg-teal-950/80 text-teal-200"
                    : "border-slate-700 bg-slate-900 text-slate-300 hover:text-white"
                }`}
              >
                Presenter
              </button>
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                aria-label="Open command palette"
                title="Command palette (Ctrl/Cmd+K)"
                className="rounded-[8px] border border-slate-700 bg-slate-900 px-2 py-1.5 text-[12px] font-medium text-slate-300 transition hover:border-slate-500 hover:text-white"
              >
                ⌘K
              </button>
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                aria-label="Keyboard shortcuts help"
                title="Keyboard shortcuts (?)"
                className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-slate-700 bg-slate-900 text-[13px] font-bold text-slate-300 transition hover:border-slate-500 hover:text-white"
              >
                ?
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1700px] p-4 lg:px-6">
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
        {tab === "results" && <ResultsView />}
        {tab === "method" && <MethodView />}
      </main>

      <footer className="no-print mx-auto max-w-[1700px] px-4 py-4 text-[12px] text-slate-500 lg:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3">
          <span>
            64×64 grid · 100 m cells · 10-min steps · offline mode ({meta.db})
          </span>
          <span>
            {isReal
              ? "Active dataset marked REAL DATA"
              : "▲ SYNTHETIC DATA active — all metrics are dry-run pipeline outputs"}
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
            <dt><kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[12px]">Esc</kbd></dt>
            <dd>Close dialog, command palette, guided tour, or ignition pick mode</dd>
          </dl>
        </div>
      </Modal>
    </div>
  );
}
