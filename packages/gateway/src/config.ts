import { z } from 'zod';
import type { CircuitBreakerConfig, RateLimitConfig, StoreMode } from './types.js';

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  STORE_MODE: z.enum(['memory', 'redis']).default('memory'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  RATE_LIMIT_ALGORITHM: z
    .enum(['token_bucket', 'sliding_window', 'fixed_window'])
    .default('token_bucket'),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().min(1).default(25),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(10000),
  RATE_LIMIT_BURST_CAPACITY: z.coerce.number().int().min(1).default(25),
  RATE_LIMIT_REFILL_PER_SEC: z.coerce.number().positive().default(2.5),
  CB_FAILURE_THRESHOLD: z.coerce.number().int().min(1).default(5),
  CB_FAILURE_RATE_THRESHOLD: z.coerce.number().min(0.05).max(1).default(0.5),
  CB_MIN_REQUESTS: z.coerce.number().int().min(1).default(6),
  CB_RESET_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10000),
  CB_HALF_OPEN_MAX_PROBES: z.coerce.number().int().min(1).default(3),
  UPSTREAM_TARGET: z.string().default('simulator'),
});

export interface AppConfig {
  port: number;
  host: string;
  nodeEnv: 'development' | 'production' | 'test';
  storeMode: StoreMode;
  redisUrl: string;
  upstreamTarget: string;
  rateLimit: RateLimitConfig;
  circuitBreaker: CircuitBreakerConfig;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(env);
  return {
    port: parsed.PORT,
    host: parsed.HOST,
    nodeEnv: parsed.NODE_ENV,
    storeMode: parsed.STORE_MODE,
    redisUrl: parsed.REDIS_URL,
    upstreamTarget: parsed.UPSTREAM_TARGET,
    rateLimit: {
      algorithm: parsed.RATE_LIMIT_ALGORITHM,
      maxRequests: parsed.RATE_LIMIT_MAX_REQUESTS,
      windowMs: parsed.RATE_LIMIT_WINDOW_MS,
      burstCapacity: parsed.RATE_LIMIT_BURST_CAPACITY,
      refillPerSec: parsed.RATE_LIMIT_REFILL_PER_SEC,
    },
    circuitBreaker: {
      failureThreshold: parsed.CB_FAILURE_THRESHOLD,
      failureRateThreshold: parsed.CB_FAILURE_RATE_THRESHOLD,
      minRequests: parsed.CB_MIN_REQUESTS,
      resetTimeoutMs: parsed.CB_RESET_TIMEOUT_MS,
      halfOpenMaxProbes: parsed.CB_HALF_OPEN_MAX_PROBES,
      rollingWindowSize: 20,
    },
  };
}
