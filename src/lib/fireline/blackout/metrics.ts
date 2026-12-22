import { GRID, N } from "../config";

export interface BinaryMetrics {
  n: number;
  baseRate: number;
  rocAuc: number;
  prAuc: number;
  brier: number;
  brierSkill: number;
  logLoss: number;
  threshold: number;
  f1: number;
  precision: number;
  recall: number;
  reliabilityBins: Array<{ pred: number; obs: number; count: number }>;
}

/** Brier skill score relative to climatology (baseRate * (1 - baseRate)); >0 beats constant base rate. */
export function computeBrierSkill(brier: number, baseRate: number): number {
  const ref = baseRate * (1 - baseRate);
  if (ref <= 1e-12) return 0;
  return Number((1 - brier / ref).toFixed(4));
}

/** Exact 8-neighbour (Chebyshev) BFS distance from each cell to the nearest affected_now cell. */
export function computeDistToAffected(affectedNow: ArrayLike<number>): Int16Array {
  const dist = new Int16Array(N).fill(999);
  const q = new Int32Array(N);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < N; i++) {
    if (affectedNow[i] === 1) {
      dist[i] = 0;
      q[tail++] = i;
    }
  }
  while (head < tail) {
    const cur = q[head++];
    const cy = (cur / GRID) | 0;
    const cx = cur % GRID;
    const nd = dist[cur] + 1;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= GRID) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx;
        if (nx < 0 || nx >= GRID) continue;
        const ni = ny * GRID + nx;
        if (dist[ni] > nd) {
          dist[ni] = nd;
          q[tail++] = ni;
        }
      }
    }
  }
  return dist;
}

/**
 * Filter truth/prediction arrays to the candidate set for new_affected_3/6:
 * burnable (flam > 0 / burnable === 1) and NOT already affected at cutoff.
 */
export function extractCandidatePairs(
  yTrue: ArrayLike<number>,
  yProb: ArrayLike<number>,
  affectedNow: ArrayLike<number>,
  burnable: ArrayLike<number>,
): { y: number[]; p: number[]; indices: number[] } {
  const y: number[] = [];
  const p: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < yTrue.length; i++) {
    if (burnable[i] > 0 && affectedNow[i] === 0) {
      y.push(yTrue[i] ? 1 : 0);
      p.push(yProb[i]);
      indices.push(i);
    }
  }
  return { y, p, indices };
}

export function computeBinaryMetrics(
  yTrue: ArrayLike<number>,
  yProb: ArrayLike<number>,
  threshold = 0.5,
): BinaryMetrics {
  const n = yTrue.length;
  if (n === 0) {
    return {
      n: 0, baseRate: 0, rocAuc: 0.5, prAuc: 0, brier: 0, brierSkill: 0, logLoss: 0,
      threshold, f1: 0, precision: 0, recall: 0, reliabilityBins: [],
    };
  }

  let pos = 0;
  let brierSum = 0;
  let llSum = 0;
  let tp = 0;
  let fp = 0;
  let fn = 0;
  const order = new Int32Array(n);

  for (let i = 0; i < n; i++) {
    const y = yTrue[i] ? 1 : 0;
    const p = Math.max(0, Math.min(1, yProb[i]));
    const pc = Math.max(1e-6, Math.min(1 - 1e-6, p));
    if (y) pos++;
    brierSum += (p - y) * (p - y);
    llSum -= y ? Math.log(pc) : Math.log(1 - pc);
    if (p >= threshold) {
      if (y) tp++;
      else fp++;
    } else if (y) {
      fn++;
    }
    order[i] = i;
  }

  const neg = n - pos;
  const baseRate = pos / n;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  // Sort indices descending by predicted probability for ROC-AUC & PR-AUC
  const sorted = Array.from(order).sort((a, b) => yProb[b] - yProb[a]);

  let rocAuc = 0.5;
  let prAuc = baseRate;
  if (pos > 0 && neg > 0) {
    // Mann-Whitney U with exact average ranks for ties
    let cumRankSum = 0;
    let i = 0;
    while (i < n) {
      let j = i;
      const pv = yProb[sorted[i]];
      while (j < n && yProb[sorted[j]] === pv) j++;
      const avgRankFromBottom = n - (i + j - 1) * 0.5;
      for (let k = i; k < j; k++) {
        if (yTrue[sorted[k]]) cumRankSum += avgRankFromBottom;
      }
      i = j;
    }
    rocAuc = (cumRankSum - (pos * (pos + 1)) * 0.5) / (pos * neg);

    // Average precision (step-wise PR-AUC matching sklearn average_precision_score)
    let cumTp = 0;
    let prevRecall = 0;
    let ap = 0;
    i = 0;
    while (i < n) {
      let j = i;
      const pv = yProb[sorted[i]];
      while (j < n && yProb[sorted[j]] === pv) {
        if (yTrue[sorted[j]]) cumTp++;
        j++;
      }
      const rec = cumTp / pos;
      const prec = cumTp / j;
      ap += (rec - prevRecall) * prec;
      prevRecall = rec;
      i = j;
    }
    prAuc = ap;
  }

  // 10-bin reliability curve
  const bins = Array.from({ length: 10 }, () => ({ pSum: 0, ySum: 0, count: 0 }));
  for (let i = 0; i < n; i++) {
    const p = Math.max(0, Math.min(1, yProb[i]));
    const b = Math.min(9, Math.floor(p * 10));
    bins[b].pSum += p;
    bins[b].ySum += yTrue[i] ? 1 : 0;
    bins[b].count++;
  }
  const reliabilityBins = bins
    .filter((b) => b.count > 0)
    .map((b) => ({
      pred: Number((b.pSum / b.count).toFixed(4)),
      obs: Number((b.ySum / b.count).toFixed(4)),
      count: b.count,
    }));

  const r4 = (v: number) => Number(v.toFixed(4));
  const brierVal = brierSum / n;
  return {
    n,
    baseRate: r4(baseRate),
    rocAuc: r4(rocAuc),
    prAuc: r4(prAuc),
    brier: r4(brierVal),
    brierSkill: computeBrierSkill(brierVal, baseRate),
    logLoss: r4(llSum / n),
    threshold,
    f1: r4(f1),
    precision: r4(precision),
    recall: r4(recall),
    reliabilityBins,
  };
}
