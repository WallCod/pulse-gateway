export type RateLimitAlgorithm = 'token_bucket' | 'sliding_window' | 'fixed_window';
export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';
export type RequestOutcome = 'allowed' | 'rate_limited' | 'circuit_open' | 'upstream_error';

export interface RateLimitConfig {
  algorithm: RateLimitAlgorithm;
  maxRequests: number;
  windowMs: number;
  burstCapacity: number;
  refillPerSec: number;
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

export interface CircuitBreakerConfig {
  minRequests: number;
  failureThreshold: number;
  failureRateThreshold: number;
  resetTimeoutMs: number;
  halfOpenMaxProbes: number;
  rollingWindowSize: number;
}

export interface UpstreamChaosConfig {
  errorRate: number;
  baseLatencyMs: number;
  jitterMs: number;
  down: boolean;
}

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
  storeMode: 'memory' | 'redis';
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
