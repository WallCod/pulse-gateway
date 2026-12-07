import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type Express, type Request, type Response } from 'express';
import helmet from 'helmet';
import { z } from 'zod';
import { CircuitBreaker, CircuitOpenError } from './circuit-breaker/circuit-breaker.js';
import { TelemetryCollector } from './observability/telemetry.js';
import { MemoryRateLimitStore } from './rate-limiter/memory-store.js';
import type {
  CircuitBreakerConfig,
  GatewayStatsSnapshot,
  RateLimitConfig,
  RateLimitStore,
  TelemetryEvent,
} from './types.js';
import { UpstreamError, UpstreamService } from './upstream/simulator.js';

export interface GatewayAppOptions {
  store?: RateLimitStore;
  rateLimitConfig?: Partial<RateLimitConfig>;
  circuitBreakerConfig?: Partial<CircuitBreakerConfig>;
  upstreamTarget?: string;
  clock?: () => number;
}

const rateLimitUpdateSchema = z.object({
  algorithm: z.enum(['token_bucket', 'sliding_window', 'fixed_window']).optional(),
  maxRequests: z.number().int().min(1).max(10_000).optional(),
  windowMs: z.number().int().min(1000).max(3_600_000).optional(),
  burstCapacity: z.number().int().min(1).max(10_000).optional(),
  refillPerSec: z.number().min(0.1).max(10_000).optional(),
});

const circuitBreakerUpdateSchema = z.object({
  failureThreshold: z.number().int().min(1).max(100).optional(),
  failureRateThreshold: z.number().min(0.05).max(1).optional(),
  minRequests: z.number().int().min(1).max(100).optional(),
  resetTimeoutMs: z.number().int().min(1000).max(300_000).optional(),
  halfOpenMaxProbes: z.number().int().min(1).max(20).optional(),
});

const forceCircuitSchema = z.object({
  state: z.enum(['CLOSED', 'OPEN', 'HALF_OPEN']),
});

const chaosUpdateSchema = z.object({
  errorRate: z.number().min(0).max(1).optional(),
  baseLatencyMs: z.number().min(0).max(5000).optional(),
  jitterMs: z.number().min(0).max(3000).optional(),
  down: z.boolean().optional(),
});

export interface GatewayRuntime {
  app: Express;
  store: RateLimitStore;
  circuitBreaker: CircuitBreaker;
  telemetry: TelemetryCollector;
  upstream: UpstreamService;
}

export function createGatewayApp(options: GatewayAppOptions = {}): GatewayRuntime {
  const app = express();
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: false,
    }),
  );
  app.use(cors());
  app.use(express.json({ limit: '256kb' }));

  const store: RateLimitStore = options.store ?? new MemoryRateLimitStore();
  let rateLimitConfig: RateLimitConfig = {
    algorithm: options.rateLimitConfig?.algorithm ?? 'token_bucket',
    maxRequests: options.rateLimitConfig?.maxRequests ?? 25,
    windowMs: options.rateLimitConfig?.windowMs ?? 10_000,
    burstCapacity: options.rateLimitConfig?.burstCapacity ?? 25,
    refillPerSec: options.rateLimitConfig?.refillPerSec ?? 2.5,
  };

  const circuitBreaker = new CircuitBreaker(
    {
      failureThreshold: options.circuitBreakerConfig?.failureThreshold ?? 5,
      failureRateThreshold: options.circuitBreakerConfig?.failureRateThreshold ?? 0.5,
      minRequests: options.circuitBreakerConfig?.minRequests ?? 6,
      resetTimeoutMs: options.circuitBreakerConfig?.resetTimeoutMs ?? 10_000,
      halfOpenMaxProbes: options.circuitBreakerConfig?.halfOpenMaxProbes ?? 3,
      rollingWindowSize: options.circuitBreakerConfig?.rollingWindowSize ?? 20,
    },
    options.clock,
  );

  const telemetry = new TelemetryCollector();
  const upstream = new UpstreamService(options.upstreamTarget ?? 'simulator');

  async function buildSnapshot(): Promise<GatewayStatsSnapshot> {
    const healthy = await store.isHealthy();
    return {
      uptimeSec: telemetry.getUptimeSec(),
      storeMode: store.mode,
      redisConnected: store.mode === 'redis' && healthy,
      totals: telemetry.getTotals(),
      rps: telemetry.getCurrentRps(),
      latency: telemetry.getLatencyPercentiles(),
      rateLimitConfig: { ...rateLimitConfig },
      circuitBreaker: circuitBreaker.getSnapshot(),
      circuitBreakerConfig: circuitBreaker.getConfig(),
      chaos: upstream.getChaosConfig(),
      series: telemetry.getTimeSeries(30),
      recentEvents: telemetry.getRecentEvents(),
    };
  }

  // Health probe
  app.get('/health', async (_req: Request, res: Response) => {
    const storeHealthy = await store.isHealthy();
    res.status(storeHealthy ? 200 : 503).json({
      status: storeHealthy ? 'ok' : 'degraded',
      storeMode: store.mode,
      circuitState: circuitBreaker.getState(),
      uptimeSec: telemetry.getUptimeSec(),
    });
  });

  // Prometheus text exposition endpoint
  app.get('/metrics', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(telemetry.toPrometheusText(circuitBreaker.getState()));
  });

  // Control plane snapshot
  app.get('/api/stats', async (_req: Request, res: Response) => {
    res.json(await buildSnapshot());
  });

  // Real-time Server-Sent Events stream for the dashboard
  app.get('/api/events', async (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendSnapshot = async () => {
      if (res.writableEnded) return;
      const snapshot = await buildSnapshot();
      res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
    };

    await sendSnapshot();

    const unsubscribe = telemetry.subscribe((event: TelemetryEvent) => {
      if (res.writableEnded) return;
      res.write(`event: traffic\ndata: ${JSON.stringify(event)}\n\n`);
    });

    const interval = setInterval(() => {
      void sendSnapshot();
    }, 1000);

    req.on('close', () => {
      clearInterval(interval);
      unsubscribe();
      res.end();
    });
  });

  // Update rate limiter config live
  app.put('/api/config/rate-limit', async (req: Request, res: Response) => {
    const parsed = rateLimitUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid rate limit configuration', details: parsed.error.flatten() });
      return;
    }
    rateLimitConfig = { ...rateLimitConfig, ...parsed.data };
    await store.reset();
    res.json({ rateLimitConfig });
  });

  // Update circuit breaker config live
  app.put('/api/config/circuit-breaker', (req: Request, res: Response) => {
    const parsed = circuitBreakerUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid circuit breaker configuration', details: parsed.error.flatten() });
      return;
    }
    const updated = circuitBreaker.updateConfig(parsed.data);
    res.json({ circuitBreakerConfig: updated });
  });

  // Force circuit breaker state (for chaos demos / operator intervention)
  app.post('/api/circuit-breaker/force', (req: Request, res: Response) => {
    const parsed = forceCircuitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid state', details: parsed.error.flatten() });
      return;
    }
    circuitBreaker.forceState(parsed.data.state);
    res.json({ circuitBreaker: circuitBreaker.getSnapshot() });
  });

  // Update upstream chaos parameters
  app.put('/api/config/chaos', (req: Request, res: Response) => {
    const parsed = chaosUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid chaos configuration', details: parsed.error.flatten() });
      return;
    }
    const chaos = upstream.updateChaosConfig(parsed.data);
    res.json({ chaos });
  });

  // Reset all buckets, circuit breaker, chaos and telemetry
  app.post('/api/reset', async (_req: Request, res: Response) => {
    await store.reset();
    circuitBreaker.reset();
    upstream.resetChaos();
    telemetry.reset();
    res.json(await buildSnapshot());
  });

  // Protected API Gateway Proxy Route
  app.all('/proxy/*splat', async (req: Request, res: Response) => {
    const started = performance.now();
    const requestId = (req.headers['x-request-id'] as string) || crypto.randomUUID();
    const clientKey =
      (req.headers['x-api-key'] as string)?.trim() ||
      (req.headers['x-client-id'] as string)?.trim() ||
      req.ip ||
      'anonymous';

    const targetPath = req.path.replace(/^\/proxy/, '') || '/';
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-RateLimit-Algorithm', rateLimitConfig.algorithm);

    // 1. Distributed Rate Limiter check
    const decision = await store.consume(clientKey, rateLimitConfig);
    res.setHeader('X-RateLimit-Limit', String(decision.limit));
    res.setHeader('X-RateLimit-Remaining', String(decision.remaining));
    res.setHeader('X-RateLimit-Reset', String(decision.resetAtSec));

    if (!decision.allowed) {
      const retryAfterSec = Math.max(1, Math.ceil(decision.retryAfterMs / 1000));
      const circuitState = circuitBreaker.getState();
      res.setHeader('Retry-After', String(retryAfterSec));
      res.setHeader('X-Circuit-State', circuitState);

      const latencyMs = Number((performance.now() - started).toFixed(2));
      telemetry.record({
        id: requestId,
        timestamp: Date.now(),
        method: req.method,
        path: targetPath,
        clientKey,
        statusCode: 429,
        outcome: 'rate_limited',
        algorithm: decision.algorithm,
        circuitState,
        latencyMs,
        remaining: 0,
      });

      res.status(429).json({
        error: 'Too Many Requests',
        algorithm: decision.algorithm,
        retryAfterMs: decision.retryAfterMs,
        requestId,
      });
      return;
    }

    // 2. Circuit Breaker + Upstream execution
    try {
      const upstreamRes = await circuitBreaker.execute(() =>
        upstream.forward(req.method, targetPath, requestId),
      );

      const circuitState = circuitBreaker.getState();
      res.setHeader('X-Circuit-State', circuitState);
      const latencyMs = Number((performance.now() - started).toFixed(2));

      telemetry.record({
        id: requestId,
        timestamp: Date.now(),
        method: req.method,
        path: targetPath,
        clientKey,
        statusCode: upstreamRes.status,
        outcome: 'allowed',
        algorithm: decision.algorithm,
        circuitState,
        latencyMs,
        remaining: decision.remaining,
      });

      res.status(upstreamRes.status).json({
        gateway: {
          requestId,
          algorithm: decision.algorithm,
          remaining: decision.remaining,
          circuitState,
          latencyMs,
        },
        upstream: upstreamRes.body,
      });
    } catch (err) {
      const circuitState = circuitBreaker.getState();
      res.setHeader('X-Circuit-State', circuitState);
      const latencyMs = Number((performance.now() - started).toFixed(2));

      if (err instanceof CircuitOpenError) {
        const retryAfterSec = Math.max(1, Math.ceil(err.retryAfterMs / 1000));
        res.setHeader('Retry-After', String(retryAfterSec));
        telemetry.record({
          id: requestId,
          timestamp: Date.now(),
          method: req.method,
          path: targetPath,
          clientKey,
          statusCode: 503,
          outcome: 'circuit_open',
          algorithm: decision.algorithm,
          circuitState,
          latencyMs,
          remaining: decision.remaining,
        });

        res.status(503).json({
          error: 'Service Unavailable (Circuit Breaker OPEN)',
          circuitState,
          retryAfterMs: err.retryAfterMs,
          requestId,
        });
        return;
      }

      const statusCode = err instanceof UpstreamError ? err.statusCode : 502;
      telemetry.record({
        id: requestId,
        timestamp: Date.now(),
        method: req.method,
        path: targetPath,
        clientKey,
        statusCode,
        outcome: 'upstream_error',
        algorithm: decision.algorithm,
        circuitState,
        latencyMs,
        remaining: decision.remaining,
      });

      res.status(statusCode).json({
        error: err instanceof Error ? err.message : 'Bad Gateway',
        circuitState,
        requestId,
      });
    }
  });

  // Serve built dashboard static bundle when available (production / Docker single-container mode)
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const dashboardDist = path.resolve(__dirname, '../../dashboard/dist');
  if (fs.existsSync(dashboardDist)) {
    app.use(express.static(dashboardDist));
    app.get('/', (_req: Request, res: Response) => {
      res.sendFile(path.join(dashboardDist, 'index.html'));
    });
  }

  return { app, store, circuitBreaker, telemetry, upstream };
}
