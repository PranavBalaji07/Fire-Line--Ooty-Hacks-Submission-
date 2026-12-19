"use client";
import { useEffect, useState } from "react";
import type { WorldData } from "./types";

const Sec = ({ t, children }: { t: string; children: React.ReactNode }) => (
  <section className="rounded-xl border border-slate-700 bg-slate-900 p-4"><h3 className="mb-2 font-semibold text-orange-300">{t}</h3><div className="space-y-2 text-sm text-slate-300">{children}</div></section>
);

export default function MethodView() {
  const [w, setW] = useState<WorldData | null>(null);
  useEffect(() => { fetch("/api/world?scenario=default").then((r) => r.json()).then(setW); }, []);
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Sec t="⚠ Data provenance (read first)">
        <p>No core datasets were supplied with this build (<code>data/raw/</code> was empty), so there was nothing to ingest, clean or train on. The terrain, fuel, value-at-risk and weather in this app are <b>procedurally generated and seeded</b> (fractal value noise, fixed settlements and bases). All results are therefore results on a synthetic landscape. They show the decision-support machinery works and is statistically compared, not that it predicts any real fire.</p>
        <p>Consequently: <b>no ML ignition model, no SHAP, no real-fire calibration</b> exist here. The “risk index” layer is a transparent heuristic (flammability × fuel load × slope), and the cell explanation panel is an exact multiplicative factor breakdown of the physics rule, not SHAP. Physics constants are hand-set defaults, not fitted.</p>
      </Sec>
      <Sec t="Layer sanity checks (synthetic world, run on every build)">
        {w ? (
          <>
            <table className="w-full text-xs"><thead className="text-slate-400"><tr><th className="text-left">layer</th><th className="text-left">unit</th><th className="text-left">min</th><th className="text-left">max</th><th className="text-left">NaN</th></tr></thead>
              <tbody>{w.quality.layers.map((l) => <tr key={l.name} className="border-t border-slate-800"><td>{l.name}</td><td>{l.unit}</td><td>{l.min.toFixed(2)}</td><td>{l.max.toFixed(2)}</td><td>{l.nan}</td></tr>)}</tbody></table>
            <ul className="text-xs">{w.quality.checks.map((c) => <li key={c.name}>{c.ok ? "✔" : "✘"} {c.name}</li>)}</ul>
            <p className="text-xs">Fuel classes: {w.fuelNames.map((n, i) => `${n} ${w.quality.fuelCounts[i]}`).join(", ")} cells. Non-burnable fraction {(100 * w.quality.nonBurnableFrac).toFixed(1)} %.</p>
          </>
        ) : "loading…"}
      </Sec>
      <Sec t="Simulation model">
        <p>64×64 grid, 100 m cells (1 ha), 10-min step, Moore neighbourhood. Per step, unburned cell c ignites from each burning neighbour n with p = clip(p_base · f_fuel · f_moist · f_wind · f_slope), combined as 1 − Π(1 − p). f_wind = exp(k_w · v · cosθ) (θ = angle between spread direction and the direction the wind blows toward); f_slope = exp(k_s · tan(slope along direction)), tan clamped; f_moist = max(0, 1 − m/m_ext) with m from humidity and temperature. Burn duration = 2 + 5·fuel load steps. Optional rare downwind ember spotting (dry_extreme only).</p>
        <p>Randomness is counter-based: u = hash(seed, step, cell), so every strategy rolls identical dice for the same cell and step (common random numbers), which makes paired comparisons much tighter. Fixed seed ⇒ bit-identical run.</p>
      </Sec>
      <Sec t="Units and constraints">
        <p>Two unit types (engine: 5 cells/step, 4 cells/action, reach 2, cooldown 1; crew: 2.5 cells/step, 6 cells/action, reach 1, cooldown 2). Movement uses A* with an uphill penalty, burning cells blocked, a per-step movement budget (no teleporting), capacity per action and cooldown after every action, all enforced in one function. Units change the fire only through <code>applyActions()</code>: suppression turns a burning cell into state 3 (cannot reburn); firebreak construction turns an unburned cell into state 4 at half-ish capacity. Dispatch starts after a 2 h detection + mobilisation delay.</p>
      </Sec>
      <Sec t="Optimised MPC">
        <p>Every R=3 steps: (1) a K=48 member stochastic ensemble over H=12 steps from the current fire state with the latest observed wind held constant (persistence forecast) gives burn-probability and expected arrival-time maps; (2) each burning front cell gets a threat score = Σ over unburned neighbours of spread-probability × burn_prob × value weight × fuel load ÷ (1 + arrival/6); (3) the Hungarian algorithm assigns units to the top spatially separated front cells minimising travel time − λ·threat, with a switching bonus against thrashing; (4) when ensemble coefficient of variation exceeds a threshold, a fraction of units is held in reserve. Between replans, units whose target went out locally retarget. Every decision stores a plain-language reason. Optional firebreak planner: min vertex cut (Dinic max-flow) between the front and threatened settlement cells.</p>
      </Sec>
      <Sec t="Statistics">
        <p>Same seeds, same ignitions and same weather for every strategy; 95 % percentile bootstrap CIs; paired Wilcoxon signed-rank tests; ablations without ensemble, without replanning, with firebreaks. Seeds 1–10 were used to set defaults; evaluation uses seeds 101+.</p>
      </Sec>
      <Sec t="Limitations">
        <ul className="list-disc pl-5">
          <li>Synthetic terrain/weather; no real calibration or validation (no data provided).</li>
          <li>Weather is domain-wide (no spatial wind field) and piecewise-constant with ramped shifts.</li>
          <li>CA is a simplification: no crown fire, no fire-induced wind, spotting is crude.</li>
          <li>Unit speeds are effective off-road budgets, not road routing; units cannot be burned over.</li>
          <li>Forecast ignores future unit actions; the firebreak planner rarely triggers in these scenarios and showed no measurable gain.</li>
          <li>p-values are not multiplicity-corrected; the scenarios are partly tuned (defaults chosen on seeds 1–10) so absolute gaps depend on the chosen unit parameters.</li>
        </ul>
      </Sec>
    </div>
  );
}
