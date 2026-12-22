import { FUEL_NAMES, GRID, N, STATE, STATE_NAMES } from "../src/lib/fireline/config";
import { runEpisode, type RunResult } from "../src/lib/fireline/runner";
import { SCENARIOS } from "../src/lib/fireline/scenarios";
import { STRATEGY_LABELS } from "../src/lib/fireline/strategies";
import type { ShiftEvent } from "../src/lib/fireline/weather";
import { buildWorldFromContract, type World, type WorldContractDoc } from "../src/lib/fireline/world";

const MOBILE_STRATEGIES = ["none", "greedy", "front", "risk", "mpc", "cf"] as const;
const FUEL_RGB: ReadonlyArray<readonly [number, number, number]> = [
  [30, 38, 52],
  [84, 98, 72],
  [54, 74, 60],
  [34, 58, 52],
  [118, 82, 128],
];

interface DecodedRun {
  res: RunResult;
  frames: Uint8Array[];
  burned: number[];
  computeMs: number;
}

interface BoGridsDoc {
  grid: number;
  cutoffs: number[];
  hasCal01Truth: boolean;
  scenarios: Record<string, Record<string, Record<string, string>>>;
  cal01Truth: Record<string, { truth_burning: string; truth_affected: string }> | null;
}

interface BoSummaryDoc {
  benchmarkDisclosure: string;
  calibrated?: { burnDuration: number; speedScale: number; windUncertaintyScale: number; obsTempering: number };
  evaluation?: {
    honestSummary: string;
    numParticles: number;
    methods: Array<{
      id: string;
      label: string;
      meanAcrossHorizons: { rocAuc: number; prAuc: number; brier: number; logLoss: number };
    }>;
  };
  dispatch?: {
    delayVariants: Array<{
      responseDelay: number;
      rows: Array<{ strategy: string; label: string; meanBurnedHa: number; reductionVsNonePct: number; containedCount: number; nSeeds: number }>;
    }>;
  };
  observationModel?: {
    perSourceExactAuc: Record<string, { n: number; rocAuc: number; prAuc: number }>;
    qualityHintDiagnostic: Array<{ label: string; count: number; maeVsBurning: number }>;
  };
}

interface SummaryDoc {
  source?: "real" | "benchmark" | "synthetic";
  riskSource?: "model" | "heuristic";
  nSeeds?: number;
  scenarios?: Array<{
    scenario: string;
    nSeeds: number;
    strategies: Array<{
      strategy: string;
      containedRate: number;
      metrics: {
        burnedHa: { mean: number; ci?: [number, number] };
        containmentStep?: { mean: number };
      };
    }>;
  }>;
  multiTerrain?: Record<string, { pooledMpcVsFrontPct: number; pooledMpcVsFrontPAdj: number }>;
}

let world: World | null = null;
let bgCanvas: HTMLCanvasElement | null = null;
let runA: DecodedRun | null = null;
let runB: DecodedRun | null = null;
let extraShifts: ShiftEvent[] = [];
let frame = 0;
let playing = false;
let timerId = 0;
let boGrids: BoGridsDoc | null = null;
let boSummary: BoSummaryDoc | null = null;

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function decodeB64U8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeFrames(res: RunResult): { frames: Uint8Array[]; burned: number[] } {
  const rec = res.recording!;
  const frames: Uint8Array[] = [];
  const burned: number[] = [];
  const cur = new Uint8Array(N);
  let totalBurned = 0;
  for (let f = 0; f < rec.deltas.length; f++) {
    const d = rec.deltas[f];
    for (let i = 0; i < d.length; i += 2) {
      const cell = d[i];
      const st = d[i + 1];
      if (st === STATE.BURNING && cur[cell] === STATE.UNBURNED) totalBurned++;
      cur[cell] = st;
    }
    frames.push(cur.slice());
    burned.push(totalBurned);
  }
  return { frames, burned };
}

function buildBgCanvas(w: World): HTMLCanvasElement {
  const off = document.createElement("canvas");
  off.width = GRID;
  off.height = GRID;
  const ctx = off.getContext("2d")!;
  const img = ctx.createImageData(GRID, GRID);
  let emin = Infinity;
  let emax = -Infinity;
  for (let i = 0; i < N; i++) {
    if (w.elevation[i] < emin) emin = w.elevation[i];
    if (w.elevation[i] > emax) emax = w.elevation[i];
  }
  const er = Math.max(1, emax - emin);
  for (let i = 0; i < N; i++) {
    const y = (i / GRID) | 0;
    const x = i % GRID;
    const e = (w.elevation[i] - emin) / er;
    const xl = x > 0 ? w.elevation[i - 1] : w.elevation[i];
    const xr = x < GRID - 1 ? w.elevation[i + 1] : w.elevation[i];
    const yu = y > 0 ? w.elevation[i - GRID] : w.elevation[i];
    const yd = y < GRID - 1 ? w.elevation[i + GRID] : w.elevation[i];
    const shade = 0.88 + Math.max(-0.3, Math.min(0.3, (-(xr - xl) * 0.5 - (yd - yu) * 0.5) / 30));
    const [fr, fg, fb] = FUEL_RGB[w.fuel[i]] ?? FUEL_RGB[0];
    const r = ((32 + 90 * e) * 0.52 + fr * 0.48) * shade;
    const g = ((38 + 90 * e) * 0.52 + fg * 0.48) * shade;
    const b = ((48 + 88 * e) * 0.52 + fb * 0.48) * shade;
    const idx = i * 4;
    img.data[idx] = Math.max(0, Math.min(255, r));
    img.data[idx + 1] = Math.max(0, Math.min(255, g));
    img.data[idx + 2] = Math.max(0, Math.min(255, b));
    img.data[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return off;
}

function drawSimMap(canvas: HTMLCanvasElement, run: DecodedRun | null, f: number) {
  const ctx = canvas.getContext("2d")!;
  const S = canvas.width;
  const cs = S / GRID;
  ctx.fillStyle = "#07090e";
  ctx.fillRect(0, 0, S, S);
  if (bgCanvas) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bgCanvas, 0, 0, S, S);
  }
  if (!run || !run.res.recording) return;
  const fi = Math.min(f, run.frames.length - 1);
  const stArr = run.frames[fi];

  for (let i = 0; i < N; i++) {
    const st = stArr[i];
    if (st === STATE.UNBURNED) continue;
    const y = (i / GRID) | 0;
    const x = i % GRID;
    if (st === STATE.BURNING) ctx.fillStyle = "rgba(242, 106, 46, 0.96)";
    else if (st === STATE.BURNT) ctx.fillStyle = "rgba(18, 16, 20, 0.80)";
    else if (st === STATE.SUPPRESSED) ctx.fillStyle = "rgba(78, 161, 217, 0.88)";
    else ctx.fillStyle = "rgba(229, 169, 60, 0.88)";
    ctx.fillRect(x * cs, y * cs, cs, cs);
  }

  // Draw units & target paths
  const rec = run.res.recording;
  const tr = rec.track[Math.min(fi, rec.track.length - 1)];
  for (let u = 0; u < rec.units.length; u++) {
    const uy = tr[u * 5];
    const ux = tr[u * 5 + 1];
    const ty = tr[u * 5 + 3];
    const tx = tr[u * 5 + 4];
    const px = (ux + 0.5) * cs;
    const py = (uy + 0.5) * cs;
    if (ty >= 0) {
      ctx.strokeStyle = "rgba(248, 250, 252, 0.55)";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo((tx + 0.5) * cs, (ty + 0.5) * cs);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = "#38b8a6";
    ctx.strokeStyle = "#080a0f";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(px, py, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

function renderFrame() {
  if (!runA || !runB) return;
  const maxF = Math.max(runA.frames.length, runB.frames.length) - 1;
  frame = Math.max(0, Math.min(maxF, frame));
  drawSimMap(el<HTMLCanvasElement>("canvas-a"), runA, frame);
  drawSimMap(el<HTMLCanvasElement>("canvas-b"), runB, frame);
  el("frame-readout").textContent = `t=${frame} / ${maxF}`;
  el<HTMLInputElement>("frame-slider").max = String(maxF);
  el<HTMLInputElement>("frame-slider").value = String(frame);

  const bA = runA.burned[Math.min(frame, runA.burned.length - 1)] ?? 0;
  const bB = runB.burned[Math.min(frame, runB.burned.length - 1)] ?? 0;
  el("stat-a").textContent = `${bA} ha`;
  el("stat-b").textContent = `${bB} ha`;

  const wxList = runA.res.recording?.weather ?? [];
  const wx = wxList[Math.min(frame, wxList.length - 1)];
  if (wx) {
    el("weather-readout").textContent = `Wind: ${wx.speed.toFixed(1)} m/s -> ${Math.round(wx.dir)} deg | ${wx.temp.toFixed(0)} C | RH ${Math.round(wx.rh)}%`;
  }
}

function runComparison() {
  if (!world) return;
  const scnId = el<HTMLSelectElement>("sim-scenario").value;
  const stratA = el<HTMLSelectElement>("sim-strat-a").value;
  const stratB = el<HTMLSelectElement>("sim-strat-b").value;
  const seed = Math.max(1, Number(el<HTMLInputElement>("sim-seed").value) || 101);
  const scn = SCENARIOS.find((s) => s.id === scnId) ?? SCENARIOS[0];
  stopPlay();

  el("sim-status").textContent = "Computing...";
  setTimeout(() => {
    const tA = performance.now();
    const resA = runEpisode({ scenario: scn, strategy: stratA, seed, world: world!, shifts: extraShifts, record: true });
    const msA = Math.round(performance.now() - tA);
    const decA = decodeFrames(resA);
    runA = { res: resA, frames: decA.frames, burned: decA.burned, computeMs: msA };

    const tB = performance.now();
    const resB = runEpisode({ scenario: scn, strategy: stratB, seed, world: world!, shifts: extraShifts, record: true });
    const msB = Math.round(performance.now() - tB);
    const decB = decodeFrames(resB);
    runB = { res: resB, frames: decB.frames, burned: decB.burned, computeMs: msB };

    el("label-a").textContent = stratA;
    el("label-b").textContent = stratB;
    el("sim-status").textContent = `Done (${msA + msB} ms)`;
    frame = Math.min(24, Math.max(decA.frames.length, decB.frames.length) - 1);
    renderFrame();

    const mA = resA.metrics;
    const mB = resB.metrics;
    const diffPct = mA.burnedHa > 0 ? (((mA.burnedHa - mB.burnedHa) / mA.burnedHa) * 100).toFixed(1) : "0.0";
    el("sim-compare-table").innerHTML = `
      <table>
        <thead><tr><th>Metric</th><th>A (${stratA})</th><th>B (${stratB})</th></tr></thead>
        <tbody>
          <tr><td>Burned area (ha)</td><td class="mono">${mA.burnedHa.toFixed(0)}</td><td class="mono">${mB.burnedHa.toFixed(0)} (${Number(diffPct) >= 0 ? "-" : "+"}${Math.abs(Number(diffPct))}%)</td></tr>
          <tr><td>Contained step</td><td class="mono">${mA.contained ? mA.containmentStep : "No"}</td><td class="mono">${mB.contained ? mB.containmentStep : "No"}</td></tr>
          <tr><td>Cells treated</td><td class="mono">${mA.cellsTreated}</td><td class="mono">${mB.cellsTreated}</td></tr>
          <tr><td>Travel (km)</td><td class="mono">${mA.travelKm.toFixed(1)}</td><td class="mono">${mB.travelKm.toFixed(1)}</td></tr>
          <tr><td>Compute (ms)</td><td class="mono">${msA}</td><td class="mono">${msB}</td></tr>
        </tbody>
      </table>`;
  }, 10);
}

function stopPlay() {
  playing = false;
  if (timerId) window.clearInterval(timerId);
  timerId = 0;
  el("play-toggle").textContent = "Play";
}

function togglePlay() {
  if (!runA || !runB) return;
  if (playing) { stopPlay(); return; }
  const maxF = Math.max(runA.frames.length, runB.frames.length) - 1;
  if (frame >= maxF) frame = 0;
  playing = true;
  el("play-toggle").textContent = "Pause";
  timerId = window.setInterval(() => {
    if (frame >= maxF) { stopPlay(); return; }
    frame++;
    renderFrame();
  }, 110);
}

function inspectCell(ev: MouseEvent, isB: boolean) {
  if (!world) return;
  const cv = ev.currentTarget as HTMLCanvasElement;
  const rect = cv.getBoundingClientRect();
  const x = Math.max(0, Math.min(GRID - 1, Math.floor(((ev.clientX - rect.left) / rect.width) * GRID)));
  const y = Math.max(0, Math.min(GRID - 1, Math.floor(((ev.clientY - rect.top) / rect.height) * GRID)));
  const idx = y * GRID + x;
  const run = isB ? runB : runA;
  const stCode = run ? run.frames[Math.min(frame, run.frames.length - 1)][idx] : 0;
  el("cell-readout").textContent = `(${y},${x}) | ${Math.round(world.elevation[idx])} m | ${world.slope[idx].toFixed(1)} deg | ${FUEL_NAMES[world.fuel[idx]]} | risk ${world.risk[idx].toFixed(3)} | ${STATE_NAMES[stCode] ?? "unburned"}`;
}

function drawBlackoutMap() {
  if (!boGrids || !world) return;
  const scen = el<HTMLSelectElement>("bo-scenario").value;
  const cut = el<HTMLSelectElement>("bo-cutoff").value;
  const layerSel = el<HTMLSelectElement>("bo-layer");
  const isCal = scen === "CAL01" && boGrids.hasCal01Truth;
  for (const opt of Array.from(layerSel.options)) {
    if (opt.value.startsWith("truth")) opt.disabled = !isCal;
  }
  if (layerSel.value.startsWith("truth") && !isCal) layerSel.value = "p_burning_now";
  const layer = layerSel.value;

  const b64 = layer.startsWith("truth")
    ? boGrids.cal01Truth?.[cut]?.[layer as "truth_burning" | "truth_affected"]
    : boGrids.scenarios?.[scen]?.[cut]?.[layer];
  const arr = b64 ? decodeB64U8(b64) : null;

  const cv = el<HTMLCanvasElement>("canvas-bo");
  const ctx = cv.getContext("2d")!;
  const S = cv.width;
  const cs = S / GRID;
  ctx.fillStyle = "#07090e";
  ctx.fillRect(0, 0, S, S);
  if (bgCanvas) {
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = 0.55;
    ctx.drawImage(bgCanvas, 0, 0, S, S);
    ctx.globalAlpha = 1;
  }
  if (arr) {
    for (let i = 0; i < N; i++) {
      const p = arr[i] / 255;
      if (p < 0.02 || world.fuel[i] === 0) continue;
      const y = (i / GRID) | 0;
      const x = i % GRID;
      if (layer.startsWith("p_new")) ctx.fillStyle = `rgba(155,130,243,${(0.16 + 0.8 * p).toFixed(2)})`;
      else if (layer.startsWith("truth")) ctx.fillStyle = `rgba(56,184,166,${(0.25 + 0.65 * p).toFixed(2)})`;
      else ctx.fillStyle = `rgba(242,${Math.round(180 - 115 * p)},46,${(0.16 + 0.82 * p).toFixed(2)})`;
      ctx.fillRect(x * cs, y * cs, cs, cs);
    }
  }
  // Ignition ring C2015 -> engine (32, 31)
  ctx.strokeStyle = "#fef08a";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(31.5 * cs, 32.5 * cs, 5.5, 0, Math.PI * 2);
  ctx.stroke();
  el("bo-map-caption").textContent = `${scen} | t=${cut} (${Number(cut) * 10} min) | ${layer}${!boGrids.hasCal01Truth && scen === "CAL01" ? " (truth CSV omitted in CI build)" : ""}`;
}

function renderBlackoutTables() {
  if (!boSummary) return;
  if (boSummary.evaluation) {
    el("bo-eval-note").textContent = boSummary.evaluation.honestSummary;
    const rows = boSummary.evaluation.methods
      .map(
        (m) =>
          `<tr class="${m.id === "assim_full" ? "hl" : ""}"><td>${m.label}</td><td class="mono">${m.meanAcrossHorizons.rocAuc.toFixed(4)}</td><td class="mono">${m.meanAcrossHorizons.prAuc.toFixed(4)}</td><td class="mono">${m.meanAcrossHorizons.brier.toFixed(4)}</td><td class="mono">${m.meanAcrossHorizons.logLoss.toFixed(4)}</td></tr>`,
      )
      .join("");
    el("bo-eval-table").innerHTML = `<table><thead><tr><th>Method</th><th>AUC</th><th>PR</th><th>Brier</th><th>LL</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  if (boSummary.dispatch) {
    el("bo-dispatch-table").innerHTML = boSummary.dispatch.delayVariants
      .map(
        (dv) => `<div class="small muted" style="margin:6px 0 3px">Delay: ${dv.responseDelay * 10} min</div>
        <table><thead><tr><th>Strategy</th><th>Burned ha</th><th>vs none</th><th>Contained</th></tr></thead>
        <tbody>${dv.rows.map((r) => `<tr class="${r.strategy === "mpc" ? "hl" : ""}"><td>${r.label}</td><td class="mono">${r.meanBurnedHa.toFixed(1)}</td><td class="mono">-${r.reductionVsNonePct.toFixed(1)}%</td><td class="mono">${r.containedCount}/${r.nSeeds}</td></tr>`).join("")}</tbody></table>`,
      )
      .join("");
  }
  if (boSummary.observationModel) {
    const srcRows = Object.entries(boSummary.observationModel.perSourceExactAuc)
      .map(([k, v]) => `<tr><td>${k}</td><td class="mono">${v.n}</td><td class="mono">${v.rocAuc.toFixed(3)}</td><td class="mono">${v.prAuc.toFixed(3)}</td></tr>`)
      .join("");
    const qRows = boSummary.observationModel.qualityHintDiagnostic
      .map((q) => `<tr><td>${q.label}</td><td class="mono">${q.count}</td><td class="mono">${q.maeVsBurning.toFixed(3)}</td></tr>`)
      .join("");
    el("bo-obs-table").innerHTML = `<table><thead><tr><th>Source</th><th>n</th><th>AUC</th><th>PR</th></tr></thead><tbody>${srcRows}</tbody></table><div style="height:8px"></div><table><thead><tr><th>quality_hint</th><th>n</th><th>MAE</th></tr></thead><tbody>${qRows}</tbody></table>`;
  }
}

function renderResults(sum: SummaryDoc | null) {
  const rb = el("results-source-badge");
  const rn = el("results-source-note");
  if (sum?.source === "real") {
    rb.textContent = "REAL DATA";
    rb.className = "badge badge-real";
    rn.textContent = `Loaded from reports/summary.json evaluated on real data (risk=${sum.riskSource ?? "heuristic"}, n=${sum.nSeeds ?? "?"} seeds).`;
  } else if (sum?.source === "benchmark") {
    rb.textContent = "ORGANISER BENCHMARK (synthetic)";
    rb.className = "badge badge-warn";
    rn.textContent = `Loaded from reports/summary.json evaluated on the active PS1 Blackout organiser benchmark (source=benchmark, risk=${sum.riskSource ?? "heuristic"}, n=${sum.nSeeds ?? "?"} seeds). Official PS 01 brief notes Synthetic benchmark only.`;
  } else {
    rb.textContent = "SYNTHETIC DATA";
    rb.className = "badge badge-warn";
    rn.textContent = "Loaded from reports/summary.json generated on synthetic terrain.";
  }
  if (!sum?.scenarios?.length) {
    el("res-table").innerHTML = "<p class='small muted'>No summary.json bundled.</p>";
    return;
  }
  const rows = sum.scenarios
    .map((sc) => {
      const get = (id: string) => sc.strategies.find((s) => s.strategy === id)?.metrics.burnedHa.mean;
      const g = get("greedy");
      const f = get("front");
      const m = get("mpc");
      const c = get("cf");
      const fmt = (v?: number) => (v !== undefined ? v.toFixed(0) : "-");
      return `<tr><td>${sc.scenario}</td><td class="mono">${fmt(g)}</td><td class="mono">${fmt(f)}</td><td class="mono">${fmt(m)}</td><td class="mono">${fmt(c)}</td></tr>`;
    })
    .join("");
  el("res-table").innerHTML = `<table><thead><tr><th>Scenario</th><th>greedy</th><th>front</th><th>mpc</th><th>cf</th></tr></thead><tbody>${rows}</tbody></table>`;
  if (sum.multiTerrain) {
    const mtRows = Object.entries(sum.multiTerrain)
      .map(([sc, v]) => `<tr><td>${sc}</td><td class="mono">-${v.pooledMpcVsFrontPct.toFixed(1)}%</td><td class="mono">${v.pooledMpcVsFrontPAdj.toFixed(3)}</td></tr>`)
      .join("");
    el("res-mt-table").innerHTML = `<table><thead><tr><th>Scenario</th><th>MPC vs front</th><th>p adj</th></tr></thead><tbody>${mtRows}</tbody></table>`;
  }
}

async function init() {
  // Bottom nav tabs
  document.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab!;
      document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b === btn));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${target}`));
      if (target === "blackout") drawBlackoutMap();
    });
  });

  // Populate selectors
  const scnSel = el<HTMLSelectElement>("sim-scenario");
  for (const s of SCENARIOS) {
    const o = document.createElement("option");
    o.value = s.id;
    o.textContent = s.name;
    scnSel.appendChild(o);
  }
  for (const id of ["sim-strat-a", "sim-strat-b"]) {
    const sel = el<HTMLSelectElement>(id);
    for (const st of MOBILE_STRATEGIES) {
      const o = document.createElement("option");
      o.value = st;
      o.textContent = STRATEGY_LABELS[st] ?? st;
      sel.appendChild(o);
    }
  }
  el<HTMLSelectElement>("sim-strat-a").value = "front";
  el<HTMLSelectElement>("sim-strat-b").value = "mpc";

  // Load bundled offline JSON assets
  const worldDoc = (await (await fetch("./data/world.json")).json()) as WorldContractDoc;
  world = buildWorldFromContract(worldDoc, 0);
  bgCanvas = buildBgCanvas(world);

  const badge = el("source-badge");
  const src = world.meta?.source;
  badge.textContent =
    src === "real" ? "REAL DATA" : src === "benchmark" ? "ORGANISER BENCHMARK (synthetic)" : "SYNTHETIC DATA";
  badge.className = `badge ${src === "real" ? "badge-real" : "badge-syn"}`;

  el("about-meta").innerHTML = `
    <div>Source: ${world.meta?.source} (risk: ${world.meta?.risk_source})</div>
    <div>Region: ${world.meta?.region ?? "n/a"}</div>
    <div>Grid: ${GRID} x ${GRID} | ${world.meta?.cell_m ?? 100} m | ${world.meta?.dt_min ?? 10} min</div>
    <div style="margin-top:6px">Inputs:</div>
    ${(world.meta?.inputs ?? []).map((inp) => `<div class="muted">${inp.name}: ${inp.sha256.slice(0, 16)}...</div>`).join("")}
  `;

  try {
    boGrids = (await (await fetch("./data/blackout_grids.json")).json()) as BoGridsDoc;
    boSummary = (await (await fetch("./data/blackout_summary.json")).json()) as BoSummaryDoc;
    renderBlackoutTables();
    drawBlackoutMap();
  } catch {
    el("bo-map-caption").textContent = "Blackout data unavailable.";
  }

  try {
    const sum = (await (await fetch("./data/summary.json")).json()) as SummaryDoc;
    renderResults(sum);
  } catch {
    el("res-table").innerHTML = "<p class='small muted'>No results file.</p>";
  }

  // Wire simulation events
  el("sim-run").addEventListener("click", () => { extraShifts = []; runComparison(); });
  el("sim-shift-btn").addEventListener("click", () => {
    extraShifts = [...extraShifts, { t: Math.max(1, frame), dir: (frame * 17 + 45) % 360, speed: 10 }];
    runComparison();
  });
  el("play-toggle").addEventListener("click", togglePlay);
  el("play-prev").addEventListener("click", () => { stopPlay(); frame--; renderFrame(); });
  el("play-next").addEventListener("click", () => { stopPlay(); frame++; renderFrame(); });
  el<HTMLInputElement>("frame-slider").addEventListener("input", (e) => {
    stopPlay();
    frame = Number((e.target as HTMLInputElement).value);
    renderFrame();
  });
  el("canvas-a").addEventListener("click", (e) => inspectCell(e, false));
  el("canvas-b").addEventListener("click", (e) => inspectCell(e, true));
  ["bo-scenario", "bo-cutoff", "bo-layer"].forEach((id) => el(id).addEventListener("change", drawBlackoutMap));

  // Initial automatic run
  runComparison();
}

void init();
