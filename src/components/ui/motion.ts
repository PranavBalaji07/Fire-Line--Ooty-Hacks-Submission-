/**
 * Single source of truth for Ember Atlas motion tokens and spring physics.
 */

export const DURATIONS = {
  instant: 90,
  fast: 160,
  base: 260,
  slow: 480,
  scene: 800,
} as const;

export const EASINGS = {
  standard: "cubic-bezier(0.2, 0.0, 0.0, 1.0)",
  emphasised: "cubic-bezier(0.2, 0.0, 0.0, 1.0)",
  decelerate: "cubic-bezier(0.0, 0.0, 0.2, 1.0)",
  accelerate: "cubic-bezier(0.4, 0.0, 1.0, 1.0)",
} as const;

export interface SpringPreset {
  stiffness: number;
  damping: number;
  mass: number;
}

export const SPRINGS: Record<"soft" | "snappy" | "heavy", SpringPreset> = {
  soft: { stiffness: 160, damping: 24, mass: 1 },
  snappy: { stiffness: 420, damping: 32, mass: 0.9 },
  heavy: { stiffness: 220, damping: 34, mass: 1.4 },
};

/** Advance a damped spring oscillator by dt seconds (clamped for stability). */
export function stepSpring(
  pos: number,
  vel: number,
  target: number,
  preset: SpringPreset,
  dtSec: number,
): [number, number] {
  const dt = Math.min(0.05, Math.max(0.001, dtSec));
  const force = -preset.stiffness * (pos - target) - preset.damping * vel;
  const acc = force / preset.mass;
  const nextVel = vel + acc * dt;
  const nextPos = pos + nextVel * dt;
  return [nextPos, nextVel];
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Run a view transition where supported, falling back to synchronous update. */
export function withViewTransition(fn: () => void, reduced = false): void {
  if (typeof document === "undefined" || reduced) {
    fn();
    return;
  }
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (typeof doc.startViewTransition === "function") {
    try {
      doc.startViewTransition(fn);
      return;
    } catch {
      fn();
      return;
    }
  }
  fn();
}
