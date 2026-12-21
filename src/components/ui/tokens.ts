/**
 * Colour-blind-safe Ember Atlas palette & shared UI tokens.
 * Strategy A = steel blue (#4ea1d9), Strategy B = ember orange (#f26a2e), Baseline = slate (#98a2b3).
 * Unit statuses differ in both colour and SVG glyph shape.
 */

export const STRATEGY_COLORS = {
  A: "#4ea1d9",        // Cool steel blue (Strategy A / water suppression)
  B: "#f26a2e",        // Warm ember orange (Strategy B / optimised)
  baseline: "#98a2b3", // Slate grey (baseline reference)
  purple: "#9b82f3",   // Muted violet (forecast / cooldown / uncertainty)
  teal: "#38b8a6",     // Teal-steel (positive delta / contained)
  caution: "#e5a93c",  // Muted amber (synthetic badge / caution)
  bad: "#d96b96",      // Muted rose (worse delta / settlement / danger accent)
} as const;

export const STRATEGY_LABELS: Record<string, string> = {
  none: "No intervention",
  random: "Random static",
  greedy: "Nearest-fire greedy",
  front: "Nearest-front greedy",
  greedy_prio: "Greedy + local prio",
  front_prio: "Front + local prio",
  risk: "Risk-prioritised",
  mpc: "Optimised MPC",
  mpc_fb: "MPC + firebreak min-cut",
  mpc_noens: "MPC - ensemble",
  mpc_noreplan: "MPC plan-once (stale)",
  mpc_noreplan_live: "MPC plan-once (live)",
  cf: "Counterfactual (CRN)",
};

export const UNIT_STATUS_META = [
  { code: 0, key: "idle", label: "Idle", color: "#98a2b3", short: "I", dash: "none" },
  { code: 1, key: "moving", label: "Moving", color: "#4ea1d9", short: "M", dash: "4 2" },
  { code: 2, key: "suppressing", label: "Suppressing", color: "#e5a93c", short: "S", dash: "none" },
  { code: 3, key: "cooldown", label: "Cooldown", color: "#9b82f3", short: "C", dash: "2 2" },
] as const;

export const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

export const compass = (deg: number): string => {
  const norm = ((deg % 360) + 360) % 360;
  return COMPASS[Math.round(norm / 45) % 8];
};

export const hhmm = (steps: number, dtMin = 10): string => {
  const totalMin = Math.max(0, Math.round(steps * dtMin));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${h}h${String(m).padStart(2, "0")}`;
};

export const fmtP = (p: number | undefined | null): string => {
  if (p === undefined || p === null || Number.isNaN(p)) return "-";
  if (p < 0.001) return "<0.001";
  return p.toFixed(3);
};

export const shortHash = (h: string, len = 10): string =>
  h.length <= len ? h : `${h.slice(0, len)}...`;
