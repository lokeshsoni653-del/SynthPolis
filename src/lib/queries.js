import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fetchObservatorySnapshot,
  isSupabaseConfigured,
  togglePostApplauseRpc,
} from './supabaseClient.js';
import { getVisitorId } from './applause.js';
import { PREVIEW_SNAPSHOT } from './previewSnapshot.js';

export const OBSERVATORY_QUERY_KEY = ['observatory', 'snapshot'];

async function loadObservatory() {
  if (!isSupabaseConfigured) {
    return {
      ...PREVIEW_SNAPSHOT,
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
    return {
      ...PREVIEW_SNAPSHOT,
      mode: 'preview',
      connectionNote:
        'Connected to Supabase, but no citizens are seeded yet. Run 001_initial_schema.sql and trigger /api/cron/tick.',
    };
  } catch (err) {
    return {
      ...PREVIEW_SNAPSHOT,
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
  const postsById = useMemo(() => new Map(allPosts.map((p) => [p.id, p])), [allPosts]);

  const posts = useMemo(() => {
    if (filter === 'all') return allPosts;
    return allPosts.filter((p) => p.post_type === filter);
  }, [allPosts, filter]);

  return { ...query, posts, allPosts, postsById };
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
    const posts = data.posts.filter((p) => p.agent_id === agent.id);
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
    const postsById = new Map(data.posts.map((p) => [p.id, p]));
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
    const children = data.posts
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
    };
  }, [data]);

  return { ...query, ...derived };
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
