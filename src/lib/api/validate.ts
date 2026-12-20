import { GRID, UNIT_TYPES } from "@/lib/fireline/config";
import { SCENARIOS } from "@/lib/fireline/scenarios";
import { STRATEGY_IDS } from "@/lib/fireline/strategies";

export const MAX_JSON_BYTES = 16 * 1024; // 16 KB
export const MAX_SEED = 1_000_000;
export const MAX_FLEET_PER_TYPE = 12;
export const MAX_SHIFTS = 5;
export const MAX_IGNITIONS = 5;
export const MAX_EVAL_SEEDS_ENABLED = 20;

const VALID_SCENARIOS = new Set(SCENARIOS.map((s) => s.id));
const VALID_STRATEGIES = new Set<string>(STRATEGY_IDS);
const VALID_UNIT_TYPES = new Set(Object.keys(UNIT_TYPES));

export type ReadJsonResult =
  | { ok: true; data: unknown }
  | { ok: false; status: 400 | 413; error: string };

/**
 * Safely parse a JSON request body with a strict byte-size cap (default 16 KB).
 * Checks both Content-Length and actual streamed bytes.
 */
export async function readJsonBody(
  req: Request,
  maxBytes = MAX_JSON_BYTES,
): Promise<ReadJsonResult> {
  const clHeader = req.headers.get("content-length");
  if (clHeader !== null) {
    const cl = Number(clHeader);
    if (Number.isFinite(cl) && cl > maxBytes) {
      return { ok: false, status: 413, error: `Request body exceeds ${maxBytes} bytes limit.` };
    }
  }

  let raw = "";
  try {
    if (req.body) {
      const reader = req.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false, status: 413, error: `Request body exceeds ${maxBytes} bytes limit.` };
        }
        chunks.push(value);
      }
      const buf = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        buf.set(c, offset);
        offset += c.byteLength;
      }
      raw = new TextDecoder().decode(buf);
    } else {
      raw = await req.text();
      if (Buffer.byteLength(raw, "utf8") > maxBytes) {
        return { ok: false, status: 413, error: `Request body exceeds ${maxBytes} bytes limit.` };
      }
    }
  } catch {
    return { ok: false, status: 400, error: "Could not read request body." };
  }

  if (!raw.trim()) {
    return { ok: false, status: 400, error: "Empty JSON body." };
  }

  try {
    return { ok: true, data: JSON.parse(raw) };
  } catch {
    return { ok: false, status: 400, error: "Malformed JSON body." };
  }
}

export interface ValidatedSimulateBody {
  scenario: string;
  strategy: string;
  seed: number;
  fleet?: Record<string, number>;
  shifts: Array<{ t: number; speed: number; dir: number; ramp: number }>;
  ignitions: Array<[number, number]>;
  worldSource?: "export" | "procedural";
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export function validateScenarioId(raw: unknown): ValidationResult<string> {
  if (raw === undefined) return { ok: true, value: "default" };
  if (typeof raw !== "string" || !VALID_SCENARIOS.has(raw)) {
    return {
      ok: false,
      error: `Invalid scenario. Allowed: ${Array.from(VALID_SCENARIOS).join(", ")}.`,
    };
  }
  return { ok: true, value: raw };
}

export function validateWorldSource(
  raw: unknown,
): ValidationResult<"export" | "procedural" | undefined> {
  if (raw === undefined) return { ok: true, value: undefined };
  if (raw !== "export" && raw !== "procedural") {
    return { ok: false, error: 'Invalid worldSource. Allowed: "export", "procedural".' };
  }
  return { ok: true, value: raw };
}

export function validateSimulateBody(raw: unknown): ValidationResult<ValidatedSimulateBody> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const b = raw as Record<string, unknown>;

  const scnRes = validateScenarioId(b.scenario);
  if (!scnRes.ok) return scnRes;

  const strategy = b.strategy === undefined ? "mpc" : b.strategy;
  if (typeof strategy !== "string" || !VALID_STRATEGIES.has(strategy)) {
    return {
      ok: false,
      error: `Invalid strategy. Allowed: ${STRATEGY_IDS.join(", ")}.`,
    };
  }

  const wsRes = validateWorldSource(b.worldSource);
  if (!wsRes.ok) return wsRes;

  const seed = b.seed === undefined ? 1 : b.seed;
  if (typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) {
    return {
      ok: false,
      error: `Invalid seed. Must be an integer between 0 and ${MAX_SEED}.`,
    };
  }

  let fleet: Record<string, number> | undefined;
  if (b.fleet !== undefined) {
    if (!b.fleet || typeof b.fleet !== "object" || Array.isArray(b.fleet)) {
      return { ok: false, error: "Invalid fleet. Must be an object mapping unit type to count." };
    }
    fleet = {};
    for (const [k, v] of Object.entries(b.fleet as Record<string, unknown>)) {
      if (!VALID_UNIT_TYPES.has(k)) {
        return { ok: false, error: `Unknown fleet unit type "${k}".` };
      }
      if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > MAX_FLEET_PER_TYPE) {
        return {
          ok: false,
          error: `Invalid fleet count for "${k}". Must be an integer in 0..${MAX_FLEET_PER_TYPE}.`,
        };
      }
      fleet[k] = v;
    }
  }

  const shifts: Array<{ t: number; speed: number; dir: number; ramp: number }> = [];
  if (b.shifts !== undefined) {
    if (!Array.isArray(b.shifts)) {
      return { ok: false, error: "Invalid shifts. Must be an array." };
    }
    if (b.shifts.length > MAX_SHIFTS) {
      return { ok: false, error: `Too many wind shifts (max ${MAX_SHIFTS}).` };
    }
    for (let i = 0; i < b.shifts.length; i++) {
      const s = b.shifts[i];
      if (!s || typeof s !== "object" || Array.isArray(s)) {
        return { ok: false, error: `Invalid shift at index ${i}.` };
      }
      const { t, speed, dir } = s as Record<string, unknown>;
      if (typeof t !== "number" || !Number.isInteger(t) || t < 0 || t > 1000) {
        return { ok: false, error: `Invalid shift[${i}].t. Must be an integer in 0..1000.` };
      }
      if (typeof speed !== "number" || !Number.isFinite(speed) || speed < 0 || speed > 30) {
        return { ok: false, error: `Invalid shift[${i}].speed. Must be a number in 0..30.` };
      }
      if (typeof dir !== "number" || !Number.isFinite(dir) || dir < -360 || dir > 720) {
        return { ok: false, error: `Invalid shift[${i}].dir. Must be a finite bearing in -360..720.` };
      }
      shifts.push({ t, speed, dir: ((dir % 360) + 360) % 360, ramp: 3 });
    }
  }

  const ignitions: Array<[number, number]> = [];
  if (b.ignitions !== undefined) {
    if (!Array.isArray(b.ignitions)) {
      return { ok: false, error: "Invalid ignitions. Must be an array of [y, x] pairs." };
    }
    if (b.ignitions.length > MAX_IGNITIONS) {
      return { ok: false, error: `Too many ignitions (max ${MAX_IGNITIONS}).` };
    }
    for (let i = 0; i < b.ignitions.length; i++) {
      const p = b.ignitions[i];
      if (!Array.isArray(p) || p.length !== 2) {
        return { ok: false, error: `Invalid ignition[${i}]. Must be [y, x].` };
      }
      const [y, x] = p;
      if (
        typeof y !== "number" ||
        typeof x !== "number" ||
        !Number.isInteger(y) ||
        !Number.isInteger(x) ||
        y < 0 ||
        y >= GRID ||
        x < 0 ||
        x >= GRID
      ) {
        return {
          ok: false,
          error: `Invalid ignition[${i}]. Coordinates must be integers in 0..${GRID - 1}.`,
        };
      }
      ignitions.push([y, x]);
    }
  }

  return {
    ok: true,
    value: {
      scenario: scnRes.value,
      strategy,
      seed,
      fleet,
      shifts,
      ignitions,
      worldSource: wsRes.value,
    },
  };
}

export interface ValidatedEvaluateBody {
  scenario: string;
  nSeeds: number;
}

export function validateEvaluateBody(raw: unknown): ValidationResult<ValidatedEvaluateBody> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const b = raw as Record<string, unknown>;
  const scnRes = validateScenarioId(b.scenario);
  if (!scnRes.ok) return scnRes;

  const nSeeds = b.nSeeds === undefined ? 20 : b.nSeeds;
  if (
    typeof nSeeds !== "number" ||
    !Number.isInteger(nSeeds) ||
    nSeeds < 5 ||
    nSeeds > MAX_EVAL_SEEDS_ENABLED
  ) {
    return {
      ok: false,
      error: `Invalid nSeeds. Must be an integer in 5..${MAX_EVAL_SEEDS_ENABLED}.`,
    };
  }
  return { ok: true, value: { scenario: scnRes.value, nSeeds } };
}
