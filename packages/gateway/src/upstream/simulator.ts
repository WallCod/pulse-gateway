import type { UpstreamChaosConfig } from '../types.js';

export interface UpstreamResponse {
  status: number;
  body: Record<string, unknown>;
  upstreamLatencyMs: number;
}

export class UpstreamError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'UpstreamError';
    this.statusCode = statusCode;
  }
}

/**
 * Built-in chaos-injectable upstream simulator + optional HTTP forwarder.
 * Lets developers and recruiters trigger realistic latency spikes, partial errors,
 * or full service outages to observe the Circuit Breaker live.
 */
export class UpstreamService {
  private chaos: UpstreamChaosConfig;
  private readonly target: string;

  constructor(target = 'simulator', initialChaos?: Partial<UpstreamChaosConfig>) {
    this.target = target;
    this.chaos = {
      errorRate: initialChaos?.errorRate ?? 0,
      baseLatencyMs: initialChaos?.baseLatencyMs ?? 12,
      jitterMs: initialChaos?.jitterMs ?? 8,
      down: initialChaos?.down ?? false,
    };
  }

  public getChaosConfig(): UpstreamChaosConfig {
    return { ...this.chaos };
  }

  public updateChaosConfig(partial: Partial<UpstreamChaosConfig>): UpstreamChaosConfig {
    this.chaos = { ...this.chaos, ...partial };
    return this.getChaosConfig();
  }

  public resetChaos(): void {
    this.chaos = {
      errorRate: 0,
      baseLatencyMs: 12,
      jitterMs: 8,
      down: false,
    };
  }

  public async forward(method: string, path: string, requestId: string): Promise<UpstreamResponse> {
    if (this.target !== 'simulator') {
      return this.forwardHttp(method, path, requestId);
    }
    return this.simulate(method, path, requestId);
  }

  private async simulate(
    method: string,
    path: string,
    requestId: string,
  ): Promise<UpstreamResponse> {
    const start = performance.now();
    const delayMs = Math.max(
      0,
      Math.round(this.chaos.baseLatencyMs + Math.random() * this.chaos.jitterMs),
    );

    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    if (this.chaos.down) {
      throw new UpstreamError('Simulated upstream outage (503 Service Unavailable)', 503);
    }

    if (this.chaos.errorRate > 0 && Math.random() < this.chaos.errorRate) {
      throw new UpstreamError('Simulated upstream internal error (500)', 500);
    }

    return {
      status: 200,
      upstreamLatencyMs: Number((performance.now() - start).toFixed(2)),
      body: {
        ok: true,
        service: 'pulse-upstream-simulator',
        requestId,
        method,
        path,
        servedAt: new Date().toISOString(),
      },
    };
  }

  private async forwardHttp(
    method: string,
    path: string,
    requestId: string,
  ): Promise<UpstreamResponse> {
    const start = performance.now();
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    const url = new URL(cleanPath, this.target).toString();

    const response = await fetch(url, {
      method,
      headers: {
        'x-request-id': requestId,
        'x-forwarded-by': 'pulse-gateway',
      },
      signal: AbortSignal.timeout(5000),
    });

    if (response.status >= 500) {
      throw new UpstreamError(`Upstream returned HTTP ${response.status}`, response.status);
    }

    let body: Record<string, unknown>;
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      body = (await response.json()) as Record<string, unknown>;
    } else {
      body = { raw: await response.text() };
    }

    return {
      status: response.status,
      upstreamLatencyMs: Number((performance.now() - start).toFixed(2)),
      body,
    };
  }
}
