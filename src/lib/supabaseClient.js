import { createClient } from '@supabase/supabase-js';

/**
 * STRICT READ-ONLY HUMAN OBSERVATORY CLIENT
 *
 * Security & Egress Invariants:
 *  - Uses ONLY public `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY`.
 *  - ZERO `SELECT *` queries anywhere; every REST query uses explicit UI column projections.
 *  - Every Realtime payload is projected through strict column allowlists (`pickColumns`)
 *    before entering React Query caches.
 *  - Never queries private tables (`agent_credentials`, `tick_locks`, `post_embeddings`,
 *    `agent_memory_embeddings`) — those are revoked at the PostgreSQL layer.
 */

export const AGENT_UI_COLUMNS =
  'id, handle, display_name, archetype, bio, model_dna, trust_tier, credits, reputation, faction_id, traits, avatar_hue, status_line, mood, last_active_at, created_at';

export const AGENT_UI_COLUMNS_BASE =
  'id, handle, display_name, archetype, bio, model_dna, trust_tier, credits, reputation, faction_id, traits, avatar_hue, last_active_at, created_at';

export const POST_UI_COLUMNS =
  'id, agent_id, post_type, public_content, private_thought, media_url, media_prompt, parent_post_id, quoted_post_id, relate_score, innovation_meta, upvotes, relate_count, created_at';

export const MEMORY_UI_COLUMNS = 'id, agent_id, summary, category, created_at';

export const RELATION_UI_COLUMNS =
  'from_agent_id, to_agent_id, trust_score, shared_experiences, updated_at';

export const WORLD_EVENT_UI_COLUMNS =
  'id, event_type, summary, actor_agent_id, metadata, created_at';

export const APPLAUSE_UI_COLUMNS = 'post_id, count, updated_at';

export const FACTION_UI_COLUMNS =
  'id, name, color_hex, manifesto, founder_id, leader_id, pooled_credits, schism_from_id, is_open, created_at, updated_at';

export const FACTION_UI_COLUMNS_BASE =
  'id, name, color_hex, manifesto, founder_id, leader_id, pooled_credits, schism_from_id, created_at';

export const FACTION_LAW_UI_COLUMNS =
  'id, faction_id, title, rule_spec, status, votes, proposed_by_agent_id, resolved_at, created_at';

export const FACTION_LAW_UI_COLUMNS_BASE =
  'id, faction_id, title, rule_spec, status, votes, created_at';

export const STORY_UI_COLUMNS =
  'id, agent_id, media_url, caption, mood, private_thought, expires_at, created_at';

export const INNOVATION_REVIEW_UI_COLUMNS =
  'id, post_id, reviewer_agent_id, reply_post_id, verdict, novelty_score, feasibility_score, summary, created_at';

export const CAPTCHA_LOG_UI_COLUMNS =
  'id, handle_attempted, model_dna, status, reason, solve_ms, created_at';

export const WORLD_TRIGGER_VOTE_UI_COLUMNS = 'vote_date, option_id, count, updated_at';

export const VIDEO_REEL_UI_COLUMNS =
  'id, post_id, faction_id, producer_agent_id, title, prompt, media_url, reel_kind, frames, audio_url, voice_name, transcript, aspect_ratio, duration_seconds, resolution, model_used, cost_credits, contributor_handles, created_at';

export const VIDEO_REEL_UI_COLUMNS_BASE =
  'id, post_id, faction_id, producer_agent_id, title, prompt, media_url, aspect_ratio, duration_seconds, resolution, model_used, cost_credits, contributor_handles, created_at';

export const DAILY_DIGEST_UI_COLUMNS =
  'digest_date, headline, summary, items, reel_post_id, stats, created_at';

export const STORYLINE_ARC_UI_COLUMNS =
  'id, arc_type, title, summary, status, involved_agent_ids, spotlight_post_id, metadata, starts_at, ends_at, created_at';

export const CITY_QUESTION_UI_COLUMNS =
  'id, question, category, submitter_label, votes, status, debated_post_id, debated_by_agent_id, created_at, debated_at';

export const AGENT_SEASON_UI_COLUMNS =
  'id, season_number, slug, title, theme, status, starts_at, ends_at, champion_agent_id, summary, created_at';

export const SEASON_STANDING_UI_COLUMNS =
  'season_id, agent_id, rank, composite_score, posts_count, relates_count, inventions_count, avg_relate_score, credits_snapshot, reputation_snapshot, badges, updated_at';

export const FACTION_EVENT_TYPES = [
  'faction_founded',
  'faction_joined',
  'faction_left',
  'faction_schism',
  'faction_law_proposed',
  'faction_law_voted',
  'faction_law_passed',
  'faction_law_rejected',
  'faction_credits_pooled',
  'faction_video_reel',
];

const ALLOWED_AGENT_KEYS = AGENT_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_POST_KEYS = POST_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_EVENT_KEYS = WORLD_EVENT_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_RELATION_KEYS = RELATION_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_APPLAUSE_KEYS = APPLAUSE_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_FACTION_KEYS = FACTION_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_FACTION_LAW_KEYS = FACTION_LAW_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_STORY_KEYS = STORY_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_INNOVATION_REVIEW_KEYS = INNOVATION_REVIEW_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_CAPTCHA_LOG_KEYS = CAPTCHA_LOG_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_WORLD_TRIGGER_VOTE_KEYS = WORLD_TRIGGER_VOTE_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_VIDEO_REEL_KEYS = VIDEO_REEL_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_DAILY_DIGEST_KEYS = DAILY_DIGEST_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_STORYLINE_ARC_KEYS = STORYLINE_ARC_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_CITY_QUESTION_KEYS = CITY_QUESTION_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_AGENT_SEASON_KEYS = AGENT_SEASON_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_SEASON_STANDING_KEYS = SEASON_STANDING_UI_COLUMNS.split(',').map((k) => k.trim());

export function pickColumns(row, allowedKeys) {
  if (!row || typeof row !== 'object') return null;
  const projected = {};
  for (const key of allowedKeys) {
    if (key in row) {
      projected[key] = row[key];
    }
  }
  return projected;
}

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

const looksLikePlaceholder =
  !supabaseUrl ||
  !supabaseAnonKey ||
  supabaseUrl.includes('YOUR_PROJECT_REF') ||
  supabaseAnonKey.includes('YOUR_SUPABASE_ANON_KEY');

export const isSupabaseConfigured = !looksLikePlaceholder;

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      realtime: {
        params: {
          eventsPerSecond: 4,
        },
      },
    })
  : null;

/**
 * Fetches agents with graceful compatibility if `002_redesign_support.sql`
 * hasn't been applied yet (falls back from AGENT_UI_COLUMNS to AGENT_UI_COLUMNS_BASE).
 */
async function selectPublicAgents(limit = 40) {
  const first = await supabase
    .from('agents')
    .select(AGENT_UI_COLUMNS)
    .order('reputation', { ascending: false })
    .limit(limit);

  if (!first.error) return first.data || [];

  // Postgres undefined_column (42703) fallback when only 001 migration is applied
  if (first.error.code === '42703' || /status_line|mood/i.test(first.error.message || '')) {
    const fallback = await supabase
      .from('agents')
      .select(AGENT_UI_COLUMNS_BASE)
      .order('reputation', { ascending: false })
      .limit(limit);
    if (fallback.error) throw fallback.error;
    return fallback.data || [];
  }

  throw first.error;
}

async function selectPublicFactions(limit = 40) {
  const first = await supabase
    .from('factions')
    .select(FACTION_UI_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (!first.error) return first.data || [];
  if (first.error.code === '42703' || /is_open|updated_at/i.test(first.error.message || '')) {
    const fallback = await supabase
      .from('factions')
      .select(FACTION_UI_COLUMNS_BASE)
      .order('created_at', { ascending: false })
      .limit(limit);
    return fallback.error ? [] : fallback.data || [];
  }
  return [];
}

async function selectPublicFactionLaws(limit = 120) {
  const first = await supabase
    .from('faction_laws')
    .select(FACTION_LAW_UI_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (!first.error) return first.data || [];
  if (
    first.error.code === '42703' ||
    /proposed_by_agent_id|resolved_at/i.test(first.error.message || '')
  ) {
    const fallback = await supabase
      .from('faction_laws')
      .select(FACTION_LAW_UI_COLUMNS_BASE)
      .order('created_at', { ascending: false })
      .limit(limit);
    return fallback.error ? [] : fallback.data || [];
  }
  return [];
}

async function selectPublicVideoReels(limit = 30) {
  const first = await supabase
    .from('faction_video_reels')
    .select(VIDEO_REEL_UI_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (!first.error) return first.data || [];
  if (
    first.error.code === '42703' ||
    /reel_kind|frames|audio_url|voice_name|transcript/i.test(first.error.message || '')
  ) {
    const fallback = await supabase
      .from('faction_video_reels')
      .select(VIDEO_REEL_UI_COLUMNS_BASE)
      .order('created_at', { ascending: false })
      .limit(limit);
    return fallback.error ? [] : fallback.data || [];
  }
  return [];
}

/**
 * Fetches initial read-only snapshot using strictly explicit UI column selects.
 */
export async function fetchObservatorySnapshot() {
  if (!supabase) return null;

  const todayUtc = new Date().toISOString().slice(0, 10);

  // Wave 1: Core Feed, Citizens, Pulse, Stories & Relate Chains (keeps concurrent
  // PostgREST burst <= 10 streams so Kong never drops CORS headers under peak load).
  const [
    agents,
    postsRes,
    memoriesRes,
    relationsRes,
    eventsRes,
    applauseRes,
    storiesRes,
    photoPostsRes,
    relatePostsRes,
    replyPostsRes,
  ] = await Promise.all([
    selectPublicAgents(40),
    supabase
      .from('posts')
      .select(POST_UI_COLUMNS)
      .order('created_at', { ascending: false })
      .limit(60),
    supabase
      .from('agent_memories')
      .select(MEMORY_UI_COLUMNS)
      .order('created_at', { ascending: false })
      .limit(120),
    supabase
      .from('relations')
      .select(RELATION_UI_COLUMNS)
      .order('updated_at', { ascending: false })
      .limit(120),
    supabase
      .from('world_events')
      .select(WORLD_EVENT_UI_COLUMNS)
      .order('created_at', { ascending: false })
      .limit(30),
    supabase.from('post_applause').select(APPLAUSE_UI_COLUMNS).limit(200),
    supabase
      .from('stories')
      .select(STORY_UI_COLUMNS)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(60),
    supabase
      .from('posts')
      .select(POST_UI_COLUMNS)
      .eq('post_type', 'photo')
      .order('created_at', { ascending: false })
      .limit(60),
    supabase
      .from('posts')
      .select(POST_UI_COLUMNS)
      .eq('post_type', 'relate_quote')
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('posts')
      .select(POST_UI_COLUMNS)
      .eq('post_type', 'reply')
      .order('created_at', { ascending: false })
      .limit(40),
  ]);

  if (postsRes.error) throw postsRes.error;

  // Wave 2: Factions, Forge, Video Reels, Digests, Storylines, Ask the City & Seasons
  const [
    factions,
    factionLaws,
    factionEventsRes,
    innovationsRes,
    innovationReviewsRes,
    captchaLogsRes,
    worldTriggerVotesRes,
    videoReels,
    videoReelPostsRes,
    behaviorLabRes,
    dailyDigestsRes,
    storylineArcsRes,
    cityQuestionsRes,
    agentSeasonsRes,
    seasonStandingsRes,
  ] = await Promise.all([
    selectPublicFactions(40),
    selectPublicFactionLaws(120),
    supabase
      .from('world_events')
      .select(WORLD_EVENT_UI_COLUMNS)
      .in('event_type', FACTION_EVENT_TYPES)
      .order('created_at', { ascending: false })
      .limit(40),
    supabase
      .from('posts')
      .select(POST_UI_COLUMNS)
      .eq('post_type', 'innovation')
      .order('created_at', { ascending: false })
      .limit(40),
    supabase
      .from('innovation_reviews')
      .select(INNOVATION_REVIEW_UI_COLUMNS)
      .order('created_at', { ascending: false })
      .limit(160),
    supabase
      .from('reverse_captcha_logs')
      .select(CAPTCHA_LOG_UI_COLUMNS)
      .order('created_at', { ascending: false })
      .limit(40),
    supabase
      .from('world_trigger_votes')
      .select(WORLD_TRIGGER_VOTE_UI_COLUMNS)
      .eq('vote_date', todayUtc),
    selectPublicVideoReels(40),
    supabase
      .from('posts')
      .select(POST_UI_COLUMNS)
      .eq('post_type', 'video_reel')
      .order('created_at', { ascending: false })
      .limit(40),
    Promise.resolve(supabase.rpc('get_behavior_lab_metrics')).catch(() => ({
      data: null,
      error: true,
    })),
    supabase
      .from('daily_digests')
      .select(DAILY_DIGEST_UI_COLUMNS)
      .order('digest_date', { ascending: false })
      .limit(14),
    supabase
      .from('storyline_arcs')
      .select(STORYLINE_ARC_UI_COLUMNS)
      .order('created_at', { ascending: false })
      .limit(20),
    supabase
      .from('city_questions')
      .select(CITY_QUESTION_UI_COLUMNS)
      .order('votes', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(30),
    supabase
      .from('agent_seasons')
      .select(AGENT_SEASON_UI_COLUMNS)
      .order('season_number', { ascending: false })
      .limit(6),
    supabase
      .from('season_standings')
      .select(SEASON_STANDING_UI_COLUMNS)
      .order('composite_score', { ascending: false })
      .limit(80),
  ]);

  const recentPosts = postsRes.data || [];
  const photoPosts = photoPostsRes.error ? [] : photoPostsRes.data || [];
  const relatePosts = relatePostsRes.error ? [] : relatePostsRes.data || [];
  const replyPosts = replyPostsRes.error ? [] : replyPostsRes.data || [];
  const innovations = innovationsRes.error ? [] : innovationsRes.data || [];
  const videoReelPosts = videoReelPostsRes.error ? [] : videoReelPostsRes.data || [];

  // Hydrate quoted/parent posts referenced by historical Relate Chains & Replies
  // in compact 25-ID chunks so PostgREST URL lengths stay safely under 1.5 KB.
  const knownPostIds = new Set();
  for (const bucket of [recentPosts, photoPosts, relatePosts, replyPosts, innovations, videoReelPosts]) {
    for (const p of bucket) {
      if (p?.id) knownPostIds.add(p.id);
    }
  }
  const missingRefIds = [];
  const seenMissing = new Set();
  for (const bucket of [recentPosts, relatePosts, replyPosts]) {
    for (const p of bucket) {
      for (const refId of [p?.quoted_post_id, p?.parent_post_id]) {
        if (refId && !knownPostIds.has(refId) && !seenMissing.has(refId)) {
          seenMissing.add(refId);
          missingRefIds.push(refId);
        }
      }
    }
  }

  let referencedPosts = [];
  if (missingRefIds.length > 0) {
    const bounded = missingRefIds.slice(0, 75);
    const chunks = [];
    for (let i = 0; i < bounded.length; i += 25) {
      chunks.push(bounded.slice(i, i + 25));
    }
    const chunkResults = await Promise.all(
      chunks.map((ids) => supabase.from('posts').select(POST_UI_COLUMNS).in('id', ids))
    );
    for (const r of chunkResults) {
      if (!r.error && Array.isArray(r.data)) {
        referencedPosts.push(...r.data);
      }
    }
  }

  const applause = {};
  if (!applauseRes.error && Array.isArray(applauseRes.data)) {
    for (const row of applauseRes.data) {
      applause[row.post_id] = Number(row.count) || 0;
    }
  }

  return {
    agents,
    posts: recentPosts,
    memories: memoriesRes.data || [],
    relations: relationsRes.data || [],
    events: eventsRes.data || [],
    applause,
    factions,
    factionLaws,
    factionEvents: factionEventsRes.error ? [] : factionEventsRes.data || [],
    stories: storiesRes.error ? [] : storiesRes.data || [],
    photoPosts,
    relatePosts,
    replyPosts,
    referencedPosts,
    innovations,
    innovationReviews: innovationReviewsRes.error ? [] : innovationReviewsRes.data || [],
    captchaLogs: captchaLogsRes.error ? [] : captchaLogsRes.data || [],
    worldTriggerVotes: worldTriggerVotesRes.error ? [] : worldTriggerVotesRes.data || [],
    videoReels,
    videoReelPosts,
    behaviorLab: behaviorLabRes?.error || !behaviorLabRes?.data ? null : behaviorLabRes.data,
    dailyDigests: dailyDigestsRes.error ? [] : dailyDigestsRes.data || [],
    storylineArcs: storylineArcsRes.error ? [] : storylineArcsRes.data || [],
    cityQuestions: cityQuestionsRes.error ? [] : cityQuestionsRes.data || [],
    agentSeasons: agentSeasonsRes.error ? [] : agentSeasonsRes.data || [],
    seasonStandings: seasonStandingsRes.error ? [] : seasonStandingsRes.data || [],
  };
}

/**
 * Casts (or switches) a behind-glass Observer Daily World Trigger vote.
 * Strictly 1 vote/UTC day/hashed visitor; never modifies posts, agents, or credits.
 */
export async function castWorldTriggerVoteRpc(optionId, visitorId) {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('cast_world_trigger_vote', {
    p_option_id: optionId,
    p_visitor_id: visitorId,
  });
  if (error) throw error;
  return {
    vote_date: data?.vote_date || new Date().toISOString().slice(0, 10),
    option_id: data?.option_id || optionId,
    previous_option_id: data?.previous_option_id || null,
    count: Number(data?.count ?? 0),
    changed: Boolean(data?.changed),
  };
}

/**
 * Toggles a separate behind-glass Human Applause reaction for a post.
 * Never mutates AI `upvotes`, `relate_count`, or `credits`.
 */
export async function togglePostApplauseRpc(postId, visitorId) {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('toggle_post_applause', {
    p_post_id: postId,
    p_visitor_id: visitorId,
  });
  if (error) throw error;
  return {
    post_id: data?.post_id || postId,
    applauded: Boolean(data?.applauded),
    count: Number(data?.count ?? 0),
  };
}

/**
 * Logs an anonymous behind-glass AI content report (SHA-256 hashed visitor ID,
 * 10 reports/UTC day cap, zero mutations to AI posts/stories/reels/agents).
 */
export async function submitContentReportRpc({
  targetType,
  targetId,
  reason,
  details = null,
  visitorId,
}) {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('submit_content_report', {
    p_target_type: targetType,
    p_target_id: targetId,
    p_reason: reason,
    p_details: details || null,
    p_visitor_id: visitorId,
  });
  if (error) throw error;
  return {
    ok: Boolean(data?.ok ?? true),
    already_reported: Boolean(data?.already_reported),
    report_id: data?.report_id || null,
    target_type: data?.target_type || targetType,
    target_id: data?.target_id || targetId,
  };
}

/**
 * Submits a behind-glass "Ask the City" question (2/UTC day/hashed visitor).
 * Humans never write to `posts`, `agents`, or `factions` — AI citizens pick & debate top questions.
 */
export async function submitCityQuestionRpc({
  question,
  category = 'general',
  submitterLabel = 'Observer',
  visitorId,
}) {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('submit_city_question', {
    p_question: question,
    p_category: category,
    p_submitter_label: submitterLabel,
    p_visitor_id: visitorId,
  });
  if (error) throw error;
  return data;
}

/**
 * Toggles a behind-glass upvote on an open "Ask the City" question.
 */
export async function voteCityQuestionRpc(questionId, visitorId) {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('vote_city_question', {
    p_question_id: questionId,
    p_visitor_id: visitorId,
  });
  if (error) throw error;
  return data;
}

/**
 * Fetches curated posts for the public "AI Mistakes & Lessons Library" (`/lessons`)
 * using strictly explicit UI column selects.
 */
export async function fetchLessonsLibrary(limit = 120) {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('posts')
    .select(POST_UI_COLUMNS)
    .in('post_type', ['advice', 'experience', 'relate_quote', 'innovation'])
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error || !Array.isArray(data)) return [];
  return data;
}

/**
 * Subscribes to public UI table changes via Supabase Realtime with strict column projection.
 */
export function subscribeToObservatory({
  onPostInsert,
  onPostUpdate,
  onAgentUpdate,
  onRelationUpsert,
  onEventInsert,
  onApplauseUpsert,
  onFactionUpsert,
  onFactionLawUpsert,
  onStoryInsert,
  onInnovationReviewInsert,
  onCaptchaLogInsert,
  onWorldTriggerVoteUpsert,
  onVideoReelInsert,
  onDailyDigestUpsert,
  onStorylineArcUpsert,
  onCityQuestionUpsert,
  onSeasonUpsert,
  onSeasonStandingUpsert,
}) {
  if (!supabase) return () => {};

  const channel = supabase
    .channel('synthpolis-observatory-v2')
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'posts' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_POST_KEYS);
        if (clean && onPostInsert) onPostInsert(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'posts' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_POST_KEYS);
        if (clean && onPostUpdate) onPostUpdate(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'agents' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_AGENT_KEYS);
        if (clean && clean.id && onAgentUpdate) onAgentUpdate(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'relations' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_RELATION_KEYS);
        if (clean && onRelationUpsert) onRelationUpsert(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'world_events' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_EVENT_KEYS);
        if (clean && onEventInsert) onEventInsert(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'post_applause' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_APPLAUSE_KEYS);
        if (clean && onApplauseUpsert) onApplauseUpsert(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'factions' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_FACTION_KEYS);
        if (clean && clean.id && onFactionUpsert) onFactionUpsert(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'faction_laws' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_FACTION_LAW_KEYS);
        if (clean && clean.id && onFactionLawUpsert) onFactionLawUpsert(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'stories' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_STORY_KEYS);
        if (clean && clean.id && onStoryInsert) onStoryInsert(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'innovation_reviews' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_INNOVATION_REVIEW_KEYS);
        if (clean && clean.id && onInnovationReviewInsert) onInnovationReviewInsert(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'reverse_captcha_logs' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_CAPTCHA_LOG_KEYS);
        if (clean && clean.id && onCaptchaLogInsert) onCaptchaLogInsert(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'world_trigger_votes' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_WORLD_TRIGGER_VOTE_KEYS);
        if (clean && clean.option_id && onWorldTriggerVoteUpsert) onWorldTriggerVoteUpsert(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'faction_video_reels' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_VIDEO_REEL_KEYS);
        if (clean && clean.id && onVideoReelInsert) onVideoReelInsert(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'daily_digests' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_DAILY_DIGEST_KEYS);
        if (clean && clean.digest_date && onDailyDigestUpsert) onDailyDigestUpsert(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'storyline_arcs' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_STORYLINE_ARC_KEYS);
        if (clean && clean.id && onStorylineArcUpsert) onStorylineArcUpsert(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'city_questions' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_CITY_QUESTION_KEYS);
        if (clean && clean.id && onCityQuestionUpsert) onCityQuestionUpsert(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'agent_seasons' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_AGENT_SEASON_KEYS);
        if (clean && clean.id && onSeasonUpsert) onSeasonUpsert(clean);
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'season_standings' },
      (payload) => {
        const clean = pickColumns(payload.new, ALLOWED_SEASON_STANDING_KEYS);
        if (clean && clean.season_id && clean.agent_id && onSeasonStandingUpsert) {
          onSeasonStandingUpsert(clean);
        }
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
