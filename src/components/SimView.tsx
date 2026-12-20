"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { explainCell } from "@/lib/fireline/explain";
import MapCanvas, { type Layers } from "./MapCanvas";
import { buildPlayback, type LastRunSnapshot, type Playback, type RunStatus, type SimResponse, type WorldData } from "./types";

type Shift = { t: number; speed: number; dir: number };
const hhmm = (steps: number) => `${Math.floor((steps * 10) / 60)}h${String((steps * 10) % 60).padStart(2, "0")}`;
const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const compass = (d: number) => COMPASS[Math.round(d / 45) % 8];
const inp = "w-full rounded bg-slate-800 border border-slate-600 px-2 py-1 text-sm";
const btn = "rounded px-3 py-1.5 text-sm font-medium transition disabled:opacity-40";

async function simulate(body: object): Promise<SimResponse> {
  const r = await fetch("/api/simulate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`simulate failed: ${r.status}`);
  return r.json();
}

export interface SimViewProps {
  onStatusChange?: (status: RunStatus) => void;
  onScenarioChange?: (id: string, name: string) => void;
  onRunComplete?: (snapshot: LastRunSnapshot) => void;
  demoTrigger?: number;
}

export default function SimView({ onStatusChange, onScenarioChange, onRunComplete, demoTrigger = 0 }: SimViewProps = {}) {
  const [world, setWorld] = useState<WorldData | null>(null);
  const [scenarioId, setScenarioId] = useState("default");
  const [seed, setSeed] = useState(101);
  const [fleet, setFleet] = useState<Record<string, number>>({ engine: 4, crew: 3 });
  const [stratA, setStratA] = useState("greedy");
  const [stratB, setStratB] = useState("mpc");
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [wind, setWind] = useState({ speed: 10, dir: 180 });
  const [ignitions, setIgnitions] = useState<Array<[number, number]>>([]);
  const [pick, setPick] = useState(false);
  const [pbA, setPbA] = useState<Playback | null>(null);
  const [pbB, setPbB] = useState<Playback | null>(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [layers, setLayers] = useState<Layers>({ terrain: true, fuel: true, risk: false, forecast: true, fire: true, wind: true, units: true });
  const [selCell, setSelCell] = useState<number | null>(null);
  const [selUnit, setSelUnit] = useState<number | null>(null);
  const [wi, setWi] = useState({ addEngine: 2, addCrew: 0, shiftOn: false, t: 30, speed: 10, dir: 180 });
  const [wiRes, setWiRes] = useState<null | { base: SimResponse; mod: SimResponse }>(null);
  const [wiLoading, setWiLoading] = useState(false);
  const frameRef = useRef(0);
  useEffect(() => { frameRef.current = frame; }, [frame]);

  useEffect(() => {
    let alive = true;
    fetch(`/api/world?scenario=${scenarioId}`).then((r) => r.json()).then((w: WorldData) => {
      if (!alive) return;
      setWorld(w); setFleet({ ...w.scenario.fleet }); setPbA(null); setPbB(null); setShifts([]); setIgnitions([]); setFrame(0); setPlaying(false); setWiRes(null);
      onScenarioChange?.(w.scenario.id, w.scenario.name);
      onStatusChange?.("idle");
    }).catch((e) => { setErr(String(e)); onStatusChange?.("error"); });
    return () => { alive = false; };
  }, [scenarioId, onScenarioChange, onStatusChange]);

  const run = useCallback(async (sh: Shift[], keepFrame = false) => {
    setLoading(true); setErr(null); onStatusChange?.("running");
    try {
      const body = (strategy: string) => ({ scenario: scenarioId, strategy, seed, fleet, shifts: sh, ignitions });
      const [a, b] = await Promise.all([simulate(body(stratA)), simulate(body(stratB))]);
      const builtA = buildPlayback(a);
      const builtB = buildPlayback(b);
      setPbA(builtA); setPbB(builtB);
      if (!keepFrame) setFrame(0);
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
    } catch (e) { setErr(String(e)); onStatusChange?.("error"); } finally { setLoading(false); }
  }, [scenarioId, seed, fleet, stratA, stratB, ignitions, onStatusChange, onRunComplete, world]);

  const lastDemoRef = useRef(0);
  useEffect(() => {
    if (demoTrigger > 0 && demoTrigger !== lastDemoRef.current && world) {
      lastDemoRef.current = demoTrigger;
      void run([]);
    }
  }, [demoTrigger, world, run]);

  const maxFrame = Math.max(pbA?.frames.length ?? 1, pbB?.frames.length ?? 1) - 1;
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      if (frameRef.current >= maxFrame) { setPlaying(false); return; }
      setFrame((f) => Math.min(maxFrame, f + 1));
    }, 110);
    return () => clearInterval(id);
  }, [playing, maxFrame]);

  const applyWindNow = async () => {
    const sh = [...shifts, { t: frame, speed: wind.speed, dir: wind.dir }];
    setShifts(sh);
    await run(sh, true);
    setPlaying(true);
  };

  const runWhatIf = async () => {
    setWiLoading(true); setErr(null);
    try {
      const mk = (f: Record<string, number>, sh: Shift[]) => simulate({ scenario: scenarioId, strategy: stratB, seed, fleet: f, shifts: sh, ignitions });
      const modFleet = { engine: fleet.engine + wi.addEngine, crew: fleet.crew + wi.addCrew };
      const modShifts = wi.shiftOn ? [...shifts, { t: wi.t, speed: wi.speed, dir: wi.dir }] : shifts;
      const [base, mod] = await Promise.all([mk(fleet, shifts), mk(modFleet, modShifts)]);
      setWiRes({ base, mod });
    } catch (e) { setErr(String(e)); } finally { setWiLoading(false); }
  };

  const onCell = (c: number) => {
    if (pick) { const y = (c / 64) | 0, x = c % 64; setIgnitions((p) => [...p.slice(-2), [y, x]]); setPick(false); return; }
    setSelCell(c); setSelUnit(null);
  };

  const weatherNow = pbB?.res.recording.weather[Math.min(frame, pbB.res.recording.weather.length - 1)] ?? pbA?.res.recording.weather[Math.min(frame, pbA.res.recording.weather.length - 1)];
  const cellInfo = useMemo(() => {
    if (!world || selCell === null) return null;
    const L = world.layers;
    const wx = weatherNow ?? { speed: world.scenario.weather.speed, dir: world.scenario.weather.dir, temp: world.scenario.weather.temp, rh: world.scenario.weather.rh, moisture: 0.1 };
    return { c: selCell, ex: explainCell(L, world.physics, wx, selCell), wx };
  }, [world, selCell, weatherNow]);

  if (!world) return <div className="p-8 text-slate-400">{err ?? "Loading world…"}</div>;

  const toggle = (k: keyof Layers) => setLayers((l) => ({ ...l, [k]: !l[k] }));
  const panel = (label: string, strat: string, setStrat: (s: string) => void, pb: Playback | null) => {
    const f = pb ? Math.min(frame, pb.frames.length - 1) : 0;
    const m = pb?.res.metrics;
    const decisions = pb ? pb.res.recording.decisions.filter((d) => d.t <= f) : [];
    const unitDecision = selUnit !== null ? [...decisions].reverse().find((d) => d.unitId === selUnit) : null;
    const tr = pb && selUnit !== null ? pb.res.recording.track[f] : null;
    const idx = pb && selUnit !== null ? pb.res.recording.units.findIndex((u) => u.id === selUnit) : -1;
    const done = pb && f >= pb.frames.length - 1;
    return (
      <div className="rounded-xl border border-slate-700 bg-slate-900 p-3">
        <div className="mb-2 flex items-center gap-2">
          <span className="rounded bg-slate-700 px-2 py-0.5 text-xs font-semibold">{label}</span>
          <select className={inp} value={strat} onChange={(e) => setStrat(e.target.value)}>
            {Object.entries(world.strategies).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <MapCanvas world={world} pb={pb} frame={frame} layers={layers} selectedCell={selCell} selectedUnit={selUnit} pickMode={pick} ignitions={ignitions} onCell={onCell} onUnit={(id) => { setSelUnit(id); setSelCell(null); }} />
        <div className="mt-2 grid grid-cols-4 gap-2 text-center text-xs">
          <Stat k="burned" v={pb ? `${pb.burned[f]} ha` : "–"} hot />
          <Stat k="active front" v={pb ? String(pb.burning[f]) : "–"} />
          <Stat k="contained" v={pb ? (pb.burning[f] === 0 ? `✔ ${hhmm(f)}` : done ? "no" : "…") : "–"} />
          <Stat k="units" v={pb ? String(pb.res.recording.units.length) : "–"} />
        </div>
        {m && (
          <div className="mt-2 grid grid-cols-3 gap-x-3 gap-y-1 rounded bg-slate-800 p-2 text-xs text-slate-300">
            <span>final burned: <b className="text-orange-300">{m.burnedHa.toFixed(0)} ha</b></span>
            <span>peak front: <b>{m.peakFire}</b></span>
            <span>containment: <b>{m.contained ? hhmm(m.containmentStep) : "not contained"}</b></span>
            <span>travel: <b>{m.travelKm.toFixed(1)} km</b></span>
            <span>actions: <b>{m.actions}</b> ({m.cellsTreated} cells)</span>
            <span>value lost: <b>{m.valueLost.toFixed(0)}</b></span>
          </div>
        )}
        {pb && selUnit !== null && idx >= 0 && tr && (
          <div className="mt-2 rounded border border-sky-700 bg-sky-950/50 p-2 text-xs">
            <b>Unit {selUnit}</b> ({pb.res.recording.units[idx].type}) at ({tr[idx * 5]},{tr[idx * 5 + 1]}) – {["idle", "moving", "suppressing", "cooldown"][tr[idx * 5 + 2]]}
            <div className="mt-1 text-sky-200">{unitDecision ? `t=${unitDecision.t}: ${unitDecision.reason}` : "No dispatch decision yet (waiting for response delay or idle)."}</div>
          </div>
        )}
        <div className="mt-2 max-h-36 overflow-auto rounded bg-slate-950 p-2 text-[11px] leading-snug text-slate-300">
          <div className="mb-1 font-semibold text-slate-400">Dispatch log (reason per decision)</div>
          {decisions.length === 0 && <div className="text-slate-500">no decisions yet</div>}
          {decisions.slice(-12).reverse().map((d, i) => (
            <div key={i} className="cursor-pointer hover:text-white" onClick={() => { setSelUnit(d.unitId); setSelCell(null); }}>
              <span className="text-slate-500">t={d.t}</span> {d.reason}
            </div>
          ))}
        </div>
      </div>
    );
  };

  const delta = (a: number, b: number) => `${b - a >= 0 ? "+" : ""}${(b - a).toFixed(0)}`;
  return (
    <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
      <aside className="space-y-3 rounded-xl border border-slate-700 bg-slate-900 p-3 text-sm">
        <Field label="Scenario">
          <select className={inp} value={scenarioId} onChange={(e) => setScenarioId(e.target.value)}>
            {world.scenarios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <p className="mt-1 text-xs text-slate-400">{world.scenarios.find((s) => s.id === scenarioId)?.description}</p>
        </Field>
        <Field label="Seed (same for both panels)"><input className={inp} type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value))} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Fire engines"><input className={inp} type="number" min={0} max={12} value={fleet.engine} onChange={(e) => setFleet({ ...fleet, engine: Number(e.target.value) })} /></Field>
          <Field label="Hand crews"><input className={inp} type="number" min={0} max={12} value={fleet.crew} onChange={(e) => setFleet({ ...fleet, crew: Number(e.target.value) })} /></Field>
        </div>
        <div className="text-[11px] text-slate-400">
          engine: {world.unitTypes.engine.speed} cells/step, {world.unitTypes.engine.capacity} cells/action, cooldown {world.unitTypes.engine.cooldown}. crew: {world.unitTypes.crew.speed} cells/step, {world.unitTypes.crew.capacity} cells/action, cooldown {world.unitTypes.crew.cooldown}.
        </div>
        <Field label={`Ignition ${ignitions.length ? ignitions.map(([y, x]) => `(${y},${x})`).join(" ") : "(scenario default, ±2 cells per seed)"}`}>
          <div className="flex gap-2">
            <button className={`${btn} ${pick ? "bg-yellow-500 text-black" : "bg-slate-700"}`} onClick={() => setPick(!pick)}>{pick ? "Click a map cell…" : "Pick on map"}</button>
            <button className={`${btn} bg-slate-700`} onClick={() => setIgnitions([])}>Clear</button>
          </div>
        </Field>
        <div className="rounded border border-slate-700 p-2">
          <div className="mb-1 text-xs font-semibold text-slate-300">Wind override ({world.scenario.weather.speed} m/s toward {compass(world.scenario.weather.dir)} baseline)</div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="speed m/s"><input className={inp} type="number" min={0} max={30} value={wind.speed} onChange={(e) => setWind({ ...wind, speed: Number(e.target.value) })} /></Field>
            <Field label={`toward ${compass(wind.dir)} (deg)`}><input className={inp} type="number" min={0} max={359} value={wind.dir} onChange={(e) => setWind({ ...wind, dir: Number(e.target.value) })} /></Field>
          </div>
          <button className={`${btn} mt-2 w-full bg-orange-600 hover:bg-orange-500`} disabled={!pbA || loading} onClick={applyWindNow}>Shift wind now (t={frame}) &amp; continue</button>
          {shifts.length > 0 && <div className="mt-1 text-[11px] text-slate-400">active shifts: {shifts.map((s) => `t=${s.t}: ${s.speed}m/s→${compass(s.dir)}`).join("; ")} <button className="underline" onClick={() => setShifts([])}>clear</button></div>}
        </div>
        <button className={`${btn} w-full bg-emerald-600 py-2 hover:bg-emerald-500`} disabled={loading} onClick={() => run(shifts)}>{loading ? "Simulating…" : "▶ Run both strategies"}</button>
        {err && <div className="rounded bg-red-950 p-2 text-xs text-red-300">{err}</div>}
        <div>
          <div className="mb-1 text-xs font-semibold text-slate-300">Layers</div>
          <div className="grid grid-cols-2 gap-1 text-xs">
            {(Object.keys(layers) as Array<keyof Layers>).map((k) => (
              <label key={k} className="flex items-center gap-1"><input type="checkbox" checked={layers[k]} onChange={() => toggle(k)} />{k === "risk" ? (world.riskSource === "model" ? "ML risk map" : "heuristic risk") : k === "forecast" ? "forecast burn-prob" : k}</label>
            ))}
          </div>
        </div>
        <div className="rounded bg-slate-800 p-2 text-[11px] text-slate-300">
          <b>Legend</b>: <span className="text-orange-400">■</span> burning, <span className="text-slate-500">■</span> burnt, <span className="text-sky-400">■</span> suppressed, <span className="text-slate-100">■</span> firebreak, <span className="text-fuchsia-400">■</span> forecast burn-prob. ● engine, ■ crew. Pink rings = settlements.
        </div>
      </aside>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-700 bg-slate-900 p-3">
          <button className={`${btn} bg-slate-700`} disabled={!pbA} onClick={() => setPlaying(!playing)}>{playing ? "❚❚ Pause" : "▶ Play"}</button>
          <button className={`${btn} bg-slate-700`} disabled={!pbA} onClick={() => { setFrame(0); setPlaying(false); }}>⏮</button>
          <input type="range" className="min-w-48 flex-1" min={0} max={maxFrame} value={Math.min(frame, maxFrame)} onChange={(e) => { setFrame(Number(e.target.value)); setPlaying(false); }} disabled={!pbA} />
          <div className="text-sm tabular-nums">step <b>{frame}</b>/{maxFrame} · {hhmm(frame)} elapsed</div>
          {weatherNow && <div className="text-sm text-slate-300">wind <b>{weatherNow.speed.toFixed(1)} m/s</b> → <b>{compass(weatherNow.dir)}</b> ({weatherNow.dir.toFixed(0)}°) · RH {weatherNow.rh}% · {weatherNow.temp}°C</div>}
        </div>
        {!pbA && <div className="rounded-xl border border-dashed border-slate-600 p-6 text-center text-slate-400">Choose strategies and press <b>Run both strategies</b>. Both panels use the same seed, ignition, weather and per-cell random numbers, so differences come from decisions only. Dispatch only starts after the {world.scenario.responseDelay}-step ({hhmm(world.scenario.responseDelay)}) detection and mobilisation delay.</div>}
        <div className="grid gap-4 xl:grid-cols-2">
          {panel("A · baseline", stratA, setStratA, pbA)}
          {panel("B · candidate", stratB, setStratB, pbB)}
        </div>

        {(pbA || pbB) && (() => {
          const active = pbB ?? pbA!;
          const f = Math.min(frame, active.frames.length - 1);
          const decs = active.res.recording.decisions.filter((d) => d.t <= f).slice(-6).reverse();
          if (!decs.length) return null;
          return (
            <div className="rounded-xl border border-slate-700 bg-slate-900 p-3 text-sm">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-semibold">Decision explanation ({pbB ? "B · " + active.res.meta.strategy : "A · " + active.res.meta.strategy})</span>
                <span className="text-xs text-slate-400">latest dispatch reasons up to t={f}</span>
              </div>
              <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                {decs.map((d, i) => (
                  <div key={i} className="rounded border border-slate-700 bg-slate-950 p-2 text-xs">
                    <div className="mb-1 flex items-center justify-between text-slate-400">
                      <span className="font-semibold text-orange-300">Unit {d.unitId} → ({d.y},{d.x})</span>
                      <span>t={d.t} · {d.kind}</span>
                    </div>
                    <div className="text-slate-200">{d.reason}</div>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}

        {cellInfo && (
          <div className="rounded-xl border border-slate-700 bg-slate-900 p-3 text-sm">
            <div className="mb-1 font-semibold">Cell ({(cellInfo.c / 64) | 0}, {cellInfo.c % 64}) – why it would ignite</div>
            <div className="mb-2 grid grid-cols-2 gap-x-4 text-xs text-slate-300 md:grid-cols-4">
              <span>fuel: <b>{world.fuelNames[world.layers.fuel[cellInfo.c]]}</b></span>
              <span>elevation: <b>{world.layers.elevation[cellInfo.c]} m</b></span>
              <span>slope: <b>{world.layers.slope[cellInfo.c]}°</b></span>
              <span>value at risk: <b>{world.layers.value[cellInfo.c]}</b></span>
              <span>{world.riskSource === "model" ? "ML ignition prob" : "heuristic risk"}: <b>{world.layers.risk[cellInfo.c]}</b></span>
              {pbB && (() => { let q: Uint8Array | null = null; for (const x of pbB.forecasts) if (x.t <= Math.min(frame, pbB.frames.length - 1)) q = x.data; return <span>ensemble burn_prob (B): <b>{q ? (q[cellInfo.c] / 255).toFixed(2) : "n/a"}</b></span>; })()}
              {pbA && <span>state A: <b>{world.stateNames[pbA.frames[Math.min(frame, pbA.frames.length - 1)][cellInfo.c]]}</b></span>}
              {pbB && <span>state B: <b>{world.stateNames[pbB.frames[Math.min(frame, pbB.frames.length - 1)][cellInfo.c]]}</b></span>}
            </div>
            {cellInfo.ex ? (
              <div>
                <div className="mb-1 text-xs text-slate-400">Per-step ignition probability from the most dangerous burning neighbour (from the {cellInfo.ex.fromDir}): <b className="text-orange-300">{(cellInfo.ex.p * 100).toFixed(1)} %</b>. Exact multiplicative factors of the physics CA rule ({world.riskSource === "model" ? "global ML SHAP summary is on the Data, method & limits tab" : "no ML model loaded — heuristic risk only"}).</div>
                {cellInfo.ex.factors.map((f) => (
                  <div key={f.name} className="mb-0.5 flex items-center gap-2 text-xs">
                    <span className="w-20 text-slate-300">{f.name}</span>
                    <div className="relative h-3 flex-1 rounded bg-slate-800">
                      <div className="absolute top-0 h-3 w-px bg-slate-500" style={{ left: "50%" }} />
                      <div className={`absolute top-0 h-3 rounded ${f.log >= 0 ? "bg-orange-500" : "bg-sky-500"}`} style={{ left: f.log >= 0 ? "50%" : `${50 + Math.max(-1, f.log / 3) * 50}%`, width: `${Math.min(1, Math.abs(f.log) / 3) * 50}%` }} />
                    </div>
                    <span className="w-14 text-right tabular-nums">×{f.value < 0.01 ? f.value.toExponential(1) : f.value.toFixed(2)}</span>
                    <span className="w-72 truncate text-slate-500" title={f.note}>{f.note}</span>
                  </div>
                ))}
              </div>
            ) : <div className="text-xs text-slate-400">Non-burnable cell.</div>}
          </div>
        )}

        <div className="rounded-xl border border-slate-700 bg-slate-900 p-3 text-sm">
          <div className="mb-2 font-semibold">What-if (counterfactual replay of candidate B on the same seed)</div>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="+ engines"><input className={`${inp} w-20`} type="number" min={0} max={8} value={wi.addEngine} onChange={(e) => setWi({ ...wi, addEngine: Number(e.target.value) })} /></Field>
            <Field label="+ crews"><input className={`${inp} w-20`} type="number" min={0} max={8} value={wi.addCrew} onChange={(e) => setWi({ ...wi, addCrew: Number(e.target.value) })} /></Field>
            <label className="flex items-center gap-1 pb-1 text-xs"><input type="checkbox" checked={wi.shiftOn} onChange={() => setWi({ ...wi, shiftOn: !wi.shiftOn })} /> wind shift at t=</label>
            <Field label="t"><input className={`${inp} w-20`} type="number" min={0} value={wi.t} onChange={(e) => setWi({ ...wi, t: Number(e.target.value) })} /></Field>
            <Field label="m/s"><input className={`${inp} w-20`} type="number" value={wi.speed} onChange={(e) => setWi({ ...wi, speed: Number(e.target.value) })} /></Field>
            <Field label="toward °"><input className={`${inp} w-20`} type="number" value={wi.dir} onChange={(e) => setWi({ ...wi, dir: Number(e.target.value) })} /></Field>
            <button className={`${btn} bg-indigo-600 hover:bg-indigo-500`} disabled={wiLoading} onClick={runWhatIf}>{wiLoading ? "Running…" : "Run what-if"}</button>
          </div>
          {wiRes && (
            <table className="mt-3 w-full max-w-xl text-left text-xs">
              <thead className="text-slate-400"><tr><th></th><th>baseline B</th><th>what-if</th><th>Δ</th></tr></thead>
              <tbody>
                <tr><td>burned (ha)</td><td>{wiRes.base.metrics.burnedHa.toFixed(0)}</td><td>{wiRes.mod.metrics.burnedHa.toFixed(0)}</td><td className="font-bold">{delta(wiRes.base.metrics.burnedHa, wiRes.mod.metrics.burnedHa)}</td></tr>
                <tr><td>containment (steps)</td><td>{wiRes.base.metrics.containmentStep}</td><td>{wiRes.mod.metrics.containmentStep}</td><td className="font-bold">{delta(wiRes.base.metrics.containmentStep, wiRes.mod.metrics.containmentStep)}</td></tr>
                <tr><td>travel (km)</td><td>{wiRes.base.metrics.travelKm.toFixed(1)}</td><td>{wiRes.mod.metrics.travelKm.toFixed(1)}</td><td className="font-bold">{delta(wiRes.base.metrics.travelKm, wiRes.mod.metrics.travelKm)}</td></tr>
                <tr><td>value lost</td><td>{wiRes.base.metrics.valueLost.toFixed(0)}</td><td>{wiRes.mod.metrics.valueLost.toFixed(0)}</td><td className="font-bold">{delta(wiRes.base.metrics.valueLost, wiRes.mod.metrics.valueLost)}</td></tr>
              </tbody>
            </table>
          )}
          <p className="mt-2 text-[11px] text-slate-500">Single-seed counterfactual: fire is chaotic, so a single what-if delta is illustrative, not statistically meaningful. Use the Results tab for paired statistics.</p>
        </div>
      </section>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="mb-0.5 block text-xs text-slate-400">{label}</span>{children}</label>;
}
function Stat({ k, v, hot }: { k: string; v: string; hot?: boolean }) {
  return <div className="rounded bg-slate-800 p-1.5"><div className="text-[10px] uppercase text-slate-400">{k}</div><div className={`text-sm font-bold ${hot ? "text-orange-300" : ""}`}>{v}</div></div>;
}
