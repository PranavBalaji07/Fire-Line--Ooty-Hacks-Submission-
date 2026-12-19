import { mulberry32 } from "./rng";

export const mean = (a: number[]): number => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
export function std(a: number[]): number {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1));
}

/** Percentile-bootstrap 95% CI of the mean (seeded => reproducible). */
export function bootstrapCI(a: number[], B = 2000, seed = 12345): [number, number] {
  if (a.length < 2) return [mean(a), mean(a)];
  const rng = mulberry32(seed);
  const ms: number[] = [];
  for (let b = 0; b < B; b++) {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += a[Math.floor(rng() * a.length)];
    ms.push(s / a.length);
  }
  ms.sort((x, y) => x - y);
  return [ms[Math.floor(0.025 * B)], ms[Math.min(B - 1, Math.floor(0.975 * B))]];
}

function erf(x: number): number {
  const s = Math.sign(x); x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}
export const normCdf = (z: number): number => 0.5 * (1 + erf(z / Math.SQRT2));

/** Two-sided Wilcoxon signed-rank test (normal approximation, tie + continuity corrected). Input: paired differences. */
export function wilcoxon(diffs: number[]): { n: number; W: number; z: number; p: number } {
  const d = diffs.filter((v) => Math.abs(v) > 1e-12);
  const n = d.length;
  if (n === 0) return { n: 0, W: 0, z: 0, p: 1 };
  const idx = d.map((v, i) => i).sort((a, b) => Math.abs(d[a]) - Math.abs(d[b]));
  const ranks = new Array(n).fill(0);
  let tieTerm = 0;
  for (let i = 0; i < n; ) {
    let j = i;
    while (j + 1 < n && Math.abs(d[idx[j + 1]]) === Math.abs(d[idx[i]])) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[idx[k]] = r;
    const t = j - i + 1;
    tieTerm += t ** 3 - t;
    i = j + 1;
  }
  let W = 0;
  d.forEach((v, i) => { if (v > 0) W += ranks[i]; });
  const mu = (n * (n + 1)) / 4;
  const sd = Math.sqrt((n * (n + 1) * (2 * n + 1)) / 24 - tieTerm / 48);
  if (sd === 0) return { n, W, z: 0, p: 1 };
  const z = (W - mu - 0.5 * Math.sign(W - mu)) / sd;
  return { n, W, z, p: Math.min(1, 2 * (1 - normCdf(Math.abs(z)))) };
}

/**
 * Holm-Bonferroni step-down multiple-comparison adjustment.
 * Returns adjusted p-values in the original order:
 *   p_(i) = max_{j <= i} min(1, (m - j + 1) * p_(j)).
 */
export function holmBonferroni(ps: number[]): number[] {
  const m = ps.length;
  if (m === 0) return [];
  const order = ps.map((p, idx) => ({ p, idx })).sort((a, b) => a.p - b.p);
  const out = new Array<number>(m).fill(1);
  let runMax = 0;
  for (let i = 0; i < m; i++) {
    const adj = Math.min(1, (m - i) * order[i].p);
    runMax = Math.max(runMax, adj);
    out[order[i].idx] = runMax;
  }
  return out;
}
