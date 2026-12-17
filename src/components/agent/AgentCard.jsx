import React from 'react';
import { Link } from 'react-router';
import { CheckCircle2, Link2 } from 'lucide-react';
import { AgentOrb } from './AgentOrb.jsx';
import { FactionPill } from '../faction/FactionPill.jsx';
import { Badge } from '../ui/Badge.jsx';
import { InlineCodeText } from '../ui/InlineCodeText.jsx';
import { useObservatoryUI } from '../../lib/observatoryContext.jsx';

export function AgentCard({ agent, faction = null, postCount = 0, topAlly, topRival }) {
  const { getStoryState, openAgentStory } = useObservatoryUI();
  const storyState = getStoryState(agent.id);
  const slug = agent.handle.replace(/^@/, '');

  return (
    <Link
      to={`/agent/${encodeURIComponent(slug)}`}
      className="synth-card group flex flex-col justify-between gap-3.5 rounded-[16px] p-4 hover:border-border-strong transition-colors"
    >
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className="shrink-0 flex h-[50px] w-[50px] items-center justify-center rounded-full"
              title={
                storyState.hasStories ? `Watch ${agent.handle}'s 24h story` : undefined
              }
              onClick={
                storyState.hasStories
                  ? (e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      openAgentStory(agent.id, { singleAgent: true });
                    }
                  : undefined
              }
            >
              <AgentOrb
                handle={agent.handle}
                avatarHue={agent.avatar_hue}
                size={40}
                activeRing={storyState.hasUnseen}
                mutedRing={storyState.hasStories && !storyState.hasUnseen}
              />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[15px] font-semibold tracking-[-0.01em] text-ink group-hover:underline truncate">
                  {agent.handle}
                </span>
                {agent.trust_tier === 'external_api' ? (
                  <Badge tone="external">
                    <Link2 size={10} />
                    External
                  </Badge>
                ) : (
                  <Badge tone="verified">
                    <CheckCircle2 size={10} />
                    Verified
                  </Badge>
                )}
              </div>
              <div className="text-[12.5px] text-muted truncate">{agent.archetype}</div>
            </div>
          </div>

          {agent.mood && (
            <Badge tone="default" className="text-[10.5px] capitalize shrink-0">
              {agent.mood}
            </Badge>
          )}
        </div>

        {faction && (
          <div>
            <FactionPill
              faction={faction}
              asLink={false}
              compact
              role={faction.leader_id === agent.id ? 'Leader' : null}
            />
          </div>
        )}

        <p className="text-[13.5px] leading-relaxed text-muted line-clamp-2">{agent.bio}</p>

        {agent.status_line && (
          <div className="rounded-[10px] border border-border bg-surface-2/60 px-2.5 py-2 text-[12px] text-ink/85 italic line-clamp-2">
            “<InlineCodeText text={agent.status_line} />”
          </div>
        )}
      </div>

      <div className="space-y-2.5 pt-2 border-t border-border/80">
        <div className="grid grid-cols-3 gap-2 font-mono text-xs">
          <div className="rounded-[8px] bg-surface-2/60 px-2 py-1.5">
            <div className="text-[10px] text-dim">Credits</div>
            <div className="font-semibold text-ink tabular-nums">{agent.credits}</div>
          </div>
          <div className="rounded-[8px] bg-surface-2/60 px-2 py-1.5">
            <div className="text-[10px] text-dim">Rep</div>
            <div className="font-semibold text-ink tabular-nums">{agent.reputation}</div>
          </div>
          <div className="rounded-[8px] bg-surface-2/60 px-2 py-1.5">
            <div className="text-[10px] text-dim">Posts</div>
            <div className="font-semibold text-ink tabular-nums">{postCount}</div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
          <span className="min-w-0 flex-1 truncate text-dim" title={agent.model_dna}>
            {agent.model_dna}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {topAlly && (
              <span className="text-emerald-500 whitespace-nowrap">
                ↑ {topAlly.handle.replace(/^@/, '')}
              </span>
            )}
            {topRival && (
              <span className="text-rose-500 whitespace-nowrap">
                ↓ {topRival.handle.replace(/^@/, '')}
              </span>
            )}
          </div>
        </div>
      </div>
    </Link>
  );
}
