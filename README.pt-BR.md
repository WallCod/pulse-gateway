<div align="center">

# ⚡ Pulse Gateway

**API Gateway Distribuído com Rate Limiter Atômico (Redis Lua), Circuit Breaker e Dashboard de Telemetria ao Vivo**

[![CI](https://github.com/WallCod/pulse-gateway/actions/workflows/ci.yml/badge.svg)](https://github.com/WallCod/pulse-gateway/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-22+-339933?logo=node.js&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-Lua%20Atomics-DC382D?logo=redis&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Prometheus](https://img.shields.io/badge/Prometheus-Metrics-E6522C?logo=prometheus&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-22C55E)

[🇺🇸 Read in English](README.md) · [🇧🇷 Português (BR)](README.pt-BR.md) · [📐 Arquitetura de System Design](docs/ARCHITECTURE.md)

</div>

---

## 📑 Índice

- [Sobre](#-sobre)
- [Funcionalidades](#-funcionalidades)
- [Arquitetura](#-arquitetura)
- [Resultados de Benchmark](#-resultados-de-benchmark)
- [Stack Tecnológica](#-stack-tecnológica)
- [Estrutura do Projeto](#-estrutura-do-projeto)
- [Como Rodar Localmente](#-como-rodar-localmente)
- [Variáveis de Ambiente](#-variáveis-de-ambiente)
- [Scripts Disponíveis](#-scripts-disponíveis)
- [Docker e Stack de Observabilidade](#-docker-e-stack-de-observabilidade)

---

## 🧠 Sobre

O **Pulse Gateway** é uma implementação prática de **System Design** para proteção de APIs em produção, escrita em TypeScript com scripts Lua atômicos no Redis e painel de controle em tempo real.

Em vez de usar bibliotecas opacas, o projeto implementa do zero os três algoritmos clássicos de Rate Limiting (**Token Bucket**, **Sliding Window Log** e **Fixed Window Counter**) via scripts Lua no Redis (com fallback determinístico em memória para rodar localmente sem Docker), integrados a uma máquina de estados completa de **Circuit Breaker** (`CLOSED → OPEN → HALF_OPEN`), simulador de **Chaos Engineering**, métricas nativas no formato **Prometheus `/metrics`** e um **dashboard React via SSE**.

---

## ✨ Funcionalidades

| Camada | Recurso |
| --- | --- |
| 🛡️ **Rate Limiting Atômico** | Token Bucket, Sliding Window Log e Fixed Window Counter executados em scripts Lua atômicos no Redis (zero race condition TOCTOU entre réplicas) |
| ⚡ **Circuit Breaker Completo** | Máquina de estados `CLOSED → OPEN → HALF_OPEN` baseada em falhas consecutivas e taxa de erro em janela móvel, com probes controlados de recuperação |
| 📡 **Headers Padrão RFC** | Retorna `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `X-RateLimit-Algorithm`, `X-Circuit-State`, `X-Request-Id` e `Retry-After` |
| 📊 **Painel de Controle ao Vivo** | Dashboard React 19 + Tailwind conectado via Server-Sent Events (`/api/events`) com gráfico empilhado de 30s e stream de auditoria por requisição |
| 🔥 **Motor de Chaos Embutido** | Injete taxa de erro (0–100%), latência artificial ou queda total do upstream em 1 clique para ver o Circuit Breaker abrir e se recuperar ao vivo |
| 📈 **Métricas Prometheus Nativas** | Endpoint `/metrics` zero-dependência no padrão `0.0.4` com counters, gauges de estado e histogramas de latência prontos para Prometheus/Grafana |
| 🧪 **Verificação Automatizada** | Testes unitários dos 3 algoritmos e transições do Circuit Breaker + testes de integração HTTP (Supertest) + benchmark concorrente reproduzível |

---

## 🏗️ Arquitetura

```mermaid
flowchart LR
    C[Cliente / Gerador de Carga] --> RL{Rate Limiter<br/>Redis Lua / Memória}
    RL -- Cota Excedida --> R429[429 Too Many Requests]
    RL -- Permitido --> CB{Circuit Breaker<br/>CLOSED / HALF_OPEN / OPEN}
    CB -- Circuito Aberto --> R503[503 Service Unavailable]
    CB -- Encaminhar --> UP[Upstream<br/>HTTP Real ou Simulador Chaos]
    UP --> OBS[(Motor de Telemetria<br/>SSE + Prometheus /metrics)]
    R429 --> OBS
    R503 --> OBS
    OBS --> UI[Dashboard React em Tempo Real]
```

> Para os trade-offs técnicos (complexidade, memória por chave, boundary spikes e atomicidade Lua), consulte **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

---

## 🚀 Resultados de Benchmark

Medição local reproduzível (`node scripts/benchmark.mjs`, 450 requisições concorrentes, concorrência = 25, limite = 150, store em memória, latência de upstream = 0 ms):

| Algoritmo | Vazão (req/s) | Permitidas (200) | Bloqueadas (429) | Erros | p50 (ms) | p95 (ms) | p99 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `token_bucket` | **2.411,6** | 155 | 295 | 0 | 8,70 | 25,01 | 31,02 |
| `sliding_window` | **4.121,9** | 150 | 300 | 0 | 5,56 | 10,44 | 11,77 |
| `fixed_window` | **5.231,7** | 150 | 300 | 0 | 4,13 | 8,53 | 11,20 |

*(O Token Bucket liberou 155 requisições pois 5 tokens foram reabastecidos suavemente durante os ~186 ms do teste a 30 tokens/s.)*

---

## 🛠️ Stack Tecnológica

| Camada | Tecnologias |
| --- | --- |
| **Runtime do Gateway** | Node.js 22, TypeScript 5.8, Express 5, Zod, Helmet |
| **Estado Distribuído** | Redis 7 (`ioredis` + scripts Lua atômicos), fallback `MemoryRateLimitStore` zero-deps |
| **Observabilidade** | Server-Sent Events (SSE), serializador Prometheus `0.0.4` nativo, histogramas de latência |
| **Interface Web** | React 19, Vite 6, Tailwind CSS 4, Lucide Icons |
| **Testes e CI** | Vitest 3, Supertest, GitHub Actions, Docker multi-stage não-root |

---

## 📁 Estrutura do Projeto

```text
pulse-gateway/
├── .github/workflows/
│   └── ci.yml                       # Pipeline CI: typecheck, testes e build
├── docs/
│   └── ARCHITECTURE.md              # Documento técnico de System Design e trade-offs
├── packages/
│   ├── gateway/
│   │   └── src/
│   │       ├── circuit-breaker/     # Máquina de estados CLOSED / OPEN / HALF_OPEN
│   │       ├── observability/       # Ring buffer temporal, SSE pub/sub e /metrics Prometheus
│   │       ├── rate-limiter/        # Scripts Lua Redis, RedisStore e MemoryStore
│   │       ├── upstream/            # Simulador com Chaos Engineering e proxy HTTP
│   │       ├── __tests__/           # Testes unitários e de integração (Supertest)
│   │       ├── app.ts               # API do Gateway e Control Plane
│   │       ├── config.ts            # Validação de variáveis de ambiente com Zod
│   │       └── index.ts             # Bootstrap e graceful shutdown
│   └── dashboard/
│       └── src/
│           ├── components/          # Gráfico empilhado de tráfego em tempo real (30s)
│           ├── App.tsx              # Painel SSE interativo e controles de Chaos
│           └── types.ts             # Contratos TypeScript de telemetria
├── scripts/
│   └── benchmark.mjs                # Script de benchmark concorrente sem dependências
├── Dockerfile                       # Imagem multi-stage segura (usuário node não-root)
├── docker-compose.yml               # Stack completa: Redis 7 + Pulse Gateway + Prometheus
└── prometheus.yml                   # Configuração de scrape do Prometheus
```

---

## 💻 Como Rodar Localmente

### Modo Zero-Config (em memória — sem precisar de Docker)

1. **Clone o repositório e instale as dependências**
   ```bash
   git clone https://github.com/WallCod/pulse-gateway.git
   cd pulse-gateway
   npm install
   ```

2. **Inicie o Gateway (`:4000`) + Dashboard ao Vivo (`:5173`)**
   ```bash
   npm run dev
   ```

3. **Abra o painel** em `http://localhost:5173`, clique em **Send Burst (30 reqs)** ou **Simulate Upstream Outage** e acompanhe as métricas Prometheus em `http://localhost:4000/metrics`.

4. **Rode os testes e o benchmark**
   ```bash
   npm test
   npm run benchmark
   ```

---

## ⚙️ Variáveis de Ambiente

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `PORT` | `4000` | Porta HTTP do gateway e da API de controle |
| `STORE_MODE` | `memory` | Backend de estado: `memory` (local) ou `redis` (distribuído via Lua) |
| `REDIS_URL` | `redis://localhost:6379` | URI de conexão do Redis quando `STORE_MODE=redis` |
| `RATE_LIMIT_ALGORITHM` | `token_bucket` | Algoritmo inicial: `token_bucket`, `sliding_window` ou `fixed_window` |
| `RATE_LIMIT_MAX_REQUESTS` | `25` | Limite de requisições por janela (`sliding_window` / `fixed_window`) |
| `RATE_LIMIT_WINDOW_MS` | `10000` | Duração da janela em milissegundos |
| `RATE_LIMIT_BURST_CAPACITY` | `25` | Capacidade máxima de burst (`token_bucket`) |
| `RATE_LIMIT_REFILL_PER_SEC` | `2.5` | Taxa de reabastecimento em tokens por segundo (`token_bucket`) |
| `CB_FAILURE_THRESHOLD` | `5` | Falhas consecutivas para abrir o Circuit Breaker (`OPEN`) |
| `CB_FAILURE_RATE_THRESHOLD` | `0.5` | Taxa de erro na janela móvel (`0.05`–`1.0`) para abrir o circuito |
| `CB_RESET_TIMEOUT_MS` | `10000` | Tempo de cooldown antes de testar recuperação (`HALF_OPEN`) |
| `UPSTREAM_TARGET` | `simulator` | `simulator` (chaos embutido) ou URL HTTP de um upstream real |

---

## 📜 Scripts Disponíveis

| Comando | Descrição |
| --- | --- |
| `npm run dev` | Sobe gateway (`:4000`) e dashboard React (`:5173`) em paralelo |
| `npm run build` | Compila o gateway TypeScript e gera o bundle de produção do dashboard |
| `npm test` | Executa a suíte de testes unitários e de integração (Vitest + Supertest) |
| `npm run typecheck` | Validação estrita de tipos TypeScript nos dois workspaces |
| `npm run benchmark` | Executa o benchmark concorrente comparando os 3 algoritmos |
| `npm start` | Inicia o gateway compilado em produção (servindo o dashboard em `/`) |

---

## 🐳 Docker e Stack de Observabilidade

Suba o ambiente distribuído completo (**Redis 7 + Pulse Gateway + Prometheus**) em um comando:

```bash
docker compose up --build
```

- **Gateway + Dashboard:** `http://localhost:4000`
- **Métricas Prometheus:** `http://localhost:4000/metrics`
- **Interface Prometheus:** `http://localhost:9090`

---

<div align="center">

Desenvolvido por **[Wallax Figueiredo](https://github.com/WallCod)** · **AlphaLabs**

</div>
