/* Public-API hardening smoke tests.
 * Usage: BASE_URL=http://localhost:3000 npm run api-smoke
 */
import assert from "node:assert/strict";

const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3000").replace(/\/+$/, "");

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log("  ok  ", name);
  } catch (err) {
    failed++;
    console.log("  FAIL", name, "\n      ", (err as Error).message);
  }
}

async function main() {
  console.log(`api-smoke against ${BASE}\n`);

  await check("health returns ok, version, source, uptimeSec, security headers, no X-Powered-By", async () => {
    const r = await fetch(`${BASE}/api/health`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-powered-by"), null);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.equal(r.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.equal(r.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.ok(r.headers.get("content-security-policy")?.includes("default-src 'self'"));
    assert.ok(r.headers.get("cache-control")?.includes("no-store"));
    const j = (await r.json()) as Record<string, unknown>;
    assert.equal(j.ok, true);
    assert.equal(typeof j.version, "string");
    assert.equal(typeof j.uptimeSec, "number");
    assert.ok(j.source === "synthetic" || j.source === "benchmark" || j.source === "real");
  });

  await check("world rejects unknown scenario with 400 (no stack trace)", async () => {
    const r = await fetch(`${BASE}/api/world?scenario=does_not_exist`);
    assert.equal(r.status, 400);
    const txt = await r.text();
    assert.ok(!txt.includes("at "), "must not leak stack trace");
  });

  await check("simulate rejects malformed JSON with 400", async () => {
    const r = await fetch(`${BASE}/api/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.10" },
      body: "{not valid json",
    });
    assert.equal(r.status, 400);
  });

  await check("simulate rejects oversize body (>16 KB) with 413 or 400", async () => {
    const big = JSON.stringify({ scenario: "default", pad: "x".repeat(20_000) });
    const r = await fetch(`${BASE}/api/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.11" },
      body: big,
    });
    assert.ok(r.status === 413 || r.status === 400, `got ${r.status}`);
  });

  await check("simulate rejects unknown strategy with 400", async () => {
    const r = await fetch(`${BASE}/api/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.12" },
      body: JSON.stringify({ scenario: "default", strategy: "evil_strat", seed: 1 }),
    });
    assert.equal(r.status, 400);
  });

  await check("simulate rejects out-of-range seed with 400", async () => {
    const r = await fetch(`${BASE}/api/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.13" },
      body: JSON.stringify({ scenario: "default", strategy: "greedy", seed: 9_999_999 }),
    });
    assert.equal(r.status, 400);
  });

  await check("simulate cache MISS then HIT with X-Cache header", async () => {
    const payload = JSON.stringify({ scenario: "default", strategy: "greedy", seed: 777 });
    const ip = "10.0.0.20";
    const r1 = await fetch(`${BASE}/api/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
      body: payload,
    });
    assert.equal(r1.status, 200);
    const c1 = r1.headers.get("x-cache");
    assert.ok(c1 === "MISS" || c1 === "HIT", `first X-Cache=${c1}`);
    const j1 = await r1.json();

    const r2 = await fetch(`${BASE}/api/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
      body: payload,
    });
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get("x-cache"), "HIT");
    const j2 = await r2.json();
    assert.deepEqual(j1.metrics, j2.metrics);
  });

  await check("evaluate returns 403 in production when ENABLE_EVALUATE != 1", async () => {
    const r = await fetch(`${BASE}/api/evaluate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.30" },
      body: JSON.stringify({ scenario: "default", nSeeds: 5 }),
    });
    assert.equal(r.status, 403, `expected 403 in prod, got ${r.status}`);
    const j = (await r.json()) as Record<string, unknown>;
    assert.equal(j.reportsUrl, "/api/results");
  });

  await check("simulate rate limit returns 429 with Retry-After", async () => {
    const ip = "10.0.0.40";
    let got429 = false;
    let retryAfter = "";
    // Default cap is 30/min; fire 36 fast cached requests from one IP
    for (let i = 0; i < 36; i++) {
      const r = await fetch(`${BASE}/api/simulate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
        body: JSON.stringify({ scenario: "default", strategy: "greedy", seed: 777 }),
      });
      if (r.status === 429) {
        got429 = true;
        retryAfter = r.headers.get("retry-after") ?? "";
        break;
      }
    }
    assert.ok(got429, "expected 429 after exceeding 30 req/min");
    assert.ok(Number(retryAfter) >= 1, `missing/invalid Retry-After: ${retryAfter}`);
  });

  await check("concurrency burst returns 200/429/503 without 5xx crashes", async () => {
    // Send 18 parallel uncached requests using distinct IPs so rate limit doesn't mask concurrency
    const reqs = Array.from({ length: 18 }, (_, i) =>
      fetch(`${BASE}/api/simulate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": `10.1.0.${i + 1}`,
        },
        body: JSON.stringify({ scenario: "dry_extreme", strategy: "mpc", seed: 5000 + i }),
      }).then((r) => ({ status: r.status, retryAfter: r.headers.get("retry-after") })),
    );
    const results = await Promise.all(reqs);
    const bad5xx = results.filter((r) => r.status >= 500 && r.status !== 503);
    assert.equal(bad5xx.length, 0, `unexpected 5xx: ${JSON.stringify(bad5xx)}`);
    for (const r of results) {
      if (r.status === 503 || r.status === 429) {
        assert.ok(Number(r.retryAfter) >= 1, `missing Retry-After on ${r.status}`);
      }
    }
    const counts = results.reduce<Record<string, number>>((acc, r) => {
      acc[r.status] = (acc[r.status] ?? 0) + 1;
      return acc;
    }, {});
    console.log("       burst status counts:", JSON.stringify(counts));
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

void main();
