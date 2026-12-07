import type { TimeSeriesBucket } from '../types';

interface TrafficChartProps {
  series: TimeSeriesBucket[];
}

export function TrafficChart({ series }: TrafficChartProps) {
  const maxVal = Math.max(
    10,
    ...series.map((b) => b.allowed + b.rateLimited + b.circuitOpen + b.upstreamError),
  );
  const hasTraffic = series.some(
    (b) => b.allowed + b.rateLimited + b.circuitOpen + b.upstreamError > 0,
  );

  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-5 shadow-lg shadow-black/20 backdrop-blur-sm">
      <div className="mb-4 flex flex-col items-center justify-center gap-2 text-center">
        <h2 className="text-base font-semibold tracking-tight text-slate-100">
          Real-Time Traffic &amp; Enforcement (30s Window)
        </h2>
        <div className="flex flex-wrap items-center justify-center gap-4 text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
            200 Allowed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
            429 Rate Limited
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
            503 Circuit Open
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-fuchsia-400" />
            5xx Upstream Error
          </span>
        </div>
      </div>

      {!hasTraffic ? (
        <div className="flex h-44 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-950/50 px-4 text-center">
          <p className="text-sm font-medium text-slate-300">Waiting for traffic...</p>
          <p className="mt-1 text-xs text-slate-500">
            Click <span className="font-mono text-cyan-400">Send Burst (30)</span> or{' '}
            <span className="font-mono text-cyan-400">Start Load</span> above to watch rate limiting
            and circuit breaking live.
          </p>
        </div>
      ) : (
        <div className="relative h-44 w-full">
          <div className="flex h-full items-end gap-1.5 px-1 pt-4">
            {series.map((bucket) => {
              const total =
                bucket.allowed + bucket.rateLimited + bucket.circuitOpen + bucket.upstreamError;
              const pctAllowed = (bucket.allowed / maxVal) * 100;
              const pctLimited = (bucket.rateLimited / maxVal) * 100;
              const pctOpen = (bucket.circuitOpen / maxVal) * 100;
              const pctErr = (bucket.upstreamError / maxVal) * 100;

              return (
                <div
                  key={bucket.ts}
                  className="group relative flex h-full flex-1 flex-col justify-end"
                  title={`${new Date(bucket.ts).toLocaleTimeString()} — total: ${total} (200: ${bucket.allowed}, 429: ${bucket.rateLimited}, 503: ${bucket.circuitOpen}, 5xx: ${bucket.upstreamError})`}
                >
                  <div className="flex w-full flex-col-reverse overflow-hidden rounded-t-md bg-slate-800/30 transition-all duration-200 group-hover:brightness-125">
                    {pctAllowed > 0 && (
                      <div
                        className="w-full bg-emerald-400/90 transition-all duration-300"
                        style={{ height: `${Math.max(3, pctAllowed)}%` }}
                      />
                    )}
                    {pctLimited > 0 && (
                      <div
                        className="w-full bg-amber-400/90 transition-all duration-300"
                        style={{ height: `${Math.max(3, pctLimited)}%` }}
                      />
                    )}
                    {pctErr > 0 && (
                      <div
                        className="w-full bg-fuchsia-400/90 transition-all duration-300"
                        style={{ height: `${Math.max(3, pctErr)}%` }}
                      />
                    )}
                    {pctOpen > 0 && (
                      <div
                        className="w-full bg-rose-500/90 transition-all duration-300"
                        style={{ height: `${Math.max(3, pctOpen)}%` }}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between px-1 font-mono text-[11px] text-slate-500">
            <span>-30s</span>
            <span>Peak: {maxVal} req/s</span>
            <span>Now</span>
          </div>
        </div>
      )}
    </div>
  );
}
