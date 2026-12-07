import type {
  CircuitBreakerConfig,
  CircuitBreakerSnapshot,
  CircuitState,
  CircuitTransition,
} from '../types.js';

export class CircuitOpenError extends Error {
  public readonly retryAfterMs: number;

  constructor(retryAfterMs: number) {
    super('Circuit breaker is OPEN — upstream calls are short-circuited');
    this.name = 'CircuitOpenError';
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * Production-grade Circuit Breaker state machine:
 *   CLOSED --(failure threshold or failure rate exceeded)--> OPEN
 *   OPEN --(resetTimeoutMs elapsed)--> HALF_OPEN
 *   HALF_OPEN --(halfOpenMaxProbes consecutive successes)--> CLOSED
 *   HALF_OPEN --(any probe failure)--> OPEN
 */
export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private config: CircuitBreakerConfig;
  private readonly now: () => number;

  private consecutiveFailures = 0;
  private halfOpenSuccesses = 0;
  private halfOpenInFlight = 0;
  private openedAt: number | null = null;
  private totalShortCircuits = 0;
  private readonly outcomes: boolean[] = [];
  private readonly transitions: CircuitTransition[] = [];

  constructor(config: CircuitBreakerConfig, clock: () => number = () => Date.now()) {
    this.config = { ...config };
    this.now = clock;
  }

  public getConfig(): CircuitBreakerConfig {
    return { ...this.config };
  }

  public updateConfig(partial: Partial<CircuitBreakerConfig>): CircuitBreakerConfig {
    this.config = { ...this.config, ...partial };
    return this.getConfig();
  }

  public getState(): CircuitState {
    this.evaluateTimerTransition();
    return this.state;
  }

  public canExecute(): { allowed: boolean; retryAfterMs: number; state: CircuitState } {
    this.evaluateTimerTransition();

    if (this.state === 'CLOSED') {
      return { allowed: true, retryAfterMs: 0, state: 'CLOSED' };
    }

    if (this.state === 'OPEN') {
      this.totalShortCircuits += 1;
      const elapsed = this.openedAt ? this.now() - this.openedAt : 0;
      const retryAfterMs = Math.max(100, this.config.resetTimeoutMs - elapsed);
      return { allowed: false, retryAfterMs, state: 'OPEN' };
    }

    // HALF_OPEN: allow limited concurrent probes up to halfOpenMaxProbes
    if (this.halfOpenInFlight + this.halfOpenSuccesses < this.config.halfOpenMaxProbes) {
      this.halfOpenInFlight += 1;
      return { allowed: true, retryAfterMs: 0, state: 'HALF_OPEN' };
    }

    this.totalShortCircuits += 1;
    return { allowed: false, retryAfterMs: 500, state: 'HALF_OPEN' };
  }

  public recordSuccess(): void {
    this.pushOutcome(true);
    this.consecutiveFailures = 0;

    if (this.state === 'HALF_OPEN') {
      this.halfOpenInFlight = Math.max(0, this.halfOpenInFlight - 1);
      this.halfOpenSuccesses += 1;
      if (this.halfOpenSuccesses >= this.config.halfOpenMaxProbes) {
        this.transitionTo('CLOSED', `Recovered after ${this.halfOpenSuccesses} healthy probes`);
        this.openedAt = null;
        this.halfOpenSuccesses = 0;
        this.halfOpenInFlight = 0;
        this.outcomes.length = 0;
      }
    }
  }

  public recordFailure(reason = 'Upstream request failed'): void {
    this.pushOutcome(false);
    this.consecutiveFailures += 1;

    if (this.state === 'HALF_OPEN') {
      this.halfOpenInFlight = Math.max(0, this.halfOpenInFlight - 1);
      this.halfOpenSuccesses = 0;
      this.openedAt = this.now();
      this.transitionTo('OPEN', `Probe failed in HALF_OPEN (${reason})`);
      return;
    }

    if (this.state === 'CLOSED') {
      if (this.consecutiveFailures >= this.config.failureThreshold) {
        this.openedAt = this.now();
        this.transitionTo(
          'OPEN',
          `Consecutive failures reached ${this.consecutiveFailures}/${this.config.failureThreshold}`,
        );
        return;
      }

      const rate = this.getFailureRate();
      if (
        this.outcomes.length >= this.config.minRequests &&
        rate >= this.config.failureRateThreshold
      ) {
        this.openedAt = this.now();
        this.transitionTo(
          'OPEN',
          `Failure rate ${(rate * 100).toFixed(0)}% exceeded ${(this.config.failureRateThreshold * 100).toFixed(0)}% threshold`,
        );
      }
    }
  }

  public async execute<T>(fn: () => Promise<T>): Promise<T> {
    const check = this.canExecute();
    if (!check.allowed) {
      throw new CircuitOpenError(check.retryAfterMs);
    }

    try {
      const result = await fn();
      this.recordSuccess();
      return result;
    } catch (err) {
      this.recordFailure(err instanceof Error ? err.message : 'Unknown upstream error');
      throw err;
    }
  }

  public forceState(target: CircuitState, reason = 'Manual override via control plane'): void {
    if (target === this.state) return;
    if (target === 'OPEN') {
      this.openedAt = this.now();
      this.halfOpenSuccesses = 0;
      this.halfOpenInFlight = 0;
    } else if (target === 'CLOSED') {
      this.openedAt = null;
      this.consecutiveFailures = 0;
      this.halfOpenSuccesses = 0;
      this.halfOpenInFlight = 0;
      this.outcomes.length = 0;
    } else if (target === 'HALF_OPEN') {
      this.halfOpenSuccesses = 0;
      this.halfOpenInFlight = 0;
    }
    this.transitionTo(target, reason);
  }

  public reset(): void {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.halfOpenSuccesses = 0;
    this.halfOpenInFlight = 0;
    this.openedAt = null;
    this.totalShortCircuits = 0;
    this.outcomes.length = 0;
    this.transitions.length = 0;
  }

  public getSnapshot(): CircuitBreakerSnapshot {
    this.evaluateTimerTransition();
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      halfOpenSuccesses: this.halfOpenSuccesses,
      halfOpenInFlight: this.halfOpenInFlight,
      failureRate: Number(this.getFailureRate().toFixed(4)),
      windowSamples: this.outcomes.length,
      openedAt: this.openedAt,
      nextAttemptAt:
        this.state === 'OPEN' && this.openedAt !== null
          ? this.openedAt + this.config.resetTimeoutMs
          : null,
      totalShortCircuits: this.totalShortCircuits,
      transitions: [...this.transitions],
    };
  }

  private evaluateTimerTransition(): void {
    if (this.state === 'OPEN' && this.openedAt !== null) {
      if (this.now() - this.openedAt >= this.config.resetTimeoutMs) {
        this.halfOpenSuccesses = 0;
        this.halfOpenInFlight = 0;
        this.transitionTo('HALF_OPEN', 'Cooldown elapsed — allowing recovery probes');
      }
    }
  }

  private pushOutcome(success: boolean): void {
    this.outcomes.push(success);
    if (this.outcomes.length > this.config.rollingWindowSize) {
      this.outcomes.shift();
    }
  }

  private getFailureRate(): number {
    if (this.outcomes.length === 0) return 0;
    const failures = this.outcomes.filter((ok) => !ok).length;
    return failures / this.outcomes.length;
  }

  private transitionTo(to: CircuitState, reason: string): void {
    const from = this.state;
    this.state = to;
    this.transitions.unshift({
      from,
      to,
      reason,
      at: this.now(),
    });
    if (this.transitions.length > 20) {
      this.transitions.pop();
    }
  }
}
