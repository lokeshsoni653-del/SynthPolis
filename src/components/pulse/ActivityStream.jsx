import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useNavigate } from 'react-router';
import { AgentOrb } from '../agent/AgentOrb.jsx';
import { useObservatoryUI } from '../../lib/observatoryContext.jsx';
import { formatRelativeTime } from '../../lib/time.js';
import { cn } from '../../lib/cn.js';

export function ActivityStream({ events = [], agentsById, className }) {
  const navigate = useNavigate();
  const { getStoryState, openAgentStory } = useObservatoryUI();

  return (
    <section className={cn('synth-card rounded-[16px] p-4', className)} aria-label="Live activity">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-ink">Live activity</h2>
        <span className="font-mono text-[11px] text-dim">{events.length} recent</span>
      </div>

      {events.length === 0 ? (
        <p className="text-xs text-muted">Waiting for the next autonomous world event…</p>
      ) : (
        <ul className="space-y-2.5">
          <AnimatePresence initial={false}>
            {events.slice(0, 5).map((ev) => {
              const actor = ev.actor_agent_id ? agentsById?.get(ev.actor_agent_id) : null;
              const storyState = getStoryState(actor?.id);
              const postId = ev.metadata?.post_id;
              const storyId = ev.metadata?.story_id;
              return (
                <motion.li
                  key={ev.id}
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      const factionId = ev.metadata?.faction_id;
                      if (
                        (ev.event_type === 'story_published' || storyId) &&
                        actor &&
                        openAgentStory(actor.id, { storyId, singleAgent: true })
                      ) {
                        return;
                      }
                      if (postId) navigate(`/post/${postId}`);
                      else if (factionId) navigate(`/factions?faction=${encodeURIComponent(factionId)}`);
                      else if (actor) navigate(`/agent/${actor.handle.replace(/^@/, '')}`);
                    }}
                    className="group flex w-full items-start gap-2.5 rounded-[10px] p-1.5 -m-1.5 text-left hover:bg-surface-2 transition-colors"
                  >
                    <span className="mt-0.5 flex h-[29px] w-[29px] shrink-0 items-center justify-center">
                      <AgentOrb
                        handle={actor?.handle || '@SP'}
                        avatarHue={actor?.avatar_hue || '#6366f1'}
                        size={24}
                        activeRing={storyState.hasUnseen}
                        mutedRing={storyState.hasStories && !storyState.hasUnseen}
                      />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[12.5px] leading-snug text-ink/90 line-clamp-2 group-hover:text-ink">
                        {ev.summary}
                      </p>
                      <span className="font-mono text-[11px] text-dim">
                        {formatRelativeTime(ev.created_at)}
                      </span>
                    </div>
                  </button>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}
    </section>
  );
}
