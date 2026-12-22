/* FIRELINE self-tests. Run: npx tsx scripts/selftest.ts  (exit code 1 on any failure) */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { bearingDeg, bearingVec, DEFAULT_PHYSICS, GRID, N, STATE } from "../src/lib/fireline/config";
import { Simulator } from "../src/lib/fireline/sim";
import { buildWorld, type World } from "../src/lib/fireline/world";
import { hasExportedWorld, loadWeatherSeries, loadWorld, resolveWorld } from "../src/lib/fireline/worldLoader";
import { weatherAt, type Weather } from "../src/lib/fireline/weather";
import { hungarian } from "../src/lib/fireline/hungarian";
import { makeFleet, makeFleetFromOverrides, setTarget, stepUnits } from "../src/lib/fireline/units";
import { findPath } from "../src/lib/fireline/pathfinding";
import { OptimisedMPC, makeStrategy } from "../src/lib/fireline/strategies";
import { CounterfactualDispatch, measureCrnVarianceReduction } from "../src/lib/fireline/counterfactual";
import { planFirebreak } from "../src/lib/fireline/firebreak";
import { initialIgnitions, runEpisode } from "../src/lib/fireline/runner";
import { SCENARIOS } from "../src/lib/fireline/scenarios";
import { wilcoxon, bootstrapCI, holmBonferroni } from "../src/lib/fireline/stats";
import { hashU } from "../src/lib/fireline/rng";
import { validateEvaluateBody, validateSimulateBody } from "../src/lib/api/validate";
import { backingPxToCell, clientToCell } from "../src/components/fx/mapPointer";
import { HoverIntentController, HOVER_TIMINGS } from "../src/components/fx/hoverIntent";
import { computePopoverPlacement } from "../src/components/fx/popoverPlace";
import { ByteLruCache, ConcurrencyGate, TokenBucketLimiter } from "../src/lib/api/guard";

let passed = 0, failed = 0;
function test(name: string, fn: () => void) {
  try { fn(); passed++; console.log("  ok  ", name); } catch (e) { failed++; console.log("  FAIL", name, "\n      ", (e as Error).message); }
}

/** Flat synthetic world; tilt = tan(slope) increasing toward NORTH (smaller y). */
function flatWorld(tilt = 0): World {
  const w = buildWorld(7);
  const elevation = new Float32Array(N), tan = new Float32Array(N * 8);
  const DY = [-1, -1, 0, 1, 1, 1, 0, -1], DX = [0, 1, 1, 1, 0, -1, -1, -1];
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) elevation[y * GRID + x] = 1000 + tilt * 100 * (GRID - y);
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) for (let k = 0; k < 8; k++) {
    const ny = y + DY[k], nx = x + DX[k];
    if (ny < 0 || nx < 0 || ny >= GRID || nx >= GRID) continue;
    tan[(y * GRID + x) * 8 + k] = (elevation[ny * GRID + nx] - elevation[y * GRID + x]) / (Math.hypot(DY[k], DX[k]) * 100);
  }
  return { ...w, elevation, tan, fuel: new Uint8Array(N).fill(1), load: new Float32Array(N).fill(0.3), flam: new Float32Array(N).fill(1), value: new Float32Array(N).fill(0.1), risk: new Float32Array(N).fill(1) };
}
const wx = (speed: number, dir: number): Weather => ({ speed, dir, temp: 30, rh: 30, moisture: 0.106 });
const C = 32 * GRID + 32;

console.log("angle convention");
test("bearing/vector: 0=N(-y), 90=E(+x), 180=S, 270=W", () => {
  const [ny] = bearingVec(0), [, ex] = bearingVec(90), [sy] = bearingVec(180), [, wx_] = bearingVec(270);
  assert.ok(ny < -0.99 && ex > 0.99 && sy > 0.99 && wx_ < -0.99);
  assert.equal(Math.round(bearingDeg(-1, 0)), 0); assert.equal(Math.round(bearingDeg(0, 1)), 90);
  assert.equal(Math.round(bearingDeg(1, 0)), 180); assert.equal(Math.round(bearingDeg(0, -1)), 270);
});
test("weather shift ramps by shortest arc", () => {
  const spec = { speed: 5, dir: 350, temp: 30, rh: 30, shifts: [{ t: 10, speed: 5, dir: 10, ramp: 2 }] };
  const mid = weatherAt(spec, 11).dir;
  assert.ok(mid > 350 || mid < 10, `mid=${mid}`);
  assert.equal(Math.round(weatherAt(spec, 20).dir), 10);
});

console.log("simulator");
test("determinism: same seed identical burned series; different seed differs", () => {
  const w = buildWorld(7);
  const run = (seed: number) => { const s = new Simulator(w, DEFAULT_PHYSICS, seed, wx(6, 90)); s.ignite(C); const out: number[] = []; for (let i = 0; i < 40; i++) { s.step(); out.push(s.burned); } return out.join(","); };
  assert.equal(run(5), run(5)); assert.notEqual(run(5), run(6));
});
test("common random numbers: hashU is a pure function of (seed,t,cell) and uniform", () => {
  assert.equal(hashU(1, 2, 3), hashU(1, 2, 3));
  let s = 0; for (let i = 0; i < 20000; i++) s += hashU(9, 4, i);
  assert.ok(Math.abs(s / 20000 - 0.5) < 0.01);
});
function extents(world: World, wind: Weather, seeds: number, steps: number) {
  const ext = { N: 0, S: 0, E: 0, W: 0 };
  for (let sd = 1; sd <= seeds; sd++) {
    const s = new Simulator(world, DEFAULT_PHYSICS, sd, wind); s.ignite(C);
    for (let i = 0; i < steps; i++) s.step();
    for (let i = 0; i < N; i++) if (s.ignitedAt[i] >= 0) {
      const y = (i / GRID) | 0, x = i % GRID;
      if (y < 32) ext.N += 32 - y; if (y > 32) ext.S += y - 32; if (x > 32) ext.E += x - 32; if (x < 32) ext.W += 32 - x;
    }
  }
  return ext;
}
test("fire spreads faster downwind (east wind: E >> W)", () => {
  const e = extents(flatWorld(0), wx(8, 90), 30, 25);
  assert.ok(e.E > 1.5 * e.W, JSON.stringify(e));
});
test("fire spreads faster uphill (slope rising to north: N >> S)", () => {
  const e = extents(flatWorld(0.25), wx(0, 0), 30, 25);
  assert.ok(e.N > 1.3 * e.S, JSON.stringify(e));
});
test("suppressed and firebreak cells never burn; burn timer advances", () => {
  const w = flatWorld(0);
  const s = new Simulator(w, DEFAULT_PHYSICS, 3, wx(8, 90)); s.ignite(C);
  const wall: number[] = []; for (let y = 0; y < GRID; y++) wall.push(y * GRID + 36);
  s.applyActions([{ kind: "break", cells: wall }]);
  s.ignite(C + 2); // timer check
  const d0 = s.timer[C];
  s.step(); assert.equal(s.timer[C], d0 - 1);
  for (let i = 0; i < 60; i++) s.step();
  for (const c of wall) { assert.equal(s.state[c], STATE.FIREBREAK); assert.equal(s.ignitedAt[c], -1); }
  for (let y = 0; y < GRID; y++) for (let x = 37; x < GRID; x++) assert.equal(s.ignitedAt[y * GRID + x], -1);
  const s2 = new Simulator(w, DEFAULT_PHYSICS, 3, wx(8, 90)); s2.ignite(C);
  s2.applyActions([{ kind: "suppress", cells: [C] }]);
  assert.equal(s2.state[C], STATE.SUPPRESSED); for (let i = 0; i < 10; i++) s2.step(); assert.equal(s2.burned, 1);
});
test("200 steps on 64x64 well under a second", () => {
  const s = new Simulator(buildWorld(7), DEFAULT_PHYSICS, 1, wx(8, 90)); s.ignite(C);
  const t0 = performance.now(); for (let i = 0; i < 200; i++) s.step();
  assert.ok(performance.now() - t0 < 500);
});

console.log("agents");
test("cooldown respected, capacity limit holds, only burning cells in reach are treated", () => {
  const w = flatWorld(0);
  const s = new Simulator(w, DEFAULT_PHYSICS, 1, wx(0, 0));
  for (let x = 28; x < 36; x++) s.ignite(32 * GRID + x);
  const [u] = makeFleet({ engine: 1 }, [[32, 32]]);
  const acts: number[] = [];
  for (let t = 0; t < 7; t++) { const a = stepUnits([u], s, w, null); if (a.length) { acts.push(t); assert.ok(a[0].cells.length <= u.capacity); s.applyActions(a); } }
  assert.deepEqual(acts.slice(0, 2).map((t, i) => t - (acts[0] ?? 0) - i * (u.cooldownSteps + 1)), [0, 0]);
});
test("units never teleport (move <= 2*speed per step) and reach a target", () => {
  const w = flatWorld(0); const s = new Simulator(w, DEFAULT_PHYSICS, 1, wx(0, 0));
  const [u] = makeFleet({ crew: 1 }, [[50, 8]]);
  setTarget(u, { y: 20, x: 40, kind: "suppress" }, "t");
  let travelled = 0;
  for (let t = 0; t < 40; t++) { stepUnits([u], s, w, null); assert.ok(u.lastMove <= 2 * u.speed + 1e-9, `moved ${u.lastMove}`); travelled += u.lastMove; }
  assert.ok(Math.max(Math.abs(u.y - 20), Math.abs(u.x - 40)) <= u.reach);
  assert.ok(Math.abs(travelled - u.distance) < 1e-6);
});
test("A* routes around a burning wall", () => {
  const w = flatWorld(0); const s = new Simulator(w, DEFAULT_PHYSICS, 1, wx(0, 0));
  for (let y = 10; y < 54; y++) s.ignite(y * GRID + 32);
  const p = findPath(w, s, 32 * GRID + 20, 32, 44, 1)!;
  assert.ok(p && p.length > 0 && p.every((c) => s.state[c] !== STATE.BURNING));
});

console.log("optimiser");
test("Hungarian: optimal vs brute force, no column used twice (square + rectangular)", () => {
  const rnd = (() => { let a = 1; return () => (a = (a * 16807) % 2147483647) / 2147483647; })();
  for (let trial = 0; trial < 50; trial++) {
    const n = 2 + (trial % 4), m = 2 + ((trial * 3) % 5);
    const c = Array.from({ length: n }, () => Array.from({ length: m }, () => rnd() * 10 - 3));
    const a = hungarian(c);
    const used = a.filter((j) => j >= 0); assert.equal(new Set(used).size, used.length);
    assert.equal(used.length, Math.min(n, m));
    const tot = a.reduce((s, j, i) => s + (j >= 0 ? c[i][j] : 0), 0);
    let best = Infinity;
    const rec = (i: number, mask: number, acc: number, cnt: number) => {
      if (i === n) { if (cnt === Math.min(n, m)) best = Math.min(best, acc); return; }
      rec(i + 1, mask, acc, cnt);
      for (let j = 0; j < m; j++) if (!(mask & (1 << j))) rec(i + 1, mask | (1 << j), acc + c[i][j], cnt + 1);
    };
    rec(0, 0, 0, 0);
    assert.ok(Math.abs(tot - best) < 1e-9, `trial ${trial}: ${tot} vs ${best}`);
  }
});
function mpcSetup(cfg: object) {
  const w = buildWorld(7); const s = new Simulator(w, DEFAULT_PHYSICS, 2, wx(6, 90));
  s.ignite(32 * GRID + 14); s.ignite(34 * GRID + 16); s.ignite(20 * GRID + 14); s.ignite(44 * GRID + 14);
  for (let i = 0; i < 6; i++) s.step();
  const units = makeFleet({ engine: 4, crew: 2 }, w.bases);
  const strat = new OptimisedMPC("t", "t", { K: 16, H: 8, ...cfg });
  strat.reset(2);
  const d = strat.decide({ t: 6, sim: s, world: w, units, weather: wx(6, 90), seed: 2 });
  return { d, strat, units, s };
}
test("MPC dispatch: feasible, no double-assignment, every decision has a reason", () => {
  const { d, units } = mpcSetup({});
  assert.ok(d.length > 0);
  const tg = d.filter((x) => x.kind === "suppress").map((x) => `${x.y},${x.x}`);
  assert.equal(new Set(tg).size, tg.length);
  assert.equal(new Set(d.map((x) => x.unitId)).size, d.length);
  assert.ok(d.every((x) => x.reason.length > 10 && x.unitId < units.length));
});
test("MPC reserve policy: high uncertainty holds back floor(frac * units)", () => {
  const { strat } = mpcSetup({ uncertaintyThresh: -1, reserveFrac: 0.5 });
  assert.equal(strat.lastPlanInfo.reserved, 3);
  const none = mpcSetup({ uncertaintyThresh: 1e9, reserveFrac: 0.5 });
  assert.equal(none.strat.lastPlanInfo.reserved, 0);
});
test("firebreak min-cut separates front from settlement within a corridor", () => {
  const w = flatWorld(0);
  for (let y = 30; y <= 34; y++) for (let x = 48; x <= 52; x++) w.value[y * GRID + x] = 10;
  const s = new Simulator(w, DEFAULT_PHYSICS, 1, wx(0, 0));
  for (let y = 30; y <= 34; y++) s.ignite(y * GRID + 10);
  const fc = { K: 1, H: 1, burnProb: new Float32Array(N), arrival: new Float32Array(N).fill(5), uncertainty: 0, meanNew: 0 };
  for (let y = 30; y <= 34; y++) for (let x = 11; x <= 52; x++) fc.burnProb[y * GRID + x] = 0.9;
  const plan = planFirebreak(s, w, fc);
  assert.ok(plan.cells.length >= 1 && plan.cells.length <= 5, `cut=${plan.cells.length}`);
  const cut = new Set(plan.cells), seen = new Set<number>(), q: number[] = [];
  for (let y = 30; y <= 34; y++) { q.push(y * GRID + 11); seen.add(y * GRID + 11); }
  while (q.length) {
    const c = q.pop()!; if (cut.has(c)) continue;
    const y = (c / GRID) | 0, x = c % GRID; assert.ok(x < 49 || y < 30 || y > 34 || false, "front reached settlement");
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = y + dy, xx = x + dx; if (yy < 30 || yy > 34 || xx < 11 || xx > 52) continue;
      const j = yy * GRID + xx; if (!seen.has(j) && !cut.has(j)) { seen.add(j); q.push(j); }
    }
  }
});

console.log("evaluation + statistics");
test("same seed => identical initial conditions and fire before dispatch across strategies", () => {
  const scn = SCENARIOS[0];
  assert.deepEqual(initialIgnitions(scn, 101), initialIgnitions(scn, 101));
  assert.ok(new Set(Array.from({ length: 20 }, (_, i) => initialIgnitions(scn, 101 + i)[0])).size > 3);
  const a = runEpisode({ scenario: scn, strategy: "none", seed: 101, record: true }).recording!;
  const b = runEpisode({ scenario: scn, strategy: "mpc", seed: 101, record: true }).recording!;
  assert.deepEqual(a.ignitions, b.ignitions);
  for (let f = 0; f <= scn.responseDelay; f++) assert.deepEqual(a.deltas[f], b.deltas[f]);
});
test("runs are reproducible (same options => identical metrics)", () => {
  const o = { scenario: SCENARIOS[1], strategy: "mpc", seed: 103 };
  assert.deepEqual(runEpisode(o).metrics, runEpisode(o).metrics);
});
test("Wilcoxon / bootstrap sanity", () => {
  assert.ok(wilcoxon(Array.from({ length: 25 }, (_, i) => 1 + i * 0.1)).p < 1e-4);
  assert.ok(wilcoxon(Array.from({ length: 24 }, (_, i) => (i % 2 ? 1 : -1) * (1 + i * 0.01))).p > 0.5);
  const [lo, hi] = bootstrapCI([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]); assert.ok(lo < 5.5 && hi > 5.5);
});
test("world layers: no NaN, ranges valid", () => {
  const q = buildWorld(7).quality; assert.ok(q.checks.every((c) => c.ok), JSON.stringify(q.checks));
});
test("exported world contract loads and validates in TypeScript", () => {
  if (!hasExportedWorld()) return;
  const w = loadWorld();
  assert.ok(w.meta && (w.meta.source === "real" || w.meta.source === "benchmark" || w.meta.source === "synthetic"));
  assert.ok(w.quality.checks.every((c) => c.ok), JSON.stringify(w.quality.checks));
  assert.ok(w.bases.length >= 1);
  const wx = loadWeatherSeries();
  assert.ok(wx.length >= 1 && wx[0].steps.length >= 1);
});
test("riskPrior gamma=0 matches golden burned-cell counts (seeds 101..105, procedural terrain 7)", () => {
  const w = buildWorld(7);
  const seeds = [101, 102, 103, 104, 105];
  assert.deepEqual(seeds.map((seed) => runEpisode({ scenario: SCENARIOS[0], strategy: "none", seed, world: w }).metrics.burnedCells), [2488, 2072, 2072, 2943, 1831]);
  assert.deepEqual(seeds.map((seed) => runEpisode({ scenario: SCENARIOS[0], strategy: "greedy", seed, world: w }).metrics.burnedCells), [25, 104, 182, 115, 164]);
  assert.deepEqual(seeds.map((seed) => runEpisode({ scenario: SCENARIOS[0], strategy: "mpc", seed, world: w }).metrics.burnedCells), [42, 78, 106, 72, 116]);
});
test("riskPrior gamma>0 recomputes memoised tables and alters spread", () => {
  const w = buildWorld(7);
  const s0 = new Simulator(w, { ...DEFAULT_PHYSICS, riskPrior: { gamma: 0 } }, 101, wx(6, 90));
  const s1 = new Simulator(w, { ...DEFAULT_PHYSICS, riskPrior: { gamma: 0.8 } }, 101, wx(6, 90));
  s0.ignite(C); s1.ignite(C);
  for (let i = 0; i < 30; i++) { s0.step(); s1.step(); }
  assert.notEqual(s0.burned, s1.burned);
});
test("Holm-Bonferroni step-down adjustment matches reference formula", () => {
  const adj = holmBonferroni([0.01, 0.04, 0.03, 0.005]);
  // sorted: 0.005 (x4=0.02), 0.01 (x3=0.03), 0.03 (x2=0.06), 0.04 (x1=0.06 max)
  assert.ok(Math.abs(adj[3] - 0.02) < 1e-12);
  assert.ok(Math.abs(adj[0] - 0.03) < 1e-12);
  assert.ok(Math.abs(adj[2] - 0.06) < 1e-12);
  assert.ok(Math.abs(adj[1] - 0.06) < 1e-12);
});
test("new strategies (front, greedy_prio, front_prio, mpc_noreplan_live) run cleanly", () => {
  const w = buildWorld(7);
  for (const id of ["front", "greedy_prio", "front_prio", "mpc_noreplan_live"]) {
    const s = makeStrategy(id);
    assert.equal(s.id, id);
    const r = runEpisode({ scenario: SCENARIOS[0], strategy: id, seed: 101, world: w });
    assert.ok(r.metrics.burnedCells > 0);
  }
});
test("counterfactual dispatch (cf): feasible, no double-assignment, deterministic, MB >= 0", () => {
  const w = buildWorld(7);
  const s = new Simulator(w, DEFAULT_PHYSICS, 101, wx(6, 90));
  s.ignite(32 * GRID + 14); s.ignite(34 * GRID + 16); s.ignite(20 * GRID + 14);
  for (let i = 0; i < 8; i++) s.step();
  const units = makeFleet({ engine: 3, crew: 2 }, w.bases);
  const cf1 = new CounterfactualDispatch({ Kc: 8, Ke: 12, H: 8 });
  const cf2 = new CounterfactualDispatch({ Kc: 8, Ke: 12, H: 8 });
  cf1.reset(101); cf2.reset(101);
  const d1 = cf1.decide({ t: 8, sim: s, world: w, units, weather: wx(6, 90), seed: 101 });
  const d2 = cf2.decide({ t: 8, sim: s, world: w, units, weather: wx(6, 90), seed: 101 });
  assert.deepEqual(d1, d2);
  const sup = d1.filter((d) => d.kind === "suppress");
  assert.equal(new Set(sup.map((d) => d.unitId)).size, sup.length);
  assert.equal(new Set(sup.map((d) => `${d.y},${d.x}`)).size, sup.length);
  assert.ok(cf1.lastExplanations.every((ex) => ex.mb >= 0));
  assert.ok(d1.every((d) => d.reason.includes("MB=")));
});
test("CRN variance reduction: shared dice reduce var(D0 - Da) vs independent dice", () => {
  const w = buildWorld(7);
  const s = new Simulator(w, DEFAULT_PHYSICS, 101, wx(8, 90));
  const ign = 32 * GRID + 16;
  s.ignite(ign);
  for (let i = 0; i < 6; i++) s.step();
  // Pick an active burning front cell
  let target = -1;
  for (let i = 0; i < N; i++) if (s.state[i] === STATE.BURNING) { target = i; break; }
  assert.ok(target >= 0);
  const res = measureCrnVarianceReduction(s, wx(8, 90), target, 32, 10, 101);
  assert.ok(res.varCRN < res.varIndep, JSON.stringify(res));
});

console.log("api hardening");
test("validator accepts valid simulate & evaluate bodies and rejects bad inputs", () => {
  const ok = validateSimulateBody({ scenario: "default", strategy: "mpc", seed: 42, fleet: { engine: 4, crew: 3 }, shifts: [{ t: 10, speed: 8, dir: 180 }], ignitions: [[32, 14]] });
  assert.equal(ok.ok, true);
  assert.equal(validateSimulateBody({ scenario: "nope" }).ok, false);
  assert.equal(validateSimulateBody({ strategy: "hack" }).ok, false);
  assert.equal(validateSimulateBody({ seed: 2_000_000 }).ok, false);
  assert.equal(validateSimulateBody({ seed: 1.5 }).ok, false);
  assert.equal(validateSimulateBody({ fleet: { engine: 99 } }).ok, false);
  assert.equal(validateSimulateBody({ fleet: { dragon: 1 } }).ok, false);
  assert.equal(validateSimulateBody({ ignitions: [[64, 1]] }).ok, false);
  assert.equal(validateSimulateBody({ shifts: Array.from({ length: 6 }, () => ({ t: 1, speed: 1, dir: 0 })) }).ok, false);
  assert.equal(validateEvaluateBody({ scenario: "default", nSeeds: 20 }).ok, true);
  assert.equal(validateEvaluateBody({ scenario: "default", nSeeds: 21 }).ok, false);
  assert.equal(validateEvaluateBody({ scenario: "default", nSeeds: 4 }).ok, false);
});
test("TokenBucketLimiter enforces requests/min and refills over time", () => {
  const lim = new TokenBucketLimiter(3);
  assert.equal(lim.consume("ip1", 0).allowed, true);
  assert.equal(lim.consume("ip1", 0).allowed, true);
  assert.equal(lim.consume("ip1", 0).allowed, true);
  const blocked = lim.consume("ip1", 0);
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) assert.ok(blocked.retryAfterSec >= 1);
  // Different IP is independent
  assert.equal(lim.consume("ip2", 0).allowed, true);
  // After 25s, 1 token refilled (3/60s = 1/20s)
  assert.equal(lim.consume("ip1", 25_000).allowed, true);
});
test("ByteLruCache evicts LRU and enforces byte cap", () => {
  const cache = new ByteLruCache(2, 100);
  cache.set("k1", "aaaa");
  cache.set("k2", "bbbb");
  assert.equal(cache.get("k1"), "aaaa"); // refresh k1
  cache.set("k3", "cccc"); // should evict k2
  assert.equal(cache.get("k2"), null);
  assert.equal(cache.get("k1"), "aaaa");
  assert.equal(cache.get("k3"), "cccc");
  cache.set("huge", "x".repeat(200)); // exceeds byte cap -> ignored
  assert.equal(cache.get("huge"), null);
});
test("precomputed replay metrics equal a fresh episode run", () => {
  const idxPath = path.resolve("public", "replays", "index.json");
  if (!fs.existsSync(idxPath)) return;
  const idx = JSON.parse(fs.readFileSync(idxPath, "utf-8")) as {
    worldHash?: string;
    replays: Array<{ scenario: string; strategy: string; seed: number; file: string; fleet: Record<string, number> }>;
  };
  const worldPath = path.resolve("data", "export", "world.json");
  if (idx.worldHash && fs.existsSync(worldPath)) {
    const curHash = crypto.createHash("sha256").update(fs.readFileSync(worldPath)).digest("hex");
    if (curHash !== idx.worldHash) {
      // Stale replays from a previous world contract export; bo-8/replays regenerates them
      console.log(`       (note: skipped parity - replays built for ${idx.worldHash.slice(0, 8)}, active world is ${curHash.slice(0, 8)})`);
      return;
    }
  }
  const sample = idx.replays.find((r) => r.scenario === "default" && r.strategy === "mpc");
  assert.ok(sample, "default mpc replay must exist");
  const replay = JSON.parse(fs.readFileSync(path.resolve("public", "replays", sample.file), "utf-8")) as {
    metrics: Record<string, unknown>;
  };
  const scn = SCENARIOS.find((s) => s.id === sample.scenario)!;
  const w = resolveWorld(scn);
  const freshW = runEpisode({ scenario: scn, strategy: sample.strategy, seed: sample.seed, fleet: sample.fleet, world: w });
  assert.deepEqual(replay.metrics, freshW.metrics);
});

console.log("hover reactions");
test("pointer-to-cell mapping holds across DPR 1, 1.5, 2 plus zoom and pan", () => {
  const rect = { left: 100, top: 50, width: 512, height: 512 };
  // Base mapping: cell (10, 20) center
  const base = clientToCell(100 + (20.5 / 64) * 512, 50 + (10.5 / 64) * 512, rect, 1, 0, 0, 64);
  assert.equal(base.cx, 20);
  assert.equal(base.cy, 10);
  assert.equal(base.cell, 10 * 64 + 20);
  // Zoomed 2x + panned (-128, -64)
  const z = 2;
  const px = -128;
  const py = -64;
  const clientX = rect.left + px + (20.5 / 64) * rect.width * z;
  const clientY = rect.top + py + (10.5 / 64) * rect.height * z;
  const zoomed = clientToCell(clientX, clientY, rect, z, px, py, 64);
  assert.equal(zoomed.cx, 20);
  assert.equal(zoomed.cy, 10);
  // Backing-store pixels across DPR 1, 1.5, 2
  for (const dpr of [1, 1.5, 2]) {
    const bx = (clientX - rect.left) * dpr;
    const by = (clientY - rect.top) * dpr;
    const mapped = backingPxToCell(bx, by, dpr, rect, z, px, py, 64);
    assert.equal(mapped.cx, 20, `dpr=${dpr} cx`);
    assert.equal(mapped.cy, 10, `dpr=${dpr} cy`);
  }
});
test("HoverIntentController respects 40ms highlight, 280ms popup, fast-move suppression, adjacent swap, and 120ms leave grace", () => {
  let now = 0;
  let nextId = 1;
  const queue = new Map<number, { at: number; fn: () => void }>();
  const advance = (ms: number) => {
    const target = now + ms;
    while (true) {
      let soonestId = -1;
      let soonestAt = Infinity;
      for (const [id, item] of queue) {
        if (item.at <= target && item.at < soonestAt) {
          soonestAt = item.at;
          soonestId = id;
        }
      }
      if (soonestId < 0) break;
      const item = queue.get(soonestId)!;
      queue.delete(soonestId);
      now = item.at;
      item.fn();
    }
    now = target;
  };
  const ctrl = new HoverIntentController<string>({
    setTimeout: (fn, ms) => {
      const id = nextId++;
      queue.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (id) => {
      queue.delete(id);
    },
    now: () => now,
  });

  ctrl.pointerMove(10, 10, 0);
  ctrl.enter("a");
  advance(HOVER_TIMINGS.highlightMs - 5);
  assert.equal(ctrl.getState().highlightKey, null);
  advance(10);
  assert.equal(ctrl.getState().highlightKey, "a");
  assert.equal(ctrl.getState().popupKey, null);
  advance(HOVER_TIMINGS.popupMs);
  assert.equal(ctrl.getState().popupKey, "a");

  // Adjacent swap keeps popup open immediately
  ctrl.enter("b", { adjacent: true });
  assert.equal(ctrl.getState().popupKey, "b");

  // Leave grace period cancelled when entering popup
  ctrl.leave();
  advance(60);
  assert.equal(ctrl.getState().popupKey, "b");
  ctrl.enterPopup();
  advance(200);
  assert.equal(ctrl.getState().popupKey, "b");
  ctrl.leavePopup();
  advance(HOVER_TIMINGS.leaveGraceMs + 5);
  assert.equal(ctrl.getState().popupKey, null);

  // Fast pointer (> 1.5 px/ms) suppresses popup opening until slowing/settling (90 ms settle + 280 ms popup)
  ctrl.pointerMove(0, 0, now);
  ctrl.pointerMove(400, 0, now + 100); // 4 px/ms
  ctrl.enter("c");
  advance(HOVER_TIMINGS.popupMs); // 280 ms: still suppressed because fast-move needed 90 ms settle first
  assert.equal(ctrl.getState().highlightKey, "c");
  assert.equal(ctrl.getState().popupKey, null);
  advance(120); // 400 ms total > 90 ms settle + 280 ms popup: opens once pointer has settled
  assert.equal(ctrl.getState().popupKey, "c");

  // Pin survives forceCloseHover
  ctrl.pin("c");
  ctrl.forceCloseHover();
  assert.equal(ctrl.getState().pinnedKey, "c");
  ctrl.unpin();
  assert.equal(ctrl.getState().pinnedKey, null);

  // Stale popupTimer regression: slow enter("d") followed by fast jump enter("e") must open "e" after settle
  ctrl.pointerMove(10, 10, now);
  ctrl.enter("d");
  advance(50);
  ctrl.pointerMove(420, 10, now + 50); // fast jump (> 1.5 px/ms)
  ctrl.enter("e");
  advance(HOVER_TIMINGS.popupMs + 150);
  assert.equal(ctrl.getState().popupKey, "e");
  ctrl.dispose();
});
test("computePopoverPlacement flips and shifts cleanly near all four viewport edges", () => {
  const vp = { width: 1200, height: 800 };
  const pop = { width: 280, height: 200 };
  // Near right edge -> flips left
  const rEdge = computePopoverPlacement({ left: 1120, top: 300, width: 32, height: 32 }, pop, vp, { preferred: "right" });
  assert.equal(rEdge.side, "left");
  assert.equal(rEdge.flipped, true);
  assert.ok(rEdge.x >= 12 && rEdge.x + pop.width <= vp.width - 12);
  // Near left edge -> flips right
  const lEdge = computePopoverPlacement({ left: 10, top: 300, width: 32, height: 32 }, pop, vp, { preferred: "left" });
  assert.equal(lEdge.side, "right");
  assert.equal(lEdge.flipped, true);
  assert.ok(lEdge.x >= 12);
  // Near bottom edge -> stays inside viewport vertically
  const bEdge = computePopoverPlacement({ left: 500, top: 760, width: 32, height: 32 }, pop, vp, { preferred: "bottom" });
  assert.equal(bEdge.side, "top");
  assert.ok(bEdge.y >= 12 && bEdge.y + pop.height <= vp.height - 12);
  // Near top edge -> flips bottom
  const tEdge = computePopoverPlacement({ left: 500, top: 10, width: 32, height: 32 }, pop, vp, { preferred: "top" });
  assert.equal(tEdge.side, "bottom");
  assert.ok(tEdge.y >= 12 && tEdge.y + pop.height <= vp.height - 12);
});
test("spread probabilities match bounds for cell-spread endpoint consistency", () => {
  const scn = SCENARIOS[0];
  const w = resolveWorld(scn);
  const wx = { speed: scn.weather.speed, dir: scn.weather.dir, temp: scn.weather.temp, rh: scn.weather.rh, moisture: 0.1 };
  const sim = new Simulator(w, scn.physics, 1, wx);
  const wf = sim.windFactors(wx);
  const mf = sim.moistureFactor(wx);
  const cell = 32 * GRID + 14;
  for (let k = 0; k < 8; k++) {
    const p = sim.spreadProb(cell, k, wf, mf);
    assert.ok(Number.isFinite(p) && p >= 0 && p <= 1, `dir ${k} p=${p}`);
  }
});

console.log("blackout spread model");
test("logistic spread model: wind toward target and uphill slope raise ignition probability", () => {
  const smPath = path.resolve("data", "export", "spread_model.json");
  if (!fs.existsSync(smPath)) return;
  const sm = JSON.parse(fs.readFileSync(smPath, "utf-8")) as {
    intercept_raw: number;
    coef_raw: [number, number, number, number, number];
  };
  // Build small sloped world rising toward the north (lower y = higher elevation)
  const w = flatWorld(0);
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const i = y * GRID + x;
      w.elevation[i] = (GRID - y) * 30;
      w.load[i] = 0.5;
    }
  }
  // Recompute tan table for uphill north
  for (let y = 1; y < GRID - 1; y++) {
    for (let x = 1; x < GRID - 1; x++) {
      const i = y * GRID + x;
      w.tan[i * 8 + 0] = 0.3;  // N uphill
      w.tan[i * 8 + 4] = -0.3; // S downhill
    }
  }
  const sim = new Simulator(
    w,
    {
      ...DEFAULT_PHYSICS,
      spreadModel: "logistic",
      logisticModel: { interceptRaw: sm.intercept_raw, coefRaw: sm.coef_raw },
    },
    1,
    wx(8, 0), // 8 m/s blowing TOWARD North (dir=0)
  );
  const wf = sim.windFactors(wx(8, 0));
  const mf = sim.moistureFactor(wx(8, 0));
  const c = 32 * GRID + 32;
  const pNorthUphillDownwind = sim.spreadProb(c, 0, wf, mf);
  const pSouthDownhillUpwind = sim.spreadProb(c, 4, wf, mf);
  assert.ok(pNorthUphillDownwind > pSouthDownhillUpwind, `expected N(${pNorthUphillDownwind}) > S(${pSouthDownhillUpwind})`);
  const wfZero = sim.windFactors(wx(0, 0));
  assert.ok(sim.spreadProb(c, 0, wf, mf) > sim.spreadProb(c, 0, wfZero, mf), "wind toward target must raise prob");
});
test("makeFleetFromOverrides preserves heterogeneous unit specs and rounds fractional cooldown up", () => {
  const fleet = makeFleetFromOverrides([
    { label: "U3", y: 0, x: 0, speed: 7, capacity: 12, cooldownSteps: 4.5 },
    { label: "U4", y: 0, x: 63, speed: 10, capacity: 6, cooldownSteps: 2.5 },
  ]);
  assert.equal(fleet.length, 2);
  assert.equal(fleet[0].label, "U3");
  assert.equal(fleet[0].speed, 7);
  assert.equal(fleet[0].capacity, 12);
  assert.equal(fleet[0].cooldownSteps, 5);
  assert.equal(fleet[1].cooldownSteps, 3);
  assert.equal(fleet[1].x, 63);
});

(async () => {
  try {
    const gate = new ConcurrencyGate(1, 1, 50);
    const a = await gate.acquire();
    assert.equal(a.ok, true);
    const bPromise = gate.acquire();
    const c = await gate.acquire();
    assert.equal(c.ok, false); // queue full
    if (a.ok) a.release();
    const b = await bPromise;
    assert.equal(b.ok, true);
    if (b.ok) b.release();
    passed++;
    console.log("  ok   ConcurrencyGate limits active slots and queues up to maxQueue");
  } catch (e) {
    failed++;
    console.log("  FAIL ConcurrencyGate limits active slots and queues up to maxQueue\n      ", (e as Error).message);
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
