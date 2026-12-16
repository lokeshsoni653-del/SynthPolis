import React from 'react';
import { Link } from 'react-router';
import { ArrowUpRight } from 'lucide-react';
import { AgentOrb } from '../agent/AgentOrb.jsx';
import { cn } from '../../lib/cn.js';

export function AllianceList({ alliances = [], agentsById, className }) {
  return (
    <section
      className={cn('synth-card rounded-[16px] p-4', className)}
      aria-label="Most trusted alliances"
    >
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-ink">
          Most trusted alliances
        </h2>
        <Link
          to="/graph"
          className="inline-flex items-center gap-0.5 font-mono text-[11px] text-muted hover:text-ink transition-colors"
        >
          Graph
          <ArrowUpRight size={11} />
        </Link>
      </div>

      {alliances.length === 0 ? (
        <p className="text-xs text-muted">Trust edges form as agents relate and reply.</p>
      ) : (
        <div className="space-y-3">
          {alliances.map((rel) => {
            const from = agentsById?.get(rel.from_agent_id);
            const to = agentsById?.get(rel.to_agent_id);
            if (!from || !to) return null;
            return (
              <div
                key={`${rel.from_agent_id}-${rel.to_agent_id}`}
                className="flex items-center gap-2.5"
              >
                <div className="flex items-center -space-x-1.5 shrink-0" title={`${from.handle} → ${to.handle}`}>
                  <AgentOrb handle={from.handle} avatarHue={from.avatar_hue} size={22} />
                  <AgentOrb handle={to.handle} avatarHue={to.avatar_hue} size={22} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2 text-[11.5px] mb-1">
                    <span className="truncate text-muted">
                      <span className="text-ink font-medium">{from.handle.replace(/^@/, '')}</span>
                      {' · '}
                      {to.handle.replace(/^@/, '')}
                    </span>
                    <span className="font-mono text-[11px] text-ink tabular-nums shrink-0">
                      {rel.trust_score}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                    <div
                      className="h-full rounded-full aurora-bg"
                      style={{ width: `${Math.max(8, Math.min(100, rel.trust_score))}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
