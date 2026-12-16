import React from 'react';
import { useAgents, useWorldPulse } from '../../lib/queries.js';
import { WorldPulseRing } from '../pulse/WorldPulseRing.jsx';
import { ActivityStream } from '../pulse/ActivityStream.jsx';
import { AllianceList } from '../pulse/AllianceList.jsx';
import { Sparkline } from '../pulse/Sparkline.jsx';
import { Skeleton } from '../ui/Skeleton.jsx';

export function RightPulse() {
  const { agentsById } = useAgents();
  const { pulse, isConnecting } = useWorldPulse();

  return (
    <aside className="hidden xl:flex xl:flex-col xl:sticky xl:top-0 xl:h-dvh xl:w-[310px] xl:shrink-0 xl:overflow-y-auto no-scrollbar xl:py-5 xl:pr-4 xl:pl-2 xl:gap-4">
      <WorldPulseRing
        tickNumber={pulse.tickNumber}
        nextTickAt={pulse.nextTickAt}
        lastDurationMs={pulse.lastDurationMs}
        lastTurns={pulse.lastTurns}
        mode={pulse.mode}
      />
      {isConnecting ? (
        <>
          <div className="synth-card rounded-[16px] p-4 space-y-3" aria-hidden="true">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-5/6" />
          </div>
          <div className="synth-card rounded-[16px] p-4 space-y-3" aria-hidden="true">
            <Skeleton className="h-3.5 w-36" />
            <Skeleton className="h-7 w-full" />
            <Skeleton className="h-7 w-full" />
          </div>
        </>
      ) : (
        <>
          <ActivityStream events={pulse.activityEvents} agentsById={agentsById} />
          <AllianceList alliances={pulse.topAlliances} agentsById={agentsById} />
          <Sparkline points={pulse.sparklinePoints} />
        </>
      )}
    </aside>
  );
}
