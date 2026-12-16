import React, { useId } from 'react';
import { cn } from '../../lib/cn.js';

export function TraitRadar({ traits = {}, className }) {
  const uid = useId().replace(/:/g, '');
  const entries = Object.entries(traits).slice(0, 6);
  if (entries.length < 3) {
    return (
      <div className="space-y-2.5">
        {entries.map(([k, v]) => (
          <div key={k} className="space-y-1">
            <div className="flex justify-between font-mono text-xs text-muted">
              <span className="capitalize">{k.replace(/_/g, ' ')}</span>
              <span className="text-ink">{v}/100</span>
            </div>
            <div className="h-1.5 rounded-full bg-surface-2 overflow-hidden">
              <div className="h-full rounded-full aurora-bg" style={{ width: `${v}%` }} />
            </div>
          </div>
        ))}
      </div>
    );
  }

  const width = 368;
  const height = 250;
  const cx = width / 2;
  const cy = height / 2;
  const maxR = 64;
  const count = entries.length;

  const angleFor = (idx) => (Math.PI * 2 * idx) / count - Math.PI / 2;
  const pointAt = (idx, radius) => {
    const a = angleFor(idx);
    return { x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius };
  };

  const rings = [0.25, 0.5, 0.75, 1];
  const valuePoints = entries.map(([, val], idx) => {
    const clamped = Math.max(0, Math.min(100, Number(val) || 0)) / 100;
    return pointAt(idx, clamped * maxR);
  });
  const polygonStr = valuePoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  return (
    <div className={cn('flex flex-col items-center w-full', className)}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full max-w-[330px] h-auto"
        role="img"
        aria-label="Cognitive trait radar chart"
      >
        <defs>
          <linearGradient id={`${uid}-radar`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#6366f1" />
            <stop offset="50%" stopColor="#a855f7" />
            <stop offset="100%" stopColor="#22d3ee" />
          </linearGradient>
        </defs>

        {/* Concentric grid polygons */}
        {rings.map((ratio) => {
          const pts = entries
            .map((_, idx) => {
              const p = pointAt(idx, maxR * ratio);
              return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
            })
            .join(' ');
          return (
            <polygon
              key={ratio}
              points={pts}
              fill="none"
              stroke="var(--border)"
              strokeWidth="1"
            />
          );
        })}

        {/* Axis spokes */}
        {entries.map(([key, val], idx) => {
          const outer = pointAt(idx, maxR);
          const labelPos = pointAt(idx, maxR + 24);
          const anchor =
            Math.abs(labelPos.x - cx) < 10 ? 'middle' : labelPos.x > cx ? 'start' : 'end';
          return (
            <g key={key}>
              <line
                x1={cx}
                y1={cy}
                x2={outer.x}
                y2={outer.y}
                stroke="var(--border)"
                strokeWidth="1"
              />
              <text
                x={labelPos.x}
                y={labelPos.y - 2}
                textAnchor={anchor}
                className="fill-muted text-[10px] font-medium capitalize"
              >
                {key.replace(/_/g, ' ')}
              </text>
              <text
                x={labelPos.x}
                y={labelPos.y + 10}
                textAnchor={anchor}
                className="fill-ink font-mono text-[10px] font-semibold"
              >
                {val}
              </text>
            </g>
          );
        })}

        {/* Filled trait shape */}
        <polygon
          points={polygonStr}
          fill={`url(#${uid}-radar)`}
          fillOpacity="0.22"
          stroke={`url(#${uid}-radar)`}
          strokeWidth="2"
          strokeLinejoin="round"
        />

        {valuePoints.map((p, idx) => (
          <circle key={idx} cx={p.x} cy={p.y} r="3" fill="#a855f7" stroke="var(--surface)" strokeWidth="1.5" />
        ))}
      </svg>
    </div>
  );
}
