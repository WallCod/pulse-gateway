import { describe, expect, it } from 'vitest';
import { CircuitBreaker, CircuitOpenError } from '../circuit-breaker/circuit-breaker.js';

describe('CircuitBreaker — State Machine', () => {
  it('transitions CLOSED -> OPEN -> HALF_OPEN -> CLOSED on recovery', async () => {
    let now = 10_000;
    const cb = new CircuitBreaker(
      {
        failureThreshold: 3,
        failureRateThreshold: 0.5,
        minRequests: 5,
        resetTimeoutMs: 5000,
        halfOpenMaxProbes: 2,
        rollingWindowSize: 10,
      },
      () => now,
    );

    expect(cb.getState()).toBe('CLOSED');

    // Trip via 3 consecutive failures
    for (let i = 0; i < 3; i += 1) {
      await expect(
        cb.execute(async () => {
          throw new Error('upstream 500');
        }),
      ).rejects.toThrow('upstream 500');
    }

    expect(cb.getState()).toBe('OPEN');

    // Calls while OPEN must short-circuit immediately
    await expect(cb.execute(async () => 'ok')).rejects.toBeInstanceOf(CircuitOpenError);

    // Advance past cooldown -> HALF_OPEN
    now += 5001;
    expect(cb.getState()).toBe('HALF_OPEN');

    // 2 successful probes close the circuit
    expect(await cb.execute(async () => 'probe-1')).toBe('probe-1');
    expect(cb.getState()).toBe('HALF_OPEN');
    expect(await cb.execute(async () => 'probe-2')).toBe('probe-2');
    expect(cb.getState()).toBe('CLOSED');
  });

  it('re-opens immediately if a probe fails during HALF_OPEN', async () => {
    let now = 20_000;
    const cb = new CircuitBreaker(
      {
        failureThreshold: 2,
        failureRateThreshold: 0.5,
        minRequests: 4,
        resetTimeoutMs: 3000,
        halfOpenMaxProbes: 2,
        rollingWindowSize: 10,
      },
      () => now,
    );

    cb.recordFailure('err 1');
    cb.recordFailure('err 2');
    expect(cb.getState()).toBe('OPEN');

    now += 3100;
    expect(cb.getState()).toBe('HALF_OPEN');

    await expect(
      cb.execute(async () => {
        throw new Error('still unhealthy');
      }),
    ).rejects.toThrow('still unhealthy');

    expect(cb.getState()).toBe('OPEN');
  });
});
