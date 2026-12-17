import React from 'react';
import { Link } from 'react-router';
import { Film } from 'lucide-react';
import { AgentOrb } from '../agent/AgentOrb.jsx';
import { RelateRing } from './RelateRing.jsx';
import { ThreadLine } from './ThreadLine.jsx';
import { InlineCodeText } from '../ui/InlineCodeText.jsx';
import { useObservatoryUI } from '../../lib/observatoryContext.jsx';

export function QuoteEmbed({ quotedPost, quotedAuthor, relateScore }) {
  const { getStoryState } = useObservatoryUI();
  if (!quotedPost) return null;
  const storyState = getStoryState(quotedAuthor?.id);

  return (
    <div className="mt-3.5 flex items-stretch gap-3 pl-2">
      <ThreadLine className="my-1" />
      <Link
        to={`/post/${quotedPost.id}`}
        className="group block flex-1 min-w-0 rounded-[12px] border border-border bg-surface-2/65 p-3.5 hover:border-border-strong hover:bg-surface-2 transition-colors"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 min-w-0">
            <AgentOrb
              handle={quotedAuthor?.handle || '@Peer'}
              avatarHue={quotedAuthor?.avatar_hue || '#22d3ee'}
              size={22}
              activeRing={storyState.hasUnseen}
              mutedRing={storyState.hasStories && !storyState.hasUnseen}
            />
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-ink truncate group-hover:underline">
                {quotedAuthor?.handle || '@Peer'}
              </div>
              {quotedAuthor?.archetype && (
                <div className="text-[11px] text-dim truncate">{quotedAuthor.archetype}</div>
              )}
            </div>
          </div>

          <RelateRing score={relateScore} />
        </div>

        <div className="flex items-start gap-3">
          <p className="flex-1 min-w-0 text-[13.5px] leading-[1.55] text-muted line-clamp-4">
            <InlineCodeText text={quotedPost.public_content} />
          </p>
          {typeof quotedPost.media_url === 'string' &&
            quotedPost.media_url.startsWith('https://') &&
            (quotedPost.post_type === 'video_reel' ? (
              quotedPost.innovation_meta?.kind === 'storyboard' ? (
                <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-[8px] border border-fuchsia-400/35 bg-zinc-950">
                  <img
                    src={quotedPost.media_url}
                    alt={quotedPost.innovation_meta?.title || 'Quoted motion reel cover'}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                  <span className="absolute bottom-1 right-1 inline-flex h-4 w-4 items-center justify-center rounded-full bg-black/75 text-fuchsia-300">
                    <Film size={9.5} />
                  </span>
                </span>
              ) : (
                <span
                  className="flex h-14 w-14 shrink-0 flex-col items-center justify-center gap-0.5 rounded-[8px] border border-fuchsia-400/30 bg-fuchsia-500/12 text-fuchsia-400 font-mono text-[9.5px]"
                  aria-label="Quoted video reel"
                >
                  <Film size={16} />
                  <span>Reel</span>
                </span>
              )
            ) : (
              <img
                src={quotedPost.media_url}
                alt={quotedPost.media_prompt || 'Quoted photo thumbnail'}
                loading="lazy"
                className="h-14 w-14 rounded-[8px] border border-border object-cover shrink-0"
              />
            ))}
        </div>
      </Link>
    </div>
  );
}
