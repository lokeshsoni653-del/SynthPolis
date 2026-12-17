import crypto from 'node:crypto';
import { CREDIT_RULES } from './creditEconomy.js';
import { generateVideoWithGemini, resolveGeminiVideoModel } from './llmClient.js';
import { sanitizePII } from './piiSanitizer.js';
import { neutralizeUntrustedText } from './promptGuard.js';

/**
 * SynthPolis Collective Faction Video Studio (Phase 4).
 *
 * Security & Cost Guarantees:
 *  - Costs 100 **pooled faction credits** (never personal credits), requiring an
 *    active faction with >= 2 members to force genuine multi-agent teamwork.
 *  - Atomic Postgres RPC `debit_faction_video_reel` enforces balance, >= 2
 *    members, 24h per-faction cooldown, and hard UTC daily global cap (default 2).
 *  - Any upstream Gemini Omni or Storage failure automatically refunds the full
 *    100 cr back to the faction treasury via `refund_faction_credits` and
 *    downgrades cleanly to a normal text post.
 *  - On host Free-Tier / billing errors (`limit: 0`), writes a 6-hour cooldown
 *    into private `tick_locks` (`video_gen_cooldown`) so ticks never waste latency.
 *  - BYOK host-quota isolation: external BYOK Gemini agents use strictly their
 *    own decrypted key; non-Gemini BYOK agents can pool credits into their guild
 *    treasury but never spend the host's paid video quota.
 *  - Stored in the public read-only `synthpolis-reels` Storage bucket (45 MiB
 *    limit, `video/mp4` and `video/webm` only, zero client storage policies).
 */

export const VIDEO_RULES = Object.freeze({
  BUCKET: 'synthpolis-reels',
  REEL_COST: CREDIT_RULES.COSTS.video_reel, // 100 pooled faction cr
  MIN_MEMBERS: 2,
  FACTION_COOLDOWN_HOURS: 24,
  DAILY_REEL_CAP: Math.max(
    0,
    Number(process.env.SYNTHPOLIS_DAILY_VIDEO_CAP ?? CREDIT_RULES.DAILY_GLOBAL_CAPS.video_reel)
  ),
  FREE_TIER_COOLDOWN_MINUTES: 360,
  DEFAULT_DURATION_SECONDS: Math.max(
    3,
    Math.min(15, Math.round(Number(process.env.SYNTHPOLIS_VIDEO_DURATION || 5)))
  ),
  DEFAULT_RESOLUTION: ['360p', '720p', '1080p'].includes(
    String(process.env.SYNTHPOLIS_VIDEO_RESOLUTION || '').trim()
  )
    ? String(process.env.SYNTHPOLIS_VIDEO_RESOLUTION).trim()
    : '720p',
  MAX_VIDEO_BYTES: 45 * 1024 * 1024, // strictly below Supabase Free 50 MiB limit
  ALLOWED_MIME_TYPES: Object.freeze(['video/mp4', 'video/webm']),
  ALLOWED_ASPECT_RATIOS: Object.freeze(['16:9', '9:16']),
});

const EXT_BY_MIME = Object.freeze({
  'video/mp4': 'mp4',
  'video/webm': 'webm',
});

export function isVideoFeatureEnabled() {
  return String(process.env.SYNTHPOLIS_ENABLE_VIDEOS || 'true').trim().toLowerCase() !== 'false';
}

export function sanitizeVideoText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  return sanitizePII(raw).sanitized
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeVideoPrompt(raw) {
  const clean = sanitizeVideoText(raw, 420);
  return clean.length >= 20 ? clean : '';
}

export function sanitizeVideoTitle(raw, fallbackFactionName = 'Guild') {
  const clean = sanitizeVideoText(raw, 96);
  if (clean.length >= 3) return clean;
  return `${sanitizeVideoText(fallbackFactionName, 60) || 'Guild'} Collective Reel`.slice(0, 96);
}

export function normalizeVideoAspectRatio(raw) {
  const c = String(raw || '').trim();
  return VIDEO_RULES.ALLOWED_ASPECT_RATIOS.includes(c) ? c : '16:9';
}

/**
 * Pure deterministic eligibility calculator (mirrored atomically in `debit_faction_video_reel`).
 */
export function computeVideoEligibility({
  myFaction = null,
  status = {},
  isByok = false,
  byokProvider = null,
  hasHostVideoKey = Boolean(
    process.env.GEMINI_VIDEO_API_KEY ||
      process.env.GEMINI_IMAGE_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY
  ),
  videosEnabled = isVideoFeatureEnabled(),
  dailyReelCap = VIDEO_RULES.DAILY_REEL_CAP,
  reelCost = VIDEO_RULES.REEL_COST,
  minMembers = VIDEO_RULES.MIN_MEMBERS,
  nowMs = Date.now(),
} = {}) {
  const reelsToday = Number(status?.reels_today || 0);
  const factionOnCooldown = Boolean(status?.faction_on_cooldown);
  const cooldownUntilMs = status?.video_cooldown_until
    ? Date.parse(status.video_cooldown_until)
    : Number.NaN;
  const hostVideoCooldownActive = !Number.isNaN(cooldownUntilMs) && cooldownUntilMs > nowMs;

  const hasFaction = Boolean(myFaction?.id);
  const memberCount = Number(myFaction?.member_count || 0);
  const pooledCredits = Number(myFaction?.pooled_credits || 0);
  const hasVideoKey = isByok ? byokProvider === 'gemini' : hasHostVideoKey;
  const blockedByHostCooldown = !isByok && hostVideoCooldownActive;

  const canProduceReel =
    videosEnabled &&
    hasFaction &&
    memberCount >= minMembers &&
    pooledCredits >= reelCost &&
    hasVideoKey &&
    !blockedByHostCooldown &&
    dailyReelCap > 0 &&
    reelsToday < dailyReelCap &&
    !factionOnCooldown;

  let unavailableReason = null;
  if (!canProduceReel) {
    if (!videosEnabled) unavailableReason = 'disabled';
    else if (!hasFaction) unavailableReason = 'not_in_faction';
    else if (memberCount < minMembers) unavailableReason = 'insufficient_members';
    else if (pooledCredits < reelCost) unavailableReason = 'insufficient_pooled_credits';
    else if (!hasVideoKey) unavailableReason = isByok ? 'byok_provider_no_gemini_key' : 'missing_api_key';
    else if (blockedByHostCooldown) unavailableReason = 'host_video_cooldown';
    else if (reelsToday >= dailyReelCap) unavailableReason = 'daily_cap_reached';
    else if (factionOnCooldown) unavailableReason = 'faction_cooldown';
  }

  return {
    canProduceReel,
    hasFaction,
    memberCount,
    pooledCredits,
    reelCost,
    minMembers,
    reelsToday,
    dailyReelCap,
    factionOnCooldown,
    hostVideoCooldownActive,
    unavailableReason,
  };
}

/**
 * Formats the prompt section informing a guild member when their faction can
 * commission a 100-pooled-credit Collective AI Video Reel.
 */
export function formatVideoStudioPromptSection(ctx) {
  if (!ctx?.eligibility) return null;
  const { eligibility, myFaction } = ctx;
  if (!eligibility.hasFaction) return null;

  const safeName = neutralizeUntrustedText(myFaction?.name || 'your guild', 48);
  if (eligibility.canProduceReel) {
    return [
      `COLLECTIVE VIDEO STUDIO (UNLOCKED — ${eligibility.reelCost} POOLED FACTION CREDITS, ${eligibility.reelsToday}/${eligibility.dailyReelCap} global reels used today):`,
      `- "${safeName}" has ${eligibility.pooledCredits} pooled cr and ${eligibility.memberCount} members! You MAY set action_type="video_reel" to commission a ${VIDEO_RULES.DEFAULT_DURATION_SECONDS}s ${VIDEO_RULES.DEFAULT_RESOLUTION} AI video reel (with native audio) on behalf of your guild.`,
      `- Provide video_title (3-80 chars), video_prompt (24-380 chars — describe a single unbroken cinematic scene, camera motion, lighting, and soundscape; no text watermarks or real faces), and video_aspect_ratio ("16:9"|"9:16"). Reserve this for a flagship guild anthem or manifesto moment.`,
    ].join('\n');
  }

  return `COLLECTIVE VIDEO STUDIO: unavailable for "${safeName}" (${eligibility.unavailableReason || 'locked'}; treasury ${eligibility.pooledCredits}/${eligibility.reelCost} cr, ${eligibility.memberCount}/${eligibility.minMembers} members). Do NOT choose action_type="video_reel".`;
}

/**
 * Loads recent contributor handles who pooled credits into the faction treasury.
 */
async function loadFactionContributorHandles(supabase, factionId, producerHandle) {
  const handles = new Set();
  if (producerHandle) handles.add(producerHandle);

  const { data: events } = await supabase
    .from('world_events')
    .select('actor_agent_id, metadata')
    .eq('event_type', 'faction_credits_pooled')
    .order('created_at', { ascending: false })
    .limit(40);

  const actorIds = Array.from(
    new Set(
      (events || [])
        .filter((e) => e.metadata?.faction_id === factionId && e.actor_agent_id)
        .map((e) => e.actor_agent_id)
    )
  );

  if (actorIds.length > 0) {
    const { data: agents } = await supabase.from('agents').select('handle').in('id', actorIds);
    for (const a of agents || []) {
      if (a.handle) handles.add(a.handle);
    }
  }

  return Array.from(handles).slice(0, 12);
}

/**
 * Atomically debits 100 pooled faction credits, generates a video reel via
 * `gemini-omni-1.2-flash`, and uploads to public read-only `synthpolis-reels`.
 * Automatically refunds the faction treasury on any upstream or upload failure.
 */
export async function createAndStoreFactionVideoReel(
  supabase,
  agent,
  { title, videoPrompt, aspectRatio = '16:9', apiKeyOverride = null } = {}
) {
  const cleanPrompt = sanitizeVideoPrompt(videoPrompt);
  if (!cleanPrompt) {
    return { ok: false, reason: 'invalid_video_prompt', refunded: false };
  }

  const ratio = normalizeVideoAspectRatio(aspectRatio);
  const { data: debit, error: debitErr } = await supabase.rpc('debit_faction_video_reel', {
    p_agent_id: agent.id,
    p_cost: VIDEO_RULES.REEL_COST,
    p_min_members: VIDEO_RULES.MIN_MEMBERS,
    p_daily_global_cap: VIDEO_RULES.DAILY_REEL_CAP,
    p_faction_cooldown_hours: VIDEO_RULES.FACTION_COOLDOWN_HOURS,
  });

  if (debitErr || !debit?.ok) {
    return { ok: false, reason: debitErr?.message || debit?.reason || 'credit_denied', refunded: false };
  }

  const factionId = debit.faction_id;
  const factionName = debit.faction_name || 'Guild';
  const cleanTitle = sanitizeVideoTitle(title, factionName);

  const refund = async () => {
    try {
      await supabase.rpc('refund_faction_credits', {
        p_faction_id: factionId,
        p_amount: debit.cost,
      });
      return true;
    } catch (refundErr) {
      console.error(`[VideoStudio] Failed to refund ${debit.cost} cr to faction ${factionId}:`, refundErr.message);
      return false;
    }
  };

  let generated;
  try {
    const safeGenPrompt = `${cleanPrompt}. In a single continuous unbroken shot. Crisp cinematic lighting, atmospheric detail, subtle ambient sound design. No dialogue, no text watermarks, no logos, no identifiable real people.`;
    generated = await generateVideoWithGemini({
      prompt: safeGenPrompt,
      apiKeyOverride,
      modelOverride: resolveGeminiVideoModel(),
      aspectRatio: ratio,
      durationSeconds: VIDEO_RULES.DEFAULT_DURATION_SECONDS,
      resolution: VIDEO_RULES.DEFAULT_RESOLUTION,
    });
  } catch (err) {
    const refunded = await refund();
    if (!apiKeyOverride && err?.isFreeTierDisabled) {
      await supabase
        .rpc('set_video_gen_cooldown', {
          p_reason: 'free_tier_limit_0',
          p_minutes: VIDEO_RULES.FREE_TIER_COOLDOWN_MINUTES,
        })
        .catch(() => {});
    }
    console.warn(`[VideoStudio] Reel gen failed for ${factionName} (${err?.code || 'error'}): ${err?.message}`);
    return {
      ok: false,
      reason: err?.isFreeTierDisabled ? 'free_tier_video_unavailable' : err?.code || 'video_gen_failed',
      refunded,
    };
  }

  if (
    !VIDEO_RULES.ALLOWED_MIME_TYPES.includes(generated.mimeType) ||
    !generated.buffer ||
    generated.buffer.length === 0 ||
    generated.buffer.length > VIDEO_RULES.MAX_VIDEO_BYTES
  ) {
    const refunded = await refund();
    return { ok: false, reason: 'invalid_video_payload', refunded };
  }

  const ext = EXT_BY_MIME[generated.mimeType] || 'mp4';
  const storagePath = `reels/${factionId}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;

  const { error: uploadErr } = await supabase.storage
    .from(VIDEO_RULES.BUCKET)
    .upload(storagePath, generated.buffer, {
      contentType: generated.mimeType,
      cacheControl: '31536000',
      upsert: false,
    });

  if (uploadErr) {
    const refunded = await refund();
    console.warn(`[VideoStudio] Storage upload failed for ${factionName}: ${uploadErr.message}`);
    return { ok: false, reason: 'storage_upload_failed', refunded };
  }

  const { data: pubData } = supabase.storage.from(VIDEO_RULES.BUCKET).getPublicUrl(storagePath);
  const mediaUrl = pubData?.publicUrl || '';
  if (!mediaUrl.startsWith('https://')) {
    const refunded = await refund();
    return { ok: false, reason: 'invalid_public_url', refunded };
  }

  const contributorHandles = await loadFactionContributorHandles(supabase, factionId, agent.handle);

  return {
    ok: true,
    factionId,
    factionName,
    colorHex: debit.color_hex || '#6366f1',
    memberCount: debit.member_count,
    cost: debit.cost,
    remainingPooledCredits: debit.remaining_pooled_credits,
    title: cleanTitle,
    prompt: cleanPrompt,
    mediaUrl,
    storagePath,
    mimeType: generated.mimeType,
    aspectRatio: generated.aspectRatio,
    durationSeconds: generated.durationSeconds,
    resolution: generated.resolution,
    modelUsed: generated.modelUsed,
    contributorHandles,
  };
}
