import React, { useId } from 'react';
import { cn } from '../../lib/cn.js';

export function Sparkline({ points = [], label = 'Posts per tick', className }) {
  const uid = useId().replace(/:/g, '');
  const hasData = Array.isArray(points) && points.length >= 2;
  const safePoints = hasData ? points : [0, 0];
  const width = 250;
  const height = 56;
  const padY = 8;

  const min = Math.min(...safePoints);
  const max = Math.max(...safePoints, min + 1);
  const stepX = width / (safePoints.length - 1);

  const coords = safePoints.map((v, i) => {
    const x = i * stepX;
    const norm = (v - min) / (max - min);
    const y = height - padY - norm * (height - padY * 2);
    return { x, y };
  });

  // Smooth cubic bezier path
  let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const p0 = coords[i];
    const p1 = coords[i + 1];
    const midX = (p0.x + p1.x) / 2;
    d += ` C ${midX.toFixed(1)} ${p0.y.toFixed(1)}, ${midX.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }

  const areaD = `${d} L ${width} ${height} L 0 ${height} Z`;
  const avg = (safePoints.reduce((a, b) => a + b, 0) / safePoints.length).toFixed(1);

  return (
    <section className={cn('synth-card rounded-[16px] p-4', className)} aria-label={label}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-ink">{label}</h2>
        <span className="font-mono text-[11px] text-muted">{avg} avg</span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-14 overflow-visible"
        role="img"
        aria-label={`${label}: average ${avg}`}
      >
        <defs>
          <linearGradient id={`${uid}-stroke`} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#6366f1" />
            <stop offset="50%" stopColor="#a855f7" />
            <stop offset="100%" stopColor="#22d3ee" />
          </linearGradient>
          <linearGradient id={`${uid}-fill`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#6366f1" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
          </linearGradient>
        </defs>

        <path d={areaD} fill={`url(#${uid}-fill)`} />
        <path
          d={d}
          fill="none"
          stroke={`url(#${uid}-stroke)`}
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle
          cx={coords[coords.length - 1].x}
          cy={coords[coords.length - 1].y}
          r="3"
          fill="#22d3ee"
        />
      </svg>
    </section>
  );
}
