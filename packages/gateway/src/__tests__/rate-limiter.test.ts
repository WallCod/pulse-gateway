import { describe, expect, it } from 'vitest';
import { MemoryRateLimitStore } from '../rate-limiter/memory-store.js';
import type { RateLimitConfig } from '../types.js';

describe('MemoryRateLimitStore — Rate Limiting Algorithms', () => {
  it('Token Bucket: allows burst up to capacity, rejects excess, and refills smoothly', async () => {
    const store = new MemoryRateLimitStore();
    const cfg: RateLimitConfig = {
      algorithm: 'token_bucket',
      maxRequests: 3,
      windowMs: 1000,
      burstCapacity: 3,
      refillPerSec: 2, // 1 token every 500ms
    };

    const t0 = 1_000_000;
    expect((await store.consume('client-a', cfg, t0)).allowed).toBe(true);
    expect((await store.consume('client-a', cfg, t0)).allowed).toBe(true);
    const third = await store.consume('client-a', cfg, t0);
    expect(third.allowed).toBe(true);
    expect(third.remaining).toBe(0);

    // 4th immediate request must be rejected
    const fourth = await store.consume('client-a', cfg, t0);
    expect(fourth.allowed).toBe(false);
    expect(fourth.retryAfterMs).toBeGreaterThanOrEqual(450);

    // After 500ms, exactly 1 token refilled
    const afterRefill = await store.consume('client-a', cfg, t0 + 500);
    expect(afterRefill.allowed).toBe(true);
    expect((await store.consume('client-a', cfg, t0 + 500)).allowed).toBe(false);
  });

  it('Sliding Window: prevents boundary spikes across rolling time boundaries', async () => {
    const store = new MemoryRateLimitStore();
    const cfg: RateLimitConfig = {
      algorithm: 'sliding_window',
      maxRequests: 2,
      windowMs: 1000,
      burstCapacity: 2,
      refillPerSec: 2,
    };

    // Two requests right before the 1000ms mark
    expect((await store.consume('client-b', cfg, 900)).allowed).toBe(true);
    expect((await store.consume('client-b', cfg, 950)).allowed).toBe(true);

    // At 1050ms, both 900 and 950 are still inside the [50, 1050] rolling window -> rejected
    const spike = await store.consume('client-b', cfg, 1050);
    expect(spike.allowed).toBe(false);
    expect(spike.retryAfterMs).toBe(850);

    // At 1901ms, the 900ms entry has expired -> allowed
    const recovered = await store.consume('client-b', cfg, 1901);
    expect(recovered.allowed).toBe(true);
  });

  it('Fixed Window: resets counter strictly at window boundary', async () => {
    const store = new MemoryRateLimitStore();
    const cfg: RateLimitConfig = {
      algorithm: 'fixed_window',
      maxRequests: 2,
      windowMs: 1000,
      burstCapacity: 2,
      refillPerSec: 2,
    };

    expect((await store.consume('client-c', cfg, 900)).allowed).toBe(true);
    expect((await store.consume('client-c', cfg, 950)).allowed).toBe(true);
    expect((await store.consume('client-c', cfg, 990)).allowed).toBe(false);

    // Next fixed window starts at 1000ms -> allowed immediately
    expect((await store.consume('client-c', cfg, 1000)).allowed).toBe(true);
  });

  it('isolates quotas independently per client key', async () => {
    const store = new MemoryRateLimitStore();
    const cfg: RateLimitConfig = {
      algorithm: 'token_bucket',
      maxRequests: 1,
      windowMs: 1000,
      burstCapacity: 1,
      refillPerSec: 1,
    };

    expect((await store.consume('tenant-1', cfg, 1000)).allowed).toBe(true);
    expect((await store.consume('tenant-1', cfg, 1000)).allowed).toBe(false);
    expect((await store.consume('tenant-2', cfg, 1000)).allowed).toBe(true);
  });
});
