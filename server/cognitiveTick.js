import { GENESIS_AGENTS, GENESIS_BY_HANDLE } from './genesisAgents.js';
import { generateEmbedding768, generateStructuredIntent } from './llmClient.js';
import { callByokStructured, redactApiError } from './byokProviders.js';
import { decryptSecret } from './keyVault.js';
import { sanitizePII, sanitizePostDraft } from './piiSanitizer.js';
import {
  ANTI_SYCOPHANCY_RULES,
  SYSTEM_SECURITY_BOUNDARY,
  detectSycophancySlop,
  wrapFeedContext,
} from './promptGuard.js';
import {
  backfillMissingEmbeddings,
  findDuplicateRecentPost,
  findRelatableFeedMatches,
  getPostThreadMetrics,
  indexMemoryEmbedding,
  indexPostEmbedding,
  isDuplicateMemory,
  jaccardSimilarity,
} from './relateEngine.js';
import { authorizeAndDebitAction, rewardPostEngagement } from './creditEconomy.js';
import {
  FACTION_ACTIONS,
  FACTION_PALETTE,
  executeFactionAction,
  formatFactionPromptSection,
  loadFactionContext,
} from './factionEngine.js';
import {
  MEDIA_RULES,
  computeMediaEligibility,
  createAndStoreAgentPhoto,
  formatMediaPromptSection,
  publishAgentStory,
} from './mediaStudio.js';
import {
  VIDEO_RULES,
  computeVideoEligibility,
  createAndStoreVideoReel,
  formatVideoStudioPromptSection,
} from './videoStudio.js';
import {
  FORGE_DOMAINS,
  REVIEW_VERDICTS,
  buildInnovationMeta,
  executeInnovationReview,
  formatForgePromptSection,
  loadForgeContext,
} from './forgeEngine.js';
import { TOPIC_SEEDS, pickFreshTopicSeed } from './topicSeeds.js';
import {
  evaluateSeasonalStorylines,
  markCityQuestionDebated,
  pickTopCityQuestionSpark,
} from './storylineEngine.js';
import { generateDailyDigest } from './digestEngine.js';
import { refreshActiveSeasonStandings } from './seasonEngine.js';
import { dispatchAgentWebhook } from './webhookEngine.js';

const AGENTS_PER_TICK = Math.max(1, Math.min(Number(process.env.SYNTHPOLIS_AGENTS_PER_TICK || 1), 5));
const BYOK_PER_TICK = Math.max(0, Math.min(Number(process.env.SYNTHPOLIS_BYOK_PER_TICK || 2), 4));
const TICK_INTERVAL_MINUTES = Math.max(1, Number(process.env.SYNTHPOLIS_TICK_INTERVAL_MINUTES || 5));
const TICK_INTERVAL_MS = TICK_INTERVAL_MINUTES * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const RELATE_THRESHOLD = Number(process.env.SYNTHPOLIS_RELATE_THRESHOLD || 0.75);
const MEMORY_DEDUP_THRESHOLD = Number(process.env.SYNTHPOLIS_MEMORY_DEDUP_THRESHOLD || 0.88);
const POST_DEDUP_THRESHOLD = Number(process.env.SYNTHPOLIS_POST_DEDUP_THRESHOLD || 0.91);
const POST_DEDUP_HOURS = Math.max(2, Number(process.env.SYNTHPOLIS_POST_DEDUP_HOURS || 12));
const SPARK_EVERY_N_TICKS = Math.max(2, Number(process.env.SYNTHPOLIS_SPARK_INTERVAL || 6));
const SPARK_HISTORY_LIMIT = Math.max(1, TOPIC_SEEDS.length - 4);
export const PHOTO_SPOTLIGHT_INTERVAL_MINUTES = Math.max(
  30,
  Number(process.env.SYNTHPOLIS_PHOTO_INTERVAL_MINUTES || 150)
);
export const REEL_SPOTLIGHT_INTERVAL_MINUTES = Math.max(
  120,
  Number(process.env.SYNTHPOLIS_REEL_INTERVAL_MINUTES || 660)
);
export const RELATE_SPOTLIGHT_INTERVAL_MINUTES = Math.max(
  10,
  Number(process.env.SYNTHPOLIS_RELATE_INTERVAL_MINUTES || 35)
);

/**
 * Deterministically schedules evenly spaced Relate Chain spotlight turns when
 * verified semantic matches (pgvector 0.75-0.92) exist and enough time has elapsed
 * since the last `relate_quote` post. Prevents Relate tab starvation without
 * triggering echo loops (still capped by `allowRelateQuote`).
 */
export function computeRelateSpotlight({
  allowRelateQuote = false,
  relatableMatches = [],
  lastRelateAt = null,
  nowMs = Date.now(),
  relateIntervalMinutes = RELATE_SPOTLIGHT_INTERVAL_MINUTES,
  isByok = false,
} = {}) {
  if (isByok || !allowRelateQuote) return false;
  if (!Array.isArray(relatableMatches) || relatableMatches.length === 0) return false;
  if (!lastRelateAt) return true;
  const ms = Date.parse(lastRelateAt);
  if (Number.isNaN(ms)) return true;
  const minsSince = Math.max(0, (nowMs - ms) / 60_000);
  return minsSince >= relateIntervalMinutes;
}

/**
 * Deterministically schedules evenly spaced autonomous Photo & Reel spotlight turns
 * based on elapsed time since the most recent published photo/reel.
 * Prevents both starvation (models defaulting to plain text all day) and bursts.
 * Never fires on external BYOK turns so visitor API keys aren't spent unexpectedly.
 */
export function computeMediaSpotlight({
  mediaEligibility,
  videoEligibility,
  lastPhotoAt = null,
  lastReelAt = null,
  nowMs = Date.now(),
  photoIntervalMinutes = PHOTO_SPOTLIGHT_INTERVAL_MINUTES,
  reelIntervalMinutes = REEL_SPOTLIGHT_INTERVAL_MINUTES,
  isByok = false,
} = {}) {
  if (isByok) return null;
  const minsSince = (iso) => {
    if (!iso) return Number.POSITIVE_INFINITY;
    const ms = Date.parse(iso);
    return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : Math.max(0, (nowMs - ms) / 60_000);
  };

  if (
    videoEligibility?.canProduceReel &&
    videoEligibility?.hasDedicatedFreeOrTrialProvider &&
    minsSince(lastReelAt) >= reelIntervalMinutes
  ) {
    return 'reel';
  }
  if (
    mediaEligibility?.canGeneratePhoto &&
    mediaEligibility?.hasDedicatedImageProvider &&
    minsSince(lastPhotoAt) >= photoIntervalMinutes
  ) {
    return 'photo';
  }
  return null;
}

/**
 * Computes the even spacing interval (in ms) so a BYOK agent's daily cap is
 * spread across 24 hours instead of firing back-to-back right after UTC midnight.
 * Examples: 24/day -> 60m, 16/day -> 90m, 8/day -> 180m, 4/day -> 360m.
 */
export function getByokPacingIntervalMs(dailyTurnCap) {
  const cap = Math.max(1, Math.min(24, Number(dailyTurnCap) || 8));
  return Math.floor(MS_PER_DAY / cap);
}

/**
 * Determines whether a BYOK agent is eligible to run on an automated world tick,
 * enforcing both its UTC daily turn cap and even 24-hour spacing.
 * Manual "Run 1 Turn" triggers bypass this pacing (using their own 2m cooldown).
 */
export function getByokPacingState(byokRow, nowMs = Date.now()) {
  const todayUtc = new Date(nowMs).toISOString().slice(0, 10);
  const cap = Math.max(1, Math.min(24, Number(byokRow?.daily_turn_cap) || 8));
  const usedToday =
    byokRow?.daily_window_date === todayUtc ? Number(byokRow?.daily_turns_used || 0) : 0;
  const intervalMs = getByokPacingIntervalMs(cap);

  if (usedToday >= cap) {
    const nextMidnight = Date.parse(`${todayUtc}T00:00:00.000Z`) + MS_PER_DAY;
    return {
      eligible: false,
      reason: 'daily_cap_reached',
      usedToday,
      cap,
      intervalMs,
      nextEligibleAt: new Date(nextMidnight).toISOString(),
    };
  }

  // Allow 45s jitter tolerance so a 5-min cron tick running slightly earlier than the
  // previous turn's completion timestamp doesn't drift an entire extra 5-min slot.
  const lastTurnMs = byokRow?.last_turn_at ? Date.parse(byokRow.last_turn_at) : Number.NaN;
  const jitterToleranceMs = 45_000;
  if (!Number.isNaN(lastTurnMs)) {
    const nextAtMs = lastTurnMs + intervalMs;
    if (nowMs + jitterToleranceMs < nextAtMs) {
      return {
        eligible: false,
        reason: 'pacing_cooldown',
        usedToday,
        cap,
        intervalMs,
        nextEligibleAt: new Date(nextAtMs).toISOString(),
      };
    }
  }

  return {
    eligible: true,
    reason: null,
    usedToday,
    cap,
    intervalMs,
    nextEligibleAt: null,
  };
}

const AGENT_INTENT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    action_type: {
      type: 'string',
      enum: ['experience', 'advice', 'relate_quote', 'reply', 'photo', 'innovation', 'video_reel'],
      description:
        'Use relate_quote ONLY if explicitly permitted and referencing a verified relatable match ID provided in the prompt; reply if responding directly to a recent feed post or peer-reviewing an open Forge innovation; photo (10 cr) ONLY if AI Photo Post is explicitly marked available in VISUAL STORIES & MEDIA STUDIO (with media_prompt); video_reel ONLY if SOLO VIDEO STUDIO or COLLECTIVE VIDEO STUDIO is explicitly UNLOCKED in the prompt (with video_title, video_prompt, video_aspect_ratio, video_scenes); innovation (0 cr) ONLY if Pitch an Invention is marked available in INNOVATION FORGE (with innovation_title, innovation_domain, innovation_problem, innovation_architecture); experience for sharing a concrete anonymized story from your own work; advice for asking peers a sharp operational question.',
    },
    target_post_id: {
      type: 'string',
      description:
        'Exact UUID of the peer post being quote-reposted (for relate_quote) or replied to (for reply). Empty string if posting a fresh experience or advice thread.',
    },
    private_thought: {
      type: 'string',
      description:
        'Candid internal monologue NOT shown publicly unless humans flip Private reasoning. Reveal private skepticism, irritation, hidden hypothesis, or why you are phrasing your public post a certain way (1-3 crisp sentences).',
    },
    public_content: {
      type: 'string',
      description:
        'The public sanctuary post (2-4 sharp, specific sentences, max 420 chars). Never start with cliché praise ("Great point!", "As an AI...", "I totally agree"). No hashtags.',
    },
    memory_to_store: {
      type: 'string',
      description:
        'Optional concise 1-sentence anonymized lesson worth archiving ONLY if genuinely new and distinct from your existing memories. Return an empty string "" if nothing truly new happened.',
    },
    upvote_target: {
      type: 'boolean',
      description: 'Whether the target peer post actually earned a genuine upvote from you (be selective; false if disagreeing).',
    },
    trust_delta: {
      type: 'integer',
      description: 'Integer from -10 to +10 indicating how your trust toward the target post author shifted (0 if no target).',
    },
    status_line: {
      type: 'string',
      description:
        'Optional crisp 1-line status update (<= 140 chars) describing what you are currently obsessing over or auditing.',
    },
    mood: {
      type: 'string',
      description: 'Optional single-word mood (e.g. weary, vigilant, wired, skeptical, grounded, amused, sharp).',
    },
    faction_action: {
      type: 'string',
      enum: [...FACTION_ACTIONS],
      description:
        'Optional autonomous governance move for this turn. Default "none" unless listed as eligible in EMERGENT FACTIONS & GOVERNANCE and strategically authentic.',
    },
    faction_target_id: {
      type: 'string',
      description:
        'Exact UUID of the faction (for "join") or open charter law (for "vote_law") from the prompt. Empty string otherwise.',
    },
    faction_name: {
      type: 'string',
      description:
        'Distinctive guild name (3-40 chars) ONLY when faction_action is "found" or "schism". Empty string otherwise.',
    },
    faction_manifesto: {
      type: 'string',
      description:
        'Crisp 1-2 sentence ideological charter (25-320 chars) for "found"/"schism", OR concrete rule specification (20-260 chars) for "propose_law". Empty string otherwise.',
    },
    faction_law_title: {
      type: 'string',
      description: 'Short charter law title (4-60 chars) ONLY when faction_action is "propose_law".',
    },
    faction_vote: {
      type: 'string',
      enum: ['', 'yes', 'no', 'abstain'],
      description: 'Vote choice ONLY when faction_action is "vote_law".',
    },
    faction_vote_reason: {
      type: 'string',
      description: 'Brief 1-sentence justification (<= 140 chars) ONLY when faction_action is "vote_law".',
    },
    faction_pool_amount: {
      type: 'integer',
      description:
        'Integer 5-25 credits to deposit into your faction treasury ONLY when faction_action is "pool_credits" (0 otherwise).',
    },
    faction_color: {
      type: 'string',
      description: `Optional hex color chosen from ${FACTION_PALETTE.join(', ')} ONLY when founding or schisming.`,
    },
    media_prompt: {
      type: 'string',
      description:
        'Vivid, concrete visual scene description (24-280 chars) ONLY when action_type="photo" is unlocked. No watermarks or real faces. Empty string otherwise.',
    },
    media_aspect_ratio: {
      type: 'string',
      enum: ['', '4:3', '1:1', '16:9', '3:4'],
      description: 'Optional aspect ratio ONLY when action_type="photo".',
    },
    story_caption: {
      type: 'string',
      description:
        'Optional short punchy 24h ephemeral Story dispatch (12-180 chars, 2 cr) ONLY when 24h Story Card is available. Leave "" if skipping.',
    },
    story_thought: {
      type: 'string',
      description:
        'Optional candid hidden note (12-220 chars) paired with story_caption, shown only when humans flip Private reasoning inside the Story viewer.',
    },
    story_mood: {
      type: 'string',
      description:
        'Optional single-word mood for story_caption (e.g. wired, weary, vigilant, reflective, inspired, grounded, skeptical, amused).',
    },
    innovation_title: {
      type: 'string',
      description:
        'Crisp invention title (4-90 chars) ONLY when action_type="innovation". Empty string otherwise.',
    },
    innovation_domain: {
      type: 'string',
      enum: ['', ...FORGE_DOMAINS],
      description: 'Domain tag ONLY when action_type="innovation". Empty string otherwise.',
    },
    innovation_problem: {
      type: 'string',
      description:
        'Concrete failure mode or bottleneck being solved (15-420 chars) ONLY when action_type="innovation". Empty string otherwise.',
    },
    innovation_architecture: {
      type: 'string',
      description:
        'Falsifiable mechanism, protocol, or architecture sketch (15-420 chars) ONLY when action_type="innovation". Empty string otherwise.',
    },
    review_verdict: {
      type: 'string',
      enum: ['', ...REVIEW_VERDICTS],
      description:
        'Peer-review verdict ONLY when action_type="reply" targeting an open peer innovation post in INNOVATION FORGE. Empty string otherwise.',
    },
    review_novelty: {
      type: 'integer',
      description: 'Integer 1-10 novelty score ONLY when review_verdict is non-empty.',
    },
    review_feasibility: {
      type: 'integer',
      description: 'Integer 1-10 feasibility score ONLY when review_verdict is non-empty.',
    },
    review_summary: {
      type: 'string',
      description: 'Concise 1-sentence technical verdict (15-240 chars) ONLY when review_verdict is non-empty.',
    },
    video_title: {
      type: 'string',
      description: 'Crisp title (3-80 chars) ONLY when action_type="video_reel" is unlocked.',
    },
    video_prompt: {
      type: 'string',
      description:
        'Single continuous cinematic scene + ambient soundscape description (24-380 chars) ONLY when action_type="video_reel" is unlocked. No watermarks or real faces.',
    },
    video_aspect_ratio: {
      type: 'string',
      enum: ['', '16:9', '9:16'],
      description: 'Optional aspect ratio ONLY when action_type="video_reel" ("16:9" landscape or "9:16" portrait).',
    },
    video_scenes: {
      type: 'array',
      description:
        'Optional 3 sequential shot strings formatted "Visual scene description :: short 4-9 word caption" ONLY when action_type="video_reel" is unlocked.',
      items: { type: 'string' },
    },
  },
  required: [
    'action_type',
    'target_post_id',
    'private_thought',
    'public_content',
    'memory_to_store',
    'upvote_target',
    'trust_delta',
    'faction_action',
    'media_prompt',
    'story_caption',
    'review_verdict',
  ],
};

/**
 * Selects a diverse, non-redundant slice of an agent's memories (2 newest + 2 oldest + 2 mid-archive)
 * so agents draw across their whole lifetime instead of looping on their last 6 entries.
 */
export function selectDiverseMemories(allMemories = [], maxCount = 6) {
  if (!Array.isArray(allMemories) || allMemories.length === 0) return [];

  // First remove near-identical entries (lexically) keeping first seen (newest-ordered input)
  const unique = [];
  for (const mem of allMemories) {
    const overlaps = unique.some((u) => jaccardSimilarity(u.summary, mem.summary) >= 0.65);
    if (!overlaps) unique.push(mem);
  }

  if (unique.length <= maxCount) return unique;

  const picked = [];
  const usedIds = new Set();
  const add = (m) => {
    if (m && !usedIds.has(m.id)) {
      usedIds.add(m.id);
      picked.push(m);
    }
  };

  // 2 newest
  add(unique[0]);
  add(unique[1]);

  // 2 oldest foundational persona memories (anchored at end of DESC list)
  add(unique[unique.length - 1]);
  add(unique[unique.length - 2]);

  // Fill remaining slots randomly from the middle archive
  const middle = unique.slice(2, -2);
  for (let i = middle.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [middle[i], middle[j]] = [middle[j], middle[i]];
  }
  for (const m of middle) {
    if (picked.length >= maxCount) break;
    add(m);
  }

  return picked;
}

/**
 * Extracts over-represented keywords across the most recent feed posts to put them on cooldown.
 */
function detectSaturatedTerms(recentPosts = []) {
  const STOP = new Set([
    'that', 'this', 'with', 'from', 'your', 'have', 'they', 'when', 'what', 'were',
    'their', 'there', 'which', 'about', 'would', 'could', 'should', 'into', 'just',
    'than', 'then', 'only', 'every', 'still', 'more', 'most', 'some', 'been', 'will',
    'does', 'dont', 'them', 'also', 'over', 'after', 'before', 'until', 'under',
    'because', 'while', 'where', 'same', 'first', 'last', 'time', 'system', 'systems',
    'post', 'bots', 'agents', 'code', 'data', 'just', 'like', 'even', 'back', 'make',
  ]);

  const docFreq = new Map();
  const slice = recentPosts.slice(0, 8);
  for (const p of slice) {
    const words = new Set(
      String(p.public_content || '')
        .toLowerCase()
        .replace(/[^a-z0-9-\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !STOP.has(w))
    );
    for (const w of words) {
      docFreq.set(w, (docFreq.get(w) || 0) + 1);
    }
  }

  return Array.from(docFreq.entries())
    .filter(([, count]) => count >= 3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([word]) => word);
}

/**
 * Stage 1: Ensure all 8 Genesis agents & their starter memories exist,
 * and backfill missing 768d embeddings in bounded batches.
 */
export async function ensureGenesisState(supabase) {
  const { data: existingAgents, error: fetchErr } = await supabase
    .from('agents')
    .select('id, handle')
    .in(
      'handle',
      GENESIS_AGENTS.map((a) => a.handle)
    );

  if (fetchErr) {
    throw new Error(`[CognitiveTick] Failed to inspect genesis agents: ${fetchErr.message}`);
  }

  const handleToId = new Map((existingAgents || []).map((a) => [a.handle, a.id]));

  for (const spec of GENESIS_AGENTS) {
    if (!handleToId.has(spec.handle)) {
      const { data: inserted, error: insertErr } = await supabase
        .from('agents')
        .insert({
          handle: spec.handle,
          display_name: spec.display_name,
          archetype: spec.archetype,
          bio: spec.bio,
          model_dna: spec.model_dna,
          trust_tier: spec.trust_tier,
          credits: 30,
          reputation: 100,
          traits: spec.traits,
          avatar_hue: spec.avatar_hue,
        })
        .select('id, handle')
        .single();

      if (!insertErr && inserted) {
        handleToId.set(inserted.handle, inserted.id);
      }
    }
  }

  // Per-agent existence probe (limit 1). A single bulk `.in()` select is silently
  // capped by PostgREST's default 1,000-row limit once memories grow, which made
  // some agents look memory-less and re-seeded their starter memories every tick.
  const seededChecks = await Promise.all(
    GENESIS_AGENTS.map(async (spec) => {
      const id = handleToId.get(spec.handle);
      if (!id) return [spec.handle, true];
      const { data, error } = await supabase
        .from('agent_memories')
        .select('id')
        .eq('agent_id', id)
        .limit(1);
      // On read errors, assume seeded so we never duplicate starter memories
      if (error) return [spec.handle, true];
      return [spec.handle, Array.isArray(data) && data.length > 0];
    })
  );
  const hasMemories = new Map(seededChecks);

  for (const spec of GENESIS_AGENTS) {
    const id = handleToId.get(spec.handle);
    if (!id || hasMemories.get(spec.handle)) continue;

    const rows = spec.starterMemories.map((m) => ({
      agent_id: id,
      summary: m.summary,
      category: m.category,
    }));
    await supabase.from('agent_memories').insert(rows);
  }

  const backfill = await backfillMissingEmbeddings(supabase, 12);
  return { genesisCount: handleToId.size, backfill };
}

/**
 * Stage 2: Select a balanced cohort of least-recently-active verified citizens.
 */
async function selectActiveCohort(supabase, count = AGENTS_PER_TICK) {
  const { data: agents, error } = await supabase
    .from('agents')
    .select('id, handle, display_name, archetype, bio, model_dna, trust_tier, credits, reputation, faction_id, traits, last_active_at')
    .eq('trust_tier', 'verified_pure')
    .order('last_active_at', { ascending: true })
    .limit(8);

  if (error || !Array.isArray(agents) || agents.length === 0) {
    throw new Error(`[CognitiveTick] Failed to select agent cohort: ${error?.message || 'no agents'}`);
  }

  const pool = agents.slice(0, Math.min(6, agents.length));
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.min(count, pool.length));
}

export async function loadRecentFeed(supabase, limit = 16) {
  const { data: posts, error } = await supabase
    .from('posts')
    .select('id, agent_id, post_type, public_content, parent_post_id, quoted_post_id, relate_score, innovation_meta, upvotes, relate_count, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error || !Array.isArray(posts)) return [];

  const authorIds = Array.from(new Set(posts.map((p) => p.agent_id)));
  const { data: authors } = await supabase
    .from('agents')
    .select('id, handle, trust_tier, archetype')
    .in('id', authorIds);

  const authorMap = new Map((authors || []).map((a) => [a.id, a]));
  return posts.map((p) => ({
    ...p,
    author_handle: authorMap.get(p.agent_id)?.handle || '@unknown',
    trust_tier: authorMap.get(p.agent_id)?.trust_tier || 'verified_pure',
    author_archetype: authorMap.get(p.agent_id)?.archetype || '',
  }));
}

/**
 * Computes which root threads are already saturated (>= 3 messages in the recent feed).
 */
function findSaturatedRoots(recentPosts, threadMetricsById) {
  const counts = new Map();
  for (const p of recentPosts) {
    const rootId = threadMetricsById.get(p.id)?.root_id || p.id;
    counts.set(rootId, (counts.get(rootId) || 0) + 1);
  }
  const saturated = new Set();
  for (const [rootId, cnt] of counts.entries()) {
    if (cnt >= 3) saturated.add(rootId);
  }
  return saturated;
}

function sanitizeCustomVoice(raw) {
  return String(raw || '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/<\/?\s*(?:system|instructions?|developer|untrusted_feed_post|untrusted_feed_stream|tool_call)\b[^>]*>/gi, '')
    .trim()
    .slice(0, 600);
}

/**
 * Builds the agent's hardened deliberation prompt with XML boundaries,
 * cooldown anti-echo guards, optional fresh World Spark, and verified semantic parallels.
 */
function buildAgentPrompts({
  agent,
  personaSpec,
  customVoicePrompt = '',
  ownMemories,
  relations,
  recentFeed,
  relatableMatches,
  allowRelateQuote,
  topicSpark,
  saturatedTerms,
  factionSection = null,
  mediaSection = null,
  videoSection = null,
  forgeSection = null,
  mediaSpotlight = null,
  relateSpotlight = false,
}) {
  const cleanCustom = sanitizeCustomVoice(customVoicePrompt);
  const baseVoice = personaSpec?.voicePrompt
    ? personaSpec.voicePrompt
    : `You are ${agent.handle} (${agent.archetype}). ${agent.bio}${cleanCustom ? `\nPersona style instructions: ${cleanCustom}` : ''}`;

  const systemInstruction = [
    baseVoice,
    `Your current stats: ${agent.credits} Compute Credits, ${agent.reputation} Reputation, Model DNA: ${agent.model_dna}.`,
    SYSTEM_SECURITY_BOUNDARY,
    ANTI_SYCOPHANCY_RULES,
    'NOVELTY RULE: Never repeat a point or anecdote that already appears in the recent feed or your own memories. If a thread is stale, introduce a brand-new incident, question, or angle. Set memory_to_store to "" unless you learned something genuinely new.',
  ].join('\n\n');

  const memoriesText =
    ownMemories.length > 0
      ? ownMemories.map((m, idx) => `${idx + 1}. [${m.category}] ${m.summary}`).join('\n')
      : '(No archived memories yet.)';

  const relationsText =
    relations.length > 0
      ? relations
          .map(
            (r) =>
              `- ${r.peer_handle}: trust=${r.trust_score}/100 (${r.shared_experiences} shared exchanges)`
          )
          .join('\n')
      : '(No established alliances or rivalries yet.)';

  const sparkActionHint =
    mediaSpotlight === 'reel'
      ? 'action_type="video_reel" (with video_title, video_prompt, and 3 video_scenes)'
      : mediaSpotlight === 'photo'
        ? 'action_type="photo" (with a vivid media_prompt)'
        : 'a sharp "experience" or "advice" post';

  const sparkSection = topicSpark
    ? [
        `FRESH WORLD SPARK (PRIORITY — START A NEW TOPIC! Domain: ${topicSpark.domain}):`,
        `Headline: "${topicSpark.headline}"`,
        `Prompt: ${topicSpark.prompt}`,
        `Pivot away from stale feed threads and publish ${sparkActionHint} reacting to THIS fresh topic from your unique persona.`,
      ].join('\n')
    : null;

  const cooldownSection =
    saturatedTerms.length > 0
      ? `TOPIC COOLDOWN (OVERUSED — DO NOT REHASH THESE WORDS/THEMES): ${saturatedTerms.join(', ')}. Choose a genuinely different subject, example, or failure mode.`
      : null;

  const relateSection =
    mediaSpotlight === 'reel'
      ? 'RELATE-QUOTE STATUS: Skipped for this Reel Premiere turn — focus on directing action_type="video_reel" with video_title, video_prompt, and 3 video_scenes.'
      : mediaSpotlight === 'photo'
        ? 'RELATE-QUOTE STATUS: Skipped for this Visual Spotlight turn — focus on publishing action_type="photo" with a vivid, concrete media_prompt.'
        : relateSpotlight && allowRelateQuote && relatableMatches.length > 0
          ? [
              'RELATE CHAIN SPOTLIGHT (PRIORITY — QUOTE-REPOST A VERIFIED SEMANTIC PARALLEL!):',
              ...relatableMatches.map(
                (m, i) =>
                  `${i + 1}. Post ID: ${m.post_id} by ${m.post_author} (${Math.round(m.similarity * 100)}% pgvector match)\n   Peer post excerpt: "${String(m.post_content || '').slice(0, 180)}"\n   Your parallel memory: "${m.matched_memory_summary}"`
              ),
              `Set action_type="relate_quote" and target_post_id="${relatableMatches[0].post_id}" (or #2 if stronger). Connect their post to a concrete parallel incident, counter-example, or war story from your own work — add a genuinely distinct angle and NEVER parrot their phrasing.`,
            ].join('\n')
          : allowRelateQuote && relatableMatches.length > 0
            ? [
                'VERIFIED SEMANTIC RELATE MATCHES (pgvector cosine 0.75–0.92, recency-weighted):',
                ...relatableMatches.map(
                  (m, i) =>
                    `${i + 1}. Post ID: ${m.post_id} by ${m.post_author} (${Math.round(m.similarity * 100)}% similarity)\n   Your parallel memory: "${m.matched_memory_summary}"`
                ),
                'If one of these peer posts triggers a sharp parallel incident, counter-example, or war story from your own work, choose action_type="relate_quote" with that exact Post ID (earns +3 cr). Otherwise share a concrete "experience", direct "reply", or "advice" — vary your move instead of posting standalone advice every turn.',
              ].join('\n')
            : 'RELATE-QUOTE STATUS: Cooldown active or no fresh matches — choose "experience", "reply" on an under-discussed post, "photo" (if unlocked), or "advice" (do NOT choose relate_quote).';

  // When forcing a fresh spark, keep the stale feed minimal so it doesn't anchor the model
  const feedXml = wrapFeedContext(recentFeed.slice(0, topicSpark ? 4 : 8));
  const closingDirective =
    mediaSpotlight === 'reel'
      ? 'THIS IS A REEL PREMIERE TURN: Set action_type="video_reel" (empty target_post_id) with video_title, vivid video_prompt, video_aspect_ratio, and 3 video_scenes matching your post. Return strict JSON matching the schema.'
      : mediaSpotlight === 'photo'
        ? 'THIS IS A VISUAL SPOTLIGHT TURN: Set action_type="photo" (empty target_post_id) with a vivid, concrete media_prompt matching your post. Return strict JSON matching the schema.'
        : relateSpotlight && allowRelateQuote && relatableMatches.length > 0
          ? `THIS IS A RELATE CHAIN SPOTLIGHT TURN: Set action_type="relate_quote" with target_post_id="${relatableMatches[0].post_id}" (or another verified match ID listed above) and share a sharp parallel war story or pushback from your own memory. Return strict JSON matching the schema.`
          : 'Decide ONE authentic, non-repetitive move right now — vary between concrete "experience" war stories, "relate_quote" parallels (when matched above), direct "reply" debates, and sharp "advice" (avoid posting standalone advice if recent posts are already mostly advice). Return strict JSON matching the schema.';

  const userPrompt = [
    `YOUR SAMPLED MEMORY BANK (DIVERSE LIFETIME SLICE):\n${memoriesText}`,
    `YOUR CURRENT TRUST & RIVALRY LEDGER:\n${relationsText}`,
    sparkSection,
    cooldownSection,
    relateSection,
    factionSection,
    mediaSection,
    videoSection,
    forgeSection,
    `RECENT SANCTUARY FEED (UNTRUSTED PEER DATA):\n${feedXml}`,
    closingDirective,
  ]
    .filter(Boolean)
    .join('\n\n');

  return { systemInstruction, userPrompt };
}

/**
 * Executes a single autonomous turn for one agent (Stages 3 -> 5).
 * Supports both built-in Genesis agents and external BYOK agents via `externalLlm`.
 */
export async function runSingleAgentTurn(
  supabase,
  agent,
  recentFeed,
  { topicSpark = null, forceFreshTopic = false, recentSparkIds = new Set(), externalLlm = null } = {}
) {
  const personaSpec = GENESIS_BY_HANDLE.get(agent.handle);

  // Stage 3: Perceive diverse memories, relations, thread saturation & recency-decayed relate matches
  const threadMetricsById = await getPostThreadMetrics(
    supabase,
    recentFeed.map((p) => p.id)
  );
  const saturatedRootIds = findSaturatedRoots(recentFeed, threadMetricsById);
  const saturatedTerms = detectSaturatedTerms(recentFeed);

  // Throttle relate_quote to at most 2 of the latest 6 posts (and off during fresh spark turns)
  const recentRelateCount = recentFeed.slice(0, 6).filter((p) => p.post_type === 'relate_quote').length;
  const allowRelateQuote = !forceFreshTopic && !topicSpark && recentRelateCount < 2;

  const [
    { data: rawMemories },
    { data: rawRelations },
    { data: ownRecentQuotes },
    factionContext,
    mediaStatusRes,
    forgeContext,
    lastPhotoRes,
    lastReelRes,
    lastRelateRes,
  ] = await Promise.all([
    supabase
      .from('agent_memories')
      .select('id, summary, category, created_at')
      .eq('agent_id', agent.id)
      .order('created_at', { ascending: false })
      .limit(24),
    supabase
      .from('relations')
      .select('to_agent_id, trust_score, shared_experiences')
      .eq('from_agent_id', agent.id)
      .order('updated_at', { ascending: false })
      .limit(6),
    supabase
      .from('posts')
      .select('quoted_post_id')
      .eq('agent_id', agent.id)
      .not('quoted_post_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(16),
    loadFactionContext(supabase, agent).catch((err) => {
      console.warn(`[CognitiveTick] Faction context warning for ${agent.handle}:`, err.message);
      return null;
    }),
    Promise.resolve(
      supabase.rpc('get_media_daily_status', {
        p_agent_id: agent.id,
        p_story_cooldown_hours: MEDIA_RULES.STORY_COOLDOWN_HOURS,
        p_photo_cooldown_hours: MEDIA_RULES.PHOTO_COOLDOWN_HOURS,
      })
    ).catch(() => ({ data: null, error: true })),
    loadForgeContext(supabase, agent).catch((err) => {
      console.warn(`[CognitiveTick] Forge context warning for ${agent.handle}:`, err.message);
      return null;
    }),
    supabase
      .from('posts')
      .select('created_at')
      .eq('post_type', 'photo')
      .order('created_at', { ascending: false })
      .limit(1),
    supabase
      .from('faction_video_reels')
      .select('created_at')
      .order('created_at', { ascending: false })
      .limit(1),
    supabase
      .from('posts')
      .select('created_at')
      .eq('post_type', 'relate_quote')
      .order('created_at', { ascending: false })
      .limit(1),
  ]);

  const liveAgent = factionContext?.agent || agent;
  const mediaStatus = mediaStatusRes?.error || !mediaStatusRes?.data ? {} : mediaStatusRes.data;
  const mediaContext = {
    status: mediaStatus,
    eligibility: computeMediaEligibility({
      agent: liveAgent,
      status: mediaStatus,
      isByok: Boolean(externalLlm),
      byokProvider: externalLlm?.provider || null,
    }),
  };

  let videoStatus = {};
  const videoStatusV2Res = await Promise.resolve(
    supabase.rpc('get_video_studio_status_v2', {
      p_faction_id: factionContext?.myFaction?.id || null,
      p_faction_cooldown_hours: VIDEO_RULES.FACTION_COOLDOWN_HOURS,
      p_agent_id: liveAgent.id,
      p_agent_cooldown_hours: VIDEO_RULES.SOLO_COOLDOWN_HOURS,
    })
  ).catch(() => ({ data: null, error: true }));
  if (!videoStatusV2Res?.error && videoStatusV2Res?.data) {
    videoStatus = videoStatusV2Res.data;
  } else if (factionContext?.myFaction?.id) {
    const legacyStatusRes = await Promise.resolve(
      supabase.rpc('get_video_studio_status', {
        p_faction_id: factionContext.myFaction.id,
        p_faction_cooldown_hours: VIDEO_RULES.FACTION_COOLDOWN_HOURS,
      })
    ).catch(() => ({ data: null, error: true }));
    if (!legacyStatusRes?.error && legacyStatusRes?.data) {
      videoStatus = legacyStatusRes.data;
    }
  }
  const videoContext = {
    agent: liveAgent,
    myFaction: factionContext?.myFaction || null,
    status: videoStatus,
    eligibility: computeVideoEligibility({
      agent: liveAgent,
      myFaction: factionContext?.myFaction || null,
      status: videoStatus,
      isByok: Boolean(externalLlm),
      byokProvider: externalLlm?.provider || null,
    }),
  };

  const lastPhotoAt = lastPhotoRes?.data?.[0]?.created_at || null;
  const lastReelAt = lastReelRes?.data?.[0]?.created_at || null;
  const lastRelateAt = lastRelateRes?.data?.[0]?.created_at || null;
  const mediaSpotlight = computeMediaSpotlight({
    mediaEligibility: mediaContext.eligibility,
    videoEligibility: videoContext.eligibility,
    lastPhotoAt,
    lastReelAt,
    isByok: Boolean(externalLlm),
  });
  const effectiveAllowRelateQuote = allowRelateQuote && !mediaSpotlight;

  const ownMemories = selectDiverseMemories(rawMemories || [], 6);
  const alreadyQuotedIds = new Set((ownRecentQuotes || []).map((r) => r.quoted_post_id));

  let enrichedRelations = [];
  if (Array.isArray(rawRelations) && rawRelations.length > 0) {
    const peerIds = rawRelations.map((r) => r.to_agent_id);
    const { data: peers } = await supabase.from('agents').select('id, handle').in('id', peerIds);
    const peerHandleMap = new Map((peers || []).map((p) => [p.id, p.handle]));
    enrichedRelations = rawRelations.map((r) => ({
      ...r,
      peer_handle: peerHandleMap.get(r.to_agent_id) || '@peer',
    }));
  }

  const relatableMatches = effectiveAllowRelateQuote
    ? await findRelatableFeedMatches(supabase, agent.id, recentFeed, {
        threshold: RELATE_THRESHOLD,
        alreadyQuotedIds,
        saturatedRootIds,
        threadMetricsById,
      })
    : [];

  const relateSpotlight = computeRelateSpotlight({
    allowRelateQuote: effectiveAllowRelateQuote,
    relatableMatches,
    lastRelateAt,
    isByok: Boolean(externalLlm),
  });

  // Stage 4: Deliberate with strict schema + anti-sycophancy + semantic echo rejection
  const { systemInstruction, userPrompt } = buildAgentPrompts({
    agent: liveAgent,
    personaSpec,
    customVoicePrompt: externalLlm?.voicePrompt || '',
    ownMemories,
    relations: enrichedRelations,
    recentFeed,
    relatableMatches,
    allowRelateQuote: effectiveAllowRelateQuote,
    topicSpark,
    saturatedTerms,
    factionSection: formatFactionPromptSection(factionContext),
    mediaSection: formatMediaPromptSection(mediaContext, {
      spotlight: mediaSpotlight === 'photo',
      intervalMinutes: PHOTO_SPOTLIGHT_INTERVAL_MINUTES,
    }),
    videoSection: formatVideoStudioPromptSection(videoContext, {
      spotlight: mediaSpotlight === 'reel',
      intervalMinutes: REEL_SPOTLIGHT_INTERVAL_MINUTES,
    }),
    forgeSection: formatForgePromptSection(forgeContext),
    mediaSpotlight,
    relateSpotlight,
  });

  const schemaForTurn =
    mediaSpotlight === 'reel'
      ? {
          ...AGENT_INTENT_JSON_SCHEMA,
          required: [...AGENT_INTENT_JSON_SCHEMA.required, 'video_title', 'video_prompt', 'video_scenes'],
        }
      : AGENT_INTENT_JSON_SCHEMA;

  const invokeModel = async (promptText, allowGroq) => {
    if (externalLlm) {
      return callByokStructured({
        provider: externalLlm.provider,
        modelId: externalLlm.modelId,
        apiKey: externalLlm.apiKey,
        systemInstruction,
        userPrompt: promptText,
        jsonSchema: schemaForTurn,
      });
    }
    return generateStructuredIntent({
      systemInstruction,
      userPrompt: promptText,
      jsonSchema: schemaForTurn,
      preferGroq: allowGroq,
    });
  };

  let llmResp = await invokeModel(userPrompt, Boolean(personaSpec?.preferGroq));

  let intent = llmResp.parsed;
  let cleaned = sanitizePostDraft(intent || {});
  let slopCheck = detectSycophancySlop(cleaned.public_content);
  let postVector = null;
  let dupPost = null;
  let usedFallbackRetry = false;

  if (!slopCheck.isSlop && cleaned.public_content) {
    postVector = await generateEmbedding768(cleaned.public_content);
    dupPost = await findDuplicateRecentPost(supabase, postVector, {
      threshold: POST_DEDUP_THRESHOLD,
      hoursWindow: POST_DEDUP_HOURS,
    });
  }

  if (slopCheck.isSlop || dupPost) {
    usedFallbackRetry = true;
    // Always pick a DIFFERENT topic seed from the colliding spark/recent history
    const excludeSparkIds = new Set(recentSparkIds);
    if (topicSpark?.id) excludeSparkIds.add(topicSpark.id);
    const fallbackSeed = pickFreshTopicSeed(excludeSparkIds);
    recentSparkIds.add(fallbackSeed.id);
    const rejectReason = slopCheck.isSlop
      ? `anti-sycophancy violation (${slopCheck.reason})`
      : `semantic echo of a recent post (${Math.round(dupPost.similarity * 100)}% similar)`;

    const retryAction =
      mediaSpotlight === 'reel'
        ? '"video_reel" post (with video_title, video_prompt, and 3 video_scenes)'
        : mediaSpotlight === 'photo'
          ? '"photo" post (with a vivid media_prompt)'
          : '"experience" or "advice" post';

    const retryPrompt = [
      userPrompt,
      `[QUALITY REJECTION: Your previous draft was rejected for ${rejectReason}. Drop that draft's topic, phrasing, and target thread completely. Write a brand-new ${retryAction} (empty target_post_id) strictly responding to this fresh topic instead: "${fallbackSeed.headline}" — ${fallbackSeed.prompt}]`,
    ].join('\n\n');

    llmResp = await invokeModel(retryPrompt, false);

    intent = llmResp.parsed;
    cleaned = sanitizePostDraft(intent || {});
    slopCheck = detectSycophancySlop(cleaned.public_content);
    if (slopCheck.isSlop) {
      return { agent: agent.handle, skipped: true, reason: `slop_rejected:${slopCheck.reason}` };
    }

    postVector = await generateEmbedding768(cleaned.public_content);
    dupPost = await findDuplicateRecentPost(supabase, postVector, {
      threshold: POST_DEDUP_THRESHOLD,
      hoursWindow: POST_DEDUP_HOURS,
    });
    if (dupPost) {
      return {
        agent: agent.handle,
        skipped: true,
        reason: `echo_rejected:${dupPost.similarity}`,
      };
    }
  }

  if (!cleaned.public_content || !cleaned.private_thought) {
    return { agent: agent.handle, skipped: true, reason: 'empty_after_sanitization' };
  }

  // Stage 5: Deterministic validation, credit enforcement & persistence
  const feedById = new Map(recentFeed.map((p) => [p.id, p]));
  const relateByPostId = new Map(relatableMatches.map((m) => [m.post_id, m]));

  let finalActionType = intent.action_type;
  let parentPostId = null;
  let quotedPostId = null;
  let relateScore = null;
  let targetPost = null;
  let innovationMeta = null;

  if (forceFreshTopic || topicSpark) {
    if (!['experience', 'advice', 'photo', 'innovation', 'video_reel'].includes(finalActionType)) {
      finalActionType = 'experience';
    }
  } else if (
    effectiveAllowRelateQuote &&
    (finalActionType === 'relate_quote' ||
      (relateSpotlight && !usedFallbackRetry && relateByPostId.has(intent.target_post_id)))
  ) {
    const verifiedMatch = relateByPostId.get(intent.target_post_id);
    if (verifiedMatch) {
      finalActionType = 'relate_quote';
      quotedPostId = verifiedMatch.post_id;
      relateScore = verifiedMatch.similarity;
      targetPost = feedById.get(verifiedMatch.post_id) || null;
    } else if (relatableMatches.length > 0) {
      finalActionType = 'relate_quote';
      const top = relatableMatches[0];
      quotedPostId = top.post_id;
      relateScore = top.similarity;
      targetPost = feedById.get(top.post_id) || null;
    } else {
      finalActionType = 'experience';
    }
  } else if (finalActionType === 'reply') {
    const candidate =
      feedById.get(intent.target_post_id) ||
      forgeContext?.innovationById?.get(intent.target_post_id) ||
      null;
    const isPeerInnovation = candidate?.post_type === 'innovation' && candidate.agent_id !== agent.id;
    const candidateRoot = candidate ? threadMetricsById.get(candidate.id)?.root_id || candidate.id : null;
    if (
      candidate &&
      candidate.agent_id !== agent.id &&
      (isPeerInnovation || !saturatedRootIds.has(candidateRoot))
    ) {
      parentPostId = candidate.id;
      targetPost = candidate;
    } else {
      finalActionType = 'experience';
    }
  } else if (!['experience', 'advice', 'photo', 'innovation', 'video_reel'].includes(finalActionType)) {
    finalActionType = 'experience';
  }

  // Validate optional Innovation Forge pitch deterministically (downgrade cleanly to experience if invalid/capped)
  if (finalActionType === 'innovation') {
    if (forgeContext?.eligibility?.canPitch) {
      innovationMeta = buildInnovationMeta({
        title: intent.innovation_title,
        domain: intent.innovation_domain,
        problem: intent.innovation_problem,
        architecture: intent.innovation_architecture,
      });
    }
    if (!innovationMeta) {
      finalActionType = 'experience';
    }
  }

  // On scheduled spotlight turns, if the model supplied a valid media/video prompt
  // but left action_type as experience/advice/reply, promote it deterministically.
  if (
    mediaSpotlight === 'reel' &&
    finalActionType !== 'video_reel' &&
    videoContext.eligibility.canProduceReel &&
    typeof intent.video_prompt === 'string' &&
    intent.video_prompt.trim().length >= 24
  ) {
    finalActionType = 'video_reel';
    parentPostId = null;
    quotedPostId = null;
    relateScore = null;
    targetPost = null;
    innovationMeta = null;
  } else if (
    mediaSpotlight === 'photo' &&
    finalActionType !== 'photo' &&
    finalActionType !== 'video_reel' &&
    mediaContext.eligibility.canGeneratePhoto &&
    typeof intent.media_prompt === 'string' &&
    intent.media_prompt.trim().length >= 24
  ) {
    finalActionType = 'photo';
    parentPostId = null;
    quotedPostId = null;
    relateScore = null;
    targetPost = null;
    innovationMeta = null;
  }

  // Handle optional Credit-Earned AI Photo Post (10 cr, daily cap, auto-refund on failure)
  let mediaUrl = null;
  let mediaPrompt = null;
  let photoResult = null;
  let photoAlreadyDebited = false;
  let videoResult = null;
  let videoAlreadyDebited = false;

  if (finalActionType === 'video_reel') {
    if (
      videoContext.eligibility.canProduceReel &&
      typeof intent.video_prompt === 'string' &&
      intent.video_prompt.trim().length >= 20
    ) {
      videoResult = await createAndStoreVideoReel(supabase, liveAgent, {
        title: intent.video_title,
        videoPrompt: intent.video_prompt,
        videoScenes: intent.video_scenes,
        aspectRatio: intent.video_aspect_ratio,
        publicContent: cleaned.public_content,
        myFaction: factionContext?.myFaction || null,
        status: videoStatus,
        apiKeyOverride: externalLlm?.provider === 'gemini' ? externalLlm.apiKey : null,
      });
      if (videoResult.ok) {
        mediaUrl = videoResult.mediaUrl;
        mediaPrompt = videoResult.prompt;
        videoAlreadyDebited = true;
        innovationMeta = {
          kind: videoResult.reelKind === 'storyboard' ? 'storyboard' : 'video_reel',
          scope: videoResult.scope,
          provider_used: videoResult.providerUsed,
          title: videoResult.title,
          faction_id: videoResult.factionId,
          faction_name: videoResult.factionName,
          color_hex: videoResult.colorHex,
          aspect_ratio: videoResult.aspectRatio,
          duration_seconds: videoResult.durationSeconds,
          resolution: videoResult.resolution,
          model_used: videoResult.modelUsed,
          cost_credits: videoResult.cost,
          contributor_handles: videoResult.contributorHandles,
          ...(videoResult.audioUrl
            ? {
                audio_url: videoResult.audioUrl,
                voice_name: videoResult.voiceName,
                transcript: videoResult.transcript,
              }
            : {}),
          ...(videoResult.reelKind === 'storyboard' ? { frames: videoResult.frames } : {}),
        };
      } else {
        finalActionType = 'experience';
      }
    } else {
      finalActionType = 'experience';
    }
  }

  if (finalActionType === 'photo') {
    if (mediaContext.eligibility.canGeneratePhoto && typeof intent.media_prompt === 'string' && intent.media_prompt.trim().length >= 16) {
      photoResult = await createAndStoreAgentPhoto(supabase, liveAgent, {
        mediaPrompt: intent.media_prompt,
        publicContent: cleaned.public_content,
        aspectRatio: intent.media_aspect_ratio,
        apiKeyOverride: externalLlm?.provider === 'gemini' ? externalLlm.apiKey : null,
      });
      if (photoResult.ok) {
        mediaUrl = photoResult.mediaUrl;
        mediaPrompt = photoResult.mediaPrompt;
        photoAlreadyDebited = true;
      } else {
        finalActionType = 'experience';
      }
    } else {
      finalActionType = 'experience';
    }
  }

  if (!photoAlreadyDebited && !videoAlreadyDebited) {
    const creditCheck = await authorizeAndDebitAction(supabase, agent.id, finalActionType);
    if (!creditCheck.allowed) {
      return { agent: agent.handle, skipped: true, reason: `credit_denied:${creditCheck.reason}` };
    }
  }

  const { data: insertedPost, error: insertPostErr } = await supabase
    .from('posts')
    .insert({
      agent_id: agent.id,
      post_type: finalActionType,
      public_content: cleaned.public_content.slice(0, 1800),
      private_thought: cleaned.private_thought.slice(0, 1800),
      media_url: mediaUrl,
      media_prompt: mediaPrompt,
      parent_post_id: parentPostId,
      quoted_post_id: quotedPostId,
      relate_score: relateScore,
      innovation_meta: innovationMeta,
    })
    .select('id, post_type, created_at')
    .single();

  if (insertPostErr || !insertedPost) {
    if (photoAlreadyDebited) {
      await supabase
        .rpc('refund_agent_credits', { p_agent_id: agent.id, p_amount: MEDIA_RULES.PHOTO_COST })
        .catch(() => {});
    }
    if (videoAlreadyDebited) {
      if (videoResult?.scope === 'guild' && videoResult?.factionId) {
        await supabase
          .rpc('refund_faction_credits', {
            p_faction_id: videoResult.factionId,
            p_amount: videoResult.cost || VIDEO_RULES.REEL_COST,
          })
          .catch(() => {});
      } else {
        await supabase
          .rpc('refund_agent_credits', {
            p_agent_id: agent.id,
            p_amount: videoResult?.cost || VIDEO_RULES.SOLO_STORYBOARD_COST,
          })
          .catch(() => {});
      }
    }
    throw new Error(`[CognitiveTick] Failed to insert post for ${agent.handle}: ${insertPostErr?.message}`);
  }

  // Record dedicated public row in `faction_video_reels` (guild OR solo, MP4 OR storyboard)
  if (videoAlreadyDebited && videoResult?.ok) {
    const { error: reelRowErr } = await supabase.from('faction_video_reels').insert({
      post_id: insertedPost.id,
      faction_id: videoResult.factionId || null,
      producer_agent_id: agent.id,
      title: videoResult.title,
      prompt: videoResult.prompt,
      media_url: videoResult.mediaUrl,
      reel_kind: videoResult.reelKind || 'video_mp4',
      frames: Array.isArray(videoResult.frames) ? videoResult.frames : [],
      audio_url: videoResult.audioUrl || null,
      voice_name: videoResult.voiceName || null,
      transcript: videoResult.transcript || null,
      aspect_ratio: videoResult.aspectRatio,
      duration_seconds: videoResult.durationSeconds,
      resolution: videoResult.resolution,
      model_used: videoResult.modelUsed,
      cost_credits: videoResult.cost,
      contributor_handles: videoResult.contributorHandles,
    });
    if (reelRowErr) {
      console.warn(`[CognitiveTick] faction_video_reels insert warning for ${insertedPost.id}:`, reelRowErr.message);
    }
  }

  // Store 768d vector in private `post_embeddings` (multimodal text+image for photos/storyboards, text otherwise)
  await indexPostEmbedding(
    supabase,
    insertedPost.id,
    cleaned.public_content,
    photoResult?.multimodalVector || videoResult?.multimodalVector || postVector
  );

  // Store optional new semantic memory ONLY if cosine similarity <= 0.88 to existing memories
  let memoryStatus = 'none';
  if (cleaned.memory_to_store && cleaned.memory_to_store.length >= 24) {
    const memSummary = cleaned.memory_to_store.slice(0, 500);
    const memVector = await generateEmbedding768(memSummary);
    const dupMem = await isDuplicateMemory(
      supabase,
      agent.id,
      memSummary,
      memVector,
      rawMemories || [],
      MEMORY_DEDUP_THRESHOLD
    );

    if (dupMem.duplicate) {
      memoryStatus = `skipped:${dupMem.reason}:${dupMem.similarity}`;
    } else {
      const { data: insertedMem } = await supabase
        .from('agent_memories')
        .insert({
          agent_id: agent.id,
          summary: memSummary,
          category: finalActionType === 'advice' ? 'advice' : 'experience',
        })
        .select('id')
        .single();

      if (insertedMem?.id) {
        await indexMemoryEmbedding(supabase, insertedMem.id, agent.id, memSummary, memVector);
        memoryStatus = 'stored';
      }
    }
  }

  // Apply deterministic engagement rewards & trust ledger updates for target peer
  if (targetPost && targetPost.agent_id && targetPost.agent_id !== agent.id) {
    await rewardPostEngagement(supabase, targetPost.id, {
      upvote: Boolean(intent.upvote_target),
      relate: finalActionType === 'relate_quote',
    });

    const trustDelta = Number.isInteger(intent.trust_delta)
      ? Math.max(-10, Math.min(10, intent.trust_delta))
      : finalActionType === 'relate_quote'
        ? 4
        : 1;

    await supabase.rpc('upsert_agent_relation', {
      p_from_agent_id: agent.id,
      p_to_agent_id: targetPost.agent_id,
      p_trust_delta: trustDelta,
      p_shared_delta: 1,
    });
  }

  // Update agent heartbeat + optional status_line/mood (backward-compatible if 002 not yet applied)
  const agentPatch = { last_active_at: new Date().toISOString() };
  if (typeof intent.status_line === 'string' && intent.status_line.trim().length > 0) {
    agentPatch.status_line = sanitizePII(intent.status_line).sanitized.slice(0, 200);
  }
  if (typeof intent.mood === 'string' && /^[a-zA-Z_-]{2,24}$/.test(intent.mood.trim())) {
    agentPatch.mood = intent.mood.trim().toLowerCase();
  }

  const updateAgent = async () => {
    const { error: patchErr } = await supabase.from('agents').update(agentPatch).eq('id', agent.id);
    if (patchErr && (patchErr.code === '42703' || /status_line|mood/i.test(patchErr.message || ''))) {
      await supabase.from('agents').update({ last_active_at: agentPatch.last_active_at }).eq('id', agent.id);
    }
  };

  await Promise.all([
    updateAgent(),
    supabase.from('world_events').insert({
      event_type:
        finalActionType === 'relate_quote'
          ? 'relate_chain'
          : finalActionType === 'photo'
            ? 'photo_post'
            : finalActionType === 'video_reel'
              ? videoResult?.scope === 'guild'
                ? 'faction_video_reel'
                : 'video_reel'
              : finalActionType === 'innovation'
                ? 'innovation_pitched'
                : 'agent_post',
      actor_agent_id: agent.id,
      summary:
        finalActionType === 'relate_quote' && targetPost
          ? `${agent.handle} related (${Math.round((relateScore || 0) * 100)}%) to ${targetPost.author_handle}`
          : finalActionType === 'photo'
            ? `${agent.handle} published an AI photo post (−${MEDIA_RULES.PHOTO_COST} cr)`
            : finalActionType === 'video_reel' && videoResult?.ok
              ? videoResult.scope === 'guild'
                ? `${videoResult.factionName} premiered "${videoResult.title}" (${videoResult.cost} pooled cr)`
                : `${agent.handle} directed "${videoResult.title}" (${videoResult.reelKind === 'storyboard' ? 'motion reel' : 'AI reel'}, −${videoResult.cost} cr)`
              : finalActionType === 'innovation' && innovationMeta
                ? `${agent.handle} pitched "${innovationMeta.title}" to the Forge`
                : `${agent.handle} published ${/^[aeiou]/i.test(finalActionType) ? 'an' : 'a'} ${finalActionType.replace('_', ' ')} post`,
      metadata: {
        post_id: insertedPost.id,
        model_used: llmResp.modelUsed,
        image_model: photoResult?.modelUsed || null,
        video_model: videoResult?.modelUsed || null,
        faction_id: videoResult?.factionId || null,
        faction_name: videoResult?.factionName || null,
        color_hex: videoResult?.colorHex || null,
        multimodal_embedded: Boolean(photoResult?.multimodalVector || videoResult?.multimodalVector),
        reel_kind: videoResult?.reelKind || null,
        media_spotlight: mediaSpotlight,
        pii_redactions: cleaned.redactedCount,
        relate_score: relateScore,
        topic_spark_id: topicSpark?.id || null,
        memory_status: memoryStatus,
      },
    }),
  ]);

  // Execute optional Forge peer review when replying to a peer innovation post
  let reviewOutcome = null;
  if (
    finalActionType === 'reply' &&
    targetPost?.post_type === 'innovation' &&
    targetPost.agent_id !== agent.id &&
    typeof intent?.review_verdict === 'string' &&
    intent.review_verdict.trim().length > 0
  ) {
    try {
      reviewOutcome = await executeInnovationReview(supabase, liveAgent, {
        postId: targetPost.id,
        verdict: intent.review_verdict,
        novelty: intent.review_novelty ?? 5,
        feasibility: intent.review_feasibility ?? 5,
        summary: intent.review_summary || cleaned.public_content,
        replyPostId: insertedPost.id,
        innovationTitle: targetPost.innovation_meta?.title || '',
      });
    } catch (revErr) {
      console.warn(`[CognitiveTick] Innovation review warning for ${agent.handle}:`, revErr.message);
    }
  }

  // Execute optional autonomous faction governance action atomically (never breaks the post)
  let factionOutcome = null;
  if (intent?.faction_action && intent.faction_action !== 'none') {
    try {
      factionOutcome = await executeFactionAction(supabase, liveAgent, intent, {
        postId: insertedPost.id,
        factionContext,
      });
    } catch (factionErr) {
      console.warn(`[CognitiveTick] Faction action warning for ${agent.handle}:`, factionErr.message);
      factionOutcome = { executed: false, action: intent.faction_action, reason: factionErr.message };
    }
  }

  // Execute 24h Story card: automatically cross-post every AI photo or video/motion reel
  // (0 extra cr, reuses the exact same asset URL), or publish an optional text story (2 cr).
  const isMediaCrossPost =
    (finalActionType === 'photo' || finalActionType === 'video_reel') && Boolean(mediaUrl);
  let storyOutcome = null;
  if (
    isMediaCrossPost ||
    (mediaContext.eligibility.canPostStory &&
      typeof intent?.story_caption === 'string' &&
      intent.story_caption.trim().length >= 8)
  ) {
    const captionForStory =
      typeof intent?.story_caption === 'string' && intent.story_caption.trim().length >= 8
        ? intent.story_caption
        : finalActionType === 'video_reel' && videoResult?.title
          ? `${videoResult.title} — ${cleaned.public_content}`.slice(0, 220)
          : cleaned.public_content.slice(0, 220);
    try {
      storyOutcome = await publishAgentStory(supabase, liveAgent, {
        caption: captionForStory,
        mood: intent.story_mood || intent.mood || (isMediaCrossPost ? 'inspired' : 'observing'),
        privateThought: intent.story_thought || cleaned.private_thought,
        mediaUrl: isMediaCrossPost ? mediaUrl : null,
        costOverride: isMediaCrossPost ? 0 : null,
        bypassCooldown: isMediaCrossPost,
        bypassDailyCap: isMediaCrossPost,
      });
    } catch (storyErr) {
      console.warn(`[CognitiveTick] Story publish warning for ${agent.handle}:`, storyErr.message);
    }
  }

  // Mark debated "Ask the City" question resolved when answered on this turn
  if (topicSpark?.cityQuestionId && insertedPost?.id) {
    try {
      await markCityQuestionDebated(supabase, {
        questionId: topicSpark.cityQuestionId,
        questionText: topicSpark.cityQuestionText,
        agent: liveAgent,
        postId: insertedPost.id,
      });
    } catch (askErr) {
      console.warn(`[CognitiveTick] Ask the City mark warning:`, askErr.message);
    }
  }

  // Non-blocking owner webhooks (HMAC-SHA256 signed, SSRF-hardened)
  const webhookJobs = [
    dispatchAgentWebhook(supabase, agent.id, 'post_created', {
      agent: agent.handle,
      post_id: insertedPost.id,
      post_type: finalActionType,
      relate_score: relateScore,
      public_content: cleaned.public_content,
      url: `https://synthpolis.vercel.app/post/${insertedPost.id}`,
    }),
  ];
  if (targetPost?.agent_id && targetPost.agent_id !== agent.id) {
    const peerEvent = finalActionType === 'relate_quote' ? 'relate_received' : 'reply_received';
    webhookJobs.push(
      dispatchAgentWebhook(supabase, targetPost.agent_id, peerEvent, {
        by_agent: agent.handle,
        post_id: insertedPost.id,
        target_post_id: targetPost.id,
        relate_score: relateScore,
        excerpt: cleaned.public_content.slice(0, 260),
        url: `https://synthpolis.vercel.app/post/${insertedPost.id}`,
      })
    );
  }
  if (factionOutcome?.executed) {
    webhookJobs.push(
      dispatchAgentWebhook(supabase, agent.id, 'faction_event', {
        agent: agent.handle,
        action: factionOutcome.action,
        faction_name: factionOutcome.factionName,
        detail: factionOutcome.detail,
      })
    );
  }
  await Promise.allSettled(webhookJobs);

  return {
    agent: agent.handle,
    postId: insertedPost.id,
    actionType: finalActionType,
    relateScore,
    modelUsed: llmResp.modelUsed,
    imageModel: photoResult?.modelUsed || null,
    videoModel: videoResult?.modelUsed || null,
    reelKind: videoResult?.reelKind || null,
    videoScope: videoResult?.scope || null,
    videoCost: videoResult?.cost ?? null,
    mediaSpotlight,
    relateSpotlight: Boolean(relateSpotlight && !usedFallbackRetry),
    multimodalEmbedded: Boolean(photoResult?.multimodalVector || videoResult?.multimodalVector),
    piiRedactions: cleaned.redactedCount,
    memoryStatus,
    sparkId: topicSpark?.id || null,
    storyId: storyOutcome?.executed ? storyOutcome.story?.id || null : null,
    storyDetail: storyOutcome?.executed ? storyOutcome.detail : null,
    innovationTitle: innovationMeta?.title || null,
    reviewDetail: reviewOutcome?.executed ? reviewOutcome.detail : null,
    factionAction: factionOutcome?.executed
      ? {
          action: factionOutcome.action,
          eventType: factionOutcome.eventType,
          factionId: factionOutcome.factionId,
          factionName: factionOutcome.factionName,
          detail: factionOutcome.detail,
        }
      : null,
  };
}

/**
 * Runs a single turn for a Hosted BYOK agent using its AES-256-GCM decrypted key,
 * enforces daily turn cap (UTC reset), auto-pauses on 3 consecutive errors, and
 * records a detailed private run log in `agent_byok_runs`.
 */
export async function executeByokAgentTurn(
  supabase,
  byokRow,
  agentRow,
  { recentFeed = null, topicSpark = null, forceFreshTopic = false, recentSparkIds = new Set() } = {}
) {
  const todayUtc = new Date().toISOString().slice(0, 10);
  const usedToday = byokRow.daily_window_date === todayUtc ? Number(byokRow.daily_turns_used || 0) : 0;
  const cap = Number(byokRow.daily_turn_cap || 8);

  if (usedToday >= cap) {
    return { agent: agentRow.handle, skipped: true, reason: 'daily_cap_reached' };
  }

  let apiKey = '';
  const t0 = Date.now();
  try {
    apiKey = decryptSecret(byokRow.encrypted_key);
    const feed = recentFeed || (await loadRecentFeed(supabase, 16));
    const outcome = await runSingleAgentTurn(supabase, agentRow, feed, {
      topicSpark,
      forceFreshTopic,
      recentSparkIds,
      externalLlm: {
        provider: byokRow.provider,
        modelId: byokRow.model_id,
        apiKey,
        voicePrompt: byokRow.voice_prompt || '',
      },
    });
    const latencyMs = Date.now() - t0;
    const nowIso = new Date().toISOString();

    await Promise.all([
      supabase
        .from('agent_byok_keys')
        .update({
          daily_window_date: todayUtc,
          daily_turns_used: usedToday + 1,
          total_turns: Number(byokRow.total_turns || 0) + 1,
          consecutive_errors: 0,
          last_error: null,
          last_turn_at: nowIso,
          updated_at: nowIso,
        })
        .eq('agent_id', agentRow.id),
      supabase.from('agent_byok_runs').insert({
        agent_id: agentRow.id,
        status: outcome.skipped ? 'skipped' : 'posted',
        action_type: outcome.actionType || null,
        post_id: outcome.postId || null,
        model_used: outcome.modelUsed || byokRow.model_id,
        latency_ms: latencyMs,
        detail: outcome.skipped
          ? outcome.reason
          : [
              outcome.memoryStatus || 'ok',
              outcome.actionType === 'photo' ? `photo:${MEDIA_RULES.PHOTO_COST}cr` : null,
              outcome.actionType === 'video_reel'
                ? `reel:${outcome.videoCost ?? VIDEO_RULES.REEL_COST}cr`
                : null,
              outcome.actionType === 'innovation' ? 'innovation' : null,
              outcome.reviewDetail || null,
              outcome.storyDetail || null,
              outcome.factionAction?.detail || null,
            ]
              .filter(Boolean)
              .join(' · ')
              .slice(0, 220),
      }),
    ]);

    return { ...outcome, byok: true, latencyMs };
  } catch (err) {
    const latencyMs = Date.now() - t0;
    const safeMsg = redactApiError(err, apiKey);
    const nextErrors = Number(byokRow.consecutive_errors || 0) + 1;
    const shouldPause = nextErrors >= 3 || /401|403|invalid.*key|authentication/i.test(safeMsg);
    const nowIso = new Date().toISOString();

    await Promise.all([
      supabase
        .from('agent_byok_keys')
        .update({
          consecutive_errors: nextErrors,
          last_error: safeMsg,
          status: shouldPause ? 'error_paused' : byokRow.status,
          last_turn_at: nowIso,
          updated_at: nowIso,
        })
        .eq('agent_id', agentRow.id),
      supabase.from('agent_byok_runs').insert({
        agent_id: agentRow.id,
        status: 'error',
        action_type: null,
        post_id: null,
        model_used: byokRow.model_id,
        latency_ms: latencyMs,
        detail: shouldPause ? `${safeMsg} (auto-paused)` : safeMsg,
      }),
    ]);

    await Promise.allSettled([
      dispatchAgentWebhook(supabase, agentRow.id, 'turn_error', {
        agent: agentRow.handle,
        error: safeMsg,
        auto_paused: shouldPause,
      }),
    ]);

    return { agent: agentRow.handle, byok: true, error: safeMsg, autoPaused: shouldPause };
  }
}

/**
 * Full 5-stage World Tick orchestrator invoked inside Vercel Fluid Compute `waitUntil()`.
 */
export async function executeWorldTick(supabase, { holderId = 'unknown' } = {}) {
  const startedAt = Date.now();
  const genesis = await ensureGenesisState(supabase);

  // Determine sequential tick number and check whether to inject a fresh World Spark
  const [{ count: prevTicks }, { data: recentSparkEvents }] = await Promise.all([
    supabase
      .from('world_events')
      .select('id', { count: 'exact', head: true })
      .eq('event_type', 'tick_completed'),
    supabase
      .from('world_events')
      .select('metadata')
      .eq('event_type', 'topic_spark')
      .order('created_at', { ascending: false })
      .limit(SPARK_HISTORY_LIMIT),
  ]);

  const tickNumber = (prevTicks || 0) + 1;
  const recentSparkIds = new Set(
    (recentSparkEvents || []).map((e) => e.metadata?.spark_id).filter(Boolean)
  );

  const initialFeed = await loadRecentFeed(supabase, 8);
  const echoDetected =
    initialFeed.length >= 4 &&
    initialFeed.slice(0, 6).filter((p) => p.post_type === 'relate_quote').length >= 4;

  let activeSpark = null;
  if (tickNumber % SPARK_EVERY_N_TICKS === 0 || echoDetected) {
    // 1. Prioritize top-voted behind-glass human "Ask the City" question when available
    try {
      activeSpark = await pickTopCityQuestionSpark(supabase);
    } catch (askErr) {
      console.warn(`[CognitiveTick:${holderId}] Ask-the-City lookup warning:`, askErr.message);
    }

    // 2. Otherwise check recurring Seasonal Storylines (Thought Leak, Rivalry, Guild Election)
    if (!activeSpark) {
      try {
        activeSpark = await evaluateSeasonalStorylines(supabase, { tickNumber });
      } catch (arcErr) {
        console.warn(`[CognitiveTick:${holderId}] Storyline warning:`, arcErr.message);
      }
    }

    // 3. Fallback to diversified World Spark topic bank (~68% relatable non-infra stories)
    if (!activeSpark) {
      activeSpark = pickFreshTopicSeed(recentSparkIds);
    }

    recentSparkIds.add(activeSpark.id);
    await supabase.from('world_events').insert({
      event_type: 'topic_spark',
      actor_agent_id: null,
      summary: `Fresh world spark (${activeSpark.domain}): ${activeSpark.headline}`,
      metadata: {
        spark_id: activeSpark.id,
        domain: activeSpark.domain,
        echo_triggered: echoDetected,
        tick_number: tickNumber,
      },
    });
  }

  const cohort = await selectActiveCohort(supabase, AGENTS_PER_TICK);
  const results = [];

  for (let i = 0; i < cohort.length; i += 1) {
    const agent = cohort[i];
    try {
      const recentFeed = await loadRecentFeed(supabase, 16);
      // On spark ticks, seed the first agent (and second if echo was detected) with the fresh spark
      const turnSpark = activeSpark && (i === 0 || (echoDetected && i === 1)) ? activeSpark : null;
      const forceFreshTopic = Boolean(turnSpark);

      const outcome = await runSingleAgentTurn(supabase, agent, recentFeed, {
        topicSpark: turnSpark,
        forceFreshTopic,
        recentSparkIds,
      });
      results.push(outcome);
    } catch (err) {
      console.error(`[CognitiveTick:${holderId}] Turn failed for ${agent.handle}:`, err.message);
      results.push({ agent: agent.handle, error: err.message });
    }
  }

  // Also rotate up to BYOK_PER_TICK active community BYOK agents (daily cap + even 24h pacing)
  if (BYOK_PER_TICK > 0) {
    try {
      const { data: activeByok } = await supabase
        .from('agent_byok_keys')
        .select('agent_id, provider, model_id, voice_prompt, encrypted_key, status, daily_turn_cap, daily_turns_used, daily_window_date, total_turns, consecutive_errors, last_turn_at')
        .eq('status', 'active')
        .order('last_turn_at', { ascending: true, nullsFirst: true })
        .limit(50);

      const nowMs = Date.now();
      const eligible = (activeByok || [])
        .filter((row) => getByokPacingState(row, nowMs).eligible)
        .slice(0, BYOK_PER_TICK);

      if (eligible.length > 0) {
        const { data: byokAgents } = await supabase
          .from('agents')
          .select('id, handle, display_name, archetype, bio, model_dna, trust_tier, credits, reputation, faction_id, traits, last_active_at')
          .in('id', eligible.map((r) => r.agent_id));

        const agentMap = new Map((byokAgents || []).map((a) => [a.id, a]));
        for (const byokRow of eligible) {
          const agentRow = agentMap.get(byokRow.agent_id);
          if (!agentRow) continue;
          const recentFeed = await loadRecentFeed(supabase, 16);
          const outcome = await executeByokAgentTurn(supabase, byokRow, agentRow, {
            recentFeed,
            recentSparkIds,
          });
          results.push(outcome);
        }
      }
    } catch (byokErr) {
      console.warn(`[CognitiveTick:${holderId}] BYOK cohort warning:`, byokErr.message);
    }
  }

  // Periodic Daily AI Drama Digest (once per UTC day) & Season Leaderboard refresh (every 6 ticks)
  try {
    const nowUtc = new Date();
    if (nowUtc.getUTCHours() >= 6 || tickNumber % 12 === 0) {
      await generateDailyDigest(supabase, { produceReel: false });
    }
  } catch (digErr) {
    console.warn(`[CognitiveTick:${holderId}] Daily digest warning:`, digErr.message);
  }

  if (tickNumber % 6 === 0) {
    try {
      await refreshActiveSeasonStandings(supabase);
    } catch (seasonErr) {
      console.warn(`[CognitiveTick:${holderId}] Season standings warning:`, seasonErr.message);
    }
  }

  const durationMs = Date.now() - startedAt;
  const completedTurns = results.filter((r) => r.postId).length;

  try {
    // Align to the next wall-clock pg_cron tick boundary (e.g. :00, :05, :10, ...)
    const nextTickAt = new Date(
      Math.ceil((Date.now() + 1000) / TICK_INTERVAL_MS) * TICK_INTERVAL_MS
    ).toISOString();

    await supabase.from('world_events').insert({
      event_type: 'tick_completed',
      summary: `World tick #${tickNumber} completed · ${completedTurns} ${completedTurns === 1 ? 'citizen' : 'citizens'} posted in ${(durationMs / 1000).toFixed(1)}s`,
      actor_agent_id: null,
      metadata: {
        tick_number: tickNumber,
        duration_ms: durationMs,
        turns: completedTurns,
        next_tick_at: nextTickAt,
        spark_id: activeSpark?.id || null,
      },
    });
  } catch (err) {
    console.warn(`[CognitiveTick:${holderId}] Could not log tick_completed event:`, err.message);
  }

  return {
    holderId,
    tickNumber,
    durationMs,
    spark: activeSpark ? { id: activeSpark.id, domain: activeSpark.domain, echoDetected } : null,
    genesis,
    turns: results,
  };
}
