export type RateLimitAlgorithm = 'token_bucket' | 'sliding_window' | 'fixed_window';

export type StoreMode = 'memory' | 'redis';

export interface RateLimitConfig {
  algorithm: RateLimitAlgorithm;
  /** Max requests per window (used by sliding_window and fixed_window) */
  maxRequests: number;
  /** Window duration in milliseconds */
  windowMs: number;
  /** Bucket capacity (used by token_bucket) */
  burstCapacity: number;
  /** Tokens refilled per second (used by token_bucket) */
  refillPerSec: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  algorithm: RateLimitAlgorithm;
  limit: number;
  remaining: number;
  /** Unix epoch timestamp (seconds) when the limit resets or next token is available */
  resetAtSec: number;
  /** Suggested wait time in milliseconds when rejected */
  retryAfterMs: number;
}

export interface RateLimitStore {
  readonly mode: StoreMode;
  consume(key: string, config: RateLimitConfig, nowMs?: number): Promise<RateLimitDecision>;
  reset(key?: string): Promise<void>;
  isHealthy(): Promise<boolean>;
  close(): Promise<void>;
}

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerConfig {
  /** Minimum requests in the rolling window before evaluating failure rate */
  minRequests: number;
  /** Consecutive failures that trip the breaker immediately */
  failureThreshold: number;
  /** Error rate ratio (0..1) that trips the breaker once minRequests is reached */
  failureRateThreshold: number;
  /** Milliseconds to keep the circuit OPEN before transitioning to HALF_OPEN */
  resetTimeoutMs: number;
  /** Number of successful probes required in HALF_OPEN to close the circuit */
  halfOpenMaxProbes: number;
  /** Rolling window size (number of recent outcomes kept for failure-rate calculation) */
  rollingWindowSize: number;
}

export interface CircuitTransition {
  from: CircuitState;
  to: CircuitState;
  reason: string;
  at: number;
}

export interface CircuitBreakerSnapshot {
  state: CircuitState;
  consecutiveFailures: number;
  halfOpenSuccesses: number;
  halfOpenInFlight: number;
  failureRate: number;
  windowSamples: number;
  openedAt: number | null;
  nextAttemptAt: number | null;
  totalShortCircuits: number;
  transitions: CircuitTransition[];
}

export interface UpstreamChaosConfig {
  /** Probability of synthetic 500 error (0..1) */
  errorRate: number;
  /** Base artificial latency in ms */
  baseLatencyMs: number;
  /** Random jitter added on top of base latency in ms */
  jitterMs: number;
  /** Hard outage toggle — returns 503 immediately */
  down: boolean;
}

export type RequestOutcome = 'allowed' | 'rate_limited' | 'circuit_open' | 'upstream_error';

export interface TelemetryEvent {
  id: string;
  timestamp: number;
  method: string;
  path: string;
  clientKey: string;
  statusCode: number;
  outcome: RequestOutcome;
  algorithm: RateLimitAlgorithm;
  circuitState: CircuitState;
  latencyMs: number;
  remaining: number;
}

export interface TimeSeriesBucket {
  ts: number;
  allowed: number;
  rateLimited: number;
  circuitOpen: number;
  upstreamError: number;
  avgLatencyMs: number;
}

export interface GatewayStatsSnapshot {
  uptimeSec: number;
  storeMode: StoreMode;
  redisConnected: boolean;
  totals: {
    requests: number;
    allowed: number;
    rateLimited: number;
    circuitOpen: number;
    upstreamError: number;
  };
  rps: number;
  latency: {
    p50: number;
    p95: number;
    p99: number;
    avg: number;
  };
  rateLimitConfig: RateLimitConfig;
  circuitBreaker: CircuitBreakerSnapshot;
  circuitBreakerConfig: CircuitBreakerConfig;
  chaos: UpstreamChaosConfig;
  series: TimeSeriesBucket[];
  recentEvents: TelemetryEvent[];
}
