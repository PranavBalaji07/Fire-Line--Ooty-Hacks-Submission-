/* Production deployment smoke & concurrency verification script.
 * Usage:
 *   npx tsx scripts/prod_smoke.ts https://your-deployed-url
 *   BASE_URL=https://your-deployed-url npm run prod-smoke
 * Optional env: EXPECTED_SOURCE=synthetic|benchmark|real
 */
import assert from "node:assert/strict";

const BASE = (process.argv[2] ?? process.env.BASE_URL ?? "http://127.0.0.1:3000").replace(/\/+$/, "");
const EXPECTED_SOURCE = process.env.EXPECTED_SOURCE ?? "synthetic";
const EXPECTED_BADGE =
  EXPECTED_SOURCE === "real"
    ? "REAL DATA"
    : EXPECTED_SOURCE === "benchmark"
      ? "ORGANISER BENCHMARK (synthetic)"
      : "SYNTHETIC DATA";

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<string | void>) {
  try {
    const info = await fn();
    passed++;
    console.log("  ok  ", name, info ? `(${info})` : "");
  } catch (err) {
    failed++;
    console.log("  FAIL", name, "\n      ", (err as Error).message);
  }
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function main() {
  console.log(`prod-smoke against ${BASE} (expected source: ${EXPECTED_SOURCE})\n`);

  let coldStartMs = 0;
  await check("/api/health + security headers + cold-start latency", async () => {
    const t0 = performance.now();
    const r = await fetch(`${BASE}/api/health`);
    coldStartMs = Math.round(performance.now() - t0);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-powered-by"), null, "X-Powered-By must be disabled");
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.equal(r.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.ok(r.headers.get("referrer-policy"), "missing Referrer-Policy");
    assert.ok(r.headers.get("permissions-policy"), "missing Permissions-Policy");
    assert.ok(r.headers.get("content-security-policy")?.includes("default-src 'self'"), "missing/weak CSP");
    const j = (await r.json()) as { ok: boolean; source: string; version: string; uptimeSec: number };
    assert.equal(j.ok, true);
    assert.equal(j.source, EXPECTED_SOURCE, `health source ${j.source} != ${EXPECTED_SOURCE}`);
    return `${coldStartMs} ms, v=${j.version}, uptime=${j.uptimeSec}s`;
  });

  await check("/api/world?scenario=default", async () => {
    const r = await fetch(`${BASE}/api/world?scenario=default`);
    assert.equal(r.status, 200);
    const j = (await r.json()) as { source: string; layers: { elevation: number[] } };
    assert.equal(j.source, EXPECTED_SOURCE);
    assert.equal(j.layers.elevation.length, 4096);
  });

  await check("/api/results", async () => {
    const r = await fetch(`${BASE}/api/results`);
    assert.equal(r.status, 200);
    const j = (await r.json()) as { source: string; summaries: unknown[] };
    assert.equal(j.source, EXPECTED_SOURCE);
    assert.ok(Array.isArray(j.summaries) && j.summaries.length > 0);
  });

  await check("/api/simulate mpc + cf match expected source label", async () => {
    for (const strategy of ["mpc", "cf"]) {
      const r = await fetch(`${BASE}/api/simulate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "198.51.100.1" },
        body: JSON.stringify({ scenario: "default", strategy, seed: 101 }),
      });
      assert.equal(r.status, 200, `${strategy} status=${r.status}`);
      const j = (await r.json()) as { source: string; metrics: { burnedHa: number } };
      assert.equal(j.source, EXPECTED_SOURCE, `${strategy} source mismatch`);
      assert.ok(Number.isFinite(j.metrics.burnedHa));
    }
  });

  await check("report figures return 200 image/png", async () => {
    for (const fig of ["calibration.png", "pr_curve.png", "feature_importance.png", "shap_summary.png"]) {
      const r = await fetch(`${BASE}/api/reports/figures/${fig}`);
      assert.equal(r.status, 200, `${fig} status=${r.status}`);
      assert.ok(r.headers.get("content-type")?.includes("image/png"), `${fig} content-type=${r.headers.get("content-type")}`);
      const buf = await r.arrayBuffer();
      assert.ok(buf.byteLength > 1000, `${fig} too small: ${buf.byteLength}`);
    }
  });

  await check("home page loads and bundle contains expected data-source badge text", async () => {
    const r = await fetch(`${BASE}/`);
    assert.equal(r.status, 200);
    const html = await r.text();
    let found = html.includes(EXPECTED_BADGE);
    if (!found) {
      // Check linked Next.js client chunk scripts for the rendered badge string
      const scriptMatches = Array.from(html.matchAll(/src="(\/_next\/static\/[^"]+\.js)"/g)).map((m) => m[1]);
      for (const src of scriptMatches.slice(0, 20)) {
        const sr = await fetch(`${BASE}${src}`);
        if (sr.ok && (await sr.text()).includes(EXPECTED_BADGE)) {
          found = true;
          break;
        }
      }
    }
    assert.ok(found, `expected "${EXPECTED_BADGE}" in served HTML or JS chunks`);
  });

  await check("X-Cache HIT works on repeated simulate call", async () => {
    const payload = JSON.stringify({ scenario: "default", strategy: "greedy", seed: 202 });
    const hdr = { "Content-Type": "application/json", "X-Forwarded-For": "198.51.100.2" };
    const r1 = await fetch(`${BASE}/api/simulate`, { method: "POST", headers: hdr, body: payload });
    assert.equal(r1.status, 200);
    const c1 = r1.headers.get("x-cache");
    const r2 = await fetch(`${BASE}/api/simulate`, { method: "POST", headers: hdr, body: payload });
    assert.equal(r2.status, 200);
    const c2 = r2.headers.get("x-cache");
    assert.equal(c2, "HIT", `expected HIT on 2nd call, got ${c2} (1st was ${c1})`);
    return `1st=${c1}, 2nd=${c2}`;
  });

  await check("20 parallel simulate requests: server stays up, no 5xx stack traces, p50/p95 reported", async () => {
    const reqs = Array.from({ length: 20 }, async (_, i) => {
      const t0 = performance.now();
      const r = await fetch(`${BASE}/api/simulate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": `203.0.113.${i + 1}` },
        body: JSON.stringify({ scenario: "default", strategy: "mpc", seed: 9000 + i }),
      });
      const ms = performance.now() - t0;
      const body = await r.text();
      return { status: r.status, ms, retryAfter: r.headers.get("retry-after"), body };
    });

    const results = await Promise.all(reqs);
    for (const res of results) {
      assert.ok(
        res.status === 200 || res.status === 429 || res.status === 503,
        `unexpected HTTP ${res.status}`,
      );
      if (res.status === 429 || res.status === 503) {
        assert.ok(Number(res.retryAfter) >= 1, `missing Retry-After on HTTP ${res.status}`);
      }
      if (res.status >= 500) {
        assert.ok(!res.body.includes("\n    at "), "5xx response leaked stack trace");
      }
    }
    const lats = results.map((r) => r.ms).sort((a, b) => a - b);
    const counts = results.reduce<Record<string, number>>((acc, r) => {
      acc[r.status] = (acc[r.status] ?? 0) + 1;
      return acc;
    }, {});
    // Confirm server is still healthy afterwards
    const after = await fetch(`${BASE}/api/health`);
    assert.equal(after.status, 200);
    return `cold=${coldStartMs}ms, p50=${percentile(lats, 50).toFixed(0)}ms, p95=${percentile(lats, 95).toFixed(0)}ms, status=${JSON.stringify(counts)}`;
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

void main();
