# System Design & Architecture — Pulse Gateway

This document explains the architectural decisions, concurrency guarantees, and trade-offs behind **Pulse Gateway**.

## 1. High-Level Request Lifecycle

Every request entering `/proxy/*` passes through a deterministic 4-stage pipeline:

```mermaid
flowchart LR
    C[Client Request] --> RL{Distributed Rate Limiter<br/>Redis Lua / Memory}
    RL -- Rejected --> R429[429 Too Many Requests<br/>X-RateLimit-* + Retry-After]
    RL -- Allowed --> CB{Circuit Breaker<br/>CLOSED / HALF_OPEN / OPEN}
    CB -- OPEN --> R503[503 Service Unavailable<br/>Fast-Fail + Retry-After]
    CB -- CLOSED / Probe --> UP[Upstream Service<br/>HTTP Target or Chaos Sim]
    UP -- 2xx --> OK[200 OK + Telemetry]
    UP -- 5xx / Timeout --> ERR[Record Failure & Trip Breaker]
    OK --> OBS[(Telemetry Collector<br/>SSE Stream + /metrics)]
    R429 --> OBS
    R503 --> OBS
    ERR --> OBS
```

## 2. Why Atomic Redis Lua Scripts?

In a multi-replica API gateway deployment, a naive `GET -> check -> SET` implementation against Redis suffers from a **TOCTOU (Time-of-Check to Time-of-Use) race condition**: two gateway instances read `remaining = 1` simultaneously and both allow the request, overshooting the quota.

Pulse Gateway eliminates this class of bug by executing the entire read-compute-write cycle inside a **single Redis Lua script** (`packages/gateway/src/rate-limiter/lua-scripts.ts`), which Redis executes atomically on its single-threaded event loop:

| Algorithm | Redis Data Structure | Time Complexity | Memory per Key | Trade-off |
| --- | --- | --- | --- | --- |
| **Token Bucket** | Hash (`tokens`, `last_refill`) | $O(1)$ | Constant (~64B) | Allows controlled bursts; smooth average throughput |
| **Sliding Window Log** | Sorted Set (`ZREMRANGEBYSCORE` + `ZCARD` + `ZADD`) | $O(\log N + K)$ | Proportional to limit | Exact enforcement with zero window-boundary spikes |
| **Fixed Window Counter** | String (`INCR` + `PEXPIRE`) | $O(1)$ | Constant (~32B) | Fastest and cheapest, but allows up to $2\times$ burst across window edges |

## 3. Circuit Breaker State Machine

To prevent cascading failures when an upstream dependency degrades, the Circuit Breaker (`packages/gateway/src/circuit-breaker/circuit-breaker.ts`) tracks both **consecutive failures** and **rolling-window error rate**:

```mermaid
stateDiagram-v2
    [*] --> CLOSED
    CLOSED --> OPEN : consecutiveFailures >= threshold<br/>OR failureRate >= maxRate
    OPEN --> HALF_OPEN : resetTimeoutMs elapsed
    HALF_OPEN --> CLOSED : halfOpenMaxProbes consecutive successes
    HALF_OPEN --> OPEN : any probe fails
```

- **Fail-Fast Protection:** While `OPEN`, calls never touch the upstream — they return `503` in sub-millisecond time with a computed `Retry-After` header.
- **Controlled Recovery:** In `HALF_OPEN`, only `halfOpenMaxProbes` concurrent probe requests are permitted; excess traffic continues to shed until the upstream proves healthy.

## 4. Storage Abstraction & Zero-Config Local DX

Both `RedisRateLimitStore` and `MemoryRateLimitStore` implement the same `RateLimitStore` interface with identical decision semantics.
- In production (`STORE_MODE=redis` / `docker compose up`), all gateway replicas share state atomically via Redis Lua.
- In local development or CI (`STORE_MODE=memory`), the gateway boots in <1s with zero external dependencies while preserving exact algorithm behavior.

## 5. Observability Without Heavy SDKs

- **Prometheus `/metrics`:** Emits valid Prometheus text exposition format (`0.0.4`) including counters (`pulse_gateway_requests_total`, `pulse_rate_limit_decisions_total`), gauges (`pulse_circuit_breaker_state`, `pulse_gateway_uptime_seconds`), and a latency histogram (`pulse_gateway_request_duration_seconds_bucket`).
- **Live SSE Control Plane (`/api/events`):** Pushes 1-second time-series snapshots and per-request audit events directly to the React dashboard without polling overhead.
