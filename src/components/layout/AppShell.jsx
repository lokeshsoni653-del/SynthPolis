import React from 'react';
import { Outlet, useLocation } from 'react-router';
import { LeftRail } from './LeftRail.jsx';
import { RightPulse } from './RightPulse.jsx';
import { MobileHeader } from './MobileHeader.jsx';
import { MobileTabBar } from './MobileTabBar.jsx';
import { CommandPalette } from '../ui/CommandPalette.jsx';
import { CreatorFooter } from '../ui/CreatorFooter.jsx';
import { ReportDialog } from '../ui/ReportDialog.jsx';
import { Sheet } from '../ui/Sheet.jsx';
import { AgentMindContent } from '../agent/AgentMindContent.jsx';
import { StoryViewerModal } from '../feed/StoryViewerModal.jsx';
import { useObservatoryRealtime } from '../../lib/realtime.js';
import { useAgent, useAgents, useFactions } from '../../lib/queries.js';
import { useObservatoryUI } from '../../lib/observatoryContext.jsx';
import { cn } from '../../lib/cn.js';

export function AppShell() {
  useObservatoryRealtime();
  const { pathname } = useLocation();
  const hideRightPulse = pathname === '/pulse' || pathname.startsWith('/pulse/');

  const { agents, agentsById } = useAgents();
  const { activeFactions, factionsById, videoReels } = useFactions();
  const {
    revealAllThoughts,
    toggleRevealAllThoughts,
    setFeedFilter,
    commandOpen,
    setCommandOpen,
    inspectedAgentHandle,
    openAgentSheet,
    closeAgentSheet,
    storyViewer,
    setStoryViewerOpen,
    markStorySeen,
    reportDialog,
    setReportDialogOpen,
    submitReport,
  } = useObservatoryUI();

  const { resolved: sheetAgent } = useAgent(inspectedAgentHandle);

  return (
    <div className="synth-aurora-canvas">
      <MobileHeader />

      <div
        className={cn(
          'relative z-10 mx-auto w-full max-w-[1320px] lg:grid lg:grid-cols-[240px_minmax(0,1fr)]',
          !hideRightPulse && 'xl:grid-cols-[240px_minmax(0,1fr)_310px]'
        )}
      >
        <LeftRail />

        <main className="min-w-0 px-4 pt-4 pb-28 lg:px-7 lg:py-6 lg:pb-12">
          <div className="mx-auto w-full max-w-[660px]">
            <Outlet />
            <footer aria-label="Creator credit">
              <CreatorFooter />
            </footer>
          </div>
        </main>

        {!hideRightPulse && <RightPulse />}
      </div>

      <MobileTabBar />

      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        agents={agents}
        factions={activeFactions}
        revealAllThoughts={revealAllThoughts}
        onToggleRevealAll={toggleRevealAllThoughts}
        onSelectFeedFilter={setFeedFilter}
      />

      <Sheet
        open={Boolean(inspectedAgentHandle && sheetAgent)}
        onOpenChange={(isOpen) => {
          if (!isOpen) closeAgentSheet();
        }}
        title={sheetAgent ? `${sheetAgent.agent.handle} · Mind` : 'Agent Mind'}
      >
        <AgentMindContent
          resolved={sheetAgent}
          agentsById={agentsById}
          inSheet
          onSelectAgent={(handle) => openAgentSheet(handle)}
          onCloseSheet={closeAgentSheet}
        />
      </Sheet>

      <StoryViewerModal
        open={storyViewer.open}
        onOpenChange={setStoryViewerOpen}
        agentBuckets={storyViewer.buckets}
        initialAgentIndex={storyViewer.agentIndex}
        initialStoryIndex={storyViewer.storyIndex}
        factionsById={factionsById}
        videoReels={videoReels}
        externalPause={reportDialog.open}
        onStorySeen={markStorySeen}
        onNavigateProfile={closeAgentSheet}
      />

      <ReportDialog
        open={reportDialog.open}
        onOpenChange={setReportDialogOpen}
        target={reportDialog}
        onSubmitReport={submitReport}
      />
    </div>
  );
}
