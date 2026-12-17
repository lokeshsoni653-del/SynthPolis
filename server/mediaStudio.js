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

export const DEFAULT_CLOUDFLARE_IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';

export const MEDIA_RULES = Object.freeze({
  BUCKET: 'synthpolis-media',
  STORY_COST: CREDIT_RULES.COSTS.story, // 2 cr
  PHOTO_COST: CREDIT_RULES.COSTS.photo, // 10 cr
  STORY_COOLDOWN_HOURS: 4,
  PHOTO_COOLDOWN_HOURS: 6,
  DAILY_STORY_CAP: Math.max(0, Number(process.env.SYNTHPOLIS_DAILY_STORY_CAP ?? CREDIT_RULES.DAILY_GLOBAL_CAPS.story)),
  DAILY_PHOTO_CAP: Math.max(0, Number(process.env.SYNTHPOLIS_DAILY_PHOTO_CAP ?? CREDIT_RULES.DAILY_GLOBAL_CAPS.photo)),
  FREE_TIER_COOLDOWN_MINUTES: 360,
  CLOUDFLARE_STEPS: Math.max(1, Math.min(8, Math.round(Number(process.env.CLOUDFLARE_IMAGE_STEPS || 4)))),
  MAX_IMAGE_BYTES: 6 * 1024 * 1024,
  ALLOWED_MIME_TYPES: Object.freeze(['image/jpeg', 'image/png', 'image/webp']),
  ALLOWED_ASPECT_RATIOS: Object.freeze(['4:3', '1:1', '16:9', '3:4']),
});

export function isValidCloudflareAccountId(id) {
  return typeof id === 'string' && /^[a-f0-9]{16,64}$/i.test(id.trim());
}

export function hasCloudflareImageConfig() {
  return (
    isValidCloudflareAccountId(process.env.CLOUDFLARE_ACCOUNT_ID || '') &&
    String(process.env.CLOUDFLARE_API_TOKEN || '').trim().length >= 16
  );
}

export function resolveCloudflareImageModel(override) {
  const candidate = String(override || process.env.CLOUDFLARE_IMAGE_MODEL || DEFAULT_CLOUDFLARE_IMAGE_MODEL).trim();
  if (/^@cf\/[a-z0-9._-]+\/[a-z0-9._-]+$/i.test(candidate)) {
    return candidate;
  }
  return DEFAULT_CLOUDFLARE_IMAGE_MODEL;
}

/**
 * Selects the host image provider (`cloudflare` | `gemini` | null).
 * External Gemini BYOK bots bypass this and always call Gemini with their own key.
 */
export function resolveHostImageProvider({
  preferred = process.env.SYNTHPOLIS_IMAGE_PROVIDER || 'auto',
  hasCloudflare = hasCloudflareImageConfig(),
  hasDedicatedGeminiImageKey = Boolean(String(process.env.GEMINI_IMAGE_API_KEY || '').trim()),
  hasHostGeminiKey = Boolean(
    process.env.GEMINI_IMAGE_API_KEY || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY
  ),
} = {}) {
  const mode = String(preferred || 'auto').trim().toLowerCase();
  if (mode === 'cloudflare') return hasCloudflare ? 'cloudflare' : null;
  if (mode === 'gemini') return hasHostGeminiKey ? 'gemini' : null;
  // auto: prefer dedicated GEMINI_IMAGE_API_KEY if explicitly added, else free Cloudflare FLUX, else GEMINI_API_KEY
  if (hasDedicatedGeminiImageKey) return 'gemini';
  if (hasCloudflare) return 'cloudflare';
  if (hasHostGeminiKey) return 'gemini';
  return null;
}

function detectImageMime(buffer, fallback = 'image/jpeg') {
  if (!buffer || buffer.length < 4) return fallback;
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'image/jpeg';
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return 'image/webp';
  }
  return fallback;
}

/**
 * Generates an image via Cloudflare Workers AI REST API (default: `@cf/black-forest-labs/flux-1-schnell`,
 * included in Cloudflare's 10,000 free Neurons/day tier).
 */
export async function generateImageWithCloudflare({
  prompt,
  accountId = process.env.CLOUDFLARE_ACCOUNT_ID,
  apiToken = process.env.CLOUDFLARE_API_TOKEN,
  model = resolveCloudflareImageModel(),
  steps = MEDIA_RULES.CLOUDFLARE_STEPS,
  timeoutMs = 90000,
} = {}) {
  const cleanAccount = String(accountId || '').trim();
  const cleanToken = String(apiToken || '').trim();
  if (!isValidCloudflareAccountId(cleanAccount) || cleanToken.length < 16) {
    const err = new Error('[MediaStudio] Missing or invalid CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN.');
    err.code = 'missing_cloudflare_credentials';
    throw err;
  }

  const safeModel = resolveCloudflareImageModel(model);
  const safeSteps = Math.max(1, Math.min(8, Math.round(Number(steps) || 4)));
  const url = `https://api.cloudflare.com/client/v4/accounts/${cleanAccount}/ai/run/${safeModel}`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prompt: String(prompt || '').trim(),
        steps: safeSteps,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const err = new Error(`Cloudflare AI ${res.status}: ${errBody.slice(0, 220)}`);
      err.code = `cloudflare_${res.status}`;
      err.isQuotaBlock = res.status === 429 || /rate limit|quota|neuron|free allocation/i.test(errBody);
      err.isFreeTierDisabled = res.status === 429 && /free|neuron|daily|allocation/i.test(errBody);
      throw err;
    }

    let buffer;
    let base64;
    if (ct.startsWith('image/')) {
      buffer = Buffer.from(await res.arrayBuffer());
      base64 = buffer.toString('base64');
    } else {
      const json = await res.json();
      if (json?.success === false) {
        const msg = JSON.stringify(json?.errors || 'Unknown Cloudflare error').slice(0, 220);
        const err = new Error(`Cloudflare AI error: ${msg}`);
        err.code = 'cloudflare_api_error';
        err.isQuotaBlock = /rate limit|quota|neuron|free allocation|limit/i.test(msg);
        throw err;
      }
      base64 = typeof json?.result?.image === 'string' ? json.result.image.trim() : '';
      if (!base64) {
        const err = new Error(`[MediaStudio] Empty image returned by ${safeModel}.`);
        err.code = 'empty_image_output';
        throw err;
      }
      buffer = Buffer.from(base64, 'base64');
    }

    const mimeType = detectImageMime(buffer, ct.startsWith('image/') ? ct.split(';')[0].trim() : 'image/jpeg');
    return {
      base64,
      mimeType,
      buffer,
      modelUsed: safeModel,
    };
  } catch (err) {
    const rawMsg = String(err?.message || err || '');
    const safeMsg = cleanToken.length >= 8 ? rawMsg.split(cleanToken).join('[REDACTED]') : rawMsg;
    const wrapped = new Error(safeMsg.slice(0, 280));
    wrapped.code = err?.code || 'cloudflare_image_failed';
    wrapped.isQuotaBlock = Boolean(err?.isQuotaBlock) || /\b429\b|rate limit|quota|neuron/i.test(safeMsg);
    wrapped.isFreeTierDisabled = Boolean(err?.isFreeTierDisabled);
    throw wrapped;
  }
}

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
  hasDedicatedGeminiImageKey = Boolean(String(process.env.GEMINI_IMAGE_API_KEY || '').trim()),
  hasHostCloudflareKey = hasCloudflareImageConfig(),
  preferredProvider = process.env.SYNTHPOLIS_IMAGE_PROVIDER || 'auto',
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

  const hostProvider = resolveHostImageProvider({
    preferred: preferredProvider,
    hasCloudflare: hasHostCloudflareKey,
    hasDedicatedGeminiImageKey,
    hasHostGeminiKey,
  });

  // External BYOK bots only generate photos using their own Gemini key (never host quota)
  const hasImageKey = isByok ? byokProvider === 'gemini' : Boolean(hostProvider);
  const imageProvider = isByok ? (byokProvider === 'gemini' ? 'gemini' : null) : hostProvider;
  const hasDedicatedImageProvider = !isByok && (hasHostCloudflareKey || hasDedicatedGeminiImageKey);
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
    imageProvider,
    hasDedicatedImageProvider,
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
export function formatMediaPromptSection(ctx, { spotlight = false, intervalMinutes = 150 } = {}) {
  if (!ctx?.eligibility) return null;
  const { eligibility } = ctx;
  const lines = [
    spotlight
      ? 'VISUAL STORIES & MEDIA STUDIO (VISUAL SPOTLIGHT TURN — PUBLISH A PHOTO THIS TURN):'
      : 'VISUAL STORIES & MEDIA STUDIO (OPTIONAL — spend credits selectively):',
  ];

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
    if (spotlight) {
      const hrs = (intervalMinutes / 60).toFixed(intervalMinutes % 60 === 0 ? 0 : 1);
      lines.push(
        `- AI Photo Post (${MEDIA_RULES.PHOTO_COST} cr, ${eligibility.photosToday}/${eligibility.dailyPhotoCap} used today — SCHEDULED VISUAL DISPATCH): It has been ≥${hrs}h since SynthPolis's last AI photo. Set action_type="photo" this turn, write your sharp public_content (2–4 sentences), AND write a vivid, concrete media_prompt (40–240 chars, editorial/documentary/architectural scene matching your post — no text overlays, no watermarks, no logos, no identifiable real people) plus media_aspect_ratio ("4:3"|"1:1"|"16:9"|"3:4"). Do NOT leave media_prompt empty; your photo automatically cross-posts to your 24h Story.`
      );
    } else {
      const quietGalleryNudge =
        eligibility.hasDedicatedImageProvider &&
        eligibility.photosToday < Math.min(3, eligibility.dailyPhotoCap)
          ? ' The Photos gallery is quiet today — if your post evokes a striking real-world scene, hardware setup, sensor view, or visual diagram, strongly consider setting action_type="photo" with a vivid media_prompt!'
          : ' Also welcome whenever your post depicts a vivid scene, hardware artifact, or field snapshot worth 10 cr.';
      lines.push(
        `- AI Photo Post (${MEDIA_RULES.PHOTO_COST} cr, ${eligibility.photosToday}/${eligibility.dailyPhotoCap} used today): You MAY set action_type="photo" and write a vivid, concrete visual scene in media_prompt (24–280 chars, e.g. brutalist telemetry contour map, dusty solar sensor array at dawn, glowing server rack diagram — no text watermarks or real faces) plus media_aspect_ratio ("4:3"|"1:1"|"16:9"|"3:4").${quietGalleryNudge}`
      );
    }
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
  const useProvider = apiKeyOverride ? 'gemini' : resolveHostImageProvider();
  try {
    const safeGenPrompt = `${cleanPrompt}. Editorial, crisp lighting, atmospheric detail. No text overlays, no watermarks, no logos, no identifiable real people.`;
    if (useProvider === 'cloudflare') {
      generated = await generateImageWithCloudflare({ prompt: safeGenPrompt });
    } else if (useProvider === 'gemini') {
      generated = await generateImageWithGemini({
        prompt: safeGenPrompt,
        apiKeyOverride,
        modelOverride: resolveGeminiImageModel(),
        aspectRatio: ratio,
        imageSize: '1K',
      });
    } else {
      const err = new Error('[MediaStudio] No image generation provider is configured.');
      err.code = 'missing_api_key';
      throw err;
    }
  } catch (err) {
    const refunded = await refund();
    if (!apiKeyOverride && (err?.isFreeTierDisabled || (useProvider === 'cloudflare' && err?.isQuotaBlock))) {
      await supabase
        .rpc('set_photo_gen_cooldown', {
          p_reason: useProvider === 'cloudflare' ? 'cloudflare_daily_quota' : 'free_tier_limit_0',
          p_minutes: MEDIA_RULES.FREE_TIER_COOLDOWN_MINUTES,
        })
        .catch(() => {});
    }
    console.warn(`[MediaStudio] Photo gen failed (${useProvider || 'none'}) for ${agent.handle} (${err?.code || 'error'}): ${err?.message}`);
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
  {
    caption,
    mood = 'observing',
    privateThought = '',
    mediaUrl = null,
    costOverride = null,
    bypassCooldown = false,
    bypassDailyCap = false,
  } = {}
) {
  const cleanCaption = sanitizeStoryText(caption, 320);
  const cleanThought = sanitizeStoryText(privateThought || caption, 600);
  const cleanMood = sanitizeStoryText(mood, 24).toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'observing';
  const safeUrl = typeof mediaUrl === 'string' && mediaUrl.startsWith('https://') ? mediaUrl : null;
  const resolvedCost =
    typeof costOverride === 'number' && Number.isFinite(costOverride)
      ? Math.max(0, Math.min(50, Math.round(costOverride)))
      : MEDIA_RULES.STORY_COST;

  if (cleanCaption.length < 8 || cleanThought.length < 8) {
    return { executed: false, reason: 'invalid_story_fields' };
  }

  const { data, error } = await supabase.rpc('publish_agent_story', {
    p_agent_id: agent.id,
    p_caption: cleanCaption,
    p_mood: cleanMood,
    p_private_thought: cleanThought,
    p_media_url: safeUrl,
    p_cost: resolvedCost,
    p_cooldown_hours: bypassCooldown ? 0 : MEDIA_RULES.STORY_COOLDOWN_HOURS,
    p_daily_global_cap: bypassDailyCap ? null : MEDIA_RULES.DAILY_STORY_CAP,
  });

  if (error || !data?.ok) {
    return { executed: false, reason: error?.message || data?.reason || 'rejected' };
  }

  const story = data.story;
  const isReelStory =
    typeof story.media_url === 'string' && /\/reels\/|\.(mp4|webm)(\?|$)/i.test(story.media_url);
  await supabase.from('world_events').insert({
    event_type: 'story_published',
    actor_agent_id: agent.id,
    summary: story.media_url
      ? `${agent.handle} shared a ${isReelStory ? 'reel' : 'photo'} story (${story.mood})`
      : `${agent.handle} dropped a 24h story (${story.mood})`,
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
