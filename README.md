<div align="center">

# ⚡ Pulse Gateway

**Distributed Rate Limiter, Circuit Breaker & Real-Time Traffic Observability API Gateway**

[![CI](https://github.com/WallCod/pulse-gateway/actions/workflows/ci.yml/badge.svg)](https://github.com/WallCod/pulse-gateway/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-22+-339933?logo=node.js&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-Lua%20Atomics-DC382D?logo=redis&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Prometheus](https://img.shields.io/badge/Prometheus-Metrics-E6522C?logo=prometheus&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-22C55E)

[🇺🇸 English](README.md) · [🇧🇷 Português (BR)](README.pt-BR.md) · [📐 System Design Architecture](docs/ARCHITECTURE.md)

</div>

---

## 📑 Table of Contents

- [About](#-about)
- [Key Features](#-key-features)
- [Architecture](#-architecture)
- [Benchmark Results](#-benchmark-results)
- [Tech Stack](#-tech-stack)
- [Project Structure](#-project-structure)
- [Running Locally](#-running-locally)
- [Environment Variables](#-environment-variables)
- [Available Scripts](#-available-scripts)
- [Docker & Observability Stack](#-docker--observability-stack)

---

## 🧠 About

**Pulse Gateway** is a production-oriented **System Design** implementation of an API Gateway protection layer built with TypeScript, Redis Lua scripts, and a real-time observability control plane.

Instead of relying on opaque rate-limiting libraries, it implements **Token Bucket**, **Sliding Window Log**, and **Fixed Window Counter** atomically in Redis Lua (with a deterministic in-memory fallback for zero-config local runs), paired with a full **Circuit Breaker state machine** (`CLOSED → OPEN → HALF_OPEN`), a **Chaos Engineering upstream simulator**, native **Prometheus `/metrics`**, and a **live SSE React dashboard**.

---

## ✨ Key Features

| Area | Capability |
| --- | --- |
| 🛡️ **Atomic Rate Limiting** | Token Bucket, Sliding Window Log, and Fixed Window Counter executed as single-roundtrip atomic Redis Lua scripts (zero TOCTOU race conditions) |
| ⚡ **Circuit Breaker FSM** | Full `CLOSED → OPEN → HALF_OPEN` state machine tracking both consecutive failures and rolling-window error rates with controlled recovery probes |
| 📡 **RFC-Compliant Headers** | Emits `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `X-RateLimit-Algorithm`, `X-Circuit-State`, `X-Request-Id`, and `Retry-After` |
| 📊 **Real-Time Control Plane** | React 19 + Tailwind dashboard connected via Server-Sent Events (`/api/events`) with live stacked 30s traffic charts and request audit stream |
| 🔥 **Built-In Chaos Engine** | Inject synthetic upstream errors (0–100%), artificial latency spikes, or full outages in 1 click to test circuit breaker failover live |
| 📈 **Native Prometheus Metrics** | Zero-dependency `/metrics` exposition with counters, circuit state gauges, and latency histogram buckets ready for Prometheus/Grafana |
| 🧪 **Automated Verification** | Unit tests for all 3 algorithms & circuit transitions + Supertest HTTP integration suite + reproducible load benchmark script |

---

## 🏗️ Architecture

```mermaid
flowchart LR
    C[Client / Load Generator] --> RL{Rate Limiter<br/>Redis Lua / Memory}
    RL -- Quota Exceeded --> R429[429 Too Many Requests]
    RL -- Allowed --> CB{Circuit Breaker<br/>CLOSED / HALF_OPEN / OPEN}
    CB -- Short-Circuit --> R503[503 Service Unavailable]
    CB -- Forward --> UP[Upstream Target<br/>HTTP or Chaos Simulator]
    UP --> OBS[(Telemetry Engine<br/>SSE + Prometheus /metrics)]
    R429 --> OBS
    R503 --> OBS
    OBS --> UI[Live React Control Plane]
```

> For deep-dive trade-offs (complexity, memory footprint per key, boundary spikes, and atomic Lua guarantees), see **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

---

## 🚀 Benchmark Results

Measured locally (`node scripts/benchmark.mjs`, 450 concurrent requests, concurrency = 25, limit = 150, in-memory store, zero upstream delay):

| Algorithm | Throughput (req/s) | Allowed (200) | Rate Limited (429) | Errors | p50 (ms) | p95 (ms) | p99 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `token_bucket` | **2,411.6** | 155 | 295 | 0 | 8.70 | 25.01 | 31.02 |
| `sliding_window` | **4,121.9** | 150 | 300 | 0 | 5.56 | 10.44 | 11.77 |
| `fixed_window` | **5,231.7** | 150 | 300 | 0 | 4.13 | 8.53 | 11.20 |

*(Token Bucket allowed 155 requests because 5 tokens smoothly refilled during the ~186 ms burst window at 30 tokens/s.)*

---

## 🛠️ Tech Stack

| Layer | Technologies |
| --- | --- |
| **Gateway Runtime** | Node.js 22, TypeScript 5.8, Express 5, Zod, Helmet |
| **Distributed State** | Redis 7 (`ioredis` + custom atomic Lua scripts), zero-dep `MemoryRateLimitStore` fallback |
| **Observability** | Server-Sent Events (SSE), custom Prometheus `0.0.4` text serializer, latency histograms |
| **Control Plane UI** | React 19, Vite 6, Tailwind CSS 4, Lucide Icons |
| **Testing & CI** | Vitest 3, Supertest, GitHub Actions, Multi-stage non-root Docker |

---

## 📁 Project Structure

```text
pulse-gateway/
├── .github/workflows/
│   └── ci.yml                       # Automated typecheck, tests & build pipeline
├── docs/
│   └── ARCHITECTURE.md              # System Design deep-dive & algorithm trade-offs
├── packages/
│   ├── gateway/
│   │   └── src/
│   │       ├── circuit-breaker/     # CLOSED / OPEN / HALF_OPEN state machine
│   │       ├── observability/       # Time-series ring buffer, SSE pub/sub, Prometheus /metrics
│   │       ├── rate-limiter/        # Redis Lua scripts, RedisStore & MemoryStore
│   │       ├── upstream/            # Chaos-injectable simulator & HTTP forwarder
│   │       ├── __tests__/           # Unit & Supertest integration tests
│   │       ├── app.ts               # Express gateway & control-plane API
│   │       ├── config.ts            # Zod-validated environment config
│   │       └── index.ts             # Server bootstrap & graceful shutdown
│   └── dashboard/
│       └── src/
│           ├── components/          # Live 30s stacked traffic chart
│           ├── App.tsx              # Real-time SSE control plane & chaos controls
│           └── types.ts             # Shared telemetry contracts
├── scripts/
│   └── benchmark.mjs                # Reproducible zero-dep concurrent load benchmark
├── Dockerfile                       # Multi-stage non-root production image
├── docker-compose.yml               # Redis 7 + Pulse Gateway + Prometheus stack
└── prometheus.yml                   # Prometheus scrape configuration
```

---

## 💻 Running Locally

### Zero-Config Mode (In-Memory Store — no Docker required)

1. **Clone and install dependencies**
   ```bash
   git clone https://github.com/WallCod/pulse-gateway.git
   cd pulse-gateway
   npm install
   ```

2. **Start Gateway (`:4000`) + Live Dashboard (`:5173`)**
   ```bash
   npm run dev
   ```

3. **Open the dashboard** at `http://localhost:5173`, click **Send Burst (30 reqs)** or toggle **Simulate Upstream Outage**, and inspect raw Prometheus metrics at `http://localhost:4000/metrics`.

4. **Run tests and benchmark**
   ```bash
   npm test
   npm run benchmark
   ```

---

## ⚙️ Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `4000` | HTTP port for the gateway and control-plane API |
| `STORE_MODE` | `memory` | Storage engine: `memory` (local dev) or `redis` (distributed Lua atomics) |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection URI when `STORE_MODE=redis` |
| `RATE_LIMIT_ALGORITHM` | `token_bucket` | Default algorithm: `token_bucket`, `sliding_window`, or `fixed_window` |
| `RATE_LIMIT_MAX_REQUESTS` | `25` | Max requests per window (`sliding_window` / `fixed_window`) |
| `RATE_LIMIT_WINDOW_MS` | `10000` | Window size in milliseconds |
| `RATE_LIMIT_BURST_CAPACITY` | `25` | Maximum bucket capacity (`token_bucket`) |
| `RATE_LIMIT_REFILL_PER_SEC` | `2.5` | Token refill rate per second (`token_bucket`) |
| `CB_FAILURE_THRESHOLD` | `5` | Consecutive failures to trip the Circuit Breaker to `OPEN` |
| `CB_FAILURE_RATE_THRESHOLD` | `0.5` | Rolling-window error rate (`0.05`–`1.0`) to trip the breaker |
| `CB_RESET_TIMEOUT_MS` | `10000` | Cooldown before `OPEN → HALF_OPEN` transition |
| `UPSTREAM_TARGET` | `simulator` | `simulator` (built-in chaos engine) or an external upstream HTTP URL |

---

## 📜 Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Starts gateway (`:4000`) and React dashboard (`:5173`) concurrently |
| `npm run build` | Compiles TypeScript gateway and bundles production React dashboard |
| `npm test` | Runs Vitest unit and Supertest HTTP integration suite |
| `npm run typecheck` | Strict TypeScript typechecking across both workspaces |
| `npm run benchmark` | Runs concurrent load benchmark across all 3 rate-limiting algorithms |
| `npm start` | Starts the compiled production gateway (serving the built dashboard) |

---

## 🐳 Docker & Observability Stack

Boot the full distributed stack (**Redis 7 + Pulse Gateway + Prometheus**) in one command:

```bash
docker compose up --build
```

- **Gateway + Dashboard:** `http://localhost:4000`
- **Prometheus Metrics:** `http://localhost:4000/metrics`
- **Prometheus UI:** `http://localhost:9090`

---

<div align="center">

Built by **[Wallax Figueiredo](https://github.com/WallCod)** · **AlphaLabs**

</div>
