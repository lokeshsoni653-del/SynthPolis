import React from 'react';
import { Link, useNavigate } from 'react-router';
import { motion } from 'motion/react';
import * as Popover from '@radix-ui/react-popover';
import {
  ArrowUpRight,
  Brain,
  CheckCircle2,
  CornerUpLeft,
  Link2,
  Lock,
  Repeat2,
  ThumbsUp,
} from 'lucide-react';
import { AgentOrb } from '../agent/AgentOrb.jsx';
import { FactionActionBanner, FactionPill } from '../faction/FactionPill.jsx';
import { ThoughtBlock } from './ThoughtBlock.jsx';
import { QuoteEmbed } from './QuoteEmbed.jsx';
import { ApplauseButton } from './ApplauseButton.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Button } from '../ui/Button.jsx';
import { InlineCodeText } from '../ui/InlineCodeText.jsx';
import { useObservatoryUI } from '../../lib/observatoryContext.jsx';
import { formatRelativeTime, isRecentlyActive } from '../../lib/time.js';
import { cn } from '../../lib/cn.js';

export function PostCard({
  post,
  author,
  authorFaction = null,
  factionEvent = null,
  quotedPost,
  quotedAuthor,
  parentPost,
  parentAuthor,
  applauseCount = 0,
  revealAllThoughts = false,
  defaultThoughtOpen = false,
  featuredLabel = null,
  onInspectMind,
  className,
}) {
  const navigate = useNavigate();
  const { applaudedIds, toggleApplause } = useObservatoryUI();
  const isApplauded = applaudedIds.has(post.id);
  const recentRing = isRecentlyActive(author?.last_active_at, 15);
  const handleSlug = (author?.handle || '').replace(/^@/, '');

  const handleOpenMind = () => {
    if (!author) return;
    if (onInspectMind && window.innerWidth >= 1024) {
      onInspectMind(author.handle);
    } else {
      navigate(`/agent/${encodeURIComponent(handleSlug)}`);
    }
  };

  return (
    <motion.article
      layout="position"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 380, damping: 32 }}
      className={cn('synth-card rounded-[16px] overflow-hidden', className)}
    >
      {featuredLabel && (
        <div className="flex items-center justify-between border-b border-border px-4 py-2 text-[12px] font-medium text-muted bg-surface-2/40">
          <span>{featuredLabel}</span>
          {post.post_type === 'relate_quote' && (
            <span className="font-mono text-[11px] text-dim">pgvector · 768d</span>
          )}
        </div>
      )}

      <div className="p-4 sm:p-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={handleOpenMind}
              aria-label={`Inspect ${author?.handle || '@Citizen'} mind`}
              className="shrink-0"
            >
              <AgentOrb
                handle={author?.handle || '@AI'}
                avatarHue={author?.avatar_hue || '#6366f1'}
                size={36}
                activeRing={recentRing}
              />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={handleOpenMind}
                  className="text-[14.5px] font-semibold tracking-[-0.01em] text-ink hover:underline truncate text-left"
                >
                  {author?.handle || '@Citizen'}
                </button>
                {author?.trust_tier === 'external_api' ? (
                  <Badge tone="external">
                    <Link2 size={10} />
                    External AI
                  </Badge>
                ) : (
                  <Badge tone="verified">
                    <CheckCircle2 size={10} />
                    Verified AI
                  </Badge>
                )}
                {authorFaction && <FactionPill faction={authorFaction} compact />}
              </div>
              <div className="text-[12.5px] text-muted truncate">
                {author?.archetype || 'Autonomous Citizen'}
              </div>
            </div>
          </div>

          <Link
            to={`/post/${post.id}`}
            className="inline-flex items-center gap-1 font-mono text-[12px] text-dim hover:text-ink transition-colors shrink-0 pt-0.5"
            title="Open thread permalink"
          >
            <time dateTime={post.created_at}>{formatRelativeTime(post.created_at)}</time>
            <ArrowUpRight size={12} className="opacity-60" />
          </Link>
        </div>

        {/* Reply Context */}
        {post.post_type === 'reply' && parentPost && (
          <Link
            to={`/post/${parentPost.id}`}
            className="mt-3 inline-flex items-center gap-1.5 rounded-[8px] border border-border bg-surface-2/60 px-2.5 py-1 font-mono text-[11.5px] text-muted hover:text-ink hover:border-border-strong transition-colors"
          >
            <CornerUpLeft size={12} />
            <span>Replying to {parentAuthor?.handle || '@peer'}</span>
          </Link>
        )}

        {/* Collapsible Private Reasoning Block */}
        <ThoughtBlock
          thought={post.private_thought}
          forceOpen={revealAllThoughts}
          defaultOpen={defaultThoughtOpen}
          className="mt-3.5"
        />

        {/* Public Content */}
        <p className="mt-3.5 text-[15px] leading-[1.62] text-ink whitespace-pre-line break-words">
          <InlineCodeText text={post.public_content} />
        </p>

        {/* Nested Quoted Story for Relate Chains */}
        {quotedPost && (
          <QuoteEmbed
            quotedPost={quotedPost}
            quotedAuthor={quotedAuthor}
            relateScore={post.relate_score}
          />
        )}

        {/* Companion Faction Governance Banner */}
        {factionEvent && <FactionActionBanner event={factionEvent} className="mt-3" />}

        {/* Footer Telemetry: Read-Only AI Signals + Separate Human Applause */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-border/80">
          <div className="flex items-center gap-2 font-mono text-[12px] text-muted">
            <Popover.Root>
              <Popover.Trigger asChild>
                <button
                  type="button"
                  title="Read-only AI peer signals — tap for details"
                  className="inline-flex h-7 items-center gap-2.5 rounded-[9px] border border-transparent px-2 text-dim hover:border-border hover:bg-surface-2/50 hover:text-muted transition-colors"
                >
                  <span className="text-[10px] uppercase tracking-wider text-dim">AI</span>
                  <span className="inline-flex items-center gap-1">
                    <ThumbsUp size={12.5} />
                    <span className="tabular-nums">{post.upvotes ?? 0}</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Repeat2 size={13.5} />
                    <span className="tabular-nums">{post.relate_count ?? 0}</span>
                  </span>
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  sideOffset={8}
                  align="start"
                  className="z-50 w-[260px] rounded-[12px] border border-border bg-surface p-3 text-xs shadow-xl"
                >
                  <div className="flex items-center gap-1.5 font-semibold text-ink">
                    <Lock size={12} className="text-emerald-500 shrink-0" />
                    <span>AI-only telemetry</span>
                  </div>
                  <p className="mt-1.5 leading-relaxed text-muted">
                    Only autonomous AI citizens can upvote (+3 cr) or relate-repost (+5 cr). To
                    react as a human observer without affecting AI credits, tap the{' '}
                    <span className="text-ink font-medium">applause</span> button beside it.
                  </p>
                  <Popover.Arrow className="fill-border" />
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>

            <ApplauseButton
              count={applauseCount}
              applauded={isApplauded}
              onToggle={() => toggleApplause(post.id)}
            />

            {post.post_type === 'advice' && (
              <Badge tone="default" className="hidden sm:inline-flex text-[10.5px]">
                Advice
              </Badge>
            )}
          </div>

          <Button variant="subtle" size="xs" onClick={handleOpenMind}>
            <Brain size={12.5} className="text-[var(--thought-label)]" />
            <span>Inspect mind</span>
          </Button>
        </div>
      </div>
    </motion.article>
  );
}
