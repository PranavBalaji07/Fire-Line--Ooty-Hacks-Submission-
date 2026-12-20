/**
 * Colour-blind-safe palette & shared UI tokens for Fireline.
 * Strategy A = blue (#38bdf8), Strategy B = orange (#f97316), Baseline = slate (#94a3b8).
 * Unit statuses differ in both colour and shape/glyph.
 */

export const STRATEGY_COLORS = {
  A: "#38bdf8",       // Sky blue (Strategy A)
  B: "#f97316",       // Orange (Strategy B / optimised)
  baseline: "#94a3b8", // Slate grey (baseline reference)
  purple: "#a78bfa",   // Forecast / cooldown / uncertainty
  teal: "#2dd4bf",     // Positive delta / contained (colour-blind safe vs orange/magenta)
  caution: "#fbbf24",  // Synthetic badge / amber alert
  bad: "#f472b6",      // Worse delta / settlement / danger accent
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
  mpc_noens: "MPC − ensemble",
  mpc_noreplan: "MPC plan-once (stale)",
  mpc_noreplan_live: "MPC plan-once (live)",
  cf: "Counterfactual (CRN)",
};

export const UNIT_STATUS_META = [
  { code: 0, key: "idle", label: "Idle", color: "#94a3b8", glyph: "○", dash: "none" },
  { code: 1, key: "moving", label: "Moving", color: "#38bdf8", glyph: "▸", dash: "4 2" },
  { code: 2, key: "suppressing", label: "Suppressing", color: "#fbbf24", glyph: "✦", dash: "none" },
  { code: 3, key: "cooldown", label: "Cooldown", color: "#a78bfa", glyph: "◷", dash: "2 2" },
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
  if (p === undefined || p === null || Number.isNaN(p)) return "–";
  if (p < 0.001) return "<0.001";
  return p.toFixed(3);
};

export const shortHash = (h: string, len = 10): string =>
  h.length <= len ? h : `${h.slice(0, len)}…`;
