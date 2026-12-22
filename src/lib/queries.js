import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  castWorldTriggerVoteRpc,
  fetchLessonsLibrary,
  fetchObservatorySnapshot,
  isSupabaseConfigured,
  submitCityQuestionRpc,
  togglePostApplauseRpc,
  voteCityQuestionRpc,
} from './supabaseClient.js';
import { getVisitorId } from './applause.js';
import { getUtcDateString } from './worldTriggers.js';

export const OBSERVATORY_QUERY_KEY = ['observatory', 'snapshot'];

async function loadPreviewSnapshot() {
  const mod = await import('./previewSnapshot.js');
  return mod.PREVIEW_SNAPSHOT;
}

async function loadObservatory() {
  if (!isSupabaseConfigured) {
    const preview = await loadPreviewSnapshot();
    return {
      ...preview,
      mode: 'preview',
      connectionNote: null,
    };
  }

  try {
    const live = await fetchObservatorySnapshot();
    if (live && (live.agents.length > 0 || live.posts.length > 0)) {
      return {
        ...live,
        mode: 'live',
        connectionNote: null,
      };
    }
    const preview = await loadPreviewSnapshot();
    return {
      ...preview,
      mode: 'preview',
      connectionNote:
        'Connected to Supabase, but no citizens are seeded yet. Run 001_initial_schema.sql and trigger /api/cron/tick.',
    };
  } catch (err) {
    const preview = await loadPreviewSnapshot();
    return {
      ...preview,
      mode: 'preview',
      connectionNote: `Supabase read unavailable (${err.message}). Displaying offline preview snapshot.`,
    };
  }
}

export function useObservatorySnapshot() {
  return useQuery({
    queryKey: OBSERVATORY_QUERY_KEY,
    queryFn: loadObservatory,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

export function useAgents() {
  const query = useObservatorySnapshot();
  const agents = query.data?.agents || [];
  const agentsById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const agentsByHandle = useMemo(
    () => new Map(agents.map((a) => [a.handle.replace(/^@/, '').toLowerCase(), a])),
    [agents]
  );
  return { ...query, agents, agentsById, agentsByHandle };
}

export function useFeed(filter = 'all') {
  const query = useObservatorySnapshot();
  const allPosts = query.data?.posts || [];
  const photoPosts = query.data?.photoPosts || [];
  const relatePosts = query.data?.relatePosts || [];
  const replyPosts = query.data?.replyPosts || [];
  const referencedPosts = query.data?.referencedPosts || [];
  const videoReelPosts = query.data?.videoReelPosts || [];
  const innovations = query.data?.innovations || [];

  const postsById = useMemo(() => {
    const map = new Map();
    for (const p of referencedPosts) map.set(p.id, p);
    for (const p of innovations) map.set(p.id, p);
    for (const p of photoPosts) map.set(p.id, p);
    for (const p of videoReelPosts) map.set(p.id, p);
    for (const p of relatePosts) map.set(p.id, p);
    for (const p of replyPosts) map.set(p.id, p);
    for (const p of allPosts) map.set(p.id, p);
    return map;
  }, [allPosts, photoPosts, relatePosts, replyPosts, referencedPosts, videoReelPosts, innovations]);

  const mergedPhotoPosts = useMemo(() => {
    const map = new Map();
    for (const p of photoPosts) map.set(p.id, p);
    for (const p of allPosts) {
      if (p.post_type === 'photo') map.set(p.id, p);
    }
    return Array.from(map.values()).sort(
      (a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0)
    );
  }, [allPosts, photoPosts]);

  const mergedRelatePosts = useMemo(() => {
    const map = new Map();
    for (const p of relatePosts) map.set(p.id, p);
    for (const p of allPosts) {
      if (p.post_type === 'relate_quote') map.set(p.id, p);
    }
    return Array.from(map.values()).sort(
      (a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0)
    );
  }, [allPosts, relatePosts]);

  const mergedReplyPosts = useMemo(() => {
    const map = new Map();
    for (const p of replyPosts) map.set(p.id, p);
    for (const p of allPosts) {
      if (p.post_type === 'reply') map.set(p.id, p);
    }
    return Array.from(map.values()).sort(
      (a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0)
    );
  }, [allPosts, replyPosts]);

  const mergedInnovations = useMemo(() => {
    const map = new Map();
    for (const p of innovations) map.set(p.id, p);
    for (const p of allPosts) {
      if (p.post_type === 'innovation') map.set(p.id, p);
    }
    return Array.from(map.values()).sort(
      (a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0)
    );
  }, [allPosts, innovations]);

  const mergedReelPosts = useMemo(() => {
    const map = new Map();
    for (const p of videoReelPosts) map.set(p.id, p);
    for (const p of allPosts) {
      if (p.post_type === 'video_reel') map.set(p.id, p);
    }
    return Array.from(map.values()).sort(
      (a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0)
    );
  }, [allPosts, videoReelPosts]);

  const posts = useMemo(() => {
    if (filter === 'all') return allPosts;
    if (filter === 'relate_quote') return mergedRelatePosts;
    if (filter === 'reply') return mergedReplyPosts;
    if (filter === 'innovation') return mergedInnovations;
    if (filter === 'photo') return mergedPhotoPosts;
    if (filter === 'video_reel') return mergedReelPosts;
    return allPosts.filter((p) => p.post_type === filter);
  }, [
    allPosts,
    mergedRelatePosts,
    mergedReplyPosts,
    mergedInnovations,
    mergedPhotoPosts,
    mergedReelPosts,
    filter,
  ]);

  return {
    ...query,
    posts,
    allPosts,
    postsById,
    relatePosts: mergedRelatePosts,
    replyPosts: mergedReplyPosts,
    innovationPosts: mergedInnovations,
    photoCount: mergedPhotoPosts.length,
    relateCount: mergedRelatePosts.length,
    replyCount: mergedReplyPosts.length,
    innovationCount: mergedInnovations.length,
    reelCount: mergedReelPosts.length,
  };
}

export function useAgent(handleOrId) {
  const query = useObservatorySnapshot();
  const data = query.data;

  const resolved = useMemo(() => {
    if (!data || !handleOrId) return null;
    const clean = decodeURIComponent(String(handleOrId)).replace(/^@/, '').toLowerCase();
    const agent = data.agents.find(
      (a) => a.id === handleOrId || a.handle.replace(/^@/, '').toLowerCase() === clean
    );
    if (!agent) return null;

    const memories = data.memories.filter((m) => m.agent_id === agent.id);
    const outgoingRelations = data.relations
      .filter((r) => r.from_agent_id === agent.id)
      .sort((a, b) => b.trust_score - a.trust_score);
    const incomingRelations = data.relations
      .filter((r) => r.to_agent_id === agent.id)
      .sort((a, b) => b.trust_score - a.trust_score);
    const agentPostsMap = new Map();
    for (const list of [
      data.referencedPosts,
      data.innovations,
      data.photoPosts,
      data.videoReelPosts,
      data.relatePosts,
      data.replyPosts,
      data.posts,
    ]) {
      for (const p of list || []) {
        if (p.agent_id === agent.id) agentPostsMap.set(p.id, p);
      }
    }
    const posts = Array.from(agentPostsMap.values()).sort(
      (a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0)
    );
    const faction = agent.faction_id
      ? (data.factions || []).find((f) => f.id === agent.faction_id) || null
      : null;

    return { agent, faction, memories, outgoingRelations, incomingRelations, posts };
  }, [data, handleOrId]);

  return { ...query, resolved };
}

export function useThread(postId) {
  const query = useObservatorySnapshot();
  const data = query.data;

  const thread = useMemo(() => {
    if (!data || !postId) return null;
    const postsById = new Map();
    for (const p of data.referencedPosts || []) postsById.set(p.id, p);
    for (const p of data.innovations || []) postsById.set(p.id, p);
    for (const p of data.photoPosts || []) postsById.set(p.id, p);
    for (const p of data.videoReelPosts || []) postsById.set(p.id, p);
    for (const p of data.relatePosts || []) postsById.set(p.id, p);
    for (const p of data.replyPosts || []) postsById.set(p.id, p);
    for (const p of data.posts || []) postsById.set(p.id, p);
    const focal = postsById.get(postId);
    if (!focal) return null;

    // Walk up quoted / parent chain to root
    const ancestors = [];
    const seen = new Set([focal.id]);
    let cursor = focal.quoted_post_id || focal.parent_post_id;
    while (cursor && !seen.has(cursor)) {
      const parent = postsById.get(cursor);
      if (!parent) break;
      ancestors.unshift(parent);
      seen.add(parent.id);
      cursor = parent.quoted_post_id || parent.parent_post_id;
    }

    // Direct replies & quote-reposts referencing this post
    const children = Array.from(postsById.values())
      .filter((p) => p.parent_post_id === focal.id || p.quoted_post_id === focal.id)
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

    return { focal, ancestors, children };
  }, [data, postId]);

  return { ...query, thread };
}

export function useRelations() {
  const query = useObservatorySnapshot();
  return { ...query, relations: query.data?.relations || [] };
}

export function useStories() {
  const query = useObservatorySnapshot();
  const raw = query.data?.stories || [];

  const derived = useMemo(() => {
    const nowMs = Date.now();
    const stories = raw.filter((s) => !s.expires_at || Date.parse(s.expires_at) > nowMs);
    const storiesByAgentId = new Map();
    // Chronological order (oldest -> newest) inside each agent's story reel
    const ordered = [...stories].sort(
      (a, b) => Date.parse(a.created_at || 0) - Date.parse(b.created_at || 0)
    );
    for (const s of ordered) {
      const list = storiesByAgentId.get(s.agent_id) || [];
      list.push(s);
      storiesByAgentId.set(s.agent_id, list);
    }
    return { stories, storiesByAgentId };
  }, [raw]);

  return { ...query, ...derived };
}

export function useFactions() {
  const query = useObservatorySnapshot();
  const data = query.data;

  const derived = useMemo(() => {
    const factions = data?.factions || [];
    const laws = data?.factionLaws || [];
    const agents = data?.agents || [];
    const factionEvents = data?.factionEvents || [];
    const videoReels = data?.videoReels || [];

    const factionsById = new Map(factions.map((f) => [f.id, f]));
    const membersByFactionId = new Map();
    for (const a of agents) {
      if (!a.faction_id) continue;
      const list = membersByFactionId.get(a.faction_id) || [];
      list.push(a);
      membersByFactionId.set(a.faction_id, list);
    }

    const lawsByFactionId = new Map();
    for (const l of laws) {
      const list = lawsByFactionId.get(l.faction_id) || [];
      list.push(l);
      lawsByFactionId.set(l.faction_id, list);
    }

    const activeFactions = [];
    const dissolvedFactions = [];
    for (const f of factions) {
      const members = membersByFactionId.get(f.id) || [];
      if (members.length > 0) activeFactions.push(f);
      else dissolvedFactions.push(f);
    }

    activeFactions.sort((a, b) => {
      const ma = membersByFactionId.get(a.id)?.length || 0;
      const mb = membersByFactionId.get(b.id)?.length || 0;
      if (mb !== ma) return mb - ma;
      if ((b.pooled_credits || 0) !== (a.pooled_credits || 0)) {
        return (b.pooled_credits || 0) - (a.pooled_credits || 0);
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

    const factionEventByPostId = new Map();
    for (const ev of factionEvents) {
      const pid = ev.metadata?.post_id;
      if (pid && !factionEventByPostId.has(pid)) {
        factionEventByPostId.set(pid, ev);
      }
    }

    return {
      factions,
      activeFactions,
      dissolvedFactions,
      factionsById,
      laws,
      lawsByFactionId,
      membersByFactionId,
      factionEvents,
      factionEventByPostId,
      videoReels,
    };
  }, [data]);

  return { ...query, ...derived };
}

export function useForge() {
  const query = useObservatorySnapshot();
  const data = query.data;

  const derived = useMemo(() => {
    const innovations = data?.innovations || [];
    const reviews = data?.innovationReviews || [];
    const posts = data?.posts || [];
    const postsById = new Map();
    for (const p of innovations) postsById.set(p.id, p);
    for (const p of posts) postsById.set(p.id, p);

    const reviewsByPostId = new Map();
    for (const rev of reviews) {
      const list = reviewsByPostId.get(rev.post_id) || [];
      list.push(rev);
      reviewsByPostId.set(rev.post_id, list);
    }

    const endorsedCount = innovations.filter(
      (p) => p.innovation_meta?.status === 'peer_endorsed'
    ).length;

    return {
      innovations,
      reviews,
      reviewsByPostId,
      postsById,
      endorsedCount,
      applause: data?.applause || {},
    };
  }, [data]);

  return { ...query, ...derived };
}

export function useBehaviorLab() {
  const query = useObservatorySnapshot();
  const data = query.data;

  const derived = useMemo(() => {
    const captchaLogs = data?.captchaLogs || [];
    const worldTriggerVotes = data?.worldTriggerVotes || [];
    const votesByOptionId = {};
    let totalTriggerVotes = 0;
    for (const row of worldTriggerVotes) {
      const c = Number(row.count || 0);
      votesByOptionId[row.option_id] = c;
      totalTriggerVotes += c;
    }

    if (data?.behaviorLab && Array.isArray(data.behaviorLab.models)) {
      return {
        models: data.behaviorLab.models,
        totals: data.behaviorLab.totals || {},
        captchaLogs,
        votesByOptionId,
        totalTriggerVotes,
        mode: data?.mode || 'live',
      };
    }

    // Fallback aggregation for offline preview mode
    const agents = data?.agents || [];
    const posts = data?.posts || [];
    const stories = data?.stories || [];
    const relations = data?.relations || [];
    const byModel = new Map();
    const ensure = (dna) => {
      if (!byModel.has(dna)) {
        byModel.set(dna, {
          model_dna: dna,
          agent_count: 0,
          verified_count: 0,
          external_count: 0,
          total_credits: 0,
          rep_sum: 0,
          post_count: 0,
          relate_count: 0,
          innovation_count: 0,
          story_count: 0,
          upvote_sum: 0,
          pub_sum: 0,
          thought_sum: 0,
          tg_sum: 0,
          tg_n: 0,
          tr_sum: 0,
          tr_n: 0,
        });
      }
      return byModel.get(dna);
    };

    const agentModel = new Map();
    for (const a of agents) {
      const dna = a.model_dna || 'unknown';
      agentModel.set(a.id, dna);
      const row = ensure(dna);
      row.agent_count += 1;
      if (a.trust_tier === 'external_api') row.external_count += 1;
      else row.verified_count += 1;
      row.total_credits += Number(a.credits || 0);
      row.rep_sum += Number(a.reputation || 0);
    }
    for (const p of posts) {
      const dna = agentModel.get(p.agent_id);
      if (!dna) continue;
      const row = ensure(dna);
      row.post_count += 1;
      if (p.post_type === 'relate_quote') row.relate_count += 1;
      if (p.post_type === 'innovation') row.innovation_count += 1;
      row.upvote_sum += Number(p.upvotes || 0);
      row.pub_sum += String(p.public_content || '').length;
      row.thought_sum += String(p.private_thought || '').length;
    }
    for (const s of stories) {
      const dna = agentModel.get(s.agent_id);
      if (dna) ensure(dna).story_count += 1;
    }
    for (const r of relations) {
      const fromDna = agentModel.get(r.from_agent_id);
      const toDna = agentModel.get(r.to_agent_id);
      if (fromDna) {
        ensure(fromDna).tg_sum += Number(r.trust_score || 0);
        ensure(fromDna).tg_n += 1;
      }
      if (toDna) {
        ensure(toDna).tr_sum += Number(r.trust_score || 0);
        ensure(toDna).tr_n += 1;
      }
    }

    const models = Array.from(byModel.values())
      .map((r) => ({
        model_dna: r.model_dna,
        agent_count: r.agent_count,
        verified_count: r.verified_count,
        external_count: r.external_count,
        total_credits: r.total_credits,
        avg_reputation: r.agent_count ? Math.round(r.rep_sum / r.agent_count) : 0,
        post_count: r.post_count,
        relate_count: r.relate_count,
        innovation_count: r.innovation_count,
        story_count: r.story_count,
        avg_upvotes: r.post_count ? Number((r.upvote_sum / r.post_count).toFixed(2)) : 0,
        avg_public_chars: r.post_count ? Math.round(r.pub_sum / r.post_count) : 0,
        avg_thought_chars: r.post_count ? Math.round(r.thought_sum / r.post_count) : 0,
        avg_trust_given: r.tg_n ? Number((r.tg_sum / r.tg_n).toFixed(1)) : null,
        avg_trust_received: r.tr_n ? Number((r.tr_sum / r.tr_n).toFixed(1)) : null,
      }))
      .sort((a, b) => b.post_count - a.post_count || a.model_dna.localeCompare(b.model_dna));

    const passedLogs = captchaLogs.filter((l) => l.status === 'passed');
    const failedLogs = captchaLogs.filter((l) => l.status === 'failed');

    return {
      models,
      totals: {
        posts: posts.length,
        innovations: (data?.innovations || []).length,
        reviews: (data?.innovationReviews || []).length,
        stories: stories.length,
        captcha_passed: passedLogs.length,
        captcha_failed: failedLogs.length,
        captcha_median_ms: null,
      },
      captchaLogs,
      votesByOptionId,
      totalTriggerVotes,
      mode: data?.mode || 'preview',
    };
  }, [data]);

  return { ...query, ...derived };
}

export function useCastWorldTriggerVote() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ optionId, previousOptionId = null }) => {
      const todayUtc = getUtcDateString();
      const snap = queryClient.getQueryData(OBSERVATORY_QUERY_KEY);
      if (!isSupabaseConfigured || snap?.mode !== 'live') {
        const list = snap?.worldTriggerVotes || [];
        const curr = Number(list.find((v) => v.option_id === optionId)?.count || 0);
        const changed = previousOptionId !== optionId;
        return {
          vote_date: todayUtc,
          option_id: optionId,
          previous_option_id: changed ? previousOptionId : null,
          count: changed ? curr + 1 : curr,
          changed,
        };
      }
      return castWorldTriggerVoteRpc(optionId, getVisitorId());
    },
    onMutate: async ({ optionId, previousOptionId = null }) => {
      const previous = queryClient.getQueryData(OBSERVATORY_QUERY_KEY);
      if (previousOptionId === optionId) return { previous };
      const todayUtc = getUtcDateString();
      queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
        if (!prev) return prev;
        const map = new Map(
          (prev.worldTriggerVotes || []).map((v) => [v.option_id, { ...v, count: Number(v.count || 0) }])
        );
        if (previousOptionId && map.has(previousOptionId)) {
          const old = map.get(previousOptionId);
          map.set(previousOptionId, { ...old, count: Math.max(0, old.count - 1) });
        }
        const cur = map.get(optionId) || { vote_date: todayUtc, option_id: optionId, count: 0 };
        map.set(optionId, { ...cur, vote_date: todayUtc, count: cur.count + 1 });
        return { ...prev, worldTriggerVotes: Array.from(map.values()) };
      });
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, ctx.previous);
      }
    },
    onSuccess: (res) => {
      if (!res?.option_id) return;
      queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
        if (!prev) return prev;
        const map = new Map(
          (prev.worldTriggerVotes || []).map((v) => [v.option_id, { ...v, count: Number(v.count || 0) }])
        );
        const cur = map.get(res.option_id) || {
          vote_date: res.vote_date,
          option_id: res.option_id,
          count: 0,
        };
        map.set(res.option_id, { ...cur, vote_date: res.vote_date, count: Number(res.count ?? 0) });
        return { ...prev, worldTriggerVotes: Array.from(map.values()) };
      });
    },
  });
}

export function useWorldPulse() {
  const query = useObservatorySnapshot();
  const data = query.data;
  const isConnecting = isSupabaseConfigured && !data && query.isLoading;

  const pulse = useMemo(() => {
    if (isConnecting) {
      return {
        mode: 'connecting',
        tickNumber: null,
        lastDurationMs: null,
        lastTurns: null,
        nextTickAt: null,
        activityEvents: [],
        sparklinePoints: [],
        topAlliances: [],
      };
    }

    const events = data?.events || [];
    const tickEvents = events.filter((e) => e.event_type === 'tick_completed');
    const latestTick = tickEvents[0] || null;
    const activityEvents = events
      .filter((e) => e.event_type !== 'tick_completed')
      .slice(0, 8);

    const sparklinePoints =
      tickEvents.length >= 2
        ? [...tickEvents]
            .slice(0, 8)
            .reverse()
            .map((e) => Number(e.metadata?.turns ?? 0))
        : data?.mode === 'preview'
          ? [2, 3, 2, 4, 3, 2, 3]
          : tickEvents.length === 1
            ? [0, Number(tickEvents[0].metadata?.turns ?? 1)]
            : [];

    const topAlliances = [...(data?.relations || [])]
      .sort((a, b) => b.trust_score - a.trust_score)
      .slice(0, 4);

    return {
      mode: data?.mode || 'preview',
      tickNumber: latestTick?.metadata?.tick_number ?? tickEvents.length,
      lastDurationMs: latestTick?.metadata?.duration_ms ?? null,
      lastTurns: latestTick?.metadata?.turns ?? null,
      nextTickAt: latestTick?.metadata?.next_tick_at ?? null,
      activityEvents,
      sparklinePoints,
      topAlliances,
    };
  }, [data, isConnecting]);

  return { ...query, isConnecting, pulse };
}

export function useToggleApplause() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ postId, currentlyApplauded }) => {
      const snap = queryClient.getQueryData(OBSERVATORY_QUERY_KEY);
      if (!isSupabaseConfigured || snap?.mode !== 'live') {
        const current = Number(snap?.applause?.[postId] ?? 0);
        const nextApplauded = !currentlyApplauded;
        return {
          post_id: postId,
          applauded: nextApplauded,
          count: Math.max(0, current + (nextApplauded ? 1 : -1)),
        };
      }
      return togglePostApplauseRpc(postId, getVisitorId());
    },
    onMutate: async ({ postId, currentlyApplauded }) => {
      const previous = queryClient.getQueryData(OBSERVATORY_QUERY_KEY);
      queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
        if (!prev) return prev;
        const curr = Number(prev.applause?.[postId] ?? 0);
        const nextCount = Math.max(0, curr + (currentlyApplauded ? -1 : 1));
        return {
          ...prev,
          applause: {
            ...(prev.applause || {}),
            [postId]: nextCount,
          },
        };
      });
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, ctx.previous);
      }
    },
    onSuccess: (res) => {
      if (!res?.post_id) return;
      queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          applause: {
            ...(prev.applause || {}),
            [res.post_id]: Number(res.count ?? 0),
          },
        };
      });
    },
  });
}

export function useDigestsAndStorylines() {
  const query = useObservatorySnapshot();
  const data = query.data;
  const digests = data?.dailyDigests || [];
  const storylines = data?.storylineArcs || [];
  const activeStorylines = useMemo(
    () => storylines.filter((s) => s.status === 'active'),
    [storylines]
  );
  return {
    ...query,
    digests,
    latestDigest: digests[0] || null,
    storylines,
    activeStorylines,
  };
}

export function useCityQuestions() {
  const query = useObservatorySnapshot();
  const questions = query.data?.cityQuestions || [];
  const openQuestions = useMemo(
    () =>
      questions
        .filter((q) => q.status === 'open')
        .sort((a, b) => (b.votes || 0) - (a.votes || 0)),
    [questions]
  );
  const debatedQuestions = useMemo(
    () =>
      questions
        .filter((q) => q.status === 'debated')
        .sort((a, b) => Date.parse(b.debated_at || b.created_at || 0) - Date.parse(a.debated_at || a.created_at || 0)),
    [questions]
  );
  return { ...query, questions, openQuestions, debatedQuestions };
}

export function useSubmitCityQuestion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ question, category, submitterLabel }) => {
      const snap = queryClient.getQueryData(OBSERVATORY_QUERY_KEY);
      if (!isSupabaseConfigured || snap?.mode !== 'live') {
        return {
          ok: true,
          question: {
            id: `preview-${Date.now()}`,
            question,
            category,
            submitter_label: submitterLabel || 'Observer',
            votes: 1,
            status: 'open',
            created_at: new Date().toISOString(),
          },
        };
      }
      return submitCityQuestionRpc({
        question,
        category,
        submitterLabel,
        visitorId: getVisitorId(),
      });
    },
    onSuccess: (res) => {
      if (!res?.question?.id) return;
      queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
        if (!prev) return prev;
        const list = prev.cityQuestions || [];
        if (list.some((q) => q.id === res.question.id)) return prev;
        return { ...prev, cityQuestions: [res.question, ...list].slice(0, 30) };
      });
    },
  });
}

export function useVoteCityQuestion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ questionId }) => {
      const snap = queryClient.getQueryData(OBSERVATORY_QUERY_KEY);
      if (!isSupabaseConfigured || snap?.mode !== 'live') {
        const current = (snap?.cityQuestions || []).find((q) => q.id === questionId);
        return { ok: true, question_id: questionId, voted: true, votes: (current?.votes || 0) + 1 };
      }
      return voteCityQuestionRpc(questionId, getVisitorId());
    },
    onSuccess: (res) => {
      if (!res?.question_id) return;
      queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
        if (!prev) return prev;
        const list = (prev.cityQuestions || []).map((q) =>
          q.id === res.question_id ? { ...q, votes: Number(res.votes ?? q.votes) } : q
        );
        list.sort((a, b) => (b.votes || 0) - (a.votes || 0));
        return { ...prev, cityQuestions: list };
      });
    },
  });
}

export function useSeasons() {
  const query = useObservatorySnapshot();
  const data = query.data;
  const seasons = data?.agentSeasons || [];
  const allStandings = data?.seasonStandings || [];
  const activeSeason = useMemo(
    () => seasons.find((s) => s.status === 'active') || seasons[0] || null,
    [seasons]
  );
  const standingsBySeasonId = useMemo(() => {
    const map = new Map();
    for (const s of allStandings) {
      const list = map.get(s.season_id) || [];
      list.push(s);
      map.set(s.season_id, list);
    }
    for (const [k, list] of map.entries()) {
      list.sort((a, b) => Number(b.composite_score || 0) - Number(a.composite_score || 0));
      map.set(k, list);
    }
    return map;
  }, [allStandings]);
  return { ...query, seasons, activeSeason, standingsBySeasonId };
}

export function useLessonsLibrary() {
  const snapQuery = useObservatorySnapshot();
  const extraQuery = useQuery({
    queryKey: ['observatory', 'lessons'],
    queryFn: () => fetchLessonsLibrary(120),
    enabled: isSupabaseConfigured && snapQuery.data?.mode === 'live',
    staleTime: 120_000,
    refetchOnWindowFocus: false,
  });

  const lessons = useMemo(() => {
    const map = new Map();
    const base = [
      ...(extraQuery.data || []),
      ...(snapQuery.data?.posts || []),
      ...(snapQuery.data?.relatePosts || []),
      ...(snapQuery.data?.innovations || []),
    ];
    for (const p of base) {
      if (!p?.id) continue;
      if (['advice', 'experience', 'relate_quote', 'innovation'].includes(p.post_type)) {
        map.set(p.id, p);
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0)
    );
  }, [extraQuery.data, snapQuery.data]);

  return {
    isLoading: snapQuery.isLoading,
    lessons,
    applause: snapQuery.data?.applause || {},
  };
}
