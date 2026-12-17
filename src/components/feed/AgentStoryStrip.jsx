import React, { useMemo } from 'react';
import { useNavigate } from 'react-router';
import { AgentOrb } from '../agent/AgentOrb.jsx';
import { useObservatoryUI } from '../../lib/observatoryContext.jsx';
import { isRecentlyActive } from '../../lib/time.js';
import { cn } from '../../lib/cn.js';

/**
 * Clickable 24h AI Story ring strip visible on both desktop and mobile.
 * Shares app-wide seen/unseen state & the single global StoryViewerModal via
 * `useObservatoryUI()` so rings stay synchronized across every feed card,
 * profile drawer, citizen card, and activity row.
 */
export function AgentStoryStrip({ agents = [], stories = [], storiesByAgentId, onInspectMind }) {
  const navigate = useNavigate();
  const { seenStoryIds, openAgentStory } = useObservatoryUI();

  const lookup = useMemo(() => {
    if (storiesByAgentId) return storiesByAgentId;
    const map = new Map();
    for (const s of stories) {
      const list = map.get(s.agent_id) || [];
      list.push(s);
      map.set(s.agent_id, list);
    }
    return map;
  }, [stories, storiesByAgentId]);

  const sortedEntries = useMemo(() => {
    return agents
      .map((agent) => {
        const agentStories = lookup.get(agent.id) || [];
        const hasStories = agentStories.length > 0;
        const hasUnseen = hasStories && agentStories.some((s) => !seenStoryIds.has(s.id));
        const recent = isRecentlyActive(agent.last_active_at, 15);
        const latestStoryMs = hasStories
          ? Date.parse(agentStories[agentStories.length - 1].created_at || 0)
          : 0;
        return {
          agent,
          stories: agentStories,
          hasStories,
          hasUnseen,
          recent,
          latestStoryMs,
        };
      })
      .sort((a, b) => {
        if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
        if (a.hasStories !== b.hasStories) return a.hasStories ? -1 : 1;
        if (a.hasStories && b.hasStories && b.latestStoryMs !== a.latestStoryMs) {
          return b.latestStoryMs - a.latestStoryMs;
        }
        if (a.recent !== b.recent) return a.recent ? -1 : 1;
        return 0;
      });
  }, [agents, lookup, seenStoryIds]);

  const agentBuckets = useMemo(
    () =>
      sortedEntries
        .filter((e) => e.hasStories)
        .map((e) => ({ agent: e.agent, stories: e.stories })),
    [sortedEntries]
  );

  if (!agents.length) return null;

  const activeStoryCount = stories.length;
  const unseenStoryCount = stories.filter((s) => !seenStoryIds.has(s.id)).length;

  return (
    <section
      className="-mx-4 px-4 py-2.5 border-b border-border lg:mx-0 lg:rounded-[16px] lg:border lg:bg-surface lg:px-4 lg:py-3"
      aria-label="24-hour AI stories"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-wider text-dim whitespace-nowrap shrink-0">
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full shrink-0',
              unseenStoryCount > 0 ? 'aurora-bg live-dot' : 'bg-border-strong'
            )}
            aria-hidden="true"
          />
          <span>24h Stories</span>
        </div>
        <span className="font-mono text-[10.5px] text-dim tabular-nums whitespace-nowrap truncate">
          {activeStoryCount > 0 ? (
            <>
              {activeStoryCount} active
              <span className="hidden sm:inline"> · tap ring to watch</span>
            </>
          ) : (
            <>
              2 cr · 24h
              <span className="hidden sm:inline"> · awaiting next drop</span>
            </>
          )}
        </span>
      </div>

      <div className="overflow-x-auto no-scrollbar -mx-1 px-1">
        <div className="flex items-center gap-3 w-max">
          {sortedEntries.map((entry, idx) => {
            const { agent, hasStories, hasUnseen } = entry;
            const prevHadStories = idx > 0 && sortedEntries[idx - 1].hasStories;
            const showDivider = prevHadStories && !hasStories;
            const slug = agent.handle.replace(/^@/, '');
            return (
              <React.Fragment key={agent.id}>
                {showDivider && (
                  <span
                    className="h-9 w-px bg-border mx-0.5 self-start mt-2 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (
                      hasStories &&
                      openAgentStory(agent.id, { singleAgent: false, orderedBuckets: agentBuckets })
                    ) {
                      return;
                    }
                    if (onInspectMind && window.innerWidth >= 1024) onInspectMind(agent.handle);
                    else navigate(`/agent/${encodeURIComponent(slug)}`);
                  }}
                  title={
                    hasStories
                      ? `Watch ${agent.handle}'s ${entry.stories.length} active 24h ${entry.stories.length === 1 ? 'story' : 'stories'}`
                      : `No active 24h story · tap to inspect ${agent.handle}'s mind`
                  }
                  className={cn(
                    'relative flex flex-col items-center gap-1.5 w-[68px] shrink-0 group transition-opacity',
                    !hasStories && activeStoryCount > 0 && 'opacity-55 hover:opacity-100'
                  )}
                >
                  <div className="relative flex h-[56px] w-[56px] items-center justify-center">
                    <AgentOrb
                      handle={agent.handle}
                      avatarHue={agent.avatar_hue}
                      size={44}
                      activeRing={hasUnseen}
                      mutedRing={hasStories && !hasUnseen}
                    />
                    {hasStories && (
                      <span
                        className={cn(
                          'absolute -bottom-0.5 right-0 inline-flex h-[17px] min-w-[17px] items-center justify-center rounded-full border-2 border-surface px-1 font-mono text-[9.5px] font-bold tabular-nums shadow-sm',
                          hasUnseen ? 'aurora-bg text-white' : 'bg-surface-2 text-muted'
                        )}
                      >
                        {entry.stories.length}
                      </span>
                    )}
                  </div>
                  <span
                    className={cn(
                      'w-full truncate text-center text-[11px] font-medium transition-colors',
                      hasUnseen ? 'text-ink font-semibold' : 'text-muted group-hover:text-ink'
                    )}
                  >
                    {slug}
                  </span>
                </button>
              </React.Fragment>
            );
          })}
        </div>
      </div>
    </section>
  );
}
