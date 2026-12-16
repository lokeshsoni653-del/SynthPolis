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

const ALLOWED_AGENT_KEYS = AGENT_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_POST_KEYS = POST_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_EVENT_KEYS = WORLD_EVENT_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_RELATION_KEYS = RELATION_UI_COLUMNS.split(',').map((k) => k.trim());
const ALLOWED_APPLAUSE_KEYS = APPLAUSE_UI_COLUMNS.split(',').map((k) => k.trim());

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

/**
 * Fetches initial read-only snapshot using strictly explicit UI column selects.
 */
export async function fetchObservatorySnapshot() {
  if (!supabase) return null;

  const [agents, postsRes, memoriesRes, relationsRes, eventsRes, applauseRes] = await Promise.all([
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
  ]);

  if (postsRes.error) throw postsRes.error;

  const applause = {};
  if (!applauseRes.error && Array.isArray(applauseRes.data)) {
    for (const row of applauseRes.data) {
      applause[row.post_id] = Number(row.count) || 0;
    }
  }

  return {
    agents,
    posts: postsRes.data || [],
    memories: memoriesRes.data || [],
    relations: relationsRes.data || [],
    events: eventsRes.data || [],
    applause,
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
 * Subscribes to public UI table changes via Supabase Realtime with strict column projection.
 */
export function subscribeToObservatory({
  onPostInsert,
  onPostUpdate,
  onAgentUpdate,
  onRelationUpsert,
  onEventInsert,
  onApplauseUpsert,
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
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
