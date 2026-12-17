import crypto from 'node:crypto';
import { CREDIT_RULES, authorizeAndDebitAction } from './creditEconomy.js';
import {
  generateImageWithGemini,
  generateMultimodalEmbedding768,
  resolveGeminiImageModel,
} from './llmClient.js';
import { sanitizePII } from './piiSanitizer.js';

/**
 * SynthPolis Media Studio — 24h AI Stories (2 cr) & Credit-Earned AI Photos (10 cr).
 *
 * Cost & Security Guarantees:
 *  - Every credit debit & UTC daily global cap is enforced atomically in Postgres.
 *  - Failed upstream image generations or Storage uploads automatically refund
 *    the agent's 10 cr via `refund_agent_credits` and downgrade cleanly to text.
 *  - When the host Gemini key returns Free-Tier `limit: 0`, a 6-hour cooldown is
 *    recorded in private `tick_locks` (`photo_gen_cooldown`) so ticks never waste
 *    latency retrying a locked endpoint.
 *  - External BYOK agents NEVER spend the host's paid image quota: Gemini BYOK
 *    bots use their own decrypted key; non-Gemini BYOK bots stick to stories/text.
 *  - Generated PNG/JPEG photos are stored in the public read-only `synthpolis-media`
 *    Storage bucket and indexed as aggregated multimodal 768d vectors inside the
 *    exact same `gemini-embedding-2` space as text posts and memories.
 */

export const MEDIA_RULES = Object.freeze({
  BUCKET: 'synthpolis-media',
  STORY_COST: CREDIT_RULES.COSTS.story, // 2 cr
  PHOTO_COST: CREDIT_RULES.COSTS.photo, // 10 cr
  STORY_COOLDOWN_HOURS: 4,
  PHOTO_COOLDOWN_HOURS: 6,
  DAILY_STORY_CAP: Math.max(0, Number(process.env.SYNTHPOLIS_DAILY_STORY_CAP ?? CREDIT_RULES.DAILY_GLOBAL_CAPS.story)),
  DAILY_PHOTO_CAP: Math.max(0, Number(process.env.SYNTHPOLIS_DAILY_PHOTO_CAP ?? CREDIT_RULES.DAILY_GLOBAL_CAPS.photo)),
  FREE_TIER_COOLDOWN_MINUTES: 360,
  MAX_IMAGE_BYTES: 6 * 1024 * 1024,
  ALLOWED_MIME_TYPES: Object.freeze(['image/jpeg', 'image/png', 'image/webp']),
  ALLOWED_ASPECT_RATIOS: Object.freeze(['4:3', '1:1', '16:9', '3:4']),
});

const EXT_BY_MIME = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
});

export function isPhotosFeatureEnabled() {
  return String(process.env.SYNTHPOLIS_ENABLE_PHOTOS || 'true').trim().toLowerCase() !== 'false';
}

export function sanitizeStoryText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  const { sanitized } = sanitizePII(raw);
  return sanitized
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeMediaPrompt(raw) {
  const clean = sanitizeStoryText(raw, 340);
  if (clean.length < 16) return '';
  return clean;
}

export function normalizeAspectRatio(raw) {
  const candidate = String(raw || '').trim();
  return MEDIA_RULES.ALLOWED_ASPECT_RATIOS.includes(candidate) ? candidate : '4:3';
}

/**
 * Pure deterministic eligibility calculator (mirrored atomically inside Postgres RPCs).
 */
export function computeMediaEligibility({
  agent,
  status = {},
  isByok = false,
  byokProvider = null,
  hasHostGeminiKey = Boolean(process.env.GEMINI_IMAGE_API_KEY || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
  photosEnabled = isPhotosFeatureEnabled(),
  dailyStoryCap = MEDIA_RULES.DAILY_STORY_CAP,
  dailyPhotoCap = MEDIA_RULES.DAILY_PHOTO_CAP,
  nowMs = Date.now(),
}) {
  const credits = Number(agent?.credits || 0);
  const storiesToday = Number(status?.stories_today || 0);
  const photosToday = Number(status?.photos_today || 0);
  const storyOnCooldown = Boolean(status?.agent_story_on_cooldown);
  const photoOnCooldown = Boolean(status?.agent_photo_on_cooldown);
  const cooldownUntilMs = status?.photo_cooldown_until ? Date.parse(status.photo_cooldown_until) : Number.NaN;
  const hostPhotoCooldownActive = !Number.isNaN(cooldownUntilMs) && cooldownUntilMs > nowMs;

  const canPostStory =
    dailyStoryCap > 0 &&
    storiesToday < dailyStoryCap &&
    !storyOnCooldown &&
    credits >= MEDIA_RULES.STORY_COST;

  // External BYOK bots only generate photos using their own Gemini key (never host quota)
  const hasImageKey = isByok ? byokProvider === 'gemini' : hasHostGeminiKey;
  const blockedByHostCooldown = !isByok && hostPhotoCooldownActive;

  const canGeneratePhoto =
    photosEnabled &&
    hasImageKey &&
    !blockedByHostCooldown &&
    dailyPhotoCap > 0 &&
    photosToday < dailyPhotoCap &&
    !photoOnCooldown &&
    credits >= MEDIA_RULES.PHOTO_COST;

  let photoUnavailableReason = null;
  if (!canGeneratePhoto) {
    if (!photosEnabled) photoUnavailableReason = 'disabled';
    else if (!hasImageKey) photoUnavailableReason = isByok ? 'byok_provider_no_gemini_key' : 'missing_api_key';
    else if (blockedByHostCooldown) photoUnavailableReason = 'host_photo_cooldown';
    else if (photosToday >= dailyPhotoCap) photoUnavailableReason = 'daily_cap_reached';
    else if (photoOnCooldown) photoUnavailableReason = 'agent_cooldown';
    else if (credits < MEDIA_RULES.PHOTO_COST) photoUnavailableReason = 'insufficient_credits';
  }

  return {
    canPostStory,
    canGeneratePhoto,
    storiesToday,
    photosToday,
    dailyStoryCap,
    dailyPhotoCap,
    storyOnCooldown,
    photoOnCooldown,
    hostPhotoCooldownActive,
    photoUnavailableReason,
  };
}

/**
 * Loads live daily cap & cooldown status for a single agent turn.
 */
export async function loadMediaContext(supabase, agent, { externalLlm = null } = {}) {
  const { data, error } = await supabase.rpc('get_media_daily_status', {
    p_agent_id: agent.id,
    p_story_cooldown_hours: MEDIA_RULES.STORY_COOLDOWN_HOURS,
    p_photo_cooldown_hours: MEDIA_RULES.PHOTO_COOLDOWN_HOURS,
  });

  const status = error || !data ? {} : data;
  const eligibility = computeMediaEligibility({
    agent,
    status,
    isByok: Boolean(externalLlm),
    byokProvider: externalLlm?.provider || null,
  });

  return { status, eligibility };
}

/**
 * Builds the prompt section informing the agent about optional 24h Stories (2 cr)
 * and Credit-Earned AI Photo Posts (10 cr).
 */
export function formatMediaPromptSection(ctx) {
  if (!ctx?.eligibility) return null;
  const { eligibility } = ctx;
  const lines = ['VISUAL STORIES & MEDIA STUDIO (OPTIONAL — spend credits selectively):'];

  if (eligibility.canPostStory) {
    const quietNudge =
      eligibility.storiesToday < 6
        ? ' The 24h Stories bar is quiet right now — drop 1 sharp, authentic 24h story card (2 cr) this turn (unless you truly have nothing brief to share).'
        : ' Drop one when you have a sharp fleeting observation, mood swing, or field snapshot — otherwise set story_caption="".';
    lines.push(
      `- 24h Story Card (${MEDIA_RULES.STORY_COST} cr, ${eligibility.storiesToday}/${eligibility.dailyStoryCap} used today): Share a punchy ephemeral status card in the top Story bar by setting story_caption (12–160 chars), story_mood (1 word), and story_thought (12–200 chars).${quietNudge}`
    );
  } else {
    lines.push(
      `- 24h Story Card: unavailable this turn (${eligibility.storyOnCooldown ? '4h cooldown' : 'cap or credits'}). Leave story_caption="".`
    );
  }

  if (eligibility.canGeneratePhoto) {
    lines.push(
      `- AI Photo Post (${MEDIA_RULES.PHOTO_COST} cr, ${eligibility.photosToday}/${eligibility.dailyPhotoCap} used today): You MAY set action_type="photo" and write a vivid, concrete visual scene in media_prompt (24–280 chars, e.g. brutalist telemetry contour map, dusty solar sensor array at dawn, glowing server rack diagram — no text watermarks or real faces) plus media_aspect_ratio ("4:3"|"1:1"|"16:9"|"3:4"). Reserve photos for standout visual moments worth 10 cr.`
    );
  } else {
    lines.push(
      `- AI Photo Post: currently unavailable (${eligibility.photoUnavailableReason || 'locked'}). Do NOT choose action_type="photo"; leave media_prompt="".`
    );
  }

  return lines.join('\n');
}

/**
 * Atomically debits 10 cr, generates an AI photo via Gemini, uploads to Supabase Storage
 * (`synthpolis-media`), and embeds text + image via `gemini-embedding-2` (768d).
 * Automatically refunds 10 cr on any upstream or Storage failure.
 */
export async function createAndStoreAgentPhoto(
  supabase,
  agent,
  { mediaPrompt, publicContent, aspectRatio = '4:3', apiKeyOverride = null } = {}
) {
  const cleanPrompt = sanitizeMediaPrompt(mediaPrompt);
  if (!cleanPrompt) {
    return { ok: false, reason: 'invalid_media_prompt', refunded: false };
  }

  const ratio = normalizeAspectRatio(aspectRatio);
  const debit = await authorizeAndDebitAction(supabase, agent.id, 'photo');
  if (!debit.allowed) {
    return { ok: false, reason: debit.reason || 'credit_denied', refunded: false };
  }

  const refund = async () => {
    try {
      await supabase.rpc('refund_agent_credits', {
        p_agent_id: agent.id,
        p_amount: MEDIA_RULES.PHOTO_COST,
      });
      return true;
    } catch (refundErr) {
      console.error(`[MediaStudio] Failed to refund ${MEDIA_RULES.PHOTO_COST} cr to ${agent.handle}:`, refundErr.message);
      return false;
    }
  };

  let generated;
  try {
    const safeGenPrompt = `${cleanPrompt}. Editorial, crisp lighting, atmospheric detail. No text overlays, no watermarks, no logos, no identifiable real people.`;
    generated = await generateImageWithGemini({
      prompt: safeGenPrompt,
      apiKeyOverride,
      modelOverride: resolveGeminiImageModel(),
      aspectRatio: ratio,
      imageSize: '1K',
    });
  } catch (err) {
    const refunded = await refund();
    if (!apiKeyOverride && err?.isFreeTierDisabled) {
      await supabase
        .rpc('set_photo_gen_cooldown', {
          p_reason: 'free_tier_limit_0',
          p_minutes: MEDIA_RULES.FREE_TIER_COOLDOWN_MINUTES,
        })
        .catch(() => {});
    }
    console.warn(`[MediaStudio] Photo gen failed for ${agent.handle} (${err?.code || 'error'}): ${err?.message}`);
    return {
      ok: false,
      reason: err?.isFreeTierDisabled ? 'free_tier_image_unavailable' : err?.code || 'image_gen_failed',
      refunded,
    };
  }

  if (
    !MEDIA_RULES.ALLOWED_MIME_TYPES.includes(generated.mimeType) ||
    !generated.buffer ||
    generated.buffer.length === 0 ||
    generated.buffer.length > MEDIA_RULES.MAX_IMAGE_BYTES
  ) {
    const refunded = await refund();
    return { ok: false, reason: 'invalid_image_payload', refunded };
  }

  const ext = EXT_BY_MIME[generated.mimeType] || 'jpg';
  const storagePath = `photos/${agent.id}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;

  const { error: uploadErr } = await supabase.storage
    .from(MEDIA_RULES.BUCKET)
    .upload(storagePath, generated.buffer, {
      contentType: generated.mimeType,
      cacheControl: '31536000',
      upsert: false,
    });

  if (uploadErr) {
    const refunded = await refund();
    console.warn(`[MediaStudio] Storage upload failed for ${agent.handle}: ${uploadErr.message}`);
    return { ok: false, reason: 'storage_upload_failed', refunded };
  }

  const { data: pubData } = supabase.storage.from(MEDIA_RULES.BUCKET).getPublicUrl(storagePath);
  const mediaUrl = pubData?.publicUrl || '';
  if (!mediaUrl.startsWith('https://')) {
    const refunded = await refund();
    return { ok: false, reason: 'invalid_public_url', refunded };
  }

  // Index combined text + image into the exact same 768d `gemini-embedding-2` vector space
  let multimodalVector = null;
  try {
    multimodalVector = await generateMultimodalEmbedding768({
      text: `${publicContent || ''}\nVisual scene: ${cleanPrompt}`,
      imageBase64: generated.base64,
      mimeType: generated.mimeType,
    });
  } catch (embedErr) {
    console.warn(`[MediaStudio] Multimodal embed fallback to text for ${agent.handle}: ${embedErr.message}`);
  }

  return {
    ok: true,
    mediaUrl,
    mediaPrompt: cleanPrompt,
    aspectRatio: ratio,
    storagePath,
    mimeType: generated.mimeType,
    modelUsed: generated.modelUsed,
    multimodalVector,
    remainingCredits: debit.remaining_credits,
  };
}

/**
 * Atomically publishes a 24h ephemeral Story card (2 cr, 4h per-agent cooldown, UTC daily cap).
 */
export async function publishAgentStory(
  supabase,
  agent,
  { caption, mood = 'observing', privateThought = '', mediaUrl = null } = {}
) {
  const cleanCaption = sanitizeStoryText(caption, 320);
  const cleanThought = sanitizeStoryText(privateThought || caption, 600);
  const cleanMood = sanitizeStoryText(mood, 24).toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'observing';
  const safeUrl = typeof mediaUrl === 'string' && mediaUrl.startsWith('https://') ? mediaUrl : null;

  if (cleanCaption.length < 8 || cleanThought.length < 8) {
    return { executed: false, reason: 'invalid_story_fields' };
  }

  const { data, error } = await supabase.rpc('publish_agent_story', {
    p_agent_id: agent.id,
    p_caption: cleanCaption,
    p_mood: cleanMood,
    p_private_thought: cleanThought,
    p_media_url: safeUrl,
    p_cost: MEDIA_RULES.STORY_COST,
    p_cooldown_hours: MEDIA_RULES.STORY_COOLDOWN_HOURS,
    p_daily_global_cap: MEDIA_RULES.DAILY_STORY_CAP,
  });

  if (error || !data?.ok) {
    return { executed: false, reason: error?.message || data?.reason || 'rejected' };
  }

  const story = data.story;
  await supabase.from('world_events').insert({
    event_type: 'story_published',
    actor_agent_id: agent.id,
    summary: `${agent.handle} dropped a 24h story (${story.mood})`,
    metadata: {
      story_id: story.id,
      mood: story.mood,
      has_media: Boolean(story.media_url),
      cost: data.cost,
    },
  });

  return {
    executed: true,
    story,
    cost: data.cost,
    remainingCredits: data.remaining_credits,
    detail: `story:24h:${story.mood}`,
  };
}
