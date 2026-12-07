import type { RateLimitConfig, RateLimitDecision, RateLimitStore } from '../types.js';

interface TokenBucketState {
  tokens: number;
  lastRefillMs: number;
}

interface FixedWindowState {
  windowId: number;
  count: number;
}

/**
 * Zero-dependency in-memory rate limit store.
 * Mirrors the exact semantics of the Redis Lua scripts so local development,
 * unit tests, and Redis-less demos behave identically.
 */
export class MemoryRateLimitStore implements RateLimitStore {
  public readonly mode = 'memory' as const;

  private readonly buckets = new Map<string, TokenBucketState>();
  private readonly slidingLogs = new Map<string, number[]>();
  private readonly fixedWindows = new Map<string, FixedWindowState>();

  public async consume(
    key: string,
    config: RateLimitConfig,
    nowMs: number = Date.now(),
  ): Promise<RateLimitDecision> {
    switch (config.algorithm) {
      case 'token_bucket':
        return this.consumeTokenBucket(key, config, nowMs);
      case 'sliding_window':
        return this.consumeSlidingWindow(key, config, nowMs);
      case 'fixed_window':
        return this.consumeFixedWindow(key, config, nowMs);
    }
  }

  public async reset(key?: string): Promise<void> {
    if (!key) {
      this.buckets.clear();
      this.slidingLogs.clear();
      this.fixedWindows.clear();
      return;
    }
    this.buckets.delete(key);
    this.slidingLogs.delete(key);
    this.fixedWindows.delete(key);
  }

  public async isHealthy(): Promise<boolean> {
    return true;
  }

  public async close(): Promise<void> {
    await this.reset();
  }

  private consumeTokenBucket(
    key: string,
    config: RateLimitConfig,
    nowMs: number,
  ): RateLimitDecision {
    const capacity = Math.max(1, config.burstCapacity);
    const refillPerMs = Math.max(0.0001, config.refillPerSec / 1000);

    let state = this.buckets.get(key);
    if (!state) {
      state = { tokens: capacity, lastRefillMs: nowMs };
    } else {
      const elapsed = Math.max(0, nowMs - state.lastRefillMs);
      state.tokens = Math.min(capacity, state.tokens + elapsed * refillPerMs);
      state.lastRefillMs = nowMs;
    }

    let allowed = false;
    let retryAfterMs = 0;

    if (state.tokens >= 1) {
      state.tokens -= 1;
      allowed = true;
    } else {
      retryAfterMs = Math.ceil((1 - state.tokens) / refillPerMs);
    }

    this.buckets.set(key, state);

    const fullRefillMs = Math.ceil((capacity - state.tokens) / refillPerMs);
    return {
      allowed,
      algorithm: 'token_bucket',
      limit: capacity,
      remaining: Math.floor(state.tokens),
      resetAtSec: Math.ceil((nowMs + fullRefillMs) / 1000),
      retryAfterMs,
    };
  }

  private consumeSlidingWindow(
    key: string,
    config: RateLimitConfig,
    nowMs: number,
  ): RateLimitDecision {
    const limit = Math.max(1, config.maxRequests);
    const windowMs = Math.max(1000, config.windowMs);
    const cutoff = nowMs - windowMs;

    const existing = this.slidingLogs.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length < limit) {
      active.push(nowMs);
      this.slidingLogs.set(key, active);
      return {
        allowed: true,
        algorithm: 'sliding_window',
        limit,
        remaining: limit - active.length,
        resetAtSec: Math.ceil((nowMs + windowMs) / 1000),
        retryAfterMs: 0,
      };
    }

    this.slidingLogs.set(key, active);
    const oldest = active[0] ?? nowMs;
    const resetAtMs = oldest + windowMs;
    return {
      allowed: false,
      algorithm: 'sliding_window',
      limit,
      remaining: 0,
      resetAtSec: Math.ceil(resetAtMs / 1000),
      retryAfterMs: Math.max(1, resetAtMs - nowMs),
    };
  }

  private consumeFixedWindow(
    key: string,
    config: RateLimitConfig,
    nowMs: number,
  ): RateLimitDecision {
    const limit = Math.max(1, config.maxRequests);
    const windowMs = Math.max(1000, config.windowMs);
    const windowId = Math.floor(nowMs / windowMs);
    const windowEndMs = (windowId + 1) * windowMs;

    let state = this.fixedWindows.get(key);
    if (!state || state.windowId !== windowId) {
      state = { windowId, count: 0 };
    }

    state.count += 1;
    this.fixedWindows.set(key, state);

    const allowed = state.count <= limit;
    return {
      allowed,
      algorithm: 'fixed_window',
      limit,
      remaining: allowed ? limit - state.count : 0,
      resetAtSec: Math.ceil(windowEndMs / 1000),
      retryAfterMs: allowed ? 0 : Math.max(1, windowEndMs - nowMs),
    };
  }
}
