import crypto from 'node:crypto';
import { Redis } from 'ioredis';
import type { RateLimitConfig, RateLimitDecision, RateLimitStore } from '../types.js';
import { FIXED_WINDOW_LUA, SLIDING_WINDOW_LUA, TOKEN_BUCKET_LUA } from './lua-scripts.js';

export class RedisRateLimitStore implements RateLimitStore {
  public readonly mode = 'redis' as const;
  private readonly redis: Redis;
  private readonly prefix: string;

  constructor(redisUrl: string, prefix = 'pulse:rl') {
    this.prefix = prefix;
    this.redis = new Redis(redisUrl, {
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
      lazyConnect: false,
    });
  }

  public async consume(
    key: string,
    config: RateLimitConfig,
    nowMs: number = Date.now(),
  ): Promise<RateLimitDecision> {
    if (config.algorithm === 'token_bucket') {
      const redisKey = `${this.prefix}:tb:${key}`;
      const capacity = Math.max(1, config.burstCapacity);
      const refillPerMs = Math.max(0.0001, config.refillPerSec / 1000);
      const raw = (await this.redis.eval(
        TOKEN_BUCKET_LUA,
        1,
        redisKey,
        capacity,
        refillPerMs,
        nowMs,
        1,
      )) as [number, number, number, number];

      return {
        allowed: raw[0] === 1,
        algorithm: 'token_bucket',
        limit: capacity,
        remaining: Math.max(0, Number(raw[1])),
        retryAfterMs: Math.max(0, Number(raw[2])),
        resetAtSec: Math.ceil(Number(raw[3]) / 1000),
      };
    }

    if (config.algorithm === 'sliding_window') {
      const redisKey = `${this.prefix}:sw:${key}`;
      const limit = Math.max(1, config.maxRequests);
      const windowMs = Math.max(1000, config.windowMs);
      const member = `${nowMs}:${crypto.randomUUID()}`;
      const raw = (await this.redis.eval(
        SLIDING_WINDOW_LUA,
        1,
        redisKey,
        limit,
        windowMs,
        nowMs,
        member,
      )) as [number, number, number, number];

      return {
        allowed: raw[0] === 1,
        algorithm: 'sliding_window',
        limit,
        remaining: Math.max(0, Number(raw[1])),
        retryAfterMs: Math.max(0, Number(raw[2])),
        resetAtSec: Math.ceil(Number(raw[3]) / 1000),
      };
    }

    const limit = Math.max(1, config.maxRequests);
    const windowMs = Math.max(1000, config.windowMs);
    const windowId = Math.floor(nowMs / windowMs);
    const windowEndMs = (windowId + 1) * windowMs;
    const redisKey = `${this.prefix}:fw:${key}:${windowId}`;
    const raw = (await this.redis.eval(
      FIXED_WINDOW_LUA,
      1,
      redisKey,
      limit,
      windowMs,
      nowMs,
      windowEndMs,
    )) as [number, number, number, number];

    return {
      allowed: raw[0] === 1,
      algorithm: 'fixed_window',
      limit,
      remaining: Math.max(0, Number(raw[1])),
      retryAfterMs: Math.max(0, Number(raw[2])),
      resetAtSec: Math.ceil(Number(raw[3]) / 1000),
    };
  }

  public async reset(key?: string): Promise<void> {
    const pattern = key ? `${this.prefix}:*:${key}*` : `${this.prefix}:*`;
    let cursor = '0';
    do {
      const [nextCursor, keys] = await this.redis.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
      cursor = nextCursor;
      if (keys.length > 0) {
        await this.redis.del(...keys);
      }
    } while (cursor !== '0');
  }

  public async isHealthy(): Promise<boolean> {
    try {
      const pong = await this.redis.ping();
      return pong === 'PONG';
    } catch {
      return false;
    }
  }

  public async close(): Promise<void> {
    await this.redis.quit();
  }
}
