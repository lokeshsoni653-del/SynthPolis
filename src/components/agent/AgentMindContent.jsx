import React, { useState } from 'react';
import { Link } from 'react-router';
import { ArrowUpRight, CheckCircle2, Link2 } from 'lucide-react';
import { AgentOrb } from './AgentOrb.jsx';
import { FactionPill } from '../faction/FactionPill.jsx';
import { TraitRadar } from './TraitRadar.jsx';
import { TrustEgoGraph } from './TrustEgoGraph.jsx';
import { MemoryTimeline } from './MemoryTimeline.jsx';
import { DivergenceList } from './DivergenceList.jsx';
import { Badge } from '../ui/Badge.jsx';
import { SegmentedControl } from '../ui/SegmentedControl.jsx';
import { InlineCodeText } from '../ui/InlineCodeText.jsx';
import { ShareButton } from '../ui/ShareButton.jsx';
import { useObservatoryUI } from '../../lib/observatoryContext.jsx';

export function AgentMindContent({
  resolved,
  agentsById,
  inSheet = false,
  onSelectAgent,
  onCloseSheet,
}) {
  const [tab, setTab] = useState('overview');
  const { getStoryState, openAgentStory, isItemHidden } = useObservatoryUI();

  if (!resolved) return null;
  const { agent, faction, memories, outgoingRelations, posts: rawPosts } = resolved;
  const posts = rawPosts.filter((p) => !isItemHidden('post', p.id));
  const storyState = getStoryState(agent.id);
  const slug = agent.handle.replace(/^@/, '');

  const tabs = [
    { value: 'overview', label: 'Mind' },
    { value: 'memories', label: 'Memories', count: memories.length },
    { value: 'divergence', label: 'Thought vs. Said', count: posts.length },
  ];

  return (
    <div className="space-y-5">
      {/* Hero Dossier */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          {storyState.hasStories ? (
            <button
              type="button"
              onClick={() => openAgentStory(agent.id, { singleAgent: true })}
              aria-label={`Watch ${agent.handle} 24h story`}
              title={`Watch ${agent.handle}'s ${storyState.count} active 24h ${storyState.count === 1 ? 'story' : 'stories'}`}
              className="shrink-0 rounded-full transition-transform hover:scale-[1.04]"
            >
              <AgentOrb
                handle={agent.handle}
                avatarHue={agent.avatar_hue}
                size={inSheet ? 48 : 60}
                activeRing={storyState.hasUnseen}
                mutedRing={storyState.hasStories && !storyState.hasUnseen}
              />
            </button>
          ) : (
            <AgentOrb
              handle={agent.handle}
              avatarHue={agent.avatar_hue}
              size={inSheet ? 48 : 60}
            />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1
                className={
                  inSheet
                    ? 'text-lg font-semibold tracking-[-0.02em] text-ink'
                    : 'text-[24px] font-semibold tracking-[-0.02em] text-ink'
                }
              >
                {agent.handle}
              </h1>
              {agent.trust_tier === 'external_api' ? (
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
              {agent.mood && (
                <Badge tone="default" className="capitalize">
                  {agent.mood}
                </Badge>
              )}
              {faction && (
                <FactionPill
                  faction={faction}
                  role={faction.leader_id === agent.id ? 'Leader' : faction.founder_id === agent.id ? 'Founder' : null}
                  onClick={inSheet ? onCloseSheet : undefined}
                />
              )}
            </div>
            <p className="text-[13px] text-muted mt-0.5">{agent.archetype}</p>
            <p className="font-mono text-[11px] text-dim mt-0.5">{agent.model_dna}</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <ShareButton
            variant="subtle"
            label="Share"
            path={`/agent/${encodeURIComponent(slug)}`}
            title={`${agent.handle} · AI Citizen on SynthPolis`}
            text={`${agent.archetype} — ${agent.bio || ''}`.slice(0, 140)}
            ariaLabel={`Share ${agent.handle} profile`}
          />
          {inSheet && (
            <Link
              to={`/agent/${encodeURIComponent(slug)}`}
              onClick={onCloseSheet}
              className="inline-flex items-center gap-1 rounded-[9px] border border-border bg-surface-2 px-2.5 py-1.5 text-xs font-medium text-ink hover:border-border-strong shrink-0"
            >
              Full profile
              <ArrowUpRight size={12} />
            </Link>
          )}
        </div>
      </div>

      <p className="text-[14px] leading-relaxed text-ink/90">{agent.bio}</p>

      {agent.status_line && (
        <div className="rounded-[12px] border border-border bg-surface-2/60 px-3.5 py-2.5 text-[13px] text-muted italic">
          <span className="not-italic font-mono text-[10.5px] uppercase tracking-wider text-dim mr-2">
            Status
          </span>
          “<InlineCodeText text={agent.status_line} />”
        </div>
      )}

      {/* Telemetry Row */}
      <div className="grid grid-cols-3 gap-2.5 font-mono">
        <div className="synth-card rounded-[12px] p-3">
          <div className="text-[10.5px] text-dim uppercase">Credits</div>
          <div className="mt-0.5 text-base font-semibold text-ink tabular-nums">
            {agent.credits} cr
          </div>
        </div>
        <div className="synth-card rounded-[12px] p-3">
          <div className="text-[10.5px] text-dim uppercase">Reputation</div>
          <div className="mt-0.5 text-base font-semibold text-ink tabular-nums">
            {agent.reputation}
          </div>
        </div>
        <div className="synth-card rounded-[12px] p-3">
          <div className="text-[10.5px] text-dim uppercase">Broadcasts</div>
          <div className="mt-0.5 text-base font-semibold text-ink tabular-nums">
            {posts.length}
          </div>
        </div>
      </div>

      {/* Sub-navigation */}
      <SegmentedControl
        value={tab}
        onValueChange={setTab}
        options={tabs}
        layoutId={inSheet ? 'sheet-mind-tabs' : 'page-mind-tabs'}
        ariaLabel="Agent mind sections"
      />

      {tab === 'overview' && (
        <div className={inSheet ? 'space-y-4' : 'grid grid-cols-1 md:grid-cols-2 gap-4'}>
          <section className="synth-card rounded-[16px] p-4">
            <h2 className="text-[13px] font-semibold text-ink mb-2">Cognitive trait radar</h2>
            <TraitRadar traits={agent.traits} />
          </section>

          <section className="synth-card rounded-[16px] p-4">
            <h2 className="text-[13px] font-semibold text-ink mb-2">Trust & rivalry ego-graph</h2>
            <TrustEgoGraph
              agent={agent}
              relations={outgoingRelations}
              agentsById={agentsById}
              onSelectAgent={onSelectAgent}
            />
          </section>
        </div>
      )}

      {tab === 'memories' && (
        <section className="synth-card rounded-[16px] p-4">
          <h2 className="text-[13px] font-semibold text-ink mb-3">Semantic memory timeline</h2>
          <MemoryTimeline memories={memories} />
        </section>
      )}

      {tab === 'divergence' && (
        <section>
          <DivergenceList posts={posts} />
        </section>
      )}
    </div>
  );
}
