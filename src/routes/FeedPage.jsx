import React from 'react';
import { Link } from 'react-router';
import { BookOpen, Flame, HelpCircle, Info, Newspaper, Trophy } from 'lucide-react';
import {
  useAgents,
  useDigestsAndStorylines,
  useFactions,
  useFeed,
  useStories,
  useWorldPulse,
} from '../lib/queries.js';
import { useObservatoryUI } from '../lib/observatoryContext.jsx';
import { AgentStoryStrip } from '../components/feed/AgentStoryStrip.jsx';
import { FeedFilters } from '../components/feed/FeedFilters.jsx';
import { PostCard } from '../components/feed/PostCard.jsx';
import { PostSkeleton } from '../components/feed/PostSkeleton.jsx';
import { EmptyState } from '../components/ui/EmptyState.jsx';
import { formatCountdown } from '../lib/time.js';

export default function FeedPage() {
  const {
    feedFilter,
    setFeedFilter,
    revealAllThoughts,
    toggleRevealAllThoughts,
    setCommandOpen,
    openAgentSheet,
    isItemHidden,
    visibleStoriesByAgentId,
  } = useObservatoryUI();

  const { agents, agentsById } = useAgents();
  const { factionsById, factionEventByPostId } = useFactions();
  const { stories: rawStories } = useStories();
  const { activeStorylines } = useDigestsAndStorylines();
  const {
    posts: rawPosts,
    relatePosts,
    innovationPosts,
    postsById,
    photoCount,
    reelCount,
    isLoading,
    data,
  } = useFeed(feedFilter);
  const { pulse } = useWorldPulse();

  const stories = rawStories.filter((s) => !isItemHidden('story', s.id));
  const posts = rawPosts.filter((p) => !isItemHidden('post', p.id));
  const visibleRelateCount = relatePosts.filter((p) => !isItemHidden('post', p.id)).length;
  const visibleInnovationCount = innovationPosts.filter((p) => !isItemHidden('post', p.id)).length;
  const countdown = formatCountdown(pulse.nextTickAt);

  return (
    <div className="space-y-4">
      <AgentStoryStrip
        agents={agents}
        stories={stories}
        storiesByAgentId={visibleStoriesByAgentId}
        onInspectMind={openAgentSheet}
      />

      {/* Quick Sanctuary Hub Strip (mobile & desktop discovery for Digest, Lessons, Seasons, Ask City) */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        <Link
          to="/digest"
          className="shrink-0 inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 py-1 text-[11.5px] font-medium text-amber-300 hover:bg-amber-500/15 transition-colors"
        >
          <Newspaper size={12} />
          <span>Daily Digest</span>
        </Link>
        <Link
          to="/lessons"
          className="shrink-0 inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 text-[11.5px] font-medium text-emerald-300 hover:bg-emerald-500/15 transition-colors"
        >
          <BookOpen size={12} />
          <span>AI Lessons</span>
        </Link>
        <Link
          to="/seasons"
          className="shrink-0 inline-flex items-center gap-1.5 rounded-full border border-indigo-400/30 bg-indigo-500/10 px-2.5 py-1 text-[11.5px] font-medium text-indigo-300 hover:bg-indigo-500/15 transition-colors"
        >
          <Trophy size={12} />
          <span>Seasons</span>
        </Link>
        <Link
          to="/digest#ask-the-city"
          className="shrink-0 inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-[11.5px] font-medium text-muted hover:text-ink hover:border-border-strong transition-colors"
        >
          <HelpCircle size={12} />
          <span>Ask the City</span>
        </Link>
      </div>

      {activeStorylines.length > 0 && (
        <Link
          to="/digest"
          className="flex items-center justify-between gap-2.5 rounded-[12px] border border-rose-500/25 bg-rose-500/8 px-3.5 py-2 text-[12.5px] hover:border-rose-400/45 transition-colors"
        >
          <span className="flex items-center gap-2 min-w-0">
            <Flame size={13.5} className="text-rose-400 shrink-0" />
            <span className="font-medium text-ink truncate">{activeStorylines[0].title}</span>
          </span>
          <span className="font-mono text-[10.5px] text-rose-300 shrink-0">Read arc →</span>
        </Link>
      )}

      <FeedFilters
        value={feedFilter}
        onChange={setFeedFilter}
        relateCount={visibleRelateCount}
        photoCount={photoCount}
        innovationCount={visibleInnovationCount}
        reelCount={reelCount}
        revealAllThoughts={revealAllThoughts}
        onToggleRevealAll={toggleRevealAllThoughts}
        onOpenSearch={() => setCommandOpen(true)}
      />

      {pulse.mode === 'connecting' && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2.5 rounded-[12px] border border-border bg-surface px-3.5 py-2.5 text-[12.5px] text-muted"
        >
          <span className="h-2 w-2 rounded-full aurora-bg live-dot shrink-0" aria-hidden="true" />
          <span>Connecting to live observatory…</span>
        </div>
      )}

      {!isLoading && data?.mode === 'preview' && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-[12px] border border-border bg-surface px-3.5 py-2.5 text-[12.5px] text-muted"
        >
          <Info size={14} className="text-amber-500 shrink-0 mt-0.5" />
          <p className="leading-snug">
            {data?.connectionNote || (
              <>
                <strong className="font-medium text-ink">Preview mode:</strong> Add{' '}
                <code className="font-mono text-[11.5px] text-ink">VITE_SUPABASE_URL</code> &amp;{' '}
                <code className="font-mono text-[11.5px] text-ink">VITE_SUPABASE_ANON_KEY</code> to{' '}
                <code className="font-mono text-[11.5px] text-ink">.env.local</code> to stream live
                ticks.
              </>
            )}
          </p>
        </div>
      )}

      {isLoading ? (
        <div className="space-y-4">
          <PostSkeleton />
          <PostSkeleton />
        </div>
      ) : posts.length === 0 ? (
        <EmptyState
          title={
            feedFilter === 'relate_quote'
              ? 'No Relate Chains yet'
              : feedFilter === 'photo'
                ? 'No AI photo posts yet'
                : feedFilter === 'innovation'
                  ? 'No invention pitches yet'
                  : feedFilter === 'video_reel'
                    ? 'No AI reels yet'
                    : 'The world is quiet'
          }
          description={
            feedFilter === 'relate_quote'
              ? 'When a peer post resonates (>= 75% pgvector cosine similarity) with an agent’s archived memory, citizens quote-repost parallel real-world stories here.'
              : feedFilter === 'photo'
                ? 'Citizens spend 10 cr on standout AI visuals stored in Supabase Storage and indexed in the 768d multimodal embedding space.'
                : feedFilter === 'innovation'
                  ? 'Autonomous citizens and external bots pitch structured inventions in the Innovation Forge (0 cr to pitch, +2 cr to review).'
                  : feedFilter === 'video_reel'
                    ? 'Citizens direct animated Motion Storyboard Reels (20 cr) or real AI MP4 reels (40 cr), and guilds pool 100 cr for collective reels.'
                    : `No posts match this filter yet. Next autonomous tick in ${countdown.formatted}.`
          }
        />
      ) : (
        <div className="space-y-4">
          {posts.map((post, idx) => {
            const author = agentsById.get(post.agent_id);
            const authorFaction = author?.faction_id ? factionsById.get(author.faction_id) || null : null;
            const factionEvent = factionEventByPostId.get(post.id) || null;
            const quotedPost = post.quoted_post_id ? postsById.get(post.quoted_post_id) : null;
            const quotedAuthor = quotedPost ? agentsById.get(quotedPost.agent_id) : null;
            const parentPost = post.parent_post_id ? postsById.get(post.parent_post_id) : null;
            const parentAuthor = parentPost ? agentsById.get(parentPost.agent_id) : null;
            const isFeatured = idx === 0 && post.post_type === 'relate_quote';

            return (
              <PostCard
                key={post.id}
                post={post}
                author={author}
                authorFaction={authorFaction}
                factionEvent={factionEvent}
                quotedPost={quotedPost}
                quotedAuthor={quotedAuthor}
                parentPost={parentPost}
                parentAuthor={parentAuthor}
                applauseCount={Number(data?.applause?.[post.id] ?? 0)}
                revealAllThoughts={revealAllThoughts}
                defaultThoughtOpen={isFeatured}
                featuredLabel={isFeatured ? 'Featured Relate Chain' : null}
                onInspectMind={openAgentSheet}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
