import { EventEmitter } from 'node:events';
import type {
  CircuitState,
  RateLimitAlgorithm,
  TelemetryEvent,
  TimeSeriesBucket,
} from '../types.js';

const LATENCY_BUCKETS_SEC = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5];

interface InternalBucket extends TimeSeriesBucket {
  latencySum: number;
  count: number;
}

export class TelemetryCollector {
  private readonly startedAt = Date.now();
  private readonly emitter = new EventEmitter();
  private readonly recentEvents: TelemetryEvent[] = [];
  private readonly latencySamples: number[] = [];
  private readonly buckets = new Map<number, InternalBucket>();

  private totalRequests = 0;
  private totalAllowed = 0;
  private totalRateLimited = 0;
  private totalCircuitOpen = 0;
  private totalUpstreamError = 0;

  // Prometheus histogram state
  private readonly histCounts = new Array<number>(LATENCY_BUCKETS_SEC.length).fill(0);
  private histInfCount = 0;
  private histSumSec = 0;

  private readonly algorithmCounts: Record<RateLimitAlgorithm, { allowed: number; rejected: number }> = {
    token_bucket: { allowed: 0, rejected: 0 },
    sliding_window: { allowed: 0, rejected: 0 },
    fixed_window: { allowed: 0, rejected: 0 },
  };

  constructor() {
    this.emitter.setMaxListeners(100);
  }

  public record(event: TelemetryEvent): void {
    this.totalRequests += 1;

    switch (event.outcome) {
      case 'allowed':
        this.totalAllowed += 1;
        this.algorithmCounts[event.algorithm].allowed += 1;
        break;
      case 'rate_limited':
        this.totalRateLimited += 1;
        this.algorithmCounts[event.algorithm].rejected += 1;
        break;
      case 'circuit_open':
        this.totalCircuitOpen += 1;
        this.algorithmCounts[event.algorithm].allowed += 1;
        break;
      case 'upstream_error':
        this.totalUpstreamError += 1;
        this.algorithmCounts[event.algorithm].allowed += 1;
        break;
    }

    // Histogram update
    const sec = event.latencyMs / 1000;
    this.histSumSec += sec;
    this.histInfCount += 1;
    for (let i = 0; i < LATENCY_BUCKETS_SEC.length; i += 1) {
      if (sec <= LATENCY_BUCKETS_SEC[i]) {
        this.histCounts[i] += 1;
      }
    }

    // Ring buffer for percentile computation (last 500 samples)
    this.latencySamples.push(event.latencyMs);
    if (this.latencySamples.length > 500) {
      this.latencySamples.shift();
    }

    // Recent event log (last 60 events)
    this.recentEvents.unshift(event);
    if (this.recentEvents.length > 60) {
      this.recentEvents.pop();
    }

    // Per-second time-series bucket (keep 60s window)
    const secTs = Math.floor(event.timestamp / 1000) * 1000;
    let bucket = this.buckets.get(secTs);
    if (!bucket) {
      bucket = {
        ts: secTs,
        allowed: 0,
        rateLimited: 0,
        circuitOpen: 0,
        upstreamError: 0,
        avgLatencyMs: 0,
        latencySum: 0,
        count: 0,
      };
      this.buckets.set(secTs, bucket);
    }

    if (event.outcome === 'allowed') bucket.allowed += 1;
    else if (event.outcome === 'rate_limited') bucket.rateLimited += 1;
    else if (event.outcome === 'circuit_open') bucket.circuitOpen += 1;
    else bucket.upstreamError += 1;

    bucket.count += 1;
    bucket.latencySum += event.latencyMs;
    bucket.avgLatencyMs = Number((bucket.latencySum / bucket.count).toFixed(2));

    this.pruneOldBuckets(secTs);
    this.emitter.emit('event', event);
  }

  public subscribe(listener: (event: TelemetryEvent) => void): () => void {
    this.emitter.on('event', listener);
    return () => {
      this.emitter.off('event', listener);
    };
  }

  public reset(): void {
    this.totalRequests = 0;
    this.totalAllowed = 0;
    this.totalRateLimited = 0;
    this.totalCircuitOpen = 0;
    this.totalUpstreamError = 0;
    this.recentEvents.length = 0;
    this.latencySamples.length = 0;
    this.buckets.clear();
    this.histCounts.fill(0);
    this.histInfCount = 0;
    this.histSumSec = 0;
    for (const alg of Object.keys(this.algorithmCounts) as RateLimitAlgorithm[]) {
      this.algorithmCounts[alg] = { allowed: 0, rejected: 0 };
    }
  }

  public getUptimeSec(): number {
    return Math.floor((Date.now() - this.startedAt) / 1000);
  }

  public getTotals() {
    return {
      requests: this.totalRequests,
      allowed: this.totalAllowed,
      rateLimited: this.totalRateLimited,
      circuitOpen: this.totalCircuitOpen,
      upstreamError: this.totalUpstreamError,
    };
  }

  public getLatencyPercentiles() {
    if (this.latencySamples.length === 0) {
      return { p50: 0, p95: 0, p99: 0, avg: 0 };
    }
    const sorted = [...this.latencySamples].sort((a, b) => a - b);
    const avg = sorted.reduce((acc, v) => acc + v, 0) / sorted.length;
    return {
      p50: Number(percentile(sorted, 0.5).toFixed(2)),
      p95: Number(percentile(sorted, 0.95).toFixed(2)),
      p99: Number(percentile(sorted, 0.99).toFixed(2)),
      avg: Number(avg.toFixed(2)),
    };
  }

  public getTimeSeries(windowSec = 30): TimeSeriesBucket[] {
    const nowSec = Math.floor(Date.now() / 1000) * 1000;
    this.pruneOldBuckets(nowSec);
    const result: TimeSeriesBucket[] = [];
    for (let i = windowSec - 1; i >= 0; i -= 1) {
      const ts = nowSec - i * 1000;
      const b = this.buckets.get(ts);
      result.push(
        b
          ? {
              ts: b.ts,
              allowed: b.allowed,
              rateLimited: b.rateLimited,
              circuitOpen: b.circuitOpen,
              upstreamError: b.upstreamError,
              avgLatencyMs: b.avgLatencyMs,
            }
          : {
              ts,
              allowed: 0,
              rateLimited: 0,
              circuitOpen: 0,
              upstreamError: 0,
              avgLatencyMs: 0,
            },
      );
    }
    return result;
  }

  public getCurrentRps(): number {
    const series = this.getTimeSeries(5);
    const sum = series.reduce(
      (acc, b) => acc + b.allowed + b.rateLimited + b.circuitOpen + b.upstreamError,
      0,
    );
    return Number((sum / 5).toFixed(1));
  }

  public getRecentEvents(): TelemetryEvent[] {
    return [...this.recentEvents];
  }

  /**
   * Renders Prometheus text exposition format (0.0.4) with zero external dependencies.
   */
  public toPrometheusText(circuitState: CircuitState): string {
    const stateNum = circuitState === 'CLOSED' ? 0 : circuitState === 'HALF_OPEN' ? 1 : 2;
    const lines: string[] = [
      '# HELP pulse_gateway_requests_total Total HTTP requests processed by Pulse Gateway.',
      '# TYPE pulse_gateway_requests_total counter',
      `pulse_gateway_requests_total{outcome="allowed"} ${this.totalAllowed}`,
      `pulse_gateway_requests_total{outcome="rate_limited"} ${this.totalRateLimited}`,
      `pulse_gateway_requests_total{outcome="circuit_open"} ${this.totalCircuitOpen}`,
      `pulse_gateway_requests_total{outcome="upstream_error"} ${this.totalUpstreamError}`,
      '',
      '# HELP pulse_rate_limit_decisions_total Rate limiter decisions partitioned by algorithm.',
      '# TYPE pulse_rate_limit_decisions_total counter',
    ];

    for (const alg of Object.keys(this.algorithmCounts) as RateLimitAlgorithm[]) {
      lines.push(
        `pulse_rate_limit_decisions_total{algorithm="${alg}",decision="allowed"} ${this.algorithmCounts[alg].allowed}`,
      );
      lines.push(
        `pulse_rate_limit_decisions_total{algorithm="${alg}",decision="rejected"} ${this.algorithmCounts[alg].rejected}`,
      );
    }

    lines.push(
      '',
      '# HELP pulse_circuit_breaker_state Current circuit breaker state (0=CLOSED, 1=HALF_OPEN, 2=OPEN).',
      '# TYPE pulse_circuit_breaker_state gauge',
      `pulse_circuit_breaker_state ${stateNum}`,
      '',
      '# HELP pulse_gateway_request_duration_seconds End-to-end gateway latency histogram.',
      '# TYPE pulse_gateway_request_duration_seconds histogram',
    );

    for (let i = 0; i < LATENCY_BUCKETS_SEC.length; i += 1) {
      lines.push(
        `pulse_gateway_request_duration_seconds_bucket{le="${LATENCY_BUCKETS_SEC[i]}"} ${this.histCounts[i]}`,
      );
    }
    lines.push(
      `pulse_gateway_request_duration_seconds_bucket{le="+Inf"} ${this.histInfCount}`,
      `pulse_gateway_request_duration_seconds_sum ${this.histSumSec.toFixed(6)}`,
      `pulse_gateway_request_duration_seconds_count ${this.histInfCount}`,
      '',
      '# HELP pulse_gateway_uptime_seconds Gateway process uptime in seconds.',
      '# TYPE pulse_gateway_uptime_seconds gauge',
      `pulse_gateway_uptime_seconds ${this.getUptimeSec()}`,
      '',
    );

    return lines.join('\n');
  }

  private pruneOldBuckets(nowSec: number): void {
    const cutoff = nowSec - 65_000;
    for (const ts of this.buckets.keys()) {
      if (ts < cutoff) {
        this.buckets.delete(ts);
      }
    }
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return sorted[idx];
}
