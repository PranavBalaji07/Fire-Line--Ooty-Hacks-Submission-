/**
 * Hungarian algorithm (min-cost assignment), O(n^2 m). Rectangular matrices supported.
 * Returns assign[row] = column, or -1 when there are more rows than columns. No column is used twice.
 */
export function hungarian(cost: number[][]): number[] {
  const rows = cost.length;
  if (rows === 0) return [];
  const cols = cost[0].length;
  if (cols === 0) return new Array(rows).fill(-1);
  if (rows > cols) {
    const t: number[][] = Array.from({ length: cols }, (_, j) => cost.map((r) => r[j]));
    const a = hungarian(t); // a[col] = row
    const out = new Array(rows).fill(-1);
    a.forEach((r, c) => { if (r >= 0) out[r] = c; });
    return out;
  }
  const INF = 1e18;
  const u = new Array(rows + 1).fill(0), v = new Array(cols + 1).fill(0);
  const p = new Array(cols + 1).fill(0), way = new Array(cols + 1).fill(0);
  for (let i = 1; i <= rows; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(cols + 1).fill(INF);
    const used = new Array(cols + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = INF, j1 = 0;
      for (let j = 1; j <= cols; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= cols; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const out = new Array(rows).fill(-1);
  for (let j = 1; j <= cols; j++) if (p[j] > 0) out[p[j] - 1] = j - 1;
  return out;
}
