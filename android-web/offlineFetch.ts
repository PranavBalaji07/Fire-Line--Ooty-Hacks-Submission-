import { DEFAULT_PHYSICS, DIR_BEARING, DIRS, FUEL_NAMES, GRID, STATE_NAMES, UNIT_TYPES } from "../src/lib/fireline/config";
import { runEpisode } from "../src/lib/fireline/runner";
import { SCENARIOS, getScenario, type Scenario } from "../src/lib/fireline/scenarios";
import { Simulator } from "../src/lib/fireline/sim";
import { STRATEGY_LABELS } from "../src/lib/fireline/strategies";
import { fuelMoisture, type ShiftEvent, type Weather } from "../src/lib/fireline/weather";
import { buildWorld, buildWorldFromContract, type World, type WorldContractDoc } from "../src/lib/fireline/world";

interface WeatherSeriesEntry {
  id: string;
  description: string;
  source: "real" | "benchmark" | "synthetic";
  steps: Array<{ t: number; speed: number; dir: number; temp: number; rh: number; interpolated?: boolean }>;
}

const VALID_SCENARIOS = new Set(SCENARIOS.map((s) => s.id));
const VALID_STRATEGIES = new Set(Object.keys(STRATEGY_LABELS));
const round = (a: ArrayLike<number>, d = 2) => Array.from(a, (v) => Math.round(v * 10 ** d) / 10 ** d);

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function staticUrl(rel: string): string {
  return new URL(rel.replace(/^\/+/, ""), document.baseURI).toString();
}

function numParam(sp: URLSearchParams, name: string, fallback: number, min: number, max: number): number | null {
  const raw = sp.get(name);
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, n));
}

export function installOfflineFetch(): void {
  const w = window as Window & { __firelineOfflineFetchInstalled?: boolean };
  if (w.__firelineOfflineFetchInstalled) return;
  w.__firelineOfflineFetchInstalled = true;

  const nativeFetch = window.fetch.bind(window);
  const startMs = Date.now();
  let exportWorldPromise: Promise<World> | null = null;
  let weatherSeriesPromise: Promise<WeatherSeriesEntry[]> | null = null;
  const simCache = new Map<string, string>();

  const loadExportWorld = (): Promise<World> => {
    if (!exportWorldPromise) {
      exportWorldPromise = nativeFetch(staticUrl("api-data/world.json"))
        .then((r) => {
          if (!r.ok) throw new Error(`world.json HTTP ${r.status}`);
          return r.json() as Promise<WorldContractDoc>;
        })
        .then((doc) => buildWorldFromContract(doc, 0))
        .catch((err) => {
          exportWorldPromise = null;
          throw err;
        });
    }
    return exportWorldPromise;
  };

  const loadWeatherSeries = (): Promise<WeatherSeriesEntry[]> => {
    if (!weatherSeriesPromise) {
      weatherSeriesPromise = nativeFetch(staticUrl("api-data/weather.json"))
        .then((r) => (r.ok ? (r.json() as Promise<WeatherSeriesEntry[]>) : []))
        .catch(() => []);
    }
    return weatherSeriesPromise;
  };

  const resolveWorldOffline = async (scn: Scenario): Promise<World> => {
    if (scn.worldSource === "procedural") return buildWorld(scn.terrainSeed);
    try {
      return await loadExportWorld();
    } catch {
      return buildWorld(scn.terrainSeed);
    }
  };

  const weatherOverrideFor = async (seriesId: string | undefined, steps: number): Promise<Weather[] | undefined> => {
    if (!seriesId) return undefined;
    const all = await loadWeatherSeries();
    const entry = all.find((e) => e.id === seriesId);
    if (!entry || !entry.steps.length) return undefined;
    const last = entry.steps[entry.steps.length - 1];
    return Array.from({ length: steps + 1 }, (_, t) => {
      const s = entry.steps[t] ?? last;
      return { speed: s.speed, dir: s.dir, temp: s.temp, rh: s.rh, moisture: fuelMoisture(s.rh, s.temp) };
    });
  };

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    let url: URL;
    try {
      url = new URL(rawUrl, window.location.origin);
    } catch {
      return nativeFetch(input, init);
    }

    // Intercept only app-relative /api/* and /replays/* paths
    const isSameOrigin = url.origin === window.location.origin || rawUrl.startsWith("/");
    if (!isSameOrigin) return nativeFetch(input, init);
    const pathname = url.pathname;
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();

    if (pathname.startsWith("/replays/")) {
      return nativeFetch(staticUrl(pathname.slice(1)), init);
    }

    if (!pathname.startsWith("/api/")) {
      return nativeFetch(input, init);
    }

    try {
      if (pathname === "/api/health") {
        const world = await loadExportWorld().catch(() => null);
        return jsonRes({
          ok: true,
          version: "offline-ember-atlas",
          db: "offline-file-mode",
          source: world?.meta?.source ?? "synthetic",
          riskSource: world?.meta?.risk_source ?? "heuristic",
          uptimeSec: Math.round((Date.now() - startMs) / 1000),
        });
      }

      if (pathname === "/api/world") {
        const scnId = url.searchParams.get("scenario") ?? "default";
        if (!VALID_SCENARIOS.has(scnId)) return jsonRes({ error: "Unknown scenario id." }, 400);
        const ws = url.searchParams.get("worldSource");
        const baseScn = getScenario(scnId);
        const scn: Scenario = ws === "procedural" || ws === "export" ? { ...baseScn, worldSource: ws } : baseScn;
        const w = await resolveWorldOffline(scn);
        return jsonRes({
          meta: w.meta,
          source: w.meta?.source ?? "synthetic",
          riskSource: w.meta?.risk_source ?? "heuristic",
          scenario: scn,
          scenarios: SCENARIOS.map((s) => ({ id: s.id, name: s.name, description: s.description })),
          strategies: STRATEGY_LABELS,
          unitTypes: UNIT_TYPES,
          physics: DEFAULT_PHYSICS,
          fuelNames: FUEL_NAMES,
          stateNames: STATE_NAMES,
          layers: {
            elevation: round(w.elevation, 0),
            slope: round(w.slope, 1),
            fuel: Array.from(w.fuel),
            flam: round(w.flam, 3),
            value: round(w.value, 2),
            risk: round(w.risk, 4),
            load: round(w.load, 2),
            aspect: round(w.aspect, 0),
            tan: round(w.tan, 3),
          },
          bases: w.bases,
          settlements: w.settlements,
          quality: w.quality,
        });
      }

      if (pathname === "/api/cell-spread") {
        const sp = url.searchParams;
        const scnId = sp.get("scenario") ?? "default";
        if (!VALID_SCENARIOS.has(scnId)) return jsonRes({ error: "Unknown scenario id." }, 400);
        const y = Number(sp.get("y"));
        const x = Number(sp.get("x"));
        if (!Number.isInteger(y) || !Number.isInteger(x) || y < 0 || x < 0 || y >= GRID || x >= GRID) {
          return jsonRes({ error: "Parameters y and x must be integers in [0, 63]." }, 400);
        }
        const ws = sp.get("worldSource");
        const baseScn = getScenario(scnId);
        const scn: Scenario = ws === "procedural" || ws === "export" ? { ...baseScn, worldSource: ws } : baseScn;
        const speed = numParam(sp, "speed", scn.weather.speed, 0, 35);
        const dir = numParam(sp, "dir", scn.weather.dir, 0, 360);
        const temp = numParam(sp, "temp", scn.weather.temp, -20, 60);
        const rh = numParam(sp, "rh", scn.weather.rh, 0, 100);
        if (speed === null || dir === null || temp === null || rh === null) {
          return jsonRes({ error: "Invalid weather parameters." }, 400);
        }
        const world = await resolveWorldOffline(scn);
        const wx = { speed, dir: ((dir % 360) + 360) % 360, temp, rh, moisture: fuelMoisture(rh, temp) };
        const sim = new Simulator(world, scn.physics, 1, wx);
        const wf = sim.windFactors(wx);
        const mf = sim.moistureFactor(wx);
        const i = y * GRID + x;
        const neighbours = DIRS.map(([dy, dx], k) => {
          const ny = y + dy;
          const nx = x + dx;
          const inBounds = ny >= 0 && nx >= 0 && ny < GRID && nx < GRID;
          const j = inBounds ? ny * GRID + nx : -1;
          return {
            k,
            dy,
            dx,
            ny,
            nx,
            inBounds,
            bearing: DIR_BEARING[k],
            p: inBounds ? Number(sim.spreadProb(i, k, wf, mf).toFixed(4)) : 0,
            tan: inBounds ? Number(world.tan[i * 8 + k].toFixed(4)) : 0,
            targetFuel: inBounds ? FUEL_NAMES[world.fuel[j]] : "edge",
          };
        });
        return jsonRes({
          source: world.meta?.source ?? "synthetic",
          riskSource: world.meta?.risk_source ?? "heuristic",
          cell: {
            y,
            x,
            elevation: Number(world.elevation[i].toFixed(1)),
            slope: Number(world.slope[i].toFixed(1)),
            fuel: FUEL_NAMES[world.fuel[i]],
            flam: Number(world.flam[i].toFixed(3)),
            risk: Number(world.risk[i].toFixed(3)),
          },
          weather: { speed: wx.speed, dir: wx.dir, temp: wx.temp, rh: wx.rh, moisture: Number(wx.moisture.toFixed(4)) },
          neighbours,
        });
      }

      if (pathname === "/api/simulate" && method === "POST") {
        const bodyText = typeof init?.body === "string" ? init.body : "{}";
        const body = JSON.parse(bodyText) as {
          scenario?: string;
          worldSource?: "export" | "procedural";
          strategy?: string;
          seed?: number;
          fleet?: Record<string, number>;
          shifts?: ShiftEvent[];
          ignitions?: Array<[number, number]>;
        };
        const scnId = body.scenario && VALID_SCENARIOS.has(body.scenario) ? body.scenario : "default";
        const strategy = body.strategy && VALID_STRATEGIES.has(body.strategy) ? body.strategy : "mpc";
        const seed = Number.isFinite(body.seed) ? Math.max(1, Math.floor(body.seed!)) : 101;
        const baseScn = getScenario(scnId);
        const scn = body.worldSource ? { ...baseScn, worldSource: body.worldSource } : baseScn;
        const fleet: Record<string, number> = {};
        for (const k of Object.keys(UNIT_TYPES)) {
          fleet[k] = typeof body.fleet?.[k] === "number" ? Math.max(0, Math.min(20, Math.floor(body.fleet[k]))) : (scn.fleet[k] ?? 0);
        }
        const shifts = Array.isArray(body.shifts) ? body.shifts : [];
        const ignitions = Array.isArray(body.ignitions) ? body.ignitions : [];
        const cacheKey = JSON.stringify({ scnId, ws: body.worldSource ?? "default", strategy, seed, fleet, shifts, ignitions });
        const hit = simCache.get(cacheKey);
        if (hit) {
          return new Response(hit, {
            status: 200,
            headers: { "Content-Type": "application/json", "X-Cache": "HIT", "Cache-Control": "no-store" },
          });
        }
        const world = await resolveWorldOffline(scn);
        const weatherOverride =
          scn.weatherSeriesId && shifts.length === 0 ? await weatherOverrideFor(scn.weatherSeriesId, scn.maxSteps + 1) : undefined;
        const t0 = performance.now();
        const r = runEpisode({
          scenario: scn,
          strategy,
          seed,
          fleet,
          shifts,
          ignitions: ignitions.length ? ignitions : undefined,
          record: true,
          world,
          weatherOverride,
        });
        const json = JSON.stringify({
          meta: {
            scenario: scn.id,
            strategy,
            seed,
            steps: r.steps,
            fleet,
            shifts,
            computeMs: Math.round(performance.now() - t0),
            responseDelay: scn.responseDelay,
            source: r.dataSource,
            riskSource: r.riskSource,
          },
          source: r.dataSource,
          riskSource: r.riskSource,
          metrics: r.metrics,
          recording: r.recording,
        });
        if (simCache.size >= 16) {
          const oldest = simCache.keys().next().value;
          if (oldest !== undefined) simCache.delete(oldest);
        }
        simCache.set(cacheKey, json);
        return new Response(json, {
          status: 200,
          headers: { "Content-Type": "application/json", "X-Cache": "MISS", "Cache-Control": "no-store" },
        });
      }

      if (pathname === "/api/results") {
        return nativeFetch(staticUrl("api-data/results.json"));
      }

      if (pathname === "/api/evaluate") {
        return jsonRes(
          { error: "Batch re-evaluation requires the desktop/server runtime. Showing precomputed summary.json." },
          501,
        );
      }

      if (pathname.startsWith("/api/reports/")) {
        const rel = pathname.slice("/api/reports/".length);
        return nativeFetch(staticUrl(`api-data/reports/${rel}`));
      }

      if (pathname === "/api/blackout") {
        const view = url.searchParams.get("view") ?? "summary";
        if (view === "summary") {
          return nativeFetch(staticUrl("api-data/blackout/summary.json"));
        }
        if (view === "cutoff") {
          const scen = url.searchParams.get("scenario") ?? "CAL01";
          const cut = url.searchParams.get("cutoff") ?? "42";
          return nativeFetch(staticUrl(`api-data/blackout/cutoffs/${scen}__${cut}.json`));
        }
        return jsonRes({ error: "Invalid blackout view." }, 400);
      }

      return jsonRes({ error: `Endpoint unavailable offline: ${pathname}` }, 404);
    } catch (err) {
      return jsonRes({ error: err instanceof Error ? err.message : "Offline handler error." }, 500);
    }
  };
}
