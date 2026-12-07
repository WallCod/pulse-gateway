#!/usr/bin/env node
/**
 * Reproducible zero-dependency load benchmark for Pulse Gateway.
 * Compares Token Bucket, Sliding Window, and Fixed Window under concurrent load.
 *
 * Usage:
 *   npm run benchmark
 *   BASE_URL=http://localhost:4000 REQUESTS=600 CONCURRENCY=30 npm run benchmark
 */

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:4000';
const TOTAL_REQUESTS = Number(process.env.REQUESTS ?? 450);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 25);

const ALGORITHMS = ['token_bucket', 'sliding_window', 'fixed_window'];

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return sorted[idx];
}

async function runSuite(algorithm) {
  await fetch(`${BASE_URL}/api/reset`, { method: 'POST' });
  await fetch(`${BASE_URL}/api/config/chaos`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseLatencyMs: 0, jitterMs: 0, errorRate: 0, down: false }),
  });
  await fetch(`${BASE_URL}/api/config/rate-limit`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      algorithm,
      maxRequests: 150,
      windowMs: 5000,
      burstCapacity: 150,
      refillPerSec: 30,
    }),
  });

  const latencies = [];
  let allowed = 0;
  let rateLimited = 0;
  let errors = 0;
  let cursor = 0;

  const startedAt = performance.now();

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= TOTAL_REQUESTS) break;
      const t0 = performance.now();
      try {
        const res = await fetch(`${BASE_URL}/proxy/v1/bench`, {
          headers: { 'x-client-id': 'bench-client' },
        });
        await res.arrayBuffer();
        latencies.push(performance.now() - t0);
        if (res.status === 200) allowed += 1;
        else if (res.status === 429) rateLimited += 1;
        else errors += 1;
      } catch {
        errors += 1;
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  const elapsedSec = (performance.now() - startedAt) / 1000;
  latencies.sort((a, b) => a - b);

  return {
    algorithm,
    rps: Number((TOTAL_REQUESTS / elapsedSec).toFixed(1)),
    allowed,
    rateLimited,
    errors,
    p50: Number(percentile(latencies, 0.5).toFixed(2)),
    p95: Number(percentile(latencies, 0.95).toFixed(2)),
    p99: Number(percentile(latencies, 0.99).toFixed(2)),
  };
}

async function main() {
  console.log(`\nPulse Gateway Benchmark -> ${BASE_URL}`);
  console.log(`Workload: ${TOTAL_REQUESTS} requests | concurrency=${CONCURRENCY}\n`);

  const rows = [];
  for (const alg of ALGORITHMS) {
    rows.push(await runSuite(alg));
  }

  console.table(rows);
}

main().catch((err) => {
  console.error('Benchmark failed:', err.message);
  process.exit(1);
});
