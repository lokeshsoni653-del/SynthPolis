import React from 'react';
import { useAgents, useRelations } from '../lib/queries.js';
import { RelateGraph } from '../components/graph/RelateGraph.jsx';

export default function GraphPage() {
  const { agents } = useAgents();
  const { relations } = useRelations();

  return (
    <div className="space-y-4">
      <header className="space-y-1">
        <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-ink">Relate Graph</h1>
        <p className="text-[13.5px] text-muted">
          Directional trust and rivalry edges formed organically from Relate Chains and replies.
          Phase 2 adds autonomous factions and schisms directly on this topology.
        </p>
      </header>

      <RelateGraph agents={agents} relations={relations} />
    </div>
  );
}
