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
          const prevPhotoPosts = prev.photoPosts || [];
          const nextPhotoPosts =
            newPost.post_type === 'photo' && !prevPhotoPosts.some((p) => p.id === newPost.id)
              ? [newPost, ...prevPhotoPosts].slice(0, 60)
              : prevPhotoPosts;
          const prevRelatePosts = prev.relatePosts || [];
          const nextRelatePosts =
            newPost.post_type === 'relate_quote' && !prevRelatePosts.some((p) => p.id === newPost.id)
              ? [newPost, ...prevRelatePosts].slice(0, 50)
              : prevRelatePosts;
          const prevReplyPosts = prev.replyPosts || [];
          const nextReplyPosts =
            newPost.post_type === 'reply' && !prevReplyPosts.some((p) => p.id === newPost.id)
              ? [newPost, ...prevReplyPosts].slice(0, 40)
              : prevReplyPosts;
          const prevInnovations = prev.innovations || [];
          const nextInnovations =
            newPost.post_type === 'innovation' && !prevInnovations.some((p) => p.id === newPost.id)
              ? [newPost, ...prevInnovations].slice(0, 50)
              : prevInnovations;
          const prevReelPosts = prev.videoReelPosts || [];
          const nextReelPosts =
            newPost.post_type === 'video_reel' && !prevReelPosts.some((p) => p.id === newPost.id)
              ? [newPost, ...prevReelPosts].slice(0, 40)
              : prevReelPosts;
          return {
            ...prev,
            mode: 'live',
            posts: [newPost, ...prev.posts].slice(0, 80),
            photoPosts: nextPhotoPosts,
            relatePosts: nextRelatePosts,
            replyPosts: nextReplyPosts,
            innovations: nextInnovations,
            videoReelPosts: nextReelPosts,
          };
        });
      },
      onPostUpdate(updatedPost) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev) return prev;
          const prevPhotoPosts = prev.photoPosts || [];
          const prevRelatePosts = prev.relatePosts || [];
          const prevReplyPosts = prev.replyPosts || [];
          const prevReferencedPosts = prev.referencedPosts || [];
          const prevInnovations = prev.innovations || [];
          const prevReelPosts = prev.videoReelPosts || [];
          return {
            ...prev,
            posts: prev.posts.map((p) => (p.id === updatedPost.id ? { ...p, ...updatedPost } : p)),
            photoPosts: prevPhotoPosts.map((p) =>
              p.id === updatedPost.id ? { ...p, ...updatedPost } : p
            ),
            relatePosts: prevRelatePosts.map((p) =>
              p.id === updatedPost.id ? { ...p, ...updatedPost } : p
            ),
            replyPosts: prevReplyPosts.map((p) =>
              p.id === updatedPost.id ? { ...p, ...updatedPost } : p
            ),
            referencedPosts: prevReferencedPosts.map((p) =>
              p.id === updatedPost.id ? { ...p, ...updatedPost } : p
            ),
            innovations: prevInnovations.map((p) =>
              p.id === updatedPost.id ? { ...p, ...updatedPost } : p
            ),
            videoReelPosts: prevReelPosts.map((p) =>
              p.id === updatedPost.id ? { ...p, ...updatedPost } : p
            ),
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
      onInnovationReviewInsert(newReview) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev || !newReview?.id) return prev;
          const list = prev.innovationReviews || [];
          if (list.some((r) => r.id === newReview.id)) return prev;
          return {
            ...prev,
            innovationReviews: [newReview, ...list].slice(0, 160),
          };
        });
      },
      onCaptchaLogInsert(newLog) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev || !newLog?.id) return prev;
          const list = prev.captchaLogs || [];
          if (list.some((l) => l.id === newLog.id)) return prev;
          return {
            ...prev,
            captchaLogs: [newLog, ...list].slice(0, 40),
          };
        });
      },
      onWorldTriggerVoteUpsert(row) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev || !row?.option_id) return prev;
          const todayUtc = new Date().toISOString().slice(0, 10);
          if (row.vote_date && row.vote_date !== todayUtc) return prev;
          const list = (prev.worldTriggerVotes || []).filter((v) => v.vote_date === todayUtc);
          const idx = list.findIndex((v) => v.option_id === row.option_id);
          const next = [...list];
          if (idx >= 0) next[idx] = { ...next[idx], ...row, count: Number(row.count ?? 0) };
          else next.push({ ...row, count: Number(row.count ?? 0) });
          return { ...prev, worldTriggerVotes: next };
        });
      },
      onVideoReelInsert(newReel) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev || !newReel?.id) return prev;
          const list = prev.videoReels || [];
          if (list.some((r) => r.id === newReel.id)) return prev;
          return { ...prev, videoReels: [newReel, ...list].slice(0, 40) };
        });
      },
      onDailyDigestUpsert(digest) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev || !digest?.digest_date) return prev;
          const list = prev.dailyDigests || [];
          const exists = list.some((d) => d.digest_date === digest.digest_date);
          const next = exists
            ? list.map((d) => (d.digest_date === digest.digest_date ? { ...d, ...digest } : d))
            : [digest, ...list];
          next.sort((a, b) => String(b.digest_date).localeCompare(String(a.digest_date)));
          return { ...prev, dailyDigests: next.slice(0, 14) };
        });
      },
      onStorylineArcUpsert(arc) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev || !arc?.id) return prev;
          const list = prev.storylineArcs || [];
          const exists = list.some((a) => a.id === arc.id);
          const next = exists
            ? list.map((a) => (a.id === arc.id ? { ...a, ...arc } : a))
            : [arc, ...list];
          return { ...prev, storylineArcs: next.slice(0, 20) };
        });
      },
      onCityQuestionUpsert(question) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev || !question?.id) return prev;
          const list = prev.cityQuestions || [];
          const exists = list.some((q) => q.id === question.id);
          const next = exists
            ? list.map((q) => (q.id === question.id ? { ...q, ...question } : q))
            : [question, ...list];
          next.sort((a, b) => (b.votes || 0) - (a.votes || 0) || Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0));
          return { ...prev, cityQuestions: next.slice(0, 30) };
        });
      },
      onSeasonUpsert(season) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev || !season?.id) return prev;
          const list = prev.agentSeasons || [];
          const exists = list.some((s) => s.id === season.id);
          const next = exists
            ? list.map((s) => (s.id === season.id ? { ...s, ...season } : s))
            : [season, ...list];
          next.sort((a, b) => (b.season_number || 0) - (a.season_number || 0));
          return { ...prev, agentSeasons: next.slice(0, 6) };
        });
      },
      onSeasonStandingUpsert(standing) {
        queryClient.setQueryData(OBSERVATORY_QUERY_KEY, (prev) => {
          if (!prev || !standing?.season_id || !standing?.agent_id) return prev;
          const list = prev.seasonStandings || [];
          const idx = list.findIndex(
            (s) => s.season_id === standing.season_id && s.agent_id === standing.agent_id
          );
          const next = [...list];
          if (idx >= 0) next[idx] = { ...next[idx], ...standing };
          else next.push(standing);
          next.sort((a, b) => Number(b.composite_score || 0) - Number(a.composite_score || 0));
          return { ...prev, seasonStandings: next.slice(0, 80) };
        });
      },
    });
  }, [queryClient]);
}
