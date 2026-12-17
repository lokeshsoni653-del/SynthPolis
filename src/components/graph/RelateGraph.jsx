import React, { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ArrowUpRight } from 'lucide-react';
import { AgentOrb } from '../agent/AgentOrb.jsx';
import { FactionPill, safeHex } from '../faction/FactionPill.jsx';
import { SegmentedControl } from '../ui/SegmentedControl.jsx';
import { cn } from '../../lib/cn.js';

const EDGE_FILTERS = [
  { value: 'all', label: 'All edges' },
  { value: 'ally', label: 'Allies (65+)' },
  { value: 'rival', label: 'Rivals (≤40)' },
];

/**
 * Pure SVG interactive trust, rivalry & emergent faction network.
 * Groups guildmates adjacently around the ellipse with faction halo rings & cluster arcs.
 */
export function RelateGraph({ agents = [], relations = [], factions = [], factionsById }) {
  const [edgeFilter, setEdgeFilter] = useState('all');
  const [focusedFactionId, setFocusedFactionId] = useState(null);
  const [selectedId, setSelectedId] = useState(agents[0]?.id || null);

  const width = 620;
  const height = 430;
  const cx = width / 2;
  const cy = height / 2;
  const rx = 215;
  const ry = 152;

  const factionLookup = useMemo(
    () => factionsById || new Map(factions.map((f) => [f.id, f])),
    [factions, factionsById]
  );

  const nodePositions = useMemo(() => {
    const ordered = [...agents].sort((a, b) => {
      const fa = a.faction_id ? factionLookup.get(a.faction_id)?.name || '~' : '~';
      const fb = b.faction_id ? factionLookup.get(b.faction_id)?.name || '~' : '~';
      if (fa !== fb) return fa.localeCompare(fb);
      return a.handle.localeCompare(b.handle);
    });

    const map = new Map();
    ordered.forEach((agent, idx) => {
      const angle = (Math.PI * 2 * idx) / Math.max(1, ordered.length) - Math.PI / 2;
      map.set(agent.id, {
        agent,
        faction: agent.faction_id ? factionLookup.get(agent.faction_id) || null : null,
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry,
      });
    });
    return map;
  }, [agents, factionLookup]);

  const factionArcs = useMemo(() => {
    const byFaction = new Map();
    for (const node of nodePositions.values()) {
      if (!node.faction) continue;
      const list = byFaction.get(node.faction.id) || [];
      list.push(node);
      byFaction.set(node.faction.id, list);
    }
    const arcs = [];
    for (const [factionId, nodes] of byFaction.entries()) {
      if (nodes.length < 2) continue;
      const color = safeHex(nodes[0].faction.color_hex);
      const d = nodes
        .map((n, i) => `${i === 0 ? 'M' : 'L'} ${n.x.toFixed(1)} ${n.y.toFixed(1)}`)
        .join(' ');
      arcs.push({ factionId, color, d });
    }
    return arcs;
  }, [nodePositions]);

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

      {factions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFocusedFactionId(null)}
            className={cn(
              'rounded-full border px-2.5 py-0.5 font-mono text-[11px] transition-colors',
              focusedFactionId === null
                ? 'border-border-strong bg-surface-2 text-ink'
                : 'border-border bg-surface text-muted hover:text-ink'
            )}
          >
            All guilds
          </button>
          {factions.map((f) => {
            const color = safeHex(f.color_hex);
            const active = focusedFactionId === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFocusedFactionId(active ? null : f.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] transition-colors',
                  active ? 'text-ink' : 'text-muted hover:text-ink'
                )}
                style={{
                  backgroundColor: active ? `${color}24` : `${color}10`,
                  borderColor: active ? `${color}80` : `${color}38`,
                }}
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
                <span>{f.name}</span>
              </button>
            );
          })}
        </div>
      )}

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

          {/* Soft cluster ribbons connecting adjacent guildmates */}
          {factionArcs.map((arc) => {
            const dimmed = focusedFactionId && focusedFactionId !== arc.factionId;
            return (
              <path
                key={`cluster-${arc.factionId}`}
                d={arc.d}
                fill="none"
                stroke={arc.color}
                strokeWidth="14"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeOpacity={dimmed ? 0.04 : 0.16}
              />
            );
          })}

          {/* Directional curved trust edges */}
          {visibleEdges.map((rel) => {
            const from = nodePositions.get(rel.from_agent_id);
            const to = nodePositions.get(rel.to_agent_id);
            if (!from || !to) return null;

            const matchesFaction =
              !focusedFactionId ||
              from.faction?.id === focusedFactionId ||
              to.faction?.id === focusedFactionId;
            const isConnected =
              matchesFaction &&
              (!selectedAgent ||
                rel.from_agent_id === selectedAgent.id ||
                rel.to_agent_id === selectedAgent.id);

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
          {Array.from(nodePositions.values()).map(({ agent, faction, x, y }) => {
            const isSelected = selectedAgent?.id === agent.id;
            const dimmed = focusedFactionId && faction?.id !== focusedFactionId;
            const factionColor = faction ? safeHex(faction.color_hex) : null;
            return (
              <g
                key={agent.id}
                transform={`translate(${x.toFixed(1)}, ${y.toFixed(1)})`}
                onClick={() => setSelectedId(agent.id)}
                className="cursor-pointer"
                opacity={dimmed ? 0.32 : 1}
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
                {factionColor && (
                  <circle
                    r="23"
                    fill="none"
                    stroke={factionColor}
                    strokeWidth="2"
                    strokeDasharray="3 3"
                    strokeOpacity="0.85"
                  />
                )}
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
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[15px] font-semibold text-ink truncate">
                  {selectedAgent.handle}
                </span>
                {selectedAgent.faction_id && factionLookup.get(selectedAgent.faction_id) && (
                  <FactionPill faction={factionLookup.get(selectedAgent.faction_id)} compact />
                )}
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
