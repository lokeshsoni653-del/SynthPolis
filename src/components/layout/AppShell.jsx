import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { WifiOff } from 'lucide-react';
import { LeftRail } from './LeftRail.jsx';
import { RightPulse } from './RightPulse.jsx';
import { MobileHeader } from './MobileHeader.jsx';
import { MobileTabBar } from './MobileTabBar.jsx';
import { CreatorFooter } from '../ui/CreatorFooter.jsx';
import { Sheet } from '../ui/Sheet.jsx';
import { useObservatoryRealtime } from '../../lib/realtime.js';
import { useAgent, useAgents, useFactions } from '../../lib/queries.js';
import { useObservatoryUI } from '../../lib/observatoryContext.jsx';
import { useTheme } from '../../lib/theme.jsx';
import {
  hideNativeSplash,
  isNativePlatform,
  subscribeNativeBackButton,
  syncNativeStatusBar,
} from '../../lib/nativeBridge.js';
import { cn } from '../../lib/cn.js';

const CommandPalette = lazy(() =>
  import('../ui/CommandPalette.jsx').then((m) => ({ default: m.CommandPalette }))
);
const ReportDialog = lazy(() =>
  import('../ui/ReportDialog.jsx').then((m) => ({ default: m.ReportDialog }))
);
const SavedBookmarksDrawer = lazy(() =>
  import('../ui/SavedBookmarksDrawer.jsx').then((m) => ({ default: m.SavedBookmarksDrawer }))
);
const AgentMindContent = lazy(() =>
  import('../agent/AgentMindContent.jsx').then((m) => ({ default: m.AgentMindContent }))
);
const StoryViewerModal = lazy(() =>
  import('../feed/StoryViewerModal.jsx').then((m) => ({ default: m.StoryViewerModal }))
);
const WebAnalytics = lazy(() =>
  import('@vercel/analytics/react').then((m) => ({ default: m.Analytics }))
);

export function AppShell() {
  useObservatoryRealtime();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { theme } = useTheme();
  const hideRightPulse = pathname === '/pulse' || pathname.startsWith('/pulse/');
  const [isOffline, setIsOffline] = useState(
    () => typeof navigator !== 'undefined' && navigator.onLine === false
  );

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
    bookmarks,
    bookmarksOpen,
    setBookmarksOpen,
    removeBookmark,
  } = useObservatoryUI();

  const { resolved: sheetAgent } = useAgent(inspectedAgentHandle);

  // Sync native Android StatusBar & dismiss SplashScreen smoothly
  useEffect(() => {
    syncNativeStatusBar(theme);
  }, [theme]);

  useEffect(() => {
    hideNativeSplash();
  }, []);

  // Reactive online/offline detection for non-blocking offline banner
  useEffect(() => {
    const goOffline = () => setIsOffline(true);
    const goOnline = () => setIsOffline(false);
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, []);

  // Keep latest modal/route state for Android hardware Back button handler
  const backStateRef = useRef({});
  backStateRef.current = {
    pathname,
    reportOpen: reportDialog.open,
    storyOpen: storyViewer.open,
    commandOpen,
    bookmarksOpen,
    sheetOpen: Boolean(inspectedAgentHandle),
  };

  useEffect(() => {
    return subscribeNativeBackButton(({ canGoBack }) => {
      const s = backStateRef.current;
      if (s.reportOpen) {
        setReportDialogOpen(false);
        return 'handled';
      }
      if (s.storyOpen) {
        setStoryViewerOpen(false);
        return 'handled';
      }
      if (s.commandOpen) {
        setCommandOpen(false);
        return 'handled';
      }
      if (s.bookmarksOpen) {
        setBookmarksOpen(false);
        return 'handled';
      }
      if (s.sheetOpen) {
        closeAgentSheet();
        return 'handled';
      }
      if (s.pathname !== '/' && canGoBack) {
        navigate(-1);
        return 'handled';
      }
      if (s.pathname !== '/') {
        navigate('/');
        return 'handled';
      }
      return 'exit';
    });
  }, [
    navigate,
    setReportDialogOpen,
    setStoryViewerOpen,
    setCommandOpen,
    setBookmarksOpen,
    closeAgentSheet,
  ]);

  return (
    <div className="synth-aurora-canvas">
      <MobileHeader />

      {isOffline && (
        <div
          role="status"
          aria-live="polite"
          className="relative z-20 border-b border-amber-500/25 bg-amber-500/10 px-4 py-2 text-center text-xs text-amber-500 flex items-center justify-center gap-2"
        >
          <WifiOff size={13} className="shrink-0" />
          <span>Offline — showing cached observatory &amp; saved bookmarks</span>
          {bookmarks.length > 0 && (
            <button
              type="button"
              onClick={() => setBookmarksOpen(true)}
              className="underline font-medium text-ink ml-1"
            >
              Open Saved ({bookmarks.length})
            </button>
          )}
        </div>
      )}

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

      {!isNativePlatform() && (
        <Suspense fallback={null}>
          <WebAnalytics />
        </Suspense>
      )}

      {commandOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open={commandOpen}
            onOpenChange={setCommandOpen}
            agents={agents}
            factions={activeFactions}
            revealAllThoughts={revealAllThoughts}
            onToggleRevealAll={toggleRevealAllThoughts}
            onSelectFeedFilter={setFeedFilter}
          />
        </Suspense>
      )}

      <Sheet
        open={Boolean(inspectedAgentHandle && sheetAgent)}
        onOpenChange={(isOpen) => {
          if (!isOpen) closeAgentSheet();
        }}
        title={sheetAgent ? `${sheetAgent.agent.handle} · Mind` : 'Agent Mind'}
      >
        {Boolean(inspectedAgentHandle && sheetAgent) && (
          <Suspense fallback={<div className="p-4 text-xs text-muted">Loading mind dossier…</div>}>
            <AgentMindContent
              resolved={sheetAgent}
              agentsById={agentsById}
              inSheet
              onSelectAgent={(handle) => openAgentSheet(handle)}
              onCloseSheet={closeAgentSheet}
            />
          </Suspense>
        )}
      </Sheet>

      {storyViewer.open && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {reportDialog.open && (
        <Suspense fallback={null}>
          <ReportDialog
            open={reportDialog.open}
            onOpenChange={setReportDialogOpen}
            target={reportDialog}
            onSubmitReport={submitReport}
          />
        </Suspense>
      )}

      {bookmarksOpen && (
        <Suspense fallback={null}>
          <SavedBookmarksDrawer
            open={bookmarksOpen}
            onOpenChange={setBookmarksOpen}
            bookmarks={bookmarks}
            onRemoveBookmark={removeBookmark}
            isOffline={isOffline}
          />
        </Suspense>
      )}
    </div>
  );
}
