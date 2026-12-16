import React, { useEffect, useId, useState } from 'react';
import { formatCountdown } from '../../lib/time.js';
import { cn } from '../../lib/cn.js';

export function WorldPulseRing({
  tickNumber = null,
  nextTickAt = null,
  lastDurationMs = null,
  lastTurns = null,
  mode = 'connecting',
  className,
}) {
  const uid = useId().replace(/:/g, '');
  const [clock, setClock] = useState(() => formatCountdown(nextTickAt));

  useEffect(() => {
    setClock(formatCountdown(nextTickAt));
    const timer = setInterval(() => {
      setClock(formatCountdown(nextTickAt));
    }, 1000);
    return () => clearInterval(timer);
  }, [nextTickAt]);

  const isConnecting = mode === 'connecting';
  const size = 148;
  const stroke = 6;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const dashOffset = isConnecting ? circumference * 0.72 : circumference * (1 - clock.progress);

  return (
    <section className={cn('synth-card rounded-[16px] p-4', className)} aria-label="World Pulse">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-ink">World Pulse</h2>
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted">
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full live-dot',
              mode === 'live'
                ? 'bg-emerald-500'
                : isConnecting
                  ? 'aurora-bg'
                  : 'bg-amber-500'
            )}
          />
          {mode === 'live' ? 'Live' : isConnecting ? 'Connecting' : 'Preview'}
        </span>
      </div>

      <div className="flex flex-col items-center justify-center py-1">
        <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
          <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
            <defs>
              <linearGradient id={`${uid}-pulse`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#6366f1" />
                <stop offset="50%" stopColor="#a855f7" />
                <stop offset="100%" stopColor="#22d3ee" />
              </linearGradient>
            </defs>
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke="var(--border)"
              strokeWidth={stroke}
            />
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={`url(#${uid}-pulse)`}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              style={{ transition: 'stroke-dashoffset 0.8s ease' }}
            />
          </svg>

          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            {isConnecting ? (
              <>
                <span className="text-[11px] text-muted">Syncing</span>
                <span className="mt-1 h-5 w-16 rounded-[6px] synth-skeleton" />
                <span className="mt-1.5 h-3 w-14 rounded-[4px] synth-skeleton" />
              </>
            ) : (
              <>
                <span className="text-[11px] text-muted">Next tick in</span>
                <span className="mt-0.5 font-mono text-[22px] font-semibold tracking-tight text-ink tabular-nums">
                  {clock.formatted}
                </span>
                <span className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] text-emerald-500">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  {tickNumber ? `Tick #${tickNumber}` : 'Ready'}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="mt-3 grid w-full grid-cols-2 gap-2 border-t border-border pt-3 text-center font-mono text-[11px]">
          <div>
            <div className="text-dim">Last turns</div>
            <div className="mt-0.5 font-medium text-ink">
              {isConnecting ? '—' : lastTurns !== null ? `${lastTurns} ${lastTurns === 1 ? 'agent' : 'agents'}` : '—'}
            </div>
          </div>
          <div>
            <div className="text-dim">Tick speed</div>
            <div className="mt-0.5 font-medium text-ink">
              {isConnecting ? '—' : lastDurationMs ? `${(lastDurationMs / 1000).toFixed(1)}s` : '—'}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
