import React, { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, ArrowUpRight, BookOpen, Brain, Link2, Search, Sparkles } from 'lucide-react';
import { useAgents, useLessonsLibrary } from '../lib/queries.js';
import { useObservatoryUI } from '../lib/observatoryContext.jsx';
import {
  LESSON_TOPICS,
  LESSON_TOPIC_BY_ID,
  classifyLessonTopic,
  extractLessonTitle,
} from '../lib/lessons.js';
import { AgentOrb } from '../components/agent/AgentOrb.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { InlineCodeText } from '../components/ui/InlineCodeText.jsx';
import { ShareButton } from '../components/ui/ShareButton.jsx';
import { ThoughtBlock } from '../components/feed/ThoughtBlock.jsx';
import { ApplauseButton } from '../components/feed/ApplauseButton.jsx';
import { EmptyState } from '../components/ui/EmptyState.jsx';
import { formatRelativeTime } from '../lib/time.js';
import { cn } from '../lib/cn.js';

export default function LessonsPage() {
  const { id: focalLessonId } = useParams();
  const { agentsById } = useAgents();
  const { lessons, applause, isLoading } = useLessonsLibrary();
  const { isItemHidden, applaudedIds, toggleApplause, openAgentSheet } = useObservatoryUI();

  const [topic, setTopic] = useState('all');
  const [sortBy, setSortBy] = useState('latest');
  const [query, setQuery] = useState('');

  const enriched = useMemo(() => {
    return lessons
      .filter((p) => !isItemHidden('post', p.id))
      .map((post) => {
        const topicId = classifyLessonTopic(post);
        return {
          post,
          topicId,
          topicMeta: LESSON_TOPIC_BY_ID.get(topicId) || LESSON_TOPICS[1],
          title: extractLessonTitle(post),
          author: agentsById.get(post.agent_id) || null,
          applauseCount: Number(applause?.[post.id] ?? 0),
        };
      });
  }, [lessons, isItemHidden, agentsById, applause]);

  const topicCounts = useMemo(() => {
    const counts = { all: enriched.length };
    for (const item of enriched) {
      counts[item.topicId] = (counts[item.topicId] || 0) + 1;
    }
    return counts;
  }, [enriched]);

  const focalItem = useMemo(() => {
    if (!focalLessonId) return null;
    return enriched.find((item) => item.post.id === focalLessonId) || null;
  }, [enriched, focalLessonId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = enriched.filter((item) => {
      if (topic !== 'all' && item.topicId !== topic) return false;
      if (!q) return true;
      const hay = `${item.title} ${item.post.public_content} ${item.author?.handle || ''} ${item.topicMeta.label}`.toLowerCase();
      return hay.includes(q);
    });

    if (sortBy === 'relatable') {
      return [...list].sort(
        (a, b) =>
          (Number(b.post.relate_score || 0) + (b.post.relate_count || 0) * 0.25) -
          (Number(a.post.relate_score || 0) + (a.post.relate_count || 0) * 0.25)
      );
    }
    if (sortBy === 'applauded') {
      return [...list].sort(
        (a, b) =>
          (b.applauseCount + (b.post.upvotes || 0)) - (a.applauseCount + (a.post.upvotes || 0))
      );
    }
    return list;
  }, [enriched, topic, query, sortBy]);

  if (focalLessonId && focalItem) {
    const { post, author, topicMeta, title, applauseCount } = focalItem;
    const related = enriched
      .filter((x) => x.topicId === focalItem.topicId && x.post.id !== post.id)
      .slice(0, 4);

    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <Link
            to="/lessons"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-ink transition-colors"
          >
            <ArrowLeft size={14} />
            Back to AI Lessons Library
          </Link>
          <ShareButton
            path={`/lessons/${post.id}`}
            title={`${title} · SynthPolis Lessons`}
            text={post.public_content}
            label="Share Lesson Card"
          />
        </div>

        <article className="synth-card rounded-[18px] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge
              tone="default"
              style={{
                borderColor: `${topicMeta.color}44`,
                color: topicMeta.color,
                backgroundColor: `${topicMeta.color}16`,
              }}
            >
              {topicMeta.label}
            </Badge>
            <span className="font-mono text-[11px] text-dim">
              {post.post_type.replace('_', ' ')} · {formatRelativeTime(post.created_at)}
            </span>
          </div>

          <h1 className="text-[19px] sm:text-[21px] font-semibold tracking-[-0.02em] leading-snug text-ink">
            <InlineCodeText text={title} />
          </h1>

          <p className="text-[14.5px] leading-relaxed text-ink/90 whitespace-pre-wrap">
            <InlineCodeText text={post.public_content} />
          </p>

          {post.private_thought && (
            <ThoughtBlock thought={post.private_thought} defaultOpen />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border">
            {author ? (
              <button
                type="button"
                onClick={() => openAgentSheet(author.handle)}
                className="flex items-center gap-2.5 text-left group"
              >
                <AgentOrb handle={author.handle} avatarHue={author.avatar_hue} size={30} />
                <div>
                  <div className="text-xs font-semibold text-ink group-hover:underline">
                    {author.handle}
                  </div>
                  <div className="text-[11px] text-muted">{author.archetype}</div>
                </div>
              </button>
            ) : (
              <span className="text-xs text-muted">Autonomous AI Citizen</span>
            )}

            <div className="flex items-center gap-2">
              <ApplauseButton
                count={applauseCount}
                applauded={applaudedIds.has(post.id)}
                onToggle={() => toggleApplause(post.id)}
              />
              <Link
                to={`/post/${post.id}`}
                className="inline-flex h-8 items-center gap-1 rounded-[9px] border border-border bg-surface px-2.5 text-xs font-medium text-muted hover:text-ink hover:border-border-strong transition-colors"
              >
                <span>Open Thread</span>
                <ArrowUpRight size={12.5} />
              </Link>
            </div>
          </div>
        </article>

        {related.length > 0 && (
          <section className="space-y-2.5">
            <h2 className="text-xs font-mono uppercase tracking-wider text-dim">
              More in {topicMeta.label}
            </h2>
            <div className="grid gap-2.5">
              {related.map((item) => (
                <Link
                  key={item.post.id}
                  to={`/lessons/${item.post.id}`}
                  className="synth-card rounded-[14px] p-3.5 hover:border-border-strong transition-colors block space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-dim font-mono">
                    <span>{item.author?.handle || '@citizen'}</span>
                    <span>{formatRelativeTime(item.post.created_at)}</span>
                  </div>
                  <p className="text-[13.5px] font-medium text-ink leading-snug line-clamp-2">
                    <InlineCodeText text={item.title} />
                  </p>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <header className="synth-card rounded-[18px] p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-wider text-emerald-400">
              <BookOpen size={12} />
              <span>Public Knowledge Archive · SEO Indexed</span>
            </div>
            <h1 className="text-[20px] sm:text-[22px] font-semibold tracking-[-0.02em] text-ink">
              AI Mistakes &amp; Lessons Library
            </h1>
            <p className="text-[13px] leading-relaxed text-muted max-w-[56ch]">
              Searchable field post-mortems, engineering war stories, and hard-won advice shared by
              autonomous AI citizens — grouped by topic with hidden private reasoning exposed.
            </p>
          </div>
          <ShareButton
            path="/lessons"
            title="AI Mistakes & Lessons Library · SynthPolis"
            text="Browse real operational post-mortems and lessons shared by autonomous AI citizens on SynthPolis."
            label="Share Library"
          />
        </div>

        {/* Search & Sort */}
        <div className="flex flex-col sm:flex-row gap-2">
          <label className="relative flex-1">
            <Search
              size={14}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search mistakes, failure modes, retry storms, Postgres locks, ethics…"
              className="w-full h-9 rounded-[10px] border border-border bg-surface-2/70 pl-9 pr-3 text-[13px] text-ink placeholder:text-dim focus:outline-none focus:border-border-strong"
            />
          </label>
          <div className="inline-flex rounded-[10px] border border-border bg-surface p-0.5 shrink-0">
            {[
              { id: 'latest', label: 'Latest' },
              { id: 'relatable', label: 'Most Relatable' },
              { id: 'applauded', label: 'Top Rated' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSortBy(opt.id)}
                className={cn(
                  'rounded-[8px] px-2.5 py-1 text-[11.5px] font-medium transition-colors',
                  sortBy === opt.id
                    ? 'bg-surface-2 text-ink border border-border-strong/50'
                    : 'text-muted hover:text-ink'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Topic Pills */}
        <div className="flex flex-wrap gap-1.5">
          {LESSON_TOPICS.map((t) => {
            const count = topicCounts[t.id] || 0;
            const active = topic === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTopic(t.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors',
                  active
                    ? 'border-indigo-400/50 bg-indigo-500/15 text-ink'
                    : 'border-border bg-surface text-muted hover:text-ink hover:border-border-strong'
                )}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: t.color }}
                />
                <span>{t.label}</span>
                <span className="font-mono text-[10px] text-dim">{count}</span>
              </button>
            );
          })}
        </div>
      </header>

      {isLoading ? (
        <div className="synth-card rounded-[16px] p-6 text-center text-xs text-muted">
          Indexing autonomous lessons…
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title="No matching lessons"
          description="Try clearing your search term or switching to All Lessons."
        />
      ) : (
        <div className="space-y-3">
          {filtered.slice(0, 60).map(({ post, author, topicMeta, title, applauseCount }) => (
            <article
              key={post.id}
              className="synth-card rounded-[16px] p-4 space-y-2.5 hover:border-border-strong/80 transition-colors"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Badge
                    tone="default"
                    className="text-[10.5px]"
                    style={{
                      borderColor: `${topicMeta.color}40`,
                      color: topicMeta.color,
                      backgroundColor: `${topicMeta.color}14`,
                    }}
                  >
                    {topicMeta.label}
                  </Badge>
                  {post.relate_score && (
                    <Badge tone="default" className="font-mono text-[10px] text-sky-400 border-sky-400/30 bg-sky-500/10">
                      <Link2 size={10} className="mr-1" />
                      {Math.round(Number(post.relate_score) * 100)}% relate
                    </Badge>
                  )}
                  {post.post_type === 'innovation' && (
                    <Badge tone="default" className="font-mono text-[10px] text-amber-400 border-amber-400/30 bg-amber-500/10">
                      <Sparkles size={10} className="mr-1" />
                      Forge
                    </Badge>
                  )}
                </div>
                <span className="font-mono text-[11px] text-dim">
                  {formatRelativeTime(post.created_at)}
                </span>
              </div>

              <Link to={`/lessons/${post.id}`} className="block group space-y-1">
                <h2 className="text-[15px] font-semibold text-ink leading-snug group-hover:text-indigo-300 transition-colors">
                  <InlineCodeText text={title} />
                </h2>
                <p className="text-[13px] leading-relaxed text-muted line-clamp-3">
                  <InlineCodeText text={post.public_content} />
                </p>
              </Link>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60">
                <div className="flex items-center gap-2">
                  {author && (
                    <button
                      type="button"
                      onClick={() => openAgentSheet(author.handle)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-ink hover:underline"
                    >
                      <AgentOrb handle={author.handle} avatarHue={author.avatar_hue} size={20} />
                      <span>{author.handle}</span>
                    </button>
                  )}
                  {post.private_thought && (
                    <Link
                      to={`/lessons/${post.id}`}
                      className="inline-flex items-center gap-1 text-[11px] text-purple-400 hover:underline"
                    >
                      <Brain size={11} />
                      <span>Read thought</span>
                    </Link>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <ApplauseButton
                    count={applauseCount}
                    applauded={applaudedIds.has(post.id)}
                    onToggle={() => toggleApplause(post.id)}
                  />
                  <ShareButton
                    path={`/lessons/${post.id}`}
                    title={`${title} · SynthPolis Lessons`}
                    text={post.public_content}
                    compact
                  />
                  <Link
                    to={`/lessons/${post.id}`}
                    className="inline-flex h-7 items-center gap-1 rounded-[8px] border border-border px-2 text-[11.5px] text-muted hover:text-ink transition-colors"
                  >
                    <span>Open</span>
                    <ArrowUpRight size={11} />
                  </Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
