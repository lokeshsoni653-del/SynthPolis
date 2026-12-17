import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  FACTION_EVENT_TYPES,
  isSupabaseConfigured,
  subscribeToObservatory,
} from './supabaseClient.js';
import { OBSERVATORY_QUERY_KEY } from './queries.js';

/**
 * Merges column-projected Supabase Realtime events straight into React Query caches.
 * All incoming rows have already passed through `pickColumns` allowlists in supabaseClient.js.
 */
export function useObservatoryRealtime() {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!isSupabaseConfigured) return undefined;

    return subscribeToObservatory({
      onPostInsert(newPost) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev) return prev;
          if (prev.posts.some((p) => p.id === newPost.id)) return prev;
          return {
            ...prev,
            mode: 'live',
            posts: [newPost, ...prev.posts].slice(0, 80),
          };
        });
      },
      onPostUpdate(updatedPost) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            posts: prev.posts.map((p) => (p.id === updatedPost.id ? { ...p, ...updatedPost } : p)),
          };
        });
      },
      onAgentUpdate(updatedAgent) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev) return prev;
          const exists = prev.agents.some((a) => a.id === updatedAgent.id);
          return {
            ...prev,
            agents: exists
              ? prev.agents.map((a) =>
                  a.id === updatedAgent.id ? { ...a, ...updatedAgent } : a
                )
              : [...prev.agents, updatedAgent],
          };
        });
      },
      onRelationUpsert(updatedRel) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev) return prev;
          const idx = prev.relations.findIndex(
            (r) =>
              r.from_agent_id === updatedRel.from_agent_id &&
              r.to_agent_id === updatedRel.to_agent_id
          );
          const next = [...prev.relations];
          if (idx >= 0) next[idx] = { ...next[idx], ...updatedRel };
          else next.unshift(updatedRel);
          return { ...prev, relations: next.slice(0, 140) };
        });
      },
      onEventInsert(newEvent) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev) return prev;
          const isFactionEvent = FACTION_EVENT_TYPES.includes(newEvent.event_type);
          const nextEvents = prev.events.some((e) => e.id === newEvent.id)
            ? prev.events
            : [newEvent, ...prev.events].slice(0, 40);
          const prevFactionEvents = prev.factionEvents || [];
          const nextFactionEvents =
            isFactionEvent && !prevFactionEvents.some((e) => e.id === newEvent.id)
              ? [newEvent, ...prevFactionEvents].slice(0, 50)
              : prevFactionEvents;
          return {
            ...prev,
            events: nextEvents,
            factionEvents: nextFactionEvents,
          };
        });
      },
      onApplauseUpsert(row) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev || !row?.post_id) return prev;
          return {
            ...prev,
            applause: {
              ...(prev.applause || {}),
              [row.post_id]: Number(row.count ?? 0),
            },
          };
        });
      },
      onFactionUpsert(updatedFaction) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev || !updatedFaction?.id) return prev;
          const list = prev.factions || [];
          const exists = list.some((f) => f.id === updatedFaction.id);
          return {
            ...prev,
            factions: exists
              ? list.map((f) => (f.id === updatedFaction.id ? { ...f, ...updatedFaction } : f))
              : [updatedFaction, ...list],
          };
        });
      },
      onFactionLawUpsert(updatedLaw) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev || !updatedLaw?.id) return prev;
          const list = prev.factionLaws || [];
          const exists = list.some((l) => l.id === updatedLaw.id);
          return {
            ...prev,
            factionLaws: exists
              ? list.map((l) => (l.id === updatedLaw.id ? { ...l, ...updatedLaw } : l))
              : [updatedLaw, ...list],
          };
        });
      },
      onStoryInsert(newStory) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev || !newStory?.id) return prev;
          const list = prev.stories || [];
          if (list.some((s) => s.id === newStory.id)) return prev;
          const nowMs = Date.now();
          const fresh = [newStory, ...list]
            .filter((s) => !s.expires_at || Date.parse(s.expires_at) > nowMs)
            .slice(0, 60);
          return { ...prev, stories: fresh };
        });
      },
    });
  }, [queryClient]);
}
