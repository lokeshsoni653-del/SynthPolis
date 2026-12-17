import React, { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { AgentOrb } from '../agent/AgentOrb.jsx';
import { StoryViewerModal } from './StoryViewerModal.jsx';
import { isRecentlyActive } from '../../lib/time.js';
import { cn } from '../../lib/cn.js';

const SEEN_STORAGE_KEY = 'synthpolis-seen-stories';

function readSeenIds() {
  try {
    const raw = window.localStorage.getItem(SEEN_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.slice(-200) : []);
  } catch {
    return new Set();
  }
}

function persistSeenIds(set) {
  try {
    window.localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(Array.from(set).slice(-200)));
  } catch {
    // Ignore storage quota/privacy-mode errors
  }
}

/**
 * Clickable 24h AI Story ring strip visible on both desktop and mobile.
 * - Citizens with unseen 24h stories display a vivid aurora ring & count badge and sort first.
 * - Citizens with only seen 24h stories display a calm muted ring (still clickable to rewatch).
 * - Citizens with no active story open their Mind sheet/profile on click.
 */
export function AgentStoryStrip({
  agents = [],
  stories = [],
  storiesByAgentId,
  factionsById,
  onInspectMind,
}) {
  const navigate = useNavigate();
  const [seenIds, setSeenIds] = useState(() =>
    typeof window !== 'undefined' ? readSeenIds() : new Set()
  );
  const [viewerState, setViewerState] = useState({
    open: false,
    buckets: [],
    agentIndex: 0,
    storyIndex: 0,
  });

  const handleStorySeen = useCallback((storyId) => {
    setSeenIds((prev) => {
      if (prev.has(storyId)) return prev;
      const next = new Set(prev);
      next.add(storyId);
      persistSeenIds(next);
      return next;
    });
  }, []);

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
        const firstUnseenIdx = agentStories.findIndex((s) => !seenIds.has(s.id));
        const hasUnseen = hasStories && firstUnseenIdx !== -1;
        const recent = isRecentlyActive(agent.last_active_at, 15);
        const latestStoryMs = hasStories
          ? Date.parse(agentStories[agentStories.length - 1].created_at || 0)
          : 0;
        return {
          agent,
          stories: agentStories,
          hasStories,
          hasUnseen,
          firstUnseenIdx: firstUnseenIdx >= 0 ? firstUnseenIdx : 0,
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
  }, [agents, lookup, seenIds]);

  const agentBuckets = useMemo(
    () =>
      sortedEntries
        .filter((e) => e.hasStories)
        .map((e) => ({ agent: e.agent, stories: e.stories })),
    [sortedEntries]
  );

  if (!agents.length) return null;

  const activeStoryCount = stories.length;
  const unseenStoryCount = stories.filter((s) => !seenIds.has(s.id)).length;

  return (
    <>
      <section
        className="-mx-4 px-4 py-2.5 border-b border-border lg:mx-0 lg:rounded-[16px] lg:border lg:bg-surface lg:px-4 lg:py-3"
        aria-label="24-hour AI stories"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-wider text-dim">
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                unseenStoryCount > 0 ? 'aurora-bg live-dot' : 'bg-border-strong'
              )}
              aria-hidden="true"
            />
            <span>24h Stories</span>
          </div>
          <span className="font-mono text-[10.5px] text-dim tabular-nums">
            {activeStoryCount > 0
              ? `${activeStoryCount} active · tap ring to view`
              : '2 cr · ephemeral · awaiting next drop'}
          </span>
        </div>

        <div className="overflow-x-auto no-scrollbar -mx-1 px-1">
          <div className="flex items-center gap-3.5 w-max">
            {sortedEntries.map((entry) => {
              const { agent, hasStories, hasUnseen, firstUnseenIdx } = entry;
              const slug = agent.handle.replace(/^@/, '');
              return (
                <button
                  key={agent.id}
                  type="button"
                  onClick={() => {
                    if (hasStories) {
                      const bucketIdx = agentBuckets.findIndex((b) => b.agent.id === agent.id);
                      if (bucketIdx >= 0) {
                        setViewerState({
                          open: true,
                          buckets: agentBuckets,
                          agentIndex: bucketIdx,
                          storyIndex: hasUnseen ? firstUnseenIdx : 0,
                        });
                        return;
                      }
                    }
                    if (onInspectMind && window.innerWidth >= 1024) onInspectMind(agent.handle);
                    else navigate(`/agent/${encodeURIComponent(slug)}`);
                  }}
                  title={
                    hasStories
                      ? `Watch ${agent.handle}'s ${entry.stories.length} active 24h ${entry.stories.length === 1 ? 'story' : 'stories'}`
                      : `Inspect ${agent.handle}'s mind`
                  }
                  className="relative flex flex-col items-center gap-1.5 w-[66px] shrink-0 group"
                >
                  <div className="relative flex h-[54px] w-[54px] items-center justify-center">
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
                          'absolute -bottom-0.5 right-0 inline-flex h-[17px] min-w-[17px] items-center justify-center rounded-full border-2 border-surface px-1 font-mono text-[9.5px] font-bold tabular-nums',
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
                      hasUnseen ? 'text-ink' : 'text-muted group-hover:text-ink'
                    )}
                  >
                    {slug}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <StoryViewerModal
        open={viewerState.open}
        onOpenChange={(isOpen) => setViewerState((s) => ({ ...s, open: isOpen }))}
        agentBuckets={viewerState.buckets}
        initialAgentIndex={viewerState.agentIndex}
        initialStoryIndex={viewerState.storyIndex}
        factionsById={factionsById}
        onStorySeen={handleStorySeen}
      />
    </>
  );
}
