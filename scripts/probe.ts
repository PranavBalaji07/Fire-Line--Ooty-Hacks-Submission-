import { SCENARIOS } from "../src/lib/fireline/scenarios";
import { runEpisode } from "../src/lib/fireline/runner";
const n = Number(process.argv[2] ?? 8);
const strategies = (process.argv[3] ?? "none,greedy,mpc,mpc_noens").split(",");
const only = process.argv[4]?.split(",");
const mpc = process.env.MPC ? JSON.parse(process.env.MPC) : {};
const phys = process.env.PHYS ? JSON.parse(process.env.PHYS) : {};
for (const scn0 of SCENARIOS) {
  if (only && !only.includes(scn0.id)) continue;
  const scn = { ...scn0, physics: { ...scn0.physics, ...phys } };
  const line: string[] = [];
  for (const s of strategies) {
    let b = 0, c = 0, tr = 0;
    const t0 = Date.now();
    for (let seed = 1; seed <= n; seed++) { const r = runEpisode({ scenario: scn, strategy: s, seed, mpc }); b += r.metrics.burnedHa; c += r.metrics.containmentStep; tr += r.metrics.travelKm; }
    line.push(`${s}:${(b / n).toFixed(0)}ha/${(c / n).toFixed(0)}st/${(tr / n).toFixed(0)}km/${((Date.now() - t0) / n).toFixed(0)}ms`);
  }
  console.log(scn.id.padEnd(15), line.join("  "));
}
