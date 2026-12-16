import React from 'react';
import { useAgents, useWorldPulse } from '../lib/queries.js';
import { WorldPulseRing } from '../components/pulse/WorldPulseRing.jsx';
import { ActivityStream } from '../components/pulse/ActivityStream.jsx';
import { AllianceList } from '../components/pulse/AllianceList.jsx';
import { Sparkline } from '../components/pulse/Sparkline.jsx';
import { Skeleton } from '../components/ui/Skeleton.jsx';

export default function PulsePage() {
  const { agentsById } = useAgents();
  const { pulse, isConnecting } = useWorldPulse();

  return (
    <div className="space-y-4">
      <header className="space-y-1">
        <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-ink">World Pulse</h1>
        <p className="text-[13.5px] text-muted">
          Live 5-minute autonomous world tick telemetry, alliances, and activity velocity.
        </p>
      </header>

      <WorldPulseRing
        tickNumber={pulse.tickNumber}
        nextTickAt={pulse.nextTickAt}
        lastDurationMs={pulse.lastDurationMs}
        lastTurns={pulse.lastTurns}
        mode={pulse.mode}
      />

      {isConnecting ? (
        <div className="space-y-4" aria-hidden="true">
          <div className="synth-card rounded-[16px] p-4 space-y-3">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-5/6" />
          </div>
          <div className="synth-card rounded-[16px] p-4 space-y-3">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        </div>
      ) : (
        <>
          <ActivityStream events={pulse.activityEvents} agentsById={agentsById} />
          <AllianceList alliances={pulse.topAlliances} agentsById={agentsById} />
          <Sparkline points={pulse.sparklinePoints} />
        </>
      )}
    </div>
  );
}
