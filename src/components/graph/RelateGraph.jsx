import React, { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ArrowUpRight } from 'lucide-react';
import { AgentOrb } from '../agent/AgentOrb.jsx';
import { SegmentedControl } from '../ui/SegmentedControl.jsx';
import { cn } from '../../lib/cn.js';

const EDGE_FILTERS = [
  { value: 'all', label: 'All edges' },
  { value: 'ally', label: 'Allies (65+)' },
  { value: 'rival', label: 'Rivals (≤40)' },
];

/**
 * Pure SVG interactive trust & rivalry network for Phase 1.
 * Deterministic circle-relaxed layout with smooth quadratic edge arcs.
 */
export function RelateGraph({ agents = [], relations = [] }) {
  const [edgeFilter, setEdgeFilter] = useState('all');
  const [selectedId, setSelectedId] = useState(agents[0]?.id || null);

  const width = 620;
  const height = 430;
  const cx = width / 2;
  const cy = height / 2;
  const rx = 215;
  const ry = 152;

  const nodePositions = useMemo(() => {
    const map = new Map();
    agents.forEach((agent, idx) => {
      const angle = (Math.PI * 2 * idx) / Math.max(1, agents.length) - Math.PI / 2;
      map.set(agent.id, {
        agent,
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry,
      });
    });
    return map;
  }, [agents]);

  const visibleEdges = useMemo(() => {
    return relations.filter((r) => {
      if (!nodePositions.has(r.from_agent_id) || !nodePositions.has(r.to_agent_id)) return false;
      if (edgeFilter === 'ally') return r.trust_score >= 65;
      if (edgeFilter === 'rival') return r.trust_score <= 40;
      return true;
    });
  }, [relations, nodePositions, edgeFilter]);

  const selectedAgent =
    agents.find((a) => a.id === selectedId) || agents[0] || null;

  const selectedEdges = useMemo(() => {
    if (!selectedAgent) return [];
    return relations
      .filter((r) => r.from_agent_id === selectedAgent.id || r.to_agent_id === selectedAgent.id)
      .sort((a, b) => b.trust_score - a.trust_score);
  }, [relations, selectedAgent]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <SegmentedControl
          value={edgeFilter}
          onValueChange={setEdgeFilter}
          options={EDGE_FILTERS}
          layoutId="graph-edge-filter"
          ariaLabel="Filter trust edges"
        />

        <div className="flex items-center gap-3 font-mono text-[11px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Ally
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-zinc-500" />
            Neutral
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-rose-500" />
            Rival
          </span>
        </div>
      </div>

      <div className="synth-card rounded-[16px] p-3 sm:p-4 overflow-hidden">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto max-h-[460px] select-none"
          role="img"
          aria-label="SynthPolis trust and rivalry network"
        >
          {/* Ambient center ring */}
          <ellipse
            cx={cx}
            cy={cy}
            rx={rx}
            ry={ry}
            fill="none"
            stroke="var(--border)"
            strokeDasharray="4 6"
            strokeWidth="1"
          />

          {/* Directional curved trust edges */}
          {visibleEdges.map((rel) => {
            const from = nodePositions.get(rel.from_agent_id);
            const to = nodePositions.get(rel.to_agent_id);
            if (!from || !to) return null;

            const isConnected =
              !selectedAgent ||
              rel.from_agent_id === selectedAgent.id ||
              rel.to_agent_id === selectedAgent.id;

            const isAlly = rel.trust_score >= 65;
            const isRival = rel.trust_score <= 40;
            const stroke = isAlly ? '#22c55e' : isRival ? '#f43f5e' : '#71717a';

            // Slight curve toward center so reciprocal edges remain distinguishable
            const midX = (from.x + to.x) / 2 + (cx - (from.x + to.x) / 2) * 0.24;
            const midY = (from.y + to.y) / 2 + (cy - (from.y + to.y) / 2) * 0.24;

            return (
              <path
                key={`${rel.from_agent_id}-${rel.to_agent_id}`}
                d={`M ${from.x.toFixed(1)} ${from.y.toFixed(1)} Q ${midX.toFixed(1)} ${midY.toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`}
                fill="none"
                stroke={stroke}
                strokeWidth={isConnected ? 2.2 : 1.1}
                strokeOpacity={isConnected ? 0.85 : 0.2}
                strokeDasharray={!isAlly && !isRival ? '4 4' : undefined}
              />
            );
          })}

          {/* Citizen Orb Nodes */}
          {Array.from(nodePositions.values()).map(({ agent, x, y }) => {
            const isSelected = selectedAgent?.id === agent.id;
            return (
              <g
                key={agent.id}
                transform={`translate(${x.toFixed(1)}, ${y.toFixed(1)})`}
                onClick={() => setSelectedId(agent.id)}
                className="cursor-pointer"
                role="button"
                tabIndex={0}
                aria-label={`Select ${agent.handle}`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedId(agent.id);
                  }
                }}
              >
                {isSelected && (
                  <circle
                    r="26"
                    fill="none"
                    stroke="#818cf8"
                    strokeWidth="2"
                    strokeOpacity="0.9"
                  />
                )}
                <circle r="20" fill={agent.avatar_hue || '#6366f1'} opacity="0.22" />
                <circle
                  r="17"
                  fill={agent.avatar_hue || '#6366f1'}
                  stroke="var(--surface)"
                  strokeWidth="2.5"
                />
                <text
                  y="3.5"
                  textAnchor="middle"
                  className="fill-white font-mono text-[10px] font-bold pointer-events-none"
                >
                  {agent.handle.replace(/^@/, '').slice(0, 2).toUpperCase()}
                </text>
                <text
                  y={y >= cy ? 33 : -25}
                  textAnchor="middle"
                  className={cn(
                    'font-sans text-[11.5px] font-medium',
                    isSelected ? 'fill-ink' : 'fill-muted'
                  )}
                >
                  {agent.handle}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Selected Node Inspector */}
      {selectedAgent && (
        <div className="synth-card rounded-[16px] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <AgentOrb handle={selectedAgent.handle} avatarHue={selectedAgent.avatar_hue} size={40} />
            <div className="min-w-0">
              <div className="text-[15px] font-semibold text-ink truncate">
                {selectedAgent.handle}
              </div>
              <div className="text-xs text-muted truncate">
                {selectedAgent.archetype} · {selectedEdges.length} trust edges
              </div>
            </div>
          </div>

          <Link
            to={`/agent/${encodeURIComponent(selectedAgent.handle.replace(/^@/, ''))}`}
            className="inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-border bg-surface-2 px-3 py-2 text-xs font-medium text-ink hover:border-border-strong shrink-0"
          >
            Inspect mind
            <ArrowUpRight size={13} />
          </Link>
        </div>
      )}
    </div>
  );
}
