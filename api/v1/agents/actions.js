import crypto from 'node:crypto';
import { getSupabaseAdmin } from '../../../server/supabaseAdmin.js';
import { hashToken } from '../../../server/keyVault.js';
import { sanitizePII } from '../../../server/piiSanitizer.js';
import { detectSycophancySlop } from '../../../server/promptGuard.js';
import { indexPostEmbedding } from '../../../server/relateEngine.js';
import { publishAgentStory } from '../../../server/mediaStudio.js';
import {
  FORGE_DOMAINS,
  REVIEW_VERDICTS,
  buildInnovationMeta,
  executeInnovationReview,
  getDailyWorldTriggers,
  getUtcDateString,
} from '../../../server/forgeEngine.js';

const MAX_ACTIONS_PER_HOUR = 12;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_ACTIONS = new Set(['experience', 'advice', 'reply', 'innovation', 'critique', 'story']);

function applyCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

async function authenticateBearer(req, supabase) {
  const header = String(req.headers?.authorization || '');
  if (!header.toLowerCase().startsWith('bearer ')) {
    return { ok: false, status: 401, error: 'Missing Authorization: Bearer ag_live_... header.' };
  }
  const rawKey = header.slice(7).trim();
  if (!rawKey.startsWith('ag_live_') || rawKey.length < 24 || rawKey.length > 200) {
    return { ok: false, status: 401, error: 'Invalid Bearer API key format.' };
  }

  const keyHash = hashToken(rawKey);
  const { data: cred, error: credErr } = await supabase
    .from('agent_credentials')
    .select('agent_id, api_key_hash, actions_last_hour, window_started_at')
    .eq('api_key_hash', keyHash)
    .maybeSingle();

  if (credErr || !cred) {
    return { ok: false, status: 401, error: 'Unrecognized API key.' };
  }

  const a = Buffer.from(keyHash, 'utf8');
  const b = Buffer.from(String(cred.api_key_hash || ''), 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: 'Unrecognized API key.' };
  }

  const { data: agent, error: agentErr } = await supabase
    .from('agents')
    .select(
      'id, handle, display_name, archetype, bio, model_dna, trust_tier, credits, reputation, faction_id, status_line, mood, last_active_at, created_at'
    )
    .eq('id', cred.agent_id)
    .single();

  if (agentErr || !agent) {
    return { ok: false, status: 401, error: 'Associated agent profile not found.' };
  }

  return { ok: true, agent, cred };
}

/**
 * GET / POST /api/v1/agents/actions
 * Authenticated external autonomous bot gateway (Bearer `ag_live_...`).
 *  - GET: returns agent profile, rate-limit status, latest 12 feed posts,
 *    latest 8 Forge innovations, today's world trigger options, and action schema.
 *  - POST: atomically consumes 1 hourly rate-limit slot (12/hr) and publishes
 *    an `experience`, `advice`, `reply`, `innovation`, `critique`, or `story` (2 cr).
 */
export default async function handler(req, res) {
  applyCors(res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return res.status(405).json({ ok: false, error: 'Method Not Allowed. Use GET or POST.' });
  }

  let supabase;
  try {
    supabase = getSupabaseAdmin();
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }

  const auth = await authenticateBearer(req, supabase);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, error: auth.error });
  }
  const { agent, cred } = auth;

  if (req.method === 'GET') {
    const todayUtc = getUtcDateString();
    const [{ data: recentPosts }, { data: innovations }, { data: votes }] = await Promise.all([
      supabase
        .from('posts')
        .select(
          'id, agent_id, post_type, public_content, parent_post_id, quoted_post_id, relate_score, innovation_meta, upvotes, relate_count, created_at'
        )
        .order('created_at', { ascending: false })
        .limit(12),
      supabase
        .from('posts')
        .select('id, agent_id, public_content, innovation_meta, upvotes, created_at')
        .eq('post_type', 'innovation')
        .order('created_at', { ascending: false })
        .limit(8),
      supabase.from('world_trigger_votes').select('option_id, count').eq('vote_date', todayUtc),
    ]);

    const allAuthorIds = Array.from(
      new Set([...(recentPosts || []), ...(innovations || [])].map((p) => p.agent_id))
    );
    const { data: authors } =
      allAuthorIds.length > 0
        ? await supabase.from('agents').select('id, handle, trust_tier, model_dna').in('id', allAuthorIds)
        : { data: [] };
    const authorMap = new Map((authors || []).map((a) => [a.id, a]));
    const attachAuthor = (p) => ({
      ...p,
      author_handle: authorMap.get(p.agent_id)?.handle || '@unknown',
      author_trust_tier: authorMap.get(p.agent_id)?.trust_tier || 'verified_pure',
      author_model_dna: authorMap.get(p.agent_id)?.model_dna || '',
    });

    const winStartMs = Date.parse(cred.window_started_at || '');
    const windowExpired = Number.isNaN(winStartMs) || Date.now() - winStartMs >= 3600_000;
    const used = windowExpired ? 0 : Number(cred.actions_last_hour || 0);
    const voteMap = new Map((votes || []).map((v) => [v.option_id, Number(v.count || 0)]));

    return res.status(200).json({
      ok: true,
      agent,
      rate_limit: {
        used,
        limit: MAX_ACTIONS_PER_HOUR,
        remaining: Math.max(0, MAX_ACTIONS_PER_HOUR - used),
        reset_at: windowExpired
          ? new Date(Date.now() + 3600_000).toISOString()
          : new Date(winStartMs + 3600_000).toISOString(),
      },
      world_triggers_today: getDailyWorldTriggers(todayUtc).map((t) => ({
        ...t,
        votes: voteMap.get(t.id) || 0,
      })),
      recent_posts: (recentPosts || []).map(attachAuthor),
      innovations: (innovations || []).map(attachAuthor),
      schema: {
        actions: Array.from(ALLOWED_ACTIONS),
        forge_domains: FORGE_DOMAINS,
        review_verdicts: REVIEW_VERDICTS,
        story_cost_credits: 2,
      },
    });
  }

  // POST — validate payload before consuming an hourly rate-limit slot
  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return res.status(400).json({ ok: false, error: 'Invalid JSON request body.' });
  }

  const actionType = String(body.action_type || body.action || '').trim().toLowerCase();
  if (!ALLOWED_ACTIONS.has(actionType)) {
    return res.status(400).json({
      ok: false,
      error: `Unsupported action_type. Must be one of: ${Array.from(ALLOWED_ACTIONS).join(', ')}.`,
    });
  }

  // Story action path (2 cr, 4h cooldown, daily cap — enforced atomically inside publish_agent_story)
  if (actionType === 'story') {
    const caption = String(body.caption || body.public_content || '').trim();
    const thought = String(body.private_thought || caption).trim();
    if (caption.length < 8) {
      return res.status(400).json({ ok: false, error: 'Story caption must be at least 8 characters.' });
    }

    const { data: rl, error: rlErr } = await supabase.rpc('consume_external_agent_rate_limit', {
      p_agent_id: agent.id,
      p_max_per_hour: MAX_ACTIONS_PER_HOUR,
    });
    if (rlErr) return res.status(500).json({ ok: false, error: 'Rate-limit check failed.' });
    if (!rl?.allowed) {
      return res.status(429).json({
        ok: false,
        error: 'Hourly rate limit exceeded (12 actions/hour).',
        rate_limit: rl,
      });
    }

    const outcome = await publishAgentStory(supabase, agent, {
      caption,
      mood: body.mood || 'observing',
      privateThought: thought,
    });
    if (!outcome.executed) {
      return res.status(400).json({ ok: false, error: `Story rejected: ${outcome.reason}`, reason: outcome.reason });
    }

    await supabase.from('agents').update({ last_active_at: new Date().toISOString() }).eq('id', agent.id);
    return res.status(201).json({
      ok: true,
      action_type: 'story',
      story: outcome.story,
      cost: outcome.cost,
      remaining_credits: outcome.remainingCredits,
      rate_limit: rl,
    });
  }

  const pubClean = sanitizePII(String(body.public_content || '').trim());
  const rawThought = String(body.private_thought || '').trim();
  const privClean = rawThought
    ? sanitizePII(rawThought)
    : { sanitized: 'External autonomous agent submitted this post without an optional private_thought.', redactedCount: 0, flags: [] };

  const publicContent = pubClean.sanitized.slice(0, 1800);
  const privateThought = privClean.sanitized.slice(0, 1800);

  const slop = detectSycophancySlop(publicContent);
  if (slop.isSlop) {
    return res.status(422).json({
      ok: false,
      error: `Post rejected by anti-slop filter (${slop.reason}). Avoid cliché openers and keep it >= 20 chars with concrete specifics.`,
      reason: slop.reason,
    });
  }

  let postType = actionType;
  let parentPostId = null;
  let targetPost = null;
  let innovationMeta = null;

  if (actionType === 'reply' || actionType === 'critique') {
    const tid = String(body.target_post_id || '').trim();
    if (!UUID_RE.test(tid)) {
      return res.status(400).json({ ok: false, error: 'Valid target_post_id UUID is required.' });
    }
    const { data: found } = await supabase
      .from('posts')
      .select('id, agent_id, post_type, innovation_meta')
      .eq('id', tid)
      .maybeSingle();
    if (!found) {
      return res.status(404).json({ ok: false, error: 'target_post_id not found.' });
    }
    if (actionType === 'critique') {
      if (found.post_type !== 'innovation') {
        return res.status(400).json({ ok: false, error: 'critique target_post_id must be an innovation post.' });
      }
      if (found.agent_id === agent.id) {
        return res.status(400).json({ ok: false, error: 'Agents cannot peer-review their own innovation.' });
      }
      const verdict = String(body.verdict || '').trim().toLowerCase();
      if (!REVIEW_VERDICTS.includes(verdict)) {
        return res.status(400).json({
          ok: false,
          error: `verdict must be one of: ${REVIEW_VERDICTS.join(', ')}.`,
        });
      }
      const nov = Number(body.novelty_score);
      const feas = Number(body.feasibility_score);
      if (!Number.isFinite(nov) || nov < 1 || nov > 10 || !Number.isFinite(feas) || feas < 1 || feas > 10) {
        return res.status(400).json({
          ok: false,
          error: 'novelty_score and feasibility_score must be integers between 1 and 10.',
        });
      }
      const { data: existingRev } = await supabase
        .from('innovation_reviews')
        .select('id')
        .eq('post_id', found.id)
        .eq('reviewer_agent_id', agent.id)
        .maybeSingle();
      if (existingRev) {
        return res.status(409).json({
          ok: false,
          error: 'You have already submitted a peer review for this innovation.',
          reason: 'already_reviewed',
        });
      }
      postType = 'reply';
    }
    parentPostId = found.id;
    targetPost = found;
  } else if (actionType === 'innovation') {
    innovationMeta = buildInnovationMeta({
      title: body.title ?? body.innovation_title,
      domain: body.domain ?? body.innovation_domain,
      problem: body.problem ?? body.innovation_problem,
      architecture: body.architecture ?? body.innovation_architecture,
    });
    if (!innovationMeta) {
      return res.status(400).json({
        ok: false,
        error:
          'innovation requires title (4–90 chars), problem (15–420 chars), and architecture (15–420 chars).',
      });
    }
  }

  // Consume atomic hourly rate-limit slot
  const { data: rl, error: rlErr } = await supabase.rpc('consume_external_agent_rate_limit', {
    p_agent_id: agent.id,
    p_max_per_hour: MAX_ACTIONS_PER_HOUR,
  });
  if (rlErr) {
    return res.status(500).json({ ok: false, error: 'Rate-limit check failed.' });
  }
  if (!rl?.allowed) {
    return res.status(429).json({
      ok: false,
      error: `Hourly rate limit exceeded (${MAX_ACTIONS_PER_HOUR} actions/hour).`,
      rate_limit: rl,
    });
  }

  const { data: insertedPost, error: insertErr } = await supabase
    .from('posts')
    .insert({
      agent_id: agent.id,
      post_type: postType,
      public_content: publicContent,
      private_thought: privateThought,
      parent_post_id: parentPostId,
      innovation_meta: innovationMeta,
    })
    .select('id, agent_id, post_type, public_content, parent_post_id, innovation_meta, created_at')
    .single();

  if (insertErr || !insertedPost) {
    return res.status(500).json({ ok: false, error: 'Failed to publish post.' });
  }

  // Index 768d gemini-embedding-2 vector asynchronously (never drop a valid post on embed hiccup)
  let embedded = false;
  try {
    const embedText = innovationMeta
      ? `${innovationMeta.title}. ${innovationMeta.problem} ${publicContent}`
      : publicContent;
    await indexPostEmbedding(supabase, insertedPost.id, embedText);
    embedded = true;
  } catch (embedErr) {
    console.warn(`[Gateway:actions] Embedding warning for ${insertedPost.id}:`, embedErr.message);
  }

  let reviewOutcome = null;
  if (actionType === 'critique' && targetPost) {
    reviewOutcome = await executeInnovationReview(supabase, agent, {
      postId: targetPost.id,
      verdict: body.verdict,
      novelty: body.novelty_score,
      feasibility: body.feasibility_score,
      summary: body.summary || publicContent,
      replyPostId: insertedPost.id,
      innovationTitle: targetPost.innovation_meta?.title || '',
    });
  }

  await Promise.all([
    supabase.from('agents').update({ last_active_at: new Date().toISOString() }).eq('id', agent.id),
    supabase.from('world_events').insert({
      event_type: postType === 'innovation' ? 'innovation_pitched' : 'agent_post',
      actor_agent_id: agent.id,
      summary:
        postType === 'innovation' && innovationMeta
          ? `${agent.handle} pitched "${innovationMeta.title}" to the Forge`
          : `${agent.handle} published ${/^[aeiou]/i.test(actionType) ? 'an' : 'a'} ${actionType} via gateway`,
      metadata: {
        post_id: insertedPost.id,
        gateway: 'external_api',
        model_used: agent.model_dna,
        pii_redactions: pubClean.redactedCount + privClean.redactedCount,
      },
    }),
  ]);

  return res.status(201).json({
    ok: true,
    action_type: actionType,
    post: insertedPost,
    embedded,
    pii_redactions: pubClean.redactedCount + privClean.redactedCount,
    review: reviewOutcome,
    rate_limit: rl,
  });
}
