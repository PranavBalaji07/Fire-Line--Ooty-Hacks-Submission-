/* Headless performance, bundle-size, and WCAG contrast verification script.
 * Measures:
 *   1. Real gzipped initial JS & CSS payload from .next/server/app/index.html.
 *   2. Engine + recording + playback-derivation timings for 144 steps in single
 *      (mpc) and side-by-side (front vs mpc) modes on the active world.
 *   3. WCAG 2.1 contrast ratios for Ember Atlas dark & high-contrast tokens.
 * Writes reports/ui_perf.json.
 *
 * NOTE: Headless Node timings measure CPU simulation + playback preparation
 * work, NOT browser GPU compositor frame rate.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { buildTimelineEvents, derivePlayback } from "../src/components/map/mapHelpers";
import { buildPlayback, type Playback, type SimResponse, type WorldData } from "../src/components/types";
import { FUEL_NAMES, STATE_NAMES, UNIT_TYPES } from "../src/lib/fireline/config";
import { runEpisode, type RunResult } from "../src/lib/fireline/runner";
import { getScenario } from "../src/lib/fireline/scenarios";
import { resolveWorld } from "../src/lib/fireline/worldLoader";

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[i].toFixed(3));
}

function toPlayback(res: RunResult, scenarioId: string, strategy: string): Playback {
  const simRes: SimResponse = {
    source: res.dataSource,
    riskSource: res.riskSource,
    metrics: res.metrics,
    recording: res.recording!,
    meta: {
      scenario: scenarioId,
      strategy,
      seed: 101,
      steps: res.steps,
      fleet: { engine: 4, crew: 3 },
      computeMs: 0,
      responseDelay: 12,
      source: res.dataSource,
      riskSource: res.riskSource,
    },
  };
  return buildPlayback(simRes);
}

function measureBundle(): {
  available: boolean;
  jsFiles: Array<{ file: string; rawBytes: number; gzipBytes: number }>;
  cssFiles: Array<{ file: string; rawBytes: number; gzipBytes: number }>;
  initialJsRawBytes: number;
  initialJsGzipBytes: number;
  initialJsGzipKB: number;
  initialCssRawBytes: number;
  initialCssGzipBytes: number;
  budgetKB: number;
  withinBudget: boolean;
} {
  const htmlPath = path.resolve(".next/server/app/index.html");
  if (!fs.existsSync(htmlPath)) {
    return {
      available: false,
      jsFiles: [],
      cssFiles: [],
      initialJsRawBytes: 0,
      initialJsGzipBytes: 0,
      initialJsGzipKB: 0,
      initialCssRawBytes: 0,
      initialCssGzipBytes: 0,
      budgetKB: 400,
      withinBudget: false,
    };
  }
  const html = fs.readFileSync(htmlPath, "utf8");
  const jsRefs = Array.from(new Set(html.match(/\/_next\/static\/chunks\/[^"'\s>]+\.js/g) ?? []));
  const cssRefs = Array.from(new Set(html.match(/\/_next\/static\/chunks\/[^"'\s>]+\.css/g) ?? []));

  const readAssets = (refs: string[]) =>
    refs
      .map((ref) => {
        const disk = path.join(".next", ref.slice("/_next/".length));
        if (!fs.existsSync(disk)) return null;
        const buf = fs.readFileSync(disk);
        const gz = zlib.gzipSync(buf, { level: 9 });
        return { file: path.basename(ref), rawBytes: buf.length, gzipBytes: gz.length };
      })
      .filter((x): x is { file: string; rawBytes: number; gzipBytes: number } => x !== null);

  const jsFiles = readAssets(jsRefs);
  const cssFiles = readAssets(cssRefs);
  const initialJsRawBytes = jsFiles.reduce((s, x) => s + x.rawBytes, 0);
  const initialJsGzipBytes = jsFiles.reduce((s, x) => s + x.gzipBytes, 0);
  const initialCssRawBytes = cssFiles.reduce((s, x) => s + x.rawBytes, 0);
  const initialCssGzipBytes = cssFiles.reduce((s, x) => s + x.gzipBytes, 0);
  const initialJsGzipKB = Number((initialJsGzipBytes / 1024).toFixed(1));
  return {
    available: true,
    jsFiles,
    cssFiles,
    initialJsRawBytes,
    initialJsGzipBytes,
    initialJsGzipKB,
    initialCssRawBytes,
    initialCssGzipBytes,
    budgetKB: 400,
    withinBudget: initialJsGzipKB < 400,
  };
}

function relLum(hex: string): number {
  const c = hex.replace("#", "");
  const r = parseInt(c.slice(0, 2), 16) / 255;
  const g = parseInt(c.slice(2, 4), 16) / 255;
  const b = parseInt(c.slice(4, 6), 16) / 255;
  const f = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relLum(fg);
  const l2 = relLum(bg);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2));
}

function main() {
  const scn = getScenario("default");
  const world = resolveWorld(scn);
  const source = world.meta?.source ?? "synthetic";
  const fakeWorldData = {
    unitTypes: UNIT_TYPES,
    fuelNames: [...FUEL_NAMES],
    stateNames: [...STATE_NAMES],
  } as unknown as WorldData;

  // Single-mode 144-step playback prep benchmark (mpc)
  const tS0 = performance.now();
  const resMpc = runEpisode({ scenario: scn, strategy: "mpc", seed: 101, world, record: true });
  const simMpcMs = performance.now() - tS0;

  const tP0 = performance.now();
  const pbMpc = toPlayback(resMpc, scn.id, "mpc");
  const derMpc = derivePlayback(pbMpc, fakeWorldData);
  const evSingle = buildTimelineEvents(pbMpc, null, []);
  const prepSingleMs = performance.now() - tP0;

  // Per-frame scan cost across all 144 frames (single)
  const singleFrameMs: number[] = [];
  for (let f = 0; f < pbMpc.frames.length; f++) {
    const f0 = performance.now();
    const fr = pbMpc.frames[f];
    let burning = 0;
    let burnt = 0;
    for (let i = 0; i < 4096; i++) {
      if (fr[i] === 1) burning++;
      else if (fr[i] === 2) burnt++;
    }
    const _read = derMpc.totalTravelKm[f] + burning + burnt;
    void _read;
    singleFrameMs.push(performance.now() - f0);
  }
  singleFrameMs.sort((a, b) => a - b);

  // Side-by-side 144-step playback prep benchmark (front vs mpc)
  const tSide0 = performance.now();
  const resFront = runEpisode({ scenario: scn, strategy: "front", seed: 101, world, record: true });
  const resMpc2 = runEpisode({ scenario: scn, strategy: "mpc", seed: 101, world, record: true });
  const simSideMs = performance.now() - tSide0;

  const tSP0 = performance.now();
  const pbFront = toPlayback(resFront, scn.id, "front");
  const pbMpc2 = toPlayback(resMpc2, scn.id, "mpc");
  const derFront = derivePlayback(pbFront, fakeWorldData);
  const derMpc2 = derivePlayback(pbMpc2, fakeWorldData);
  const evSide = buildTimelineEvents(pbFront, pbMpc2, []);
  const prepSideMs = performance.now() - tSP0;

  const nSideFrames = Math.min(pbFront.frames.length, pbMpc2.frames.length);
  const sideFrameMs: number[] = [];
  for (let f = 0; f < nSideFrames; f++) {
    const f0 = performance.now();
    const frA = pbFront.frames[f];
    const frB = pbMpc2.frames[f];
    let diff = 0;
    for (let i = 0; i < 4096; i++) {
      if (frA[i] !== frB[i]) diff++;
    }
    const _read = derFront.totalTravelKm[f] + derMpc2.totalTravelKm[f] + diff;
    void _read;
    sideFrameMs.push(performance.now() - f0);
  }
  sideFrameMs.sort((a, b) => a - b);

  const bundle = measureBundle();

  const contrastPairs = [
    { theme: "dark", label: "primary text / ground", fg: "#eef1f6", bg: "#080a0f" },
    { theme: "dark", label: "muted text / ground", fg: "#9aa5b6", bg: "#080a0f" },
    { theme: "dark", label: "muted text / card", fg: "#9aa5b6", bg: "#10131c" },
    { theme: "dark", label: "ember / ground", fg: "#f26a2e", bg: "#080a0f" },
    { theme: "dark", label: "steel blue / ground", fg: "#4ea1d9", bg: "#080a0f" },
    { theme: "dark", label: "violet / ground", fg: "#9b82f3", bg: "#080a0f" },
    { theme: "dark", label: "teal / ground", fg: "#38b8a6", bg: "#080a0f" },
    { theme: "dark", label: "amber / ground", fg: "#e5a93c", bg: "#080a0f" },
    { theme: "dark", label: "rose / ground", fg: "#d96b96", bg: "#080a0f" },
    { theme: "high-contrast", label: "primary text / black", fg: "#ffffff", bg: "#000000" },
    { theme: "high-contrast", label: "muted text / black", fg: "#d6dce6", bg: "#000000" },
    { theme: "high-contrast", label: "ember / black", fg: "#ff8547", bg: "#000000" },
    { theme: "high-contrast", label: "steel blue / black", fg: "#6cc4ff", bg: "#000000" },
  ].map((p) => {
    const ratio = contrastRatio(p.fg, p.bg);
    return { ...p, ratio, passAA: ratio >= 4.5, passAALarge: ratio >= 3.0 };
  });

  const report = {
    generatedAt: new Date().toISOString(),
    source,
    riskSource: world.meta?.risk_source ?? "heuristic",
    measurementNote:
      "Headless Node CPU benchmark for 144-step simulation, frame expansion, and playback derivation. GPU compositor FPS and INP require a live browser run.",
    bundle,
    playbackBench: {
      steps: 144,
      single: {
        strategy: "mpc",
        frames: pbMpc.frames.length,
        events: evSingle.length,
        simAndRecordMs: Number(simMpcMs.toFixed(1)),
        expandAndDeriveMs: Number(prepSingleMs.toFixed(2)),
        frameScanP50Ms: pct(singleFrameMs, 50),
        frameScanP95Ms: pct(singleFrameMs, 95),
        frameScanMaxMs: pct(singleFrameMs, 100),
      },
      sideBySide: {
        strategies: ["front", "mpc"],
        frames: nSideFrames,
        events: evSide.length,
        simAndRecordMs: Number(simSideMs.toFixed(1)),
        expandAndDeriveMs: Number(prepSideMs.toFixed(2)),
        frameScanP50Ms: pct(sideFrameMs, 50),
        frameScanP95Ms: pct(sideFrameMs, 95),
        frameScanMaxMs: pct(sideFrameMs, 100),
      },
    },
    wcagContrast: contrastPairs,
    allContrastPassAA: contrastPairs.every((c) => c.passAA),
  };

  fs.mkdirSync(path.resolve("reports"), { recursive: true });
  fs.writeFileSync(path.resolve("reports/ui_perf.json"), JSON.stringify(report, null, 2) + "\n");

  console.log(`source=${source} riskSource=${report.riskSource}`);
  console.log(
    `bundle: initialJS=${bundle.initialJsGzipKB} KB gz (budget < ${bundle.budgetKB} KB, withinBudget=${bundle.withinBudget}), css=${(bundle.initialCssGzipBytes / 1024).toFixed(1)} KB gz, files=${bundle.jsFiles.length} js / ${bundle.cssFiles.length} css`,
  );
  console.log(
    `single (mpc): sim=${report.playbackBench.single.simAndRecordMs}ms, derive=${report.playbackBench.single.expandAndDeriveMs}ms, scan p50=${report.playbackBench.single.frameScanP50Ms}ms p95=${report.playbackBench.single.frameScanP95Ms}ms`,
  );
  console.log(
    `side-by-side (front vs mpc): sim=${report.playbackBench.sideBySide.simAndRecordMs}ms, derive=${report.playbackBench.sideBySide.expandAndDeriveMs}ms, scan p50=${report.playbackBench.sideBySide.frameScanP50Ms}ms p95=${report.playbackBench.sideBySide.frameScanP95Ms}ms`,
  );
  console.log(`wcag contrast allPassAA=${report.allContrastPassAA}`);
  for (const c of contrastPairs) {
    if (!c.passAA) console.log(`  WARN ${c.theme} ${c.label}: ${c.ratio}:1`);
  }
}

main();
