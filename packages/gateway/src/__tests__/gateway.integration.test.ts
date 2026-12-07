import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createGatewayApp } from '../app.js';

describe('Pulse Gateway — HTTP Integration', () => {
  it('enforces rate limits with RFC headers and exposes Prometheus metrics', async () => {
    const { app, upstream } = createGatewayApp({
      rateLimitConfig: {
        algorithm: 'token_bucket',
        burstCapacity: 2,
        refillPerSec: 0.5,
      },
    });
    upstream.updateChaosConfig({ baseLatencyMs: 0, jitterMs: 0, errorRate: 0, down: false });

    const r1 = await request(app).get('/proxy/v1/items').set('x-client-id', 'tester-1');
    expect(r1.status).toBe(200);
    expect(r1.headers['x-ratelimit-limit']).toBe('2');
    expect(r1.headers['x-ratelimit-remaining']).toBe('1');
    expect(r1.headers['x-circuit-state']).toBe('CLOSED');

    const r2 = await request(app).get('/proxy/v1/items').set('x-client-id', 'tester-1');
    expect(r2.status).toBe(200);
    expect(r2.headers['x-ratelimit-remaining']).toBe('0');

    const r3 = await request(app).get('/proxy/v1/items').set('x-client-id', 'tester-1');
    expect(r3.status).toBe(429);
    expect(r3.headers['retry-after']).toBeDefined();

    const metrics = await request(app).get('/metrics');
    expect(metrics.status).toBe(200);
    expect(metrics.text).toContain('pulse_gateway_requests_total{outcome="allowed"} 2');
    expect(metrics.text).toContain('pulse_gateway_requests_total{outcome="rate_limited"} 1');
  });

  it('trips the circuit breaker during upstream outage and short-circuits with 503', async () => {
    const { app, upstream } = createGatewayApp({
      rateLimitConfig: { burstCapacity: 50, refillPerSec: 50 },
      circuitBreakerConfig: { failureThreshold: 2, resetTimeoutMs: 10_000 },
    });

    upstream.updateChaosConfig({ baseLatencyMs: 0, jitterMs: 0, down: true });

    const f1 = await request(app).get('/proxy/v1/checkout');
    expect(f1.status).toBe(503);
    expect(f1.headers['x-circuit-state']).toBe('CLOSED');

    const f2 = await request(app).get('/proxy/v1/checkout');
    expect(f2.status).toBe(503);
    expect(f2.headers['x-circuit-state']).toBe('OPEN');

    // Next request is short-circuited by the breaker with Retry-After
    const shortCircuited = await request(app).get('/proxy/v1/checkout');
    expect(shortCircuited.status).toBe(503);
    expect(shortCircuited.body.error).toContain('Circuit Breaker OPEN');
    expect(shortCircuited.headers['retry-after']).toBeDefined();
  });

  it('validates control-plane config updates with Zod', async () => {
    const { app } = createGatewayApp();
    const bad = await request(app)
      .put('/api/config/rate-limit')
      .send({ algorithm: 'invalid_alg' });
    expect(bad.status).toBe(400);

    const good = await request(app)
      .put('/api/config/rate-limit')
      .send({ algorithm: 'sliding_window', maxRequests: 15, windowMs: 5000 });
    expect(good.status).toBe(200);
    expect(good.body.rateLimitConfig.algorithm).toBe('sliding_window');
  });
});
