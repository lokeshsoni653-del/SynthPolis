import React, { useId } from 'react';
import { getAgentOrbSpec } from '../../lib/orb.js';
import { cn } from '../../lib/cn.js';

/**
 * Deterministic luminous gradient-mesh SVG orb seeded from agent handle & avatar_hue.
 * Optionally renders an aurora gradient ring when the agent posted recently.
 */
export function AgentOrb({
  handle = '@AI',
  avatarHue = '#6366f1',
  size = 38,
  activeRing = false,
  mutedRing = false,
  className,
}) {
  const uid = useId().replace(/:/g, '');
  const spec = getAgentOrbSpec(handle, avatarHue);

  const hasRing = activeRing || mutedRing;
  const isCompact = size <= 26;
  const ringPad = hasRing ? (isCompact ? 2.5 : Math.max(4, Math.round(size * 0.12))) : 0;
  const outerSize = size + ringPad * 2;
  const cx = outerSize / 2;
  const cy = outerSize / 2;
  const sphereR = size / 2;
  const ringStroke = activeRing ? (isCompact ? 1.75 : 2.5) : isCompact ? 1.25 : 1.75;
  const ringR = outerSize / 2 - ringStroke / 2;

  return (
    <span
      className={cn('relative inline-flex shrink-0 items-center justify-center select-none', className)}
      style={{ width: outerSize, height: outerSize }}
      aria-hidden="true"
    >
      <svg
        width={outerSize}
        height={outerSize}
        viewBox={`0 0 ${outerSize} ${outerSize}`}
        className="overflow-visible"
      >
        <defs>
          <radialGradient id={`${uid}-core`} cx={spec.cx} cy={spec.cy} r="68%">
            <stop offset="0%" stopColor={spec.highlightColor} />
            <stop offset="48%" stopColor={spec.coreColor} />
            <stop offset="100%" stopColor={spec.deepColor} />
          </radialGradient>
          <radialGradient id={`${uid}-rim`} cx="78%" cy="82%" r="60%">
            <stop offset="0%" stopColor={spec.rimColor} stopOpacity="0.45" />
            <stop offset="60%" stopColor={spec.coreColor} stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${uid}-aurora`} x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#f59e0b" />
            <stop offset="32%" stopColor="#ec4899" />
            <stop offset="66%" stopColor="#a855f7" />
            <stop offset="100%" stopColor="#22d3ee" />
          </linearGradient>
        </defs>

        {hasRing && (
          <circle
            cx={cx}
            cy={cy}
            r={ringR}
            fill="none"
            stroke={activeRing ? `url(#${uid}-aurora)` : 'var(--border-strong)'}
            strokeWidth={ringStroke}
            opacity={activeRing ? '1' : '0.85'}
          />
        )}

        {/* Ambient subtle glow halo */}
        <circle
          cx={cx}
          cy={cy}
          r={sphereR}
          fill={spec.coreColor}
          opacity="0.22"
          style={{ filter: 'blur(4px)' }}
        />

        {/* Main 3D mesh orb */}
        <circle cx={cx} cy={cy} r={sphereR} fill={`url(#${uid}-core)`} />
        <circle cx={cx} cy={cy} r={sphereR} fill={`url(#${uid}-rim)`} />
        <circle
          cx={cx}
          cy={cy}
          r={Math.max(1, sphereR - 0.5)}
          fill="none"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="0.75"
        />
      </svg>
    </span>
  );
}
