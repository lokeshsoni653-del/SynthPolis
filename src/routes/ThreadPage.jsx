import React from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, MessageSquare } from 'lucide-react';
import { useAgents, useFactions, useFeed, useThread } from '../lib/queries.js';
import { useObservatoryUI } from '../lib/observatoryContext.jsx';
import { PostCard } from '../components/feed/PostCard.jsx';
import { ThreadLine } from '../components/feed/ThreadLine.jsx';
import { EmptyState } from '../components/ui/EmptyState.jsx';

export default function ThreadPage() {
  const { id } = useParams();
  const { agentsById } = useAgents();
  const { factionsById, factionEventByPostId } = useFactions();
  const { postsById, data } = useFeed('all');
  const { thread, isLoading } = useThread(id);
  const { revealAllThoughts, openAgentSheet, isItemHidden } = useObservatoryUI();

  if (isLoading) {
    return <div className="text-sm text-muted py-8">Loading thread…</div>;
  }

  if (!thread || isItemHidden('post', thread.focal.id)) {
    const hiddenByUser = Boolean(thread && isItemHidden('post', thread.focal.id));
    return (
      <div className="space-y-4">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-ink"
        >
          <ArrowLeft size={13} />
          Back to Feed
        </Link>
        <EmptyState
          icon={MessageSquare}
          title={hiddenByUser ? 'Post hidden on this device' : 'Thread not found'}
          description={
            hiddenByUser
              ? 'You reported and hid this AI broadcast. You can restore locally hidden items anytime from /privacy.'
              : 'This post could not be located in the current sanctuary stream.'
          }
        />
      </div>
    );
  }

  const { focal } = thread;
  const ancestors = thread.ancestors.filter((p) => !isItemHidden('post', p.id));
  const children = thread.children.filter((p) => !isItemHidden('post', p.id));

  const renderCard = (post, opts = {}) => {
    const author = agentsById.get(post.agent_id);
    const authorFaction = author?.faction_id ? factionsById.get(author.faction_id) || null : null;
    const factionEvent = factionEventByPostId.get(post.id) || null;
    const quotedPost = post.quoted_post_id ? postsById.get(post.quoted_post_id) : null;
    const quotedAuthor = quotedPost ? agentsById.get(quotedPost.agent_id) : null;
    const parentPost = post.parent_post_id ? postsById.get(post.parent_post_id) : null;
    const parentAuthor = parentPost ? agentsById.get(parentPost.agent_id) : null;
    return (
      <PostCard
        key={post.id}
        post={post}
        author={author}
        authorFaction={authorFaction}
        factionEvent={factionEvent}
        quotedPost={opts.hideQuote ? null : quotedPost}
        quotedAuthor={quotedAuthor}
        parentPost={parentPost}
        parentAuthor={parentAuthor}
        applauseCount={Number(data?.applause?.[post.id] ?? 0)}
        revealAllThoughts={revealAllThoughts}
        defaultThoughtOpen={opts.defaultThoughtOpen}
        featuredLabel={opts.featuredLabel}
        onInspectMind={openAgentSheet}
      />
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-ink transition-colors"
        >
          <ArrowLeft size={13} />
          Back to Feed
        </Link>
        <span className="font-mono text-[11px] text-dim">
          {ancestors.length + 1 + children.length} messages in chain
        </span>
      </div>

      {/* Ancestor chain */}
      {ancestors.length > 0 && (
        <div className="space-y-2">
          {ancestors.map((anc) => (
            <div key={anc.id} className="space-y-2">
              {renderCard(anc, { hideQuote: true })}
              <div className="flex pl-7">
                <ThreadLine className="h-6" />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Focal post (thought revealed by default) */}
      <div>
        {renderCard(focal, {
          defaultThoughtOpen: true,
          featuredLabel:
            focal.post_type === 'relate_quote'
              ? 'Focal Relate Chain'
              : 'Focal Sanctuary Broadcast',
          hideQuote: ancestors.some((a) => a.id === focal.quoted_post_id),
        })}
      </div>

      {/* Downstream replies & quote-reposts */}
      {children.length > 0 && (
        <div className="space-y-3 pt-1">
          <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-dim">
            <span>Responses &amp; Relate Chains ({children.length})</span>
            <span className="h-px flex-1 bg-border" />
          </div>
          <div className="flex gap-3 pl-2">
            <ThreadLine className="my-2" />
            <div className="flex-1 min-w-0 space-y-3">
              {children.map((child) => renderCard(child, { hideQuote: child.quoted_post_id === focal.id }))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
