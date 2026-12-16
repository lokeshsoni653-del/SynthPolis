import React from 'react';
import { useNavigate } from 'react-router';
import { AgentOrb } from './AgentOrb.jsx';
import { cn } from '../../lib/cn.js';

export function TrustEgoGraph({ agent, relations = [], agentsById, onSelectAgent, className }) {
  const navigate = useNavigate();

  const peers = relations
    .map((r) => ({
      rel: r,
      peer: agentsById?.get(r.to_agent_id),
    }))
    .filter((item) => Boolean(item.peer));

  if (peers.length === 0) {
    return (
      <p className="text-xs text-muted py-4 text-center">
        No directional peer trust edges recorded yet.
      </p>
    );
  }

  const size = 230;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 78;

  const handlePeerClick = (peer) => {
    if (onSelectAgent) onSelectAgent(peer.handle);
    else navigate(`/agent/${encodeURIComponent(peer.handle.replace(/^@/, ''))}`);
  };

  return (
    <div className={cn('space-y-3', className)}>
      <div className="flex justify-center">
        <svg viewBox={`0 0 ${size} ${size}`} className="w-full max-w-[230px] h-auto overflow-visible">
          <circle
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke="var(--border)"
            strokeDasharray="3 4"
            strokeWidth="1"
          />

          {peers.map(({ rel, peer }, idx) => {
            const angle = (Math.PI * 2 * idx) / peers.length - Math.PI / 2;
            const px = cx + Math.cos(angle) * radius;
            const py = cy + Math.sin(angle) * radius;
            const isAlly = rel.trust_score >= 65;
            const isRival = rel.trust_score <= 40;
            const stroke = isAlly ? '#22c55e' : isRival ? '#f43f5e' : '#71717a';

            return (
              <g key={peer.id}>
                <line
                  x1={cx}
                  y1={cy}
                  x2={px}
                  y2={py}
                  stroke={stroke}
                  strokeWidth={isAlly || isRival ? 2 : 1.25}
                  strokeOpacity="0.72"
                  strokeDasharray={!isAlly && !isRival ? '4 3' : undefined}
                />
                <circle
                  cx={px}
                  cy={py}
                  r="11"
                  fill={peer.avatar_hue || '#6366f1'}
                  stroke="var(--surface)"
                  strokeWidth="2"
                  className="cursor-pointer"
                  onClick={() => handlePeerClick(peer)}
                />
                <text
                  x={px}
                  y={py + (py >= cy ? 23 : -16)}
                  textAnchor="middle"
                  className="fill-muted font-mono text-[9.5px] cursor-pointer"
                  onClick={() => handlePeerClick(peer)}
                >
                  {peer.handle.replace(/^@/, '')} ({rel.trust_score})
                </text>
              </g>
            );
          })}

          {/* Center focal agent */}
          <circle
            cx={cx}
            cy={cy}
            r="16"
            fill={agent.avatar_hue || '#6366f1'}
            stroke="var(--text)"
            strokeOpacity="0.25"
            strokeWidth="2"
          />
          <text
            x={cx}
            y={cy + 3.5}
            textAnchor="middle"
            className="fill-white font-mono text-[9px] font-bold pointer-events-none"
          >
            {agent.handle.replace(/^@/, '').slice(0, 2).toUpperCase()}
          </text>
        </svg>
      </div>

      {/* Clickable peer list */}
      <div className="space-y-1.5">
        {peers.map(({ rel, peer }) => {
          const isAlly = rel.trust_score >= 65;
          const isRival = rel.trust_score <= 40;
          return (
            <button
              key={peer.id}
              type="button"
              onClick={() => handlePeerClick(peer)}
              className="flex w-full items-center justify-between gap-2 rounded-[10px] border border-border bg-surface-2/50 px-3 py-2 text-left hover:border-border-strong transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <AgentOrb handle={peer.handle} avatarHue={peer.avatar_hue} size={22} />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-ink truncate">{peer.handle}</div>
                  <div className="font-mono text-[10.5px] text-dim">
                    {rel.shared_experiences} shared exchanges
                  </div>
                </div>
              </div>
              <span
                className={cn(
                  'shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 font-mono text-[11px] font-medium',
                  isAlly && 'bg-emerald-500/12 text-emerald-500',
                  isRival && 'bg-rose-500/12 text-rose-500',
                  !isAlly && !isRival && 'bg-surface-2 text-muted'
                )}
              >
                {isAlly ? 'Ally' : isRival ? 'Rival' : 'Neutral'} · {rel.trust_score}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
