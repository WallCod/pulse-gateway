import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Flame,
  Gauge,
  Play,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Square,
  Zap,
} from 'lucide-react';
import { TrafficChart } from './components/TrafficChart';
import type {
  CircuitState,
  GatewayStatsSnapshot,
  RateLimitAlgorithm,
  TelemetryEvent,
} from './types';

const ALGORITHMS: { id: RateLimitAlgorithm; label: string; desc: string }[] = [
  { id: 'token_bucket', label: 'Token Bucket', desc: 'Smooth refill with controlled burst capacity' },
  { id: 'sliding_window', label: 'Sliding Window', desc: 'Exact rolling log — zero boundary spikes' },
  { id: 'fixed_window', label: 'Fixed Window', desc: 'Fastest counter — exhibits edge burst spikes' },
];

export default function App() {
  const [stats, setStats] = useState<GatewayStatsSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [loadActive, setLoadActive] = useState(false);
  const [bursting, setBursting] = useState(false);
  const [saving, setSaving] = useState(false);
  const loadTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    const es = new EventSource('/api/events');

    es.addEventListener('open', () => {
      if (active) setConnected(true);
    });

    es.addEventListener('snapshot', (e) => {
      if (!active) return;
      try {
        const parsed = JSON.parse((e as MessageEvent).data) as GatewayStatsSnapshot;
        setStats(parsed);
        setConnected(true);
      } catch {
        // ignore malformed event
      }
    });

    es.addEventListener('error', () => {
      if (active) setConnected(false);
    });

    return () => {
      active = false;
      es.close();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (loadTimerRef.current !== null) {
        window.clearInterval(loadTimerRef.current);
      }
    };
  }, []);

  const fireProxyRequest = (path = '/proxy/v1/orders') => {
    return fetch(path, {
      headers: { 'x-client-id': 'dashboard-demo-client' },
    }).catch(() => undefined);
  };

  const handleSendBurst = async (count = 30) => {
    setBursting(true);
    try {
      await Promise.all(
        Array.from({ length: count }, (_, idx) =>
          fireProxyRequest(`/proxy/v1/orders/${(idx % 5) + 1}`),
        ),
      );
    } finally {
      setTimeout(() => setBursting(false), 300);
    }
  };

  const toggleContinuousLoad = () => {
    if (loadActive) {
      if (loadTimerRef.current !== null) {
        window.clearInterval(loadTimerRef.current);
        loadTimerRef.current = null;
      }
      setLoadActive(false);
      return;
    }

    setLoadActive(true);
    loadTimerRef.current = window.setInterval(() => {
      void fireProxyRequest('/proxy/v1/payments');
      void fireProxyRequest('/proxy/v1/inventory');
    }, 180);
  };

  const updateRateLimit = async (patch: Partial<GatewayStatsSnapshot['rateLimitConfig']>) => {
    setSaving(true);
    try {
      await fetch('/api/config/rate-limit', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
    } finally {
      setSaving(false);
    }
  };

  const updateChaos = async (patch: Partial<GatewayStatsSnapshot['chaos']>) => {
    setSaving(true);
    try {
      await fetch('/api/config/chaos', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
    } finally {
      setSaving(false);
    }
  };

  const forceCircuit = async (state: CircuitState) => {
    await fetch('/api/circuit-breaker/force', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state }),
    });
  };

  const handleReset = async () => {
    if (loadActive) toggleContinuousLoad();
    await fetch('/api/reset', { method: 'POST' });
  };

  if (!stats) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-4 text-center">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-cyan-500/30 border-t-cyan-400" />
        <p className="text-sm font-medium text-slate-300">Connecting to Pulse Gateway telemetry...</p>
      </div>
    );
  }

  const blockRate =
    stats.totals.requests > 0
      ? (((stats.totals.rateLimited + stats.totals.circuitOpen) / stats.totals.requests) * 100).toFixed(1)
      : '0.0';

  const cbState = stats.circuitBreaker.state;
  const cbStyle =
    cbState === 'CLOSED'
      ? {
          badge: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
          icon: <ShieldCheck className="h-5 w-5 text-emerald-400" />,
        }
      : cbState === 'HALF_OPEN'
        ? {
            badge: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
            icon: <Shield className="h-5 w-5 text-amber-400" />,
          }
        : {
            badge: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
            icon: <ShieldAlert className="h-5 w-5 text-rose-400" />,
          };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Header */}
      <header className="mb-8 flex flex-col items-center justify-center text-center">
        <div className="mb-3 inline-flex flex-wrap items-center justify-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
              connected
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${connected ? 'animate-pulse bg-emerald-400' : 'bg-rose-400'}`}
            />
            {connected ? 'SSE Live' : 'Reconnecting'}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 font-mono text-xs font-medium text-cyan-300">
            <Cpu className="h-3.5 w-3.5" />
            STORE: {stats.storeMode === 'redis' ? 'REDIS LUA' : 'IN-MEMORY'}
          </span>
          <a
            href="/metrics"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-full border border-slate-700/80 bg-slate-900/80 px-3 py-1 font-mono text-xs text-slate-300 transition hover:border-cyan-500/50 hover:text-cyan-300"
          >
            /metrics
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>

        <h1 className="bg-gradient-to-r from-white via-cyan-100 to-slate-300 bg-clip-text text-3xl font-bold tracking-tight text-transparent sm:text-4xl">
          Pulse Gateway
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-400">
          Distributed Rate Limiter, Circuit Breaker &amp; Real-Time Traffic Observability Control Plane
        </p>

        {/* Action Toolbar */}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => void handleSendBurst(30)}
            disabled={bursting}
            className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:bg-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-400/60 disabled:opacity-60"
          >
            <Zap className="h-4 w-4" />
            {bursting ? 'Firing Burst...' : 'Send Burst (30 reqs)'}
          </button>

          <button
            type="button"
            onClick={toggleContinuousLoad}
            className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-semibold transition focus:outline-none focus:ring-2 ${
              loadActive
                ? 'border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25 focus:ring-rose-500/40'
                : 'border-slate-700 bg-slate-900/80 text-slate-200 hover:border-cyan-500/50 hover:text-white focus:ring-cyan-500/40'
            }`}
          >
            {loadActive ? <Square className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            {loadActive ? 'Stop Load (~11 req/s)' : 'Start Continuous Load'}
          </button>

          <button
            type="button"
            onClick={() => void handleReset()}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 text-sm font-medium text-slate-300 transition hover:border-slate-600 hover:text-white focus:outline-none focus:ring-2 focus:ring-slate-500/40"
          >
            <RefreshCw className="h-4 w-4" />
            Reset Telemetry
          </button>
        </div>
      </header>

      {/* KPI Strip */}
      <section className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800/80 bg-slate-900/60 p-5 text-center shadow-lg shadow-black/20 transition hover:border-slate-700">
          <div className="mb-2 flex items-center justify-center gap-2 text-xs font-medium uppercase tracking-wider text-slate-400">
            <Activity className="h-4 w-4 text-cyan-400" />
            Throughput
          </div>
          <p className="font-mono text-3xl font-bold text-white">{stats.rps} req/s</p>
          <p className="mt-1 text-xs text-slate-400">
            {stats.totals.requests.toLocaleString()} total requests
          </p>
        </div>

        <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800/80 bg-slate-900/60 p-5 text-center shadow-lg shadow-black/20 transition hover:border-slate-700">
          <div className="mb-2 flex items-center justify-center gap-2 text-xs font-medium uppercase tracking-wider text-slate-400">
            <AlertTriangle className="h-4 w-4 text-amber-400" />
            Blocked / Shed
          </div>
          <p className="font-mono text-3xl font-bold text-amber-300">{blockRate}%</p>
          <p className="mt-1 text-xs text-slate-400">
            {stats.totals.rateLimited} rate-limited · {stats.totals.circuitOpen} circuit-open
          </p>
        </div>

        <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800/80 bg-slate-900/60 p-5 text-center shadow-lg shadow-black/20 transition hover:border-slate-700">
          <div className="mb-2 flex items-center justify-center gap-2 text-xs font-medium uppercase tracking-wider text-slate-400">
            <Gauge className="h-4 w-4 text-indigo-400" />
            Latency (p50 / p99)
          </div>
          <p className="font-mono text-3xl font-bold text-white">
            {stats.latency.p50}
            <span className="text-lg text-slate-400"> / {stats.latency.p99}ms</span>
          </p>
          <p className="mt-1 text-xs text-slate-400">
            avg {stats.latency.avg}ms · p95 {stats.latency.p95}ms
          </p>
        </div>

        <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800/80 bg-slate-900/60 p-5 text-center shadow-lg shadow-black/20 transition hover:border-slate-700">
          <div className="mb-2 flex items-center justify-center gap-2 text-xs font-medium uppercase tracking-wider text-slate-400">
            {cbStyle.icon}
            Circuit Breaker
          </div>
          <span
            className={`mt-0.5 inline-flex items-center rounded-full border px-3.5 py-1 font-mono text-sm font-bold ${cbStyle.badge}`}
          >
            {cbState}
          </span>
          <p className="mt-2 text-xs text-slate-400">
            Error rate {(stats.circuitBreaker.failureRate * 100).toFixed(0)}% ·{' '}
            {stats.circuitBreaker.consecutiveFailures} consec. fails
          </p>
        </div>
      </section>

      {/* Live Stacked Traffic Chart */}
      <section className="mb-6">
        <TrafficChart series={stats.series} />
      </section>

      {/* Control Plane Panels */}
      <section className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Rate Limiter Config */}
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-6 shadow-lg shadow-black/20">
          <div className="mb-5 flex flex-col items-center justify-center text-center">
            <div className="mb-1 inline-flex items-center gap-2 text-cyan-400">
              <Sliders className="h-4 w-4" />
              <h2 className="text-base font-semibold text-white">Rate Limiter Engine</h2>
            </div>
            <p className="text-xs text-slate-400">
              Switch algorithms live and tune thresholds without restarting the gateway
            </p>
          </div>

          <div className="mb-5 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {ALGORITHMS.map((alg) => {
              const selected = stats.rateLimitConfig.algorithm === alg.id;
              return (
                <button
                  key={alg.id}
                  type="button"
                  disabled={saving}
                  onClick={() => void updateRateLimit({ algorithm: alg.id })}
                  className={`flex flex-col items-center justify-center rounded-xl border p-3 text-center transition ${
                    selected
                      ? 'border-cyan-400/70 bg-cyan-500/15 text-cyan-200 shadow-sm shadow-cyan-500/10'
                      : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  <span className="text-xs font-semibold">{alg.label}</span>
                  <span className="mt-1 text-[11px] leading-snug opacity-80">{alg.desc}</span>
                </button>
              );
            })}
          </div>

          {stats.rateLimitConfig.algorithm === 'token_bucket' ? (
            <div className="space-y-4">
              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-slate-300">Burst Capacity (tokens)</span>
                  <span className="font-mono text-cyan-300">
                    {stats.rateLimitConfig.burstCapacity}
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={60}
                  step={1}
                  value={stats.rateLimitConfig.burstCapacity}
                  onChange={(e) => void updateRateLimit({ burstCapacity: Number(e.target.value) })}
                  className="w-full cursor-pointer"
                />
              </div>

              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-slate-300">Refill Rate (tokens/sec)</span>
                  <span className="font-mono text-cyan-300">
                    {stats.rateLimitConfig.refillPerSec} /s
                  </span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={20}
                  step={0.5}
                  value={stats.rateLimitConfig.refillPerSec}
                  onChange={(e) => void updateRateLimit({ refillPerSec: Number(e.target.value) })}
                  className="w-full cursor-pointer"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-slate-300">Max Requests per Window</span>
                  <span className="font-mono text-cyan-300">
                    {stats.rateLimitConfig.maxRequests}
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={60}
                  step={1}
                  value={stats.rateLimitConfig.maxRequests}
                  onChange={(e) => void updateRateLimit({ maxRequests: Number(e.target.value) })}
                  className="w-full cursor-pointer"
                />
              </div>

              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-slate-300">Window Duration</span>
                  <span className="font-mono text-cyan-300">
                    {(stats.rateLimitConfig.windowMs / 1000).toFixed(0)}s
                  </span>
                </div>
                <input
                  type="range"
                  min={2000}
                  max={30000}
                  step={1000}
                  value={stats.rateLimitConfig.windowMs}
                  onChange={(e) => void updateRateLimit({ windowMs: Number(e.target.value) })}
                  className="w-full cursor-pointer"
                />
              </div>
            </div>
          )}
        </div>

        {/* Circuit Breaker & Chaos Engineering */}
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-6 shadow-lg shadow-black/20">
          <div className="mb-5 flex flex-col items-center justify-center text-center">
            <div className="mb-1 inline-flex items-center gap-2 text-rose-400">
              <Flame className="h-4 w-4" />
              <h2 className="text-base font-semibold text-white">
                Chaos Engineering &amp; Circuit Breaker
              </h2>
            </div>
            <p className="text-xs text-slate-400">
              Inject upstream faults to trigger OPEN short-circuiting and automatic HALF_OPEN recovery
            </p>
          </div>

          <div className="mb-5 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => void updateChaos({ down: !stats.chaos.down })}
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                stats.chaos.down
                  ? 'border-rose-500 bg-rose-500/20 text-rose-200'
                  : 'border-slate-700 bg-slate-950/70 text-slate-300 hover:border-rose-500/50'
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              {stats.chaos.down ? 'Upstream DOWN (Restore)' : 'Simulate Upstream Outage'}
            </button>

            <button
              type="button"
              onClick={() => void forceCircuit('OPEN')}
              className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs font-medium text-slate-300 transition hover:border-rose-500/40 hover:text-rose-200"
            >
              Force OPEN
            </button>

            <button
              type="button"
              onClick={() => void forceCircuit('CLOSED')}
              className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs font-medium text-slate-300 transition hover:border-emerald-500/40 hover:text-emerald-200"
            >
              Force CLOSED
            </button>
          </div>

          <div className="space-y-4">
            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-300">Synthetic Upstream Error Rate</span>
                <span className="font-mono text-rose-300">
                  {Math.round(stats.chaos.errorRate * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={stats.chaos.errorRate}
                onChange={(e) => void updateChaos({ errorRate: Number(e.target.value) })}
                className="w-full cursor-pointer"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-300">Artificial Upstream Latency</span>
                <span className="font-mono text-cyan-300">{stats.chaos.baseLatencyMs} ms</span>
              </div>
              <input
                type="range"
                min={0}
                max={600}
                step={10}
                value={stats.chaos.baseLatencyMs}
                onChange={(e) => void updateChaos({ baseLatencyMs: Number(e.target.value) })}
                className="w-full cursor-pointer"
              />
            </div>
          </div>

          {stats.circuitBreaker.transitions.length > 0 && (
            <div className="mt-5 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <p className="mb-2 text-center text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Recent State Transitions
              </p>
              <ul className="space-y-1.5 text-xs">
                {stats.circuitBreaker.transitions.slice(0, 3).map((t, i) => (
                  <li
                    key={`${t.at}-${i}`}
                    className="flex flex-wrap items-center justify-between gap-2 text-slate-300"
                  >
                    <span className="font-mono text-[11px] text-cyan-300">
                      {t.from} → {t.to}
                    </span>
                    <span className="truncate text-[11px] text-slate-400">{t.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>

      {/* Live Request Stream Table */}
      <section className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-5 shadow-lg shadow-black/20">
        <div className="mb-4 flex flex-col items-center justify-center text-center">
          <h2 className="text-base font-semibold text-white">Live Request Audit Stream</h2>
          <p className="text-xs text-slate-400">
            Real-time gateway decisions with RFC rate-limit quota and circuit state per request
          </p>
        </div>

        {stats.recentEvents.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 py-10 text-center">
            <CheckCircle2 className="mb-2 h-6 w-6 text-slate-600" />
            <p className="text-sm text-slate-400">No requests captured yet.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="px-3 py-2.5">Time</th>
                  <th className="px-3 py-2.5">Endpoint</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Algorithm</th>
                  <th className="px-3 py-2.5">Circuit</th>
                  <th className="px-3 py-2.5 text-right">Remaining</th>
                  <th className="px-3 py-2.5 text-right">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono">
                {stats.recentEvents.slice(0, 15).map((ev: TelemetryEvent) => (
                  <tr key={ev.id} className="transition hover:bg-slate-800/30">
                    <td className="whitespace-nowrap px-3 py-2 text-slate-400">
                      {new Date(ev.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-200">
                      <span className="mr-1.5 text-cyan-400">{ev.method}</span>
                      {ev.path}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <StatusBadge outcome={ev.outcome} statusCode={ev.statusCode} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-400">{ev.algorithm}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-300">
                      {ev.circuitState}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right text-slate-300">
                      {ev.remaining}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right text-slate-300">
                      {ev.latencyMs.toFixed(1)} ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function StatusBadge({
  outcome,
  statusCode,
}: {
  outcome: TelemetryEvent['outcome'];
  statusCode: number;
}) {
  const styles: Record<TelemetryEvent['outcome'], string> = {
    allowed: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    rate_limited: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
    circuit_open: 'border-rose-500/30 bg-rose-500/15 text-rose-300',
    upstream_error: 'border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-300',
  };

  return (
    <span className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${styles[outcome]}`}>
      {statusCode} {outcome.replace('_', ' ')}
    </span>
  );
}
