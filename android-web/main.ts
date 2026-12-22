import { FUEL_NAMES, GRID, N, STATE, STATE_NAMES } from "../src/lib/fireline/config";
import { runEpisode, type RunResult } from "../src/lib/fireline/runner";
import { SCENARIOS } from "../src/lib/fireline/scenarios";
import { STRATEGY_LABELS } from "../src/lib/fireline/strategies";
import type { ShiftEvent } from "../src/lib/fireline/weather";
import { buildWorldFromContract, type World, type WorldContractDoc } from "../src/lib/fireline/world";

const MOBILE_STRATEGIES = ["none", "greedy", "front", "risk", "mpc", "cf"] as const;
const FUEL_RGB: ReadonlyArray<readonly [number, number, number]> = [
  [30, 38, 52],
  [78, 96, 70],
  [48, 70, 58],
  [30, 54, 49],
  [112, 82, 126],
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

interface CandScore {
  rocAuc: number;
  prAuc: number;
  brier: number;
  brierSkill: number;
  logLoss: number;
  expectedSum: number;
  observedSum: number;
}

interface BoSummaryDoc {
  source?: string;
  benchmarkDisclosure: string;
  calibrated?: {
    burnDuration: number;
    speedScale: number;
    windUncertaintyScale: number;
    obsTempering: number;
    hybridGlobalTemp?: number;
    localTempering?: number;
  };
  spreadModel?: {
    n_rows: number;
    n_scenarios: number;
    cv_metrics?: {
      logistic_imputed_moisture?: { roc_auc: number; brier: number; log_loss: number };
      lgbm_imputed_moisture?: { roc_auc: number; brier: number; log_loss: number };
    };
  };
  evaluation?: {
    honestSummary: string;
    numParticles: number;
    methods: Array<{
      id: string;
      label: string;
      candidatePooled?: { new_affected_3: CandScore; new_affected_6: CandScore };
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
  dataQuality?: {
    datasets?: Array<{
      name: string;
      rows_before: number;
      rows_after: number;
      duplicates_removed: number;
      missing_before: number;
      missing_after: number;
      outliers_flagged: number;
      values_imputed: number;
    }>;
  };
  diagnostics?: {
    experiments?: Array<{
      label: string;
      new3: CandScore;
      new6: CandScore;
    }>;
  };
  recal?: {
    method: string;
    applyToNew6?: boolean;
    new6?: { a: number; b: number };
  };
}

interface SummaryDoc {
  source?: "real" | "benchmark" | "synthetic";
  riskSource?: "model" | "heuristic";
  nSeeds?: number;
  provenance?: {
    dataLabel: string;
    worldOrigin: string;
    riskSource: string;
    weatherSource: string;
    gitCommit: string;
  };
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
    comparisons?: Array<{
      strategy: string;
      vs: string;
      metric: string;
      pctImprovement: number;
      pAdj: number;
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
let summaryDoc: SummaryDoc | null = null;

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function sourceLabel(src?: string): string {
  if (src === "real") return "REAL DATA";
  if (src === "benchmark") return "ORGANISER BENCHMARK (synthetic)";
  return "SYNTHETIC DATA";
}

function sourceBadgeClass(src?: string): string {
  if (src === "real") return "badge badge-real";
  if (src === "benchmark") return "badge badge-benchmark";
  return "badge badge-syn";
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

function drawContourBackdrop(w: World) {
  const cv = el<HTMLCanvasElement>("contour-bg");
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.max(320, window.innerWidth);
  const H = Math.max(480, window.innerHeight);
  cv.width = Math.round(W * dpr);
  cv.height = Math.round(H * dpr);
  const ctx = cv.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  let emin = Infinity;
  let emax = -Infinity;
  for (let i = 0; i < N; i++) {
    if (w.elevation[i] < emin) emin = w.elevation[i];
    if (w.elevation[i] > emax) emax = w.elevation[i];
  }
  const er = Math.max(1, emax - emin);
  const levels = 11;
  const sx = W / (GRID - 1);
  const sy = H / (GRID - 1);
  ctx.strokeStyle = "#8fa3be";
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  for (let lv = 1; lv < levels; lv++) {
    const iso = emin + (lv / levels) * er;
    for (let y = 0; y < GRID - 1; y++) {
      for (let x = 0; x < GRID - 1; x++) {
        const a = w.elevation[y * GRID + x];
        const b = w.elevation[y * GRID + x + 1];
        const c = w.elevation[(y + 1) * GRID + x + 1];
        const d = w.elevation[(y + 1) * GRID + x];
        const pts: Array<[number, number]> = [];
        const cross = (v1: number, v2: number, x1: number, y1: number, x2: number, y2: number) => {
          if ((v1 < iso && v2 >= iso) || (v2 < iso && v1 >= iso)) {
            const t = (iso - v1) / (v2 - v1);
            pts.push([(x1 + t * (x2 - x1)) * sx, (y1 + t * (y2 - y1)) * sy]);
          }
        };
        cross(a, b, x, y, x + 1, y);
        cross(b, c, x + 1, y, x + 1, y + 1);
        cross(c, d, x + 1, y + 1, x, y + 1);
        cross(d, a, x, y + 1, x, y);
        if (pts.length >= 2) {
          ctx.moveTo(pts[0][0], pts[0][1]);
          ctx.lineTo(pts[1][0], pts[1][1]);
        }
      }
    }
  }
  ctx.stroke();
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
    const shade = 0.84 + Math.max(-0.34, Math.min(0.34, (-(xr - xl) * 0.55 - (yd - yu) * 0.55) / 26));
    const contour = Math.abs(((e * 10) % 1) - 0.5) > 0.46 ? 0.88 : 1;
    const [fr, fg, fb] = FUEL_RGB[w.fuel[i]] ?? FUEL_RGB[0];
    const r = ((28 + 86 * e) * 0.52 + fr * 0.48) * shade * contour;
    const g = ((34 + 86 * e) * 0.52 + fg * 0.48) * shade * contour;
    const b = ((44 + 86 * e) * 0.52 + fb * 0.48) * shade * contour;
    const idx = i * 4;
    img.data[idx] = Math.max(0, Math.min(255, r));
    img.data[idx + 1] = Math.max(0, Math.min(255, g));
    img.data[idx + 2] = Math.max(0, Math.min(255, b));
    img.data[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return off;
}

function drawCompass(ctx: CanvasRenderingContext2D, size: number, windDirDeg: number, speed: number) {
  const cx = size - 26;
  const cy = 26;
  ctx.save();
  ctx.fillStyle = "rgba(7, 9, 14, 0.72)";
  ctx.strokeStyle = "rgba(255, 255, 255, 0.2)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  const rad = ((windDirDeg - 90) * Math.PI) / 180;
  const len = Math.min(13, 6 + speed * 0.55);
  ctx.strokeStyle = "#4ea1d9";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - Math.cos(rad) * 5, cy - Math.sin(rad) * 5);
  ctx.lineTo(cx + Math.cos(rad) * len, cy + Math.sin(rad) * len);
  ctx.stroke();
  ctx.fillStyle = "#f8fafc";
  ctx.font = "bold 7px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.fillText("N", cx, cy - 11);
  ctx.restore();
}

function drawSimMap(canvas: HTMLCanvasElement, run: DecodedRun | null, f: number) {
  const ctx = canvas.getContext("2d")!;
  const S = canvas.width;
  const cs = S / GRID;
  ctx.fillStyle = "#06080d";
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
    if (st === STATE.BURNING) {
      ctx.fillStyle = "rgba(242, 106, 46, 0.96)";
      ctx.fillRect(x * cs, y * cs, cs, cs);
      ctx.fillStyle = "rgba(255, 200, 110, 0.45)";
      ctx.fillRect(x * cs + 1, y * cs + 1, Math.max(1, cs - 2), Math.max(1, cs - 2));
    } else if (st === STATE.BURNT) {
      ctx.fillStyle = "rgba(14, 13, 18, 0.80)";
      ctx.fillRect(x * cs, y * cs, cs, cs);
    } else if (st === STATE.SUPPRESSED) {
      ctx.fillStyle = "rgba(78, 161, 217, 0.84)";
      ctx.fillRect(x * cs, y * cs, cs, cs);
      ctx.strokeStyle = "rgba(183, 224, 251, 0.55)";
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x * cs, (y + 1) * cs);
      ctx.lineTo((x + 1) * cs, y * cs);
      ctx.stroke();
    } else {
      ctx.fillStyle = "rgba(229, 169, 60, 0.90)";
      ctx.fillRect(x * cs, y * cs, cs, cs);
    }
  }

  // Units & route traces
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
      ctx.strokeStyle = "rgba(248, 250, 252, 0.58)";
      ctx.lineWidth = 1.1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo((tx + 0.5) * cs, (ty + 0.5) * cs);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = "#38b8a6";
    ctx.strokeStyle = "#06080d";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(px, py, 4.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  const wxList = rec.weather ?? [];
  const wx = wxList[Math.min(fi, wxList.length - 1)];
  if (wx) drawCompass(ctx, S, wx.dir, wx.speed);
}

function renderGroupedBarSvg(containerId: string, sum: SummaryDoc | null) {
  const host = el(containerId);
  if (!sum?.scenarios?.length) {
    host.innerHTML = "<p class='small muted'>No summary data bundled.</p>";
    return;
  }
  const scns = sum.scenarios;
  const W = 540;
  const H = 200;
  const padL = 38;
  const padR = 12;
  const padT = 14;
  const padB = 34;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const val = (sc: NonNullable<SummaryDoc["scenarios"]>[number], id: string) =>
    sc.strategies.find((s) => s.strategy === id)?.metrics.burnedHa.mean ?? 0;
  const maxV = Math.max(100, ...scns.flatMap((sc) => [val(sc, "front"), val(sc, "cf"), val(sc, "mpc")]));
  const gw = chartW / scns.length;
  const bw = Math.min(20, gw * 0.24);
  let body = "";
  for (let t = 0; t <= 4; t++) {
    const gv = (maxV * t) / 4;
    const gy = padT + chartH - (gv / maxV) * chartH;
    body += `<line x1="${padL}" y1="${gy.toFixed(1)}" x2="${W - padR}" y2="${gy.toFixed(1)}" stroke="rgba(255,255,255,0.08)" stroke-dasharray="3,3" />`;
    body += `<text x="${padL - 5}" y="${(gy + 3).toFixed(1)}" text-anchor="end" fill="#98a3b5" font-size="9" font-family="ui-monospace,monospace">${Math.round(gv)}</text>`;
  }
  scns.forEach((sc, i) => {
    const cx = padL + i * gw + gw / 2;
    const bars: Array<[string, number, number]> = [
      ["#4ea1d9", val(sc, "front"), -bw - 2],
      ["#9b82f3", val(sc, "cf"), 0],
      ["#f26a2e", val(sc, "mpc"), bw + 2],
    ];
    bars.forEach(([col, v, ox]) => {
      const h = (v / maxV) * chartH;
      const y = padT + chartH - h;
      body += `<rect x="${(cx + ox - bw / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" rx="2" fill="${col}" />`;
    });
    body += `<text x="${cx.toFixed(1)}" y="${H - 14}" text-anchor="middle" fill="#cbd5e1" font-size="9.5">${sc.scenario.replace("_", " ")}</text>`;
  });
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Burned hectares comparison">${body}</svg>`;
}

function renderOverview() {
  const src = summaryDoc?.source ?? world?.meta?.source ?? "benchmark";
  el("ov-chart-mark").textContent = src === "real" ? "REAL DATA" : src === "benchmark" ? "BENCHMARK (synth)" : "SYNTHETIC";
  el("ov-chart-mark").className = sourceBadgeClass(src);
  el("ov-prov-badge").textContent = sourceLabel(src);
  el("ov-prov-badge").className = sourceBadgeClass(src);

  const def = summaryDoc?.scenarios?.find((s) => s.scenario === "default");
  const red = summaryDoc?.scenarios?.find((s) => s.scenario === "reduced_fleet");
  const getB = (sc: typeof def, id: string) => sc?.strategies.find((s) => s.strategy === id)?.metrics.burnedHa.mean;
  const defMpc = getB(def, "mpc");
  const defFront = getB(def, "front");
  const redCmp = red?.comparisons?.find((c) => c.strategy === "mpc" && c.vs === "front" && c.metric === "burnedHa");

  const assimFull = boSummary?.evaluation?.methods.find((m) => m.id === "assim_full");
  const n6 = assimFull?.candidatePooled?.new_affected_6;
  const tsCeil = boSummary?.diagnostics?.experiments?.find((e) => e.label.includes("TRUE state") && e.label.includes("oracle wind") && e.label.includes("calibrated"));

  const kpis = [
    {
      label: "Default burned (MPC)",
      val: defMpc !== undefined ? defMpc.toFixed(0) : "-",
      unit: "ha",
      sub: defFront !== undefined ? `front ${defFront.toFixed(0)} ha · fixed cf ${getB(def, "cf")?.toFixed(0) ?? "-"} ha` : "from summary.json",
      col: "#f26a2e",
    },
    {
      label: "Reduced fleet saving",
      val: redCmp ? `-${redCmp.pctImprovement.toFixed(0)}` : "-",
      unit: "%",
      sub: redCmp ? `MPC vs front (p_adj ${redCmp.pAdj.toFixed(3)})` : "paired CRN seeds",
      col: "#38b8a6",
    },
    {
      label: "CAL01 +60m Log Loss",
      val: n6 ? n6.logLoss.toFixed(3) : "-",
      unit: "",
      sub: n6 ? `BSS ${n6.brierSkill.toFixed(3)} · AUC ${n6.rocAuc.toFixed(3)} · N=${boSummary?.evaluation?.numParticles ?? 1200}` : "candidate set",
      col: "#4ea1d9",
    },
    {
      label: "True-state ceiling",
      val: tsCeil ? tsCeil.new6.rocAuc.toFixed(3) : "-",
      unit: "AUC",
      sub: tsCeil ? `PR ${tsCeil.new6.prAuc.toFixed(3)} · LL ${tsCeil.new6.logLoss.toFixed(3)}` : "oracle state + wind",
      col: "#9b82f3",
    },
  ];
  el("ov-kpis").innerHTML = kpis
    .map(
      (k) => `<div class="card kpi-card"><div class="kpi-bar" style="background:${k.col}"></div><div class="kpi-label">${k.label}</div><div class="kpi-val">${k.val}<span class="kpi-unit">${k.unit}</span></div><div class="kpi-sub">${k.sub}</div></div>`,
    )
    .join("");

  renderGroupedBarSvg("ov-bar-chart", summaryDoc);

  el("ov-provenance").innerHTML = [
    ["Source", world?.meta?.source ?? src],
    ["Risk layer", world?.meta?.risk_source ?? "heuristic"],
    ["Grid", `${GRID} x ${GRID} @ ${world?.meta?.cell_m ?? 100} m`],
    ["Time step", `${world?.meta?.dt_min ?? 10} min`],
    ["Eval commit", summaryDoc?.provenance?.gitCommit ?? "-"],
    ["Inputs", `${world?.meta?.inputs?.length ?? 0} hashed CSVs`],
  ]
    .map(([k, v]) => `<div class="prov-item"><div class="prov-k">${k}</div><div class="prov-v mono">${v}</div></div>`)
    .join("");

  const stages = [
    ["1. Data", "6 CSVs cleaned"],
    ["2. Spread", `Logit AUC ${boSummary?.spreadModel?.cv_metrics?.logistic_imputed_moisture?.roc_auc?.toFixed(3) ?? "0.832"}`],
    ["3. Physics", `s=${boSummary?.calibrated?.speedScale ?? -0.15}, d=${boSummary?.calibrated?.burnDuration ?? 6}`],
    ["4. Assim", `Hybrid N=${boSummary?.evaluation?.numParticles ?? 1200}`],
    ["5. Dispatch", "MPC / CF / Front"],
    ["6. Eval", `${summaryDoc?.nSeeds ?? 20} CRN seeds`],
  ];
  el("ov-pipeline").innerHTML = stages
    .map(([t, s]) => `<div class="pipe-step"><div class="pipe-step-title">${t}</div><div class="pipe-step-sub mono">${s}</div></div>`)
    .join("");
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
    el("weather-readout").textContent = `Wind: ${wx.speed.toFixed(1)} m/s -> ${Math.round(wx.dir)} deg | ${wx.temp.toFixed(0)} C | RH ${Math.round(wx.rh)}%${extraShifts.length ? ` | ${extraShifts.length} shift` : ""}`;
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
  ctx.fillStyle = "#06080d";
  ctx.fillRect(0, 0, S, S);
  if (bgCanvas) {
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = 0.58;
    ctx.drawImage(bgCanvas, 0, 0, S, S);
    ctx.globalAlpha = 1;
  }
  if (arr) {
    for (let i = 0; i < N; i++) {
      const p = arr[i] / 255;
      if (p < 0.02 || world.fuel[i] === 0) continue;
      const y = (i / GRID) | 0;
      const x = i % GRID;
      if (layer.startsWith("p_new")) ctx.fillStyle = `rgba(155,130,243,${(0.18 + 0.8 * p).toFixed(2)})`;
      else if (layer.startsWith("truth")) ctx.fillStyle = `rgba(56,184,166,${(0.26 + 0.66 * p).toFixed(2)})`;
      else ctx.fillStyle = `rgba(242,${Math.round(180 - 115 * p)},46,${(0.18 + 0.82 * p).toFixed(2)})`;
      ctx.fillRect(x * cs, y * cs, cs, cs);
    }
  }
  ctx.strokeStyle = "#fef08a";
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(31.5 * cs, 32.5 * cs, 6, 0, Math.PI * 2);
  ctx.stroke();
  el("bo-map-caption").textContent = `${scen} | t=${cut} (${Number(cut) * 10} min) | ${layer} | C2015 ring${!boGrids.hasCal01Truth && scen === "CAL01" ? " (truth omitted in CI)" : ""}`;
}

function renderBlackoutTables() {
  if (!boSummary) return;
  if (boSummary.evaluation) {
    el("bo-eval-note").textContent = boSummary.evaluation.honestSummary;
    const rows = boSummary.evaluation.methods
      .map((m) => {
        const c3 = m.candidatePooled?.new_affected_3;
        const c6 = m.candidatePooled?.new_affected_6;
        if (c3 && c6) {
          return `<tr class="${m.id === "assim_full" ? "hl" : ""}"><td>${m.label}</td><td class="mono">${c3.rocAuc.toFixed(3)}/${c3.prAuc.toFixed(3)}/${c3.logLoss.toFixed(3)}</td><td class="mono">${c6.rocAuc.toFixed(3)}/${c6.prAuc.toFixed(3)}/${c6.logLoss.toFixed(3)}</td><td class="mono">${c6.brierSkill.toFixed(3)}</td><td class="mono">${m.meanAcrossHorizons.rocAuc.toFixed(4)}</td></tr>`;
        }
        return `<tr class="${m.id === "assim_full" ? "hl" : ""}"><td>${m.label}</td><td class="mono">-</td><td class="mono">-</td><td class="mono">-</td><td class="mono">${m.meanAcrossHorizons.rocAuc.toFixed(4)}</td></tr>`;
      })
      .join("");
    el("bo-eval-table").innerHTML = `<table><thead><tr><th>Method</th><th>n3 AUC/PR/LL</th><th>n6 AUC/PR/LL</th><th>n6 BSS</th><th>All-4096 AUC</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  if (boSummary.dispatch) {
    el("bo-dispatch-table").innerHTML = boSummary.dispatch.delayVariants
      .map(
        (dv) => `<div class="tiny muted" style="margin:6px 0 3px">Delay: ${dv.responseDelay * 10} min</div>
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
  const src = sum?.source ?? "benchmark";
  rb.textContent = sourceLabel(src);
  rb.className = sourceBadgeClass(src);
  rn.textContent = `Loaded from summary.json (source=${src}, risk=${sum?.riskSource ?? "heuristic"}, n=${sum?.nSeeds ?? "?"} CRN seeds, commit=${sum?.provenance?.gitCommit ?? "-"}).`;

  renderGroupedBarSvg("res-bar-chart", sum);

  if (!sum?.scenarios?.length) {
    el("res-table").innerHTML = "<p class='small muted'>No summary.json bundled.</p>";
    return;
  }
  const rows = sum.scenarios
    .map((sc) => {
      const get = (id: string) => sc.strategies.find((s) => s.strategy === id)?.metrics.burnedHa.mean;
      const cmp = sc.comparisons?.find((c) => c.strategy === "mpc" && c.vs === "front" && c.metric === "burnedHa");
      const fmt = (v?: number) => (v !== undefined ? v.toFixed(0) : "-");
      const sig = cmp && cmp.pAdj <= 0.05;
      return `<tr><td>${sc.scenario}</td><td class="mono">${fmt(get("greedy"))}</td><td class="mono">${fmt(get("front"))}</td><td class="mono">${fmt(get("cf"))}</td><td class="mono">${fmt(get("mpc"))}</td><td class="mono">${cmp ? `${cmp.pctImprovement.toFixed(0)}%` : "-"}</td><td class="mono ${sig ? "pill-sig" : ""}">${cmp ? cmp.pAdj.toFixed(3) : "-"}</td></tr>`;
    })
    .join("");
  el("res-table").innerHTML = `<table><thead><tr><th>Scenario</th><th>greedy</th><th>front</th><th>cf</th><th>mpc</th><th>vs front</th><th>p_adj</th></tr></thead><tbody>${rows}</tbody></table>`;
  if (sum.multiTerrain) {
    const mtRows = Object.entries(sum.multiTerrain)
      .map(([sc, v]) => `<tr><td>${sc}</td><td class="mono">-${v.pooledMpcVsFrontPct.toFixed(1)}%</td><td class="mono ${v.pooledMpcVsFrontPAdj <= 0.05 ? "pill-sig" : ""}">${v.pooledMpcVsFrontPAdj.toFixed(3)}</td></tr>`)
      .join("");
    el("res-mt-table").innerHTML = `<table><thead><tr><th>Scenario</th><th>MPC vs front</th><th>p_adj</th></tr></thead><tbody>${mtRows}</tbody></table>`;
  }
}

function renderMethod() {
  const dq = boSummary?.dataQuality?.datasets ?? [];
  if (dq.length) {
    el("method-dq").innerHTML = dq
      .map((d) => {
        const pct = d.rows_before > 0 ? Math.min(100, (d.rows_after / d.rows_before) * 100) : 100;
        return `<div class="dq-row">
          <div class="dq-head"><strong class="mono">${d.name}</strong><span class="mono muted">${d.rows_before} -&gt; ${d.rows_after} rows · dup ${d.duplicates_removed} · imp ${d.values_imputed} · out ${d.outliers_flagged}</span></div>
          <div class="dq-track"><div class="dq-fill" style="width:${pct.toFixed(1)}%"></div></div>
        </div>`;
      })
      .join("");
  } else {
    el("method-dq").innerHTML = "<p class='small muted'>No data_quality.json bundled.</p>";
  }

  const logM = boSummary?.spreadModel?.cv_metrics?.logistic_imputed_moisture;
  const lgbM = boSummary?.spreadModel?.cv_metrics?.lgbm_imputed_moisture;
  el("method-model").innerHTML = `
    <div style="margin-bottom:6px"><strong>Spread model (12,000 transitions, 5-fold GroupKFold):</strong> Logistic AUC <span class="mono">${logM?.roc_auc?.toFixed(4) ?? "0.8322"}</span> (LL ${logM?.log_loss?.toFixed(4) ?? "0.3709"}) vs LightGBM <span class="mono">${lgbM?.roc_auc?.toFixed(4) ?? "0.8253"}</span>.</div>
    <div style="margin-bottom:6px"><strong>Phase B dynamics:</strong> State-initialised 12-step LOCO selected <span class="mono">speedScale = ${boSummary?.calibrated?.speedScale ?? -0.15}</span>, <span class="mono">burnDuration = ${boSummary?.calibrated?.burnDuration ?? 6}</span>.</div>
    <div style="margin-bottom:6px"><strong>Phase C assimilation:</strong> Contaminated truncated-Gaussian U/B/X mixture (LOCO cross-fitted) + hybrid global (<span class="mono">${boSummary?.calibrated?.hybridGlobalTemp ?? 0.05}</span>) + coherent local (<span class="mono">${boSummary?.calibrated?.localTempering ?? 0.2}</span>, <span class="mono">rho = 0</span>, <span class="mono">noReignite</span>).</div>
    <div><strong>Phase D recalibration:</strong> <span class="mono">new_affected_6</span> logit_shrunk (<span class="mono">a=${boSummary?.recal?.new6?.a ?? 0.5652}, b=${boSummary?.recal?.new6?.b ?? 0.8977}</span>); <span class="mono">new_3</span>, <span class="mono">burning_now</span>, and <span class="mono">affected_now</span> kept raw.</div>`;
}

function switchTab(target: string) {
  document.querySelectorAll<HTMLButtonElement>(".nav-btn, .top-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === target);
  });
  document.querySelectorAll<HTMLElement>(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${target}`);
  });
  if (target === "blackout") drawBlackoutMap();
  if (target === "sim") renderFrame();
  window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
}

async function init() {
  document.querySelectorAll<HTMLButtonElement>(".nav-btn, .top-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab!));
  });
  el("brand-home").addEventListener("click", () => switchTab("overview"));
  el("hero-open-sim").addEventListener("click", () => switchTab("sim"));
  el("hero-open-bo").addEventListener("click", () => switchTab("blackout"));
  el("hero-open-res").addEventListener("click", () => switchTab("results"));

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

  const worldDoc = (await (await fetch("./data/world.json")).json()) as WorldContractDoc;
  world = buildWorldFromContract(worldDoc, 0);
  bgCanvas = buildBgCanvas(world);
  drawContourBackdrop(world);
  window.addEventListener("resize", () => { if (world) drawContourBackdrop(world); });

  const badge = el("source-badge");
  const src = world.meta?.source;
  badge.textContent = sourceLabel(src);
  badge.className = sourceBadgeClass(src);

  el("about-meta").innerHTML = `
    <div>Source: ${world.meta?.source} (risk: ${world.meta?.risk_source})</div>
    <div>Region: ${world.meta?.region ?? "n/a"}</div>
    <div>Grid: ${GRID} x ${GRID} | ${world.meta?.cell_m ?? 100} m | ${world.meta?.dt_min ?? 10} min</div>
    <div style="margin-top:6px;color:#98a3b5">SHA-256 inputs:</div>
    ${(world.meta?.inputs ?? []).map((inp) => `<div>${inp.name}: ${inp.sha256.slice(0, 16)}...</div>`).join("")}
  `;

  el("sim-run").addEventListener("click", runComparison);
  el("sim-shift-btn").addEventListener("click", () => {
    const wxList = runA?.res.recording?.weather ?? [];
    const wx = wxList[Math.min(frame, Math.max(0, wxList.length - 1))];
    const curDir = wx?.dir ?? 90;
    const curSpd = wx?.speed ?? 6;
    extraShifts = [...extraShifts, { t: Math.max(1, frame), speed: curSpd, dir: (curDir + 45) % 360, ramp: 4 }];
    runComparison();
  });
  el("sim-reset-wx").addEventListener("click", () => {
    extraShifts = [];
    runComparison();
  });
  el("play-toggle").addEventListener("click", togglePlay);
  el("play-prev").addEventListener("click", () => { stopPlay(); frame--; renderFrame(); });
  el("play-next").addEventListener("click", () => { stopPlay(); frame++; renderFrame(); });
  el<HTMLInputElement>("frame-slider").addEventListener("input", (e) => {
    stopPlay();
    frame = Number((e.currentTarget as HTMLInputElement).value);
    renderFrame();
  });
  el("canvas-a").addEventListener("click", (e) => inspectCell(e, false));
  el("canvas-b").addEventListener("click", (e) => inspectCell(e, true));

  try {
    boGrids = (await (await fetch("./data/blackout_grids.json")).json()) as BoGridsDoc;
    boSummary = (await (await fetch("./data/blackout_summary.json")).json()) as BoSummaryDoc;
    renderBlackoutTables();
  } catch {
    el("bo-map-caption").textContent = "Blackout assets not bundled.";
  }
  for (const id of ["bo-scenario", "bo-cutoff", "bo-layer"]) {
    el(id).addEventListener("change", drawBlackoutMap);
  }
  drawBlackoutMap();

  try {
    summaryDoc = (await (await fetch("./data/summary.json")).json()) as SummaryDoc;
  } catch {
    summaryDoc = null;
  }
  renderOverview();
  renderResults(summaryDoc);
  renderMethod();
  runComparison();
}

void init();
