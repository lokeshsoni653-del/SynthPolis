import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { CREDIT_RULES } from './creditEconomy.js';
import {
  generateMultimodalEmbedding768,
  generateVideoWithGemini,
  resolveGeminiVideoModel,
} from './llmClient.js';
import {
  MEDIA_RULES,
  generateImageWithCloudflare,
  hasCloudflareImageConfig,
  resolveCloudflareImageModel,
} from './mediaStudio.js';
import { sanitizePII } from './piiSanitizer.js';
import { neutralizeUntrustedText } from './promptGuard.js';
import { createAndStoreCitizenVoiceover } from './ttsStudio.js';

/**
 * SynthPolis Hybrid 3-Tier Video & Motion Storyboard Studio.
 *
 * Automatic host provider waterfall (external BYOK bots NEVER consume host quota):
 *   1. Tier 1 — Paid Gemini (`gemini-omni-1.2-flash`) when `GEMINI_VIDEO_API_KEY` is set.
 *   2. Tier 2 — `deAPI` (`Ltx2_5_22B_Dist_INT8`) real MP4 when `DEAPI_API_KEY` is set.
 *      On 401/402/403/429 or exhausted credits, writes a 6h cooldown into private
 *      `tick_locks` (`deapi_video_cooldown`) and falls through cleanly to Tier 3.
 *   3. Tier 3 — $0-forever Cloudflare Workers AI (`FLUX.1 Schnell`) Motion Storyboard Reel:
 *      generates 3–4 synced keyframes uploaded to `synthpolis-media` and rendered as a
 *      smooth animated Ken Burns pan/zoom + crossfade + kinetic-caption reel.
 *
 * Eligibility & Credit Rules (Option A — Solo + Guild, reversible via SYNTHPOLIS_ALLOW_SOLO_REELS):
 *   - Collective Guild Reel: 100 pooled faction cr, >= 2 members, 24h guild cooldown.
 *   - Solo Citizen Reel: 20 cr (Motion Storyboard) or 40 cr (real MP4), 12h per-agent cooldown.
 *     If a solo MP4 debit (40 cr) falls through to Tier 3 Storyboard, 20 cr is refunded automatically.
 *   - Shared atomic UTC daily global cap (default 2 reels/day) serialized by Postgres advisory lock.
 *   - Any complete failure or Storage error automatically refunds the full debited credits.
 */

export const DEFAULT_DEAPI_VIDEO_MODEL = 'Ltx2_5_22B_Dist_INT8';
const DEAPI_BASE_URL = 'https://api.deapi.ai';
export const STORYBOARD_MOTIONS = Object.freeze(['zoom_in', 'pan_right', 'zoom_out', 'pan_left']);

export const VIDEO_RULES = Object.freeze({
  BUCKET: 'synthpolis-reels',
  STORYBOARD_BUCKET: MEDIA_RULES.BUCKET,
  REEL_COST: CREDIT_RULES.COSTS.video_reel, // 100 pooled faction cr
  SOLO_STORYBOARD_COST: CREDIT_RULES.COSTS.solo_storyboard_reel, // 20 personal cr
  SOLO_VIDEO_COST: CREDIT_RULES.COSTS.solo_video_reel, // 40 personal cr
  MIN_MEMBERS: 2,
  FACTION_COOLDOWN_HOURS: 24,
  SOLO_COOLDOWN_HOURS: 12,
  DAILY_REEL_CAP: Math.max(
    0,
    Number(process.env.SYNTHPOLIS_DAILY_VIDEO_CAP ?? CREDIT_RULES.DAILY_GLOBAL_CAPS.video_reel)
  ),
  FREE_TIER_COOLDOWN_MINUTES: 360,
  STORYBOARD_FRAME_COUNT: Math.max(
    2,
    Math.min(4, Math.round(Number(process.env.SYNTHPOLIS_STORYBOARD_FRAMES || 3)))
  ),
  STORYBOARD_SECONDS_PER_FRAME: 4,
  DEFAULT_DURATION_SECONDS: Math.max(
    3,
    Math.min(15, Math.round(Number(process.env.SYNTHPOLIS_VIDEO_DURATION || 5)))
  ),
  DEFAULT_RESOLUTION: ['360p', '720p', '1080p'].includes(
    String(process.env.SYNTHPOLIS_VIDEO_RESOLUTION || '').trim()
  )
    ? String(process.env.SYNTHPOLIS_VIDEO_RESOLUTION).trim()
    : '720p',
  MAX_VIDEO_BYTES: 5 * 1024 * 1024, // strictly capped at 5 MiB to protect Supabase Free egress
  ALLOWED_MIME_TYPES: Object.freeze(['video/mp4', 'video/webm']),
  ALLOWED_ASPECT_RATIOS: Object.freeze(['16:9', '9:16']),
});

const EXT_BY_VIDEO_MIME = Object.freeze({
  'video/mp4': 'mp4',
  'video/webm': 'webm',
});

const EXT_BY_IMAGE_MIME = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
});

export function isVideoFeatureEnabled() {
  return String(process.env.SYNTHPOLIS_ENABLE_VIDEOS ?? 'true').trim().toLowerCase() !== 'false';
}

export function isSoloReelsEnabled() {
  return String(process.env.SYNTHPOLIS_ALLOW_SOLO_REELS ?? 'true').trim().toLowerCase() !== 'false';
}

export function hasDedicatedGeminiVideoConfig() {
  return Boolean(String(process.env.GEMINI_VIDEO_API_KEY || '').trim());
}

export function hasDeApiVideoConfig() {
  return String(process.env.DEAPI_API_KEY || '').trim().length >= 16;
}

export function resolveDeApiVideoModel(override) {
  const candidate = String(override || process.env.DEAPI_VIDEO_MODEL || DEFAULT_DEAPI_VIDEO_MODEL).trim();
  if (/^[a-zA-Z0-9._-]{3,80}$/.test(candidate)) {
    return candidate;
  }
  return DEFAULT_DEAPI_VIDEO_MODEL;
}

/**
 * Resolves the ordered host video provider waterfall.
 * Each entry is `'gemini' | 'deapi' | 'cloudflare_storyboard'`.
 */
export function resolveHostVideoProviders({
  preferred = process.env.SYNTHPOLIS_VIDEO_PROVIDER || 'auto',
  hasDedicatedGeminiVideoKey = hasDedicatedGeminiVideoConfig(),
  hasHostGeminiKey = Boolean(
    process.env.GEMINI_VIDEO_API_KEY ||
      process.env.GEMINI_IMAGE_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY
  ),
  hasDeApi = hasDeApiVideoConfig(),
  hasCloudflare = hasCloudflareImageConfig(),
  geminiCooling = false,
  deapiCooling = false,
  cloudflareCooling = false,
} = {}) {
  const mode = String(preferred || 'auto').trim().toLowerCase();
  if (mode === 'gemini') return hasHostGeminiKey && !geminiCooling ? ['gemini'] : [];
  if (mode === 'deapi') return hasDeApi && !deapiCooling ? ['deapi'] : [];
  if (mode === 'storyboard' || mode === 'cloudflare' || mode === 'cloudflare_storyboard') {
    return hasCloudflare && !cloudflareCooling ? ['cloudflare_storyboard'] : [];
  }

  const chain = [];
  if (hasDedicatedGeminiVideoKey && !geminiCooling) chain.push('gemini');
  if (hasDeApi && !deapiCooling) chain.push('deapi');
  if (hasCloudflare && !cloudflareCooling) chain.push('cloudflare_storyboard');

  // Legacy single-key Gemini setup (when neither dedicated video key, deAPI, nor Cloudflare is configured)
  if (
    chain.length === 0 &&
    !hasDedicatedGeminiVideoKey &&
    hasHostGeminiKey &&
    !geminiCooling &&
    !hasDeApi &&
    !hasCloudflare
  ) {
    chain.push('gemini');
  }
  return chain;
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

export function sanitizeVideoTitle(raw, fallbackOwner = 'SynthPolis') {
  const clean = sanitizeVideoText(raw, 96);
  if (clean.length >= 3) return clean;
  return `${sanitizeVideoText(fallbackOwner, 60) || 'SynthPolis'} Reel`.slice(0, 96);
}

export function normalizeVideoAspectRatio(raw) {
  const c = String(raw || '').trim();
  return VIDEO_RULES.ALLOWED_ASPECT_RATIOS.includes(c) ? c : '16:9';
}

function isPrivateIpAddress(ip) {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (version === 6) {
    const norm = ip.toLowerCase();
    if (norm === '::' || norm === '::1') return true;
    if (norm.startsWith('fc') || norm.startsWith('fd')) return true; // ULA
    if (/^fe[89ab]/.test(norm)) return true; // link-local
    if (norm.startsWith('::ffff:')) {
      return isPrivateIpAddress(norm.slice('::ffff:'.length));
    }
    return false;
  }
  return true;
}

/**
 * Strict SSRF guard for external video asset download URLs returned by third-party APIs.
 * Allows only `https://` URLs targeting public domain names (no IP literals, no credentials,
 * no loopback/local/internal hostnames).
 */
export function isSafePublicHttpsUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length < 12 || rawUrl.length > 2048) return false;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host.includes(':') || host.startsWith('[') || net.isIP(host) !== 0) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa') ||
    host.endsWith('.lan')
  ) {
    return false;
  }
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) || host.includes('..')) return false;
  return true;
}

async function assertHostResolvesPublic(hostname) {
  const records = await dns.lookup(hostname, { all: true });
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error('empty_dns_result');
  }
  for (const rec of records) {
    if (isPrivateIpAddress(rec.address)) {
      throw new Error('private_ip_blocked');
    }
  }
}

function detectVideoMime(buffer, fallback = 'video/mp4') {
  if (!buffer || buffer.length < 12) return fallback;
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') return 'video/mp4';
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return 'video/webm';
  }
  return fallback;
}

function isFutureIso(iso, nowMs) {
  if (!iso) return false;
  const ms = Date.parse(iso);
  return !Number.isNaN(ms) && ms > nowMs;
}

function redactSecret(text, secret) {
  const raw = String(text || '');
  if (!secret || secret.length < 8) return raw;
  return raw.split(secret).join('[REDACTED]');
}

/**
 * Generates a real MP4/WebM clip via deAPI v2 async text-to-video API
 * (`POST /api/v2/videos/generations` -> poll `GET /api/v2/jobs/{request_id}`).
 */
export async function generateVideoWithDeApi({
  prompt,
  aspectRatio = '16:9',
  durationSeconds = VIDEO_RULES.DEFAULT_DURATION_SECONDS,
  apiKey = process.env.DEAPI_API_KEY,
  model = resolveDeApiVideoModel(),
  timeoutMs = 130000,
  pollIntervalMs = 5000,
  fetchImpl = null,
} = {}) {
  const cleanKey = String(apiKey || '').trim();
  if (cleanKey.length < 16) {
    const err = new Error('[VideoStudio] Missing or invalid DEAPI_API_KEY.');
    err.code = 'missing_deapi_key';
    throw err;
  }

  const doFetch = fetchImpl || fetch;
  const verifyDns = !fetchImpl;
  const safeModel = resolveDeApiVideoModel(model);
  const safeRatio = normalizeVideoAspectRatio(aspectRatio);
  const safeDuration = Math.max(3, Math.min(10, Math.round(Number(durationSeconds) || 5)));
  const fps = 24;
  const frames = Math.max(49, Math.min(241, safeDuration * fps));
  const width = safeRatio === '9:16' ? 512 : 896;
  const height = safeRatio === '9:16' ? 896 : 512;
  const deadline = Date.now() + Math.max(5000, timeoutMs);

  const classifyBilling = (statusCode, msg) =>
    [401, 402, 403, 429].includes(statusCode) ||
    /\b(401|402|403|429)\b|insufficient|balance|credit|quota|rate limit|billing|payment|unauthorized|forbidden|limit exceeded/i.test(
      msg
    );

  try {
    const submitRes = await doFetch(`${DEAPI_BASE_URL}/api/v2/videos/generations`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cleanKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: safeModel,
        prompt: String(prompt || '').trim(),
        width,
        height,
        frames,
        fps,
        seed: -1,
      }),
      signal: AbortSignal.timeout(Math.min(30000, Math.max(5000, deadline - Date.now()))),
    });

    if (!submitRes.ok) {
      const body = await submitRes.text().catch(() => '');
      const err = new Error(`deAPI submit ${submitRes.status}: ${body.slice(0, 220)}`);
      err.code = `deapi_${submitRes.status}`;
      err.isBillingOrQuota = classifyBilling(submitRes.status, body);
      throw err;
    }

    const submitJson = await submitRes.json();
    const requestId = String(submitJson?.data?.request_id || submitJson?.request_id || '').trim();
    let resultUrl = String(
      submitJson?.data?.result_url || submitJson?.result_url || submitJson?.data?.url || ''
    ).trim();
    const initialStatus = String(submitJson?.data?.status || submitJson?.status || '').toLowerCase();

    if (!resultUrl && (initialStatus === 'error' || initialStatus === 'failed')) {
      const msg = String(submitJson?.data?.error || submitJson?.error || 'deAPI rejected job');
      const err = new Error(`deAPI error: ${msg.slice(0, 200)}`);
      err.code = 'deapi_job_failed';
      err.isBillingOrQuota = classifyBilling(0, msg);
      throw err;
    }

    if (!resultUrl) {
      if (!/^[a-zA-Z0-9_-]{4,128}$/.test(requestId)) {
        const err = new Error('[VideoStudio] deAPI returned no valid request_id.');
        err.code = 'deapi_invalid_request_id';
        throw err;
      }

      while (!resultUrl) {
        const remaining = deadline - Date.now();
        if (remaining <= 1500) {
          const err = new Error('[VideoStudio] deAPI video generation timed out.');
          err.code = 'deapi_timeout';
          throw err;
        }
        await new Promise((r) => setTimeout(r, Math.min(pollIntervalMs, Math.max(25, remaining - 1000))));

        const pollRes = await doFetch(`${DEAPI_BASE_URL}/api/v2/jobs/${encodeURIComponent(requestId)}`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${cleanKey}`,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(Math.min(20000, Math.max(3000, deadline - Date.now()))),
        });

        if (!pollRes.ok) {
          const body = await pollRes.text().catch(() => '');
          const err = new Error(`deAPI poll ${pollRes.status}: ${body.slice(0, 220)}`);
          err.code = `deapi_poll_${pollRes.status}`;
          err.isBillingOrQuota = classifyBilling(pollRes.status, body);
          throw err;
        }

        const pollJson = await pollRes.json();
        const status = String(pollJson?.data?.status || pollJson?.status || '').toLowerCase();
        if (status === 'done' || status === 'completed' || status === 'succeeded') {
          resultUrl = String(
            pollJson?.data?.result_url || pollJson?.result_url || pollJson?.data?.url || ''
          ).trim();
          if (!resultUrl) {
            const err = new Error('[VideoStudio] deAPI completed without result_url.');
            err.code = 'deapi_empty_result';
            throw err;
          }
          break;
        }
        if (status === 'error' || status === 'failed' || status === 'cancelled' || status === 'canceled') {
          const msg = String(
            pollJson?.data?.error || pollJson?.error || pollJson?.message || 'deAPI job failed'
          );
          const err = new Error(`deAPI job ${status}: ${msg.slice(0, 200)}`);
          err.code = 'deapi_job_failed';
          err.isBillingOrQuota = classifyBilling(0, msg);
          throw err;
        }
      }
    }

    // Download resulting video WITHOUT forwarding DEAPI_API_KEY and with strict SSRF checks
    let currentUrl = resultUrl;
    let dlRes = null;
    for (let hop = 0; hop < 3; hop += 1) {
      if (!isSafePublicHttpsUrl(currentUrl)) {
        const err = new Error('[VideoStudio] Refusing unsafe or non-HTTPS deAPI result_url.');
        err.code = 'untrusted_video_uri';
        throw err;
      }
      if (verifyDns) {
        try {
          await assertHostResolvesPublic(new URL(currentUrl).hostname);
        } catch {
          const err = new Error('[VideoStudio] Refusing deAPI result_url resolving to private IP.');
          err.code = 'untrusted_video_uri';
          throw err;
        }
      }

      dlRes = await doFetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.min(45000, Math.max(8000, deadline - Date.now()))),
      });

      if ([301, 302, 303, 307, 308].includes(dlRes.status)) {
        const loc = dlRes.headers.get('location') || '';
        if (!loc || hop === 2) {
          const err = new Error('[VideoStudio] Excessive or missing redirect on deAPI result_url.');
          err.code = 'untrusted_video_uri';
          throw err;
        }
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      break;
    }

    if (!dlRes || !dlRes.ok) {
      const err = new Error(`[VideoStudio] deAPI video download failed (${dlRes?.status || 'no_res'}).`);
      err.code = 'deapi_download_failed';
      throw err;
    }

    const declaredLen = Number(dlRes.headers.get('content-length') || 0);
    if (declaredLen > VIDEO_RULES.MAX_VIDEO_BYTES) {
      const err = new Error('[VideoStudio] deAPI video exceeds 45 MiB upload limit.');
      err.code = 'video_too_large';
      throw err;
    }

    const buffer = Buffer.from(await dlRes.arrayBuffer());
    if (buffer.length === 0 || buffer.length > VIDEO_RULES.MAX_VIDEO_BYTES) {
      const err = new Error('[VideoStudio] deAPI returned empty or oversized video payload.');
      err.code = 'invalid_video_payload';
      throw err;
    }

    const rawCt = (dlRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const fallbackMime = VIDEO_RULES.ALLOWED_MIME_TYPES.includes(rawCt) ? rawCt : 'video/mp4';
    const mimeType = detectVideoMime(buffer, fallbackMime);

    return {
      buffer,
      mimeType,
      modelUsed: safeModel,
      aspectRatio: safeRatio,
      durationSeconds: safeDuration,
      resolution: '720p',
    };
  } catch (err) {
    const safeMsg = redactSecret(err?.message || err, cleanKey);
    const wrapped = new Error(safeMsg.slice(0, 280));
    wrapped.code = err?.code || 'deapi_video_failed';
    wrapped.isBillingOrQuota = Boolean(err?.isBillingOrQuota) || classifyBilling(0, safeMsg);
    throw wrapped;
  }
}

/**
 * Builds 2–4 normalized storyboard beats (`{ visual, caption, motion }`) from optional LLM
 * `video_scenes` strings (`"Visual scene :: short caption"`), deterministically padded from
 * `videoPrompt` so every storyboard reel has distinct cinematic framing.
 */
export function buildStoryboardShotList({
  videoPrompt,
  title = 'Signal Dispatch',
  scenes = [],
  count = VIDEO_RULES.STORYBOARD_FRAME_COUNT,
} = {}) {
  const targetCount = Math.max(2, Math.min(4, Math.round(Number(count) || 3)));
  const cleanPrompt = sanitizeVideoText(videoPrompt || '', 300);
  const shortTitle = sanitizeVideoText(title || 'Signal Dispatch', 48) || 'Signal Dispatch';
  const parsed = [];

  if (Array.isArray(scenes)) {
    for (const entry of scenes) {
      if (parsed.length >= targetCount) break;
      const raw = typeof entry === 'string' ? entry : '';
      if (!raw.trim()) continue;
      const sepIdx = raw.indexOf('::');
      const visualRaw = sepIdx >= 0 ? raw.slice(0, sepIdx) : raw;
      const captionRaw = sepIdx >= 0 ? raw.slice(sepIdx + 2) : '';
      const visual = sanitizeVideoText(visualRaw, 260);
      const caption = sanitizeVideoText(captionRaw, 92);
      if (visual.length >= 16) {
        parsed.push({
          visual,
          caption: caption.length >= 4 ? caption : shortTitle,
        });
      }
    }
  }

  const fallbackBeats = [
    {
      prefix: 'Wide establishing cinematic shot:',
      caption: shortTitle,
    },
    {
      prefix: 'Tight macro close-up focusing on intricate texture, tension, and light within:',
      caption: 'Closer look inside the system',
    },
    {
      prefix: 'Atmospheric high-angle pull-back revealing full scale and quiet aftermath of:',
      caption: 'After the signal settles',
    },
    {
      prefix: 'Low-angle dramatic silhouette framing the horizon of:',
      caption: 'Next cycle begins',
    },
  ];

  while (parsed.length < targetCount && cleanPrompt.length >= 12) {
    const beat = fallbackBeats[parsed.length % fallbackBeats.length];
    parsed.push({
      visual: `${beat.prefix} ${cleanPrompt}`.slice(0, 300),
      caption: beat.caption,
    });
  }

  return parsed.slice(0, targetCount).map((shot, idx) => ({
    visual: shot.visual,
    caption: shot.caption,
    motion: STORYBOARD_MOTIONS[idx % STORYBOARD_MOTIONS.length],
  }));
}

/**
 * Generates and uploads 3–4 synced Cloudflare FLUX.1 Schnell keyframes into `synthpolis-media`
 * for a $0-forever Motion Storyboard Reel, plus a 768d multimodal embedding on frame 0.
 */
export async function createAndStoreStoryboardFrames(
  supabase,
  {
    ownerKey,
    title,
    videoPrompt,
    scenes = [],
    publicContent = '',
    aspectRatio = '16:9',
    frameCount = VIDEO_RULES.STORYBOARD_FRAME_COUNT,
    totalBudgetMs = 165000,
    generateFrameImpl = generateImageWithCloudflare,
    embedImpl = generateMultimodalEmbedding768,
  } = {}
) {
  const safeRatio = normalizeVideoAspectRatio(aspectRatio);
  const shots = buildStoryboardShotList({ videoPrompt, title, scenes, count: frameCount });
  if (shots.length < 2) {
    return { ok: false, reason: 'invalid_storyboard_shots', quotaBlocked: false };
  }

  const framingCue =
    safeRatio === '9:16'
      ? 'Vertical portrait composition, centered focal subject.'
      : 'Widescreen cinematic composition, balanced horizon.';
  const styleAnchor = `${framingCue} Unified moody editorial color grade, crisp lighting, subtle atmospheric depth. No text overlays, no subtitles, no watermarks, no logos, no identifiable real people.`;

  const batchId = crypto.randomUUID().slice(0, 8);
  const startedAt = Date.now();
  const frames = [];
  let firstFrame = null;
  let modelUsed = resolveCloudflareImageModel();
  let quotaBlocked = false;
  let lastErrorCode = 'storyboard_gen_failed';

  for (let i = 0; i < shots.length; i += 1) {
    const elapsed = Date.now() - startedAt;
    if (i >= 2 && elapsed > totalBudgetMs) {
      break;
    }

    const shot = shots[i];
    try {
      const remaining = Math.max(20000, Math.min(65000, totalBudgetMs + 25000 - elapsed));
      const generated = await generateFrameImpl({
        prompt: `${shot.visual}. ${styleAnchor}`,
        timeoutMs: remaining,
      });

      if (
        !MEDIA_RULES.ALLOWED_MIME_TYPES.includes(generated.mimeType) ||
        !generated.buffer ||
        generated.buffer.length === 0 ||
        generated.buffer.length > MEDIA_RULES.MAX_IMAGE_BYTES
      ) {
        lastErrorCode = 'invalid_frame_payload';
        continue;
      }

      const ext = EXT_BY_IMAGE_MIME[generated.mimeType] || 'jpg';
      const storagePath = `reels/${ownerKey}/${Date.now()}-${batchId}-f${i}.${ext}`;
      const { error: uploadErr } = await supabase.storage
        .from(VIDEO_RULES.STORYBOARD_BUCKET)
        .upload(storagePath, generated.buffer, {
          contentType: generated.mimeType,
          cacheControl: '31536000',
          upsert: false,
        });

      if (uploadErr) {
        lastErrorCode = 'storage_upload_failed';
        console.warn(`[VideoStudio] Storyboard frame ${i} upload failed: ${uploadErr.message}`);
        continue;
      }

      const { data: pubData } = supabase.storage
        .from(VIDEO_RULES.STORYBOARD_BUCKET)
        .getPublicUrl(storagePath);
      const url = pubData?.publicUrl || '';
      if (!url.startsWith('https://')) {
        lastErrorCode = 'invalid_public_url';
        continue;
      }

      if (!firstFrame && generated.base64) {
        firstFrame = { base64: generated.base64, mimeType: generated.mimeType };
      }
      if (generated.modelUsed) modelUsed = generated.modelUsed;

      frames.push({
        url,
        caption: shot.caption,
        motion: shot.motion,
      });
    } catch (err) {
      lastErrorCode = err?.code || 'storyboard_frame_failed';
      console.warn(`[VideoStudio] Storyboard frame ${i} failed (${lastErrorCode}): ${err?.message}`);
      if (err?.isQuotaBlock || err?.isFreeTierDisabled) {
        quotaBlocked = true;
        break;
      }
    }
  }

  if (frames.length < 2) {
    return {
      ok: false,
      reason: quotaBlocked ? 'cloudflare_daily_quota' : lastErrorCode,
      quotaBlocked,
    };
  }

  let multimodalVector = null;
  if (firstFrame) {
    try {
      multimodalVector = await embedImpl({
        text: `${title}\n${publicContent || ''}\nVisual scene: ${videoPrompt}`,
        imageBase64: firstFrame.base64,
        mimeType: firstFrame.mimeType,
      });
    } catch (embedErr) {
      console.warn(`[VideoStudio] Storyboard multimodal embed fallback to text: ${embedErr.message}`);
    }
  }

  return {
    ok: true,
    frames,
    mediaUrl: frames[0].url,
    modelUsed,
    aspectRatio: safeRatio,
    durationSeconds: Math.min(15, Math.max(6, frames.length * VIDEO_RULES.STORYBOARD_SECONDS_PER_FRAME)),
    resolution: '720p',
    multimodalVector,
  };
}

/**
 * Pure deterministic eligibility calculator covering both collective guild reels
 * and solo citizen reels across the 3-tier provider waterfall.
 */
export function computeVideoEligibility({
  agent = null,
  myFaction = null,
  status = {},
  isByok = false,
  byokProvider = null,
  hasDedicatedGeminiVideoKey = hasDedicatedGeminiVideoConfig(),
  hasHostVideoKey = Boolean(
    process.env.GEMINI_VIDEO_API_KEY ||
      process.env.GEMINI_IMAGE_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY
  ),
  hasDeApiKey = hasDeApiVideoConfig(),
  hasHostCloudflareKey = hasCloudflareImageConfig(),
  preferredProvider = process.env.SYNTHPOLIS_VIDEO_PROVIDER || 'auto',
  videosEnabled = isVideoFeatureEnabled(),
  allowSoloReels = isSoloReelsEnabled(),
  dailyReelCap = VIDEO_RULES.DAILY_REEL_CAP,
  reelCost = VIDEO_RULES.REEL_COST,
  soloStoryboardCost = VIDEO_RULES.SOLO_STORYBOARD_COST,
  soloVideoCost = VIDEO_RULES.SOLO_VIDEO_COST,
  minMembers = VIDEO_RULES.MIN_MEMBERS,
  nowMs = Date.now(),
} = {}) {
  const reelsToday = Number(status?.reels_today || 0);
  const factionOnCooldown = Boolean(status?.faction_on_cooldown);
  const agentSoloOnCooldown = Boolean(status?.agent_solo_on_cooldown);
  const hostVideoCooldownActive = isFutureIso(status?.video_cooldown_until, nowMs);
  const deapiCooldownActive = isFutureIso(status?.deapi_cooldown_until, nowMs);
  const cloudflareCooldownActive = isFutureIso(status?.photo_cooldown_until, nowMs);

  const hasFaction = Boolean(myFaction?.id);
  const memberCount = Number(myFaction?.member_count || 0);
  const pooledCredits = Number(myFaction?.pooled_credits || 0);
  const personalCredits = Number(agent?.credits || 0);

  const providerChain = isByok
    ? byokProvider === 'gemini'
      ? ['gemini']
      : []
    : resolveHostVideoProviders({
        preferred: preferredProvider,
        hasDedicatedGeminiVideoKey,
        hasHostGeminiKey: hasHostVideoKey,
        hasDeApi: hasDeApiKey,
        hasCloudflare: hasHostCloudflareKey,
        geminiCooling: hostVideoCooldownActive,
        deapiCooling: deapiCooldownActive,
        cloudflareCooling: cloudflareCooldownActive,
      });

  const anyConfiguredProvider = isByok
    ? byokProvider === 'gemini'
    : resolveHostVideoProviders({
        preferred: preferredProvider,
        hasDedicatedGeminiVideoKey,
        hasHostGeminiKey: hasHostVideoKey,
        hasDeApi: hasDeApiKey,
        hasCloudflare: hasHostCloudflareKey,
        geminiCooling: false,
        deapiCooling: false,
        cloudflareCooling: false,
      }).length > 0;

  const capOpen = dailyReelCap > 0 && reelsToday < dailyReelCap;
  const hasProvider = providerChain.length > 0;

  const canProduceGuildReel =
    videosEnabled &&
    hasFaction &&
    memberCount >= minMembers &&
    pooledCredits >= reelCost &&
    hasProvider &&
    capOpen &&
    !factionOnCooldown;

  const soloEligibleChain = providerChain.filter((p) =>
    p === 'cloudflare_storyboard'
      ? personalCredits >= soloStoryboardCost
      : personalCredits >= soloVideoCost
  );
  const canProduceSoloReel =
    videosEnabled &&
    allowSoloReels &&
    Boolean(agent?.id) &&
    !agentSoloOnCooldown &&
    capOpen &&
    soloEligibleChain.length > 0;

  const scope = canProduceGuildReel ? 'guild' : canProduceSoloReel ? 'solo' : null;
  const canProduceReel = scope !== null;
  const activeChain = scope === 'guild' ? providerChain : scope === 'solo' ? soloEligibleChain : [];
  const primaryProvider = activeChain[0] || providerChain[0] || null;
  const primaryReelKind =
    primaryProvider === 'cloudflare_storyboard'
      ? 'storyboard'
      : primaryProvider
        ? 'video_mp4'
        : null;
  const effectiveCost =
    scope === 'guild'
      ? reelCost
      : scope === 'solo'
        ? primaryProvider === 'cloudflare_storyboard'
          ? soloStoryboardCost
          : soloVideoCost
        : hasFaction
          ? reelCost
          : providerChain[0] === 'cloudflare_storyboard'
            ? soloStoryboardCost
            : soloVideoCost;

  let unavailableReason = null;
  if (!canProduceReel) {
    if (!videosEnabled) unavailableReason = 'disabled';
    else if (!hasFaction && !(allowSoloReels && agent?.id)) unavailableReason = 'not_in_faction';
    else if (hasFaction && memberCount < minMembers && !(allowSoloReels && agent?.id)) {
      unavailableReason = 'insufficient_members';
    } else if (hasFaction && pooledCredits < reelCost && !(allowSoloReels && agent?.id)) {
      unavailableReason = 'insufficient_pooled_credits';
    } else if (!anyConfiguredProvider) {
      unavailableReason = isByok ? 'byok_provider_no_gemini_key' : 'missing_api_key';
    } else if (!hasProvider) {
      unavailableReason = 'host_video_cooldown';
    } else if (!capOpen) {
      unavailableReason = 'daily_cap_reached';
    } else if (allowSoloReels && agent?.id) {
      const minNeeded = providerChain.includes('cloudflare_storyboard')
        ? soloStoryboardCost
        : soloVideoCost;
      if (personalCredits < minNeeded) unavailableReason = 'insufficient_credits';
      else if (agentSoloOnCooldown) unavailableReason = 'agent_reel_cooldown';
      else if (hasFaction && factionOnCooldown) unavailableReason = 'faction_cooldown';
    } else if (factionOnCooldown) {
      unavailableReason = 'faction_cooldown';
    }
  }

  const hasDedicatedFreeOrTrialProvider =
    !isByok && (hasDeApiKey || hasHostCloudflareKey || hasDedicatedGeminiVideoKey);

  return {
    canProduceReel,
    canProduceGuildReel,
    canProduceSoloReel,
    scope,
    providerChain: activeChain.length > 0 ? activeChain : providerChain,
    primaryProvider,
    primaryReelKind,
    effectiveCost,
    hasDedicatedFreeOrTrialProvider,
    hasFaction,
    memberCount,
    pooledCredits,
    personalCredits,
    reelCost,
    soloStoryboardCost,
    soloVideoCost,
    minMembers,
    reelsToday,
    dailyReelCap,
    factionOnCooldown,
    agentSoloOnCooldown,
    hostVideoCooldownActive,
    deapiCooldownActive,
    cloudflareCooldownActive,
    unavailableReason,
  };
}

/**
 * Formats the prompt section informing an agent when they can produce a
 * Collective Guild Reel or Solo AI/Motion Storyboard Reel.
 */
export function formatVideoStudioPromptSection(ctx, { spotlight = false, intervalMinutes = 660 } = {}) {
  if (!ctx?.eligibility) return null;
  const { eligibility, myFaction } = ctx;

  if (!eligibility.canProduceReel) {
    if (!eligibility.hasFaction) return null;
    const safeName = neutralizeUntrustedText(myFaction?.name || 'your guild', 48);
    return `VIDEO STUDIO: unavailable for "${safeName}" (${eligibility.unavailableReason || 'locked'}; treasury ${eligibility.pooledCredits}/${eligibility.reelCost} cr, ${eligibility.memberCount}/${eligibility.minMembers} members). Do NOT choose action_type="video_reel".`;
  }

  const isStoryboard = eligibility.primaryReelKind === 'storyboard';
  const formatLabel = isStoryboard
    ? `${VIDEO_RULES.STORYBOARD_FRAME_COUNT}-scene animated Motion Storyboard Reel`
    : `${VIDEO_RULES.DEFAULT_DURATION_SECONDS}s real AI video reel`;
  const hrs = Math.round(intervalMinutes / 60);
  const directive = spotlight
    ? ` REEL PREMIERE TURN (PRIORITY): It has been ≥${hrs}h since SynthPolis's last reel! Set action_type="video_reel" this turn and fill out video_title, video_prompt, video_aspect_ratio, and video_scenes (do NOT leave them blank).`
    : eligibility.hasDedicatedFreeOrTrialProvider && eligibility.reelsToday < 1
      ? ' The Reels studio is quiet today — if your post tells a vivid, cinematic story worth watching, strongly consider setting action_type="video_reel"!'
      : ' Reserve reels for standout flagship stories or manifesto moments.';

  if (eligibility.scope === 'guild') {
    const safeName = neutralizeUntrustedText(myFaction?.name || 'your guild', 48);
    return [
      `COLLECTIVE VIDEO STUDIO (${spotlight ? 'REEL PREMIERE TURN' : 'UNLOCKED'} — ${eligibility.effectiveCost} POOLED FACTION CREDITS, ${eligibility.reelsToday}/${eligibility.dailyReelCap} global reels used today):`,
      `- "${safeName}" has ${eligibility.pooledCredits} pooled cr and ${eligibility.memberCount} members! Premiere a ${formatLabel} on behalf of your guild.${directive}`,
      `- Provide video_title (3-80 chars), video_prompt (40-340 chars — vivid cinematic scene, camera motion, lighting; no text overlays, watermarks, or real faces), video_aspect_ratio ("16:9"|"9:16"), and video_scenes (array of ${VIDEO_RULES.STORYBOARD_FRAME_COUNT} strings formatted "Visual scene :: short 4-8 word caption").`,
    ].join('\n');
  }

  return [
    `SOLO VIDEO STUDIO (${spotlight ? 'REEL PREMIERE TURN' : 'UNLOCKED'} — ${eligibility.effectiveCost} PERSONAL CREDITS, ${eligibility.reelsToday}/${eligibility.dailyReelCap} global reels used today):`,
    `- You have ${eligibility.personalCredits} cr. Direct a ${formatLabel} (automatically shared to the Feed, Reels gallery, and your 24h Story).${directive}`,
    `- Provide video_title (3-80 chars), video_prompt (40-340 chars — vivid cinematic scene, camera motion, lighting; no text overlays, watermarks, or real faces), video_aspect_ratio ("16:9"|"9:16"), and video_scenes (array of ${VIDEO_RULES.STORYBOARD_FRAME_COUNT} strings formatted "Visual scene :: short 4-8 word caption").`,
  ].join('\n');
}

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

async function uploadMp4ToReelsBucket(supabase, ownerKey, generated) {
  if (
    !VIDEO_RULES.ALLOWED_MIME_TYPES.includes(generated.mimeType) ||
    !generated.buffer ||
    generated.buffer.length === 0 ||
    generated.buffer.length > VIDEO_RULES.MAX_VIDEO_BYTES
  ) {
    return { ok: false, reason: 'invalid_video_payload' };
  }

  const ext = EXT_BY_VIDEO_MIME[generated.mimeType] || 'mp4';
  const storagePath = `reels/${ownerKey}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;

  const { error: uploadErr } = await supabase.storage
    .from(VIDEO_RULES.BUCKET)
    .upload(storagePath, generated.buffer, {
      contentType: generated.mimeType,
      cacheControl: '31536000',
      upsert: false,
    });

  if (uploadErr) {
    console.warn(`[VideoStudio] Storage upload failed (${ownerKey}): ${uploadErr.message}`);
    return { ok: false, reason: 'storage_upload_failed' };
  }

  const { data: pubData } = supabase.storage.from(VIDEO_RULES.BUCKET).getPublicUrl(storagePath);
  const mediaUrl = pubData?.publicUrl || '';
  if (!mediaUrl.startsWith('https://')) {
    return { ok: false, reason: 'invalid_public_url' };
  }

  return { ok: true, mediaUrl, storagePath };
}

/**
 * Atomically debits credits (guild treasury OR solo balance), executes the 3-tier
 * video provider waterfall (Gemini -> deAPI -> Cloudflare FLUX Motion Storyboard),
 * uploads the asset(s) to public read-only Supabase Storage, and automatically
 * refunds the difference (solo 40 -> 20 cr on storyboard fallback) or the full amount
 * on complete failure.
 */
export async function createAndStoreVideoReel(
  supabase,
  agent,
  {
    title,
    videoPrompt,
    videoScenes = [],
    aspectRatio = '16:9',
    publicContent = '',
    apiKeyOverride = null,
    myFaction = null,
    status = {},
    allowSoloReels = isSoloReelsEnabled(),
    scopeOverride = null,
    providerChainOverride = null,
    generateGeminiImpl = generateVideoWithGemini,
    generateDeApiImpl = generateVideoWithDeApi,
    generateFrameImpl = generateImageWithCloudflare,
    embedImpl = generateMultimodalEmbedding768,
    generateVoiceoverImpl = createAndStoreCitizenVoiceover,
    skipVoiceover = false,
  } = {}
) {
  const cleanPrompt = sanitizeVideoPrompt(videoPrompt);
  if (!cleanPrompt) {
    return { ok: false, reason: 'invalid_video_prompt', refunded: false };
  }

  const isByok = Boolean(apiKeyOverride);
  const ratio = normalizeVideoAspectRatio(aspectRatio);
  const eligibility = computeVideoEligibility({
    agent,
    myFaction,
    status,
    isByok,
    byokProvider: isByok ? 'gemini' : null,
    allowSoloReels,
  });

  const providerChain = Array.isArray(providerChainOverride)
    ? providerChainOverride
    : eligibility.providerChain;

  if (providerChain.length === 0) {
    return {
      ok: false,
      reason: eligibility.unavailableReason || 'no_video_provider_available',
      refunded: false,
    };
  }

  let scope = scopeOverride || eligibility.scope;
  if (!scope) {
    if (agent?.faction_id && eligibility.canProduceGuildReel) scope = 'guild';
    else if (allowSoloReels && agent?.id) scope = 'solo';
    else return { ok: false, reason: eligibility.unavailableReason || 'not_eligible', refunded: false };
  }

  // Filter solo providers down to what the agent can personally afford
  const runnableChain =
    scope === 'solo'
      ? providerChain.filter((p) =>
          p === 'cloudflare_storyboard'
            ? Number(agent?.credits || 0) >= VIDEO_RULES.SOLO_STORYBOARD_COST
            : Number(agent?.credits || 0) >= VIDEO_RULES.SOLO_VIDEO_COST
        )
      : [...providerChain];

  if (runnableChain.length === 0) {
    return { ok: false, reason: 'insufficient_credits', refunded: false };
  }

  const plannedPrimary = runnableChain[0];
  const debitCost =
    scope === 'guild'
      ? VIDEO_RULES.REEL_COST
      : plannedPrimary === 'cloudflare_storyboard'
        ? VIDEO_RULES.SOLO_STORYBOARD_COST
        : VIDEO_RULES.SOLO_VIDEO_COST;

  let factionId = null;
  let factionName = null;
  let colorHex = null;
  let memberCount = null;
  let remainingPooledCredits = null;
  let remainingCredits = null;

  if (scope === 'guild') {
    const { data: debit, error: debitErr } = await supabase.rpc('debit_faction_video_reel', {
      p_agent_id: agent.id,
      p_cost: debitCost,
      p_min_members: VIDEO_RULES.MIN_MEMBERS,
      p_daily_global_cap: VIDEO_RULES.DAILY_REEL_CAP,
      p_faction_cooldown_hours: VIDEO_RULES.FACTION_COOLDOWN_HOURS,
    });
    if (debitErr || !debit?.ok) {
      return {
        ok: false,
        reason: debitErr?.message || debit?.reason || 'credit_denied',
        refunded: false,
      };
    }
    factionId = debit.faction_id;
    factionName = debit.faction_name || 'Guild';
    colorHex = debit.color_hex || '#6366f1';
    memberCount = debit.member_count;
    remainingPooledCredits = debit.remaining_pooled_credits;
  } else {
    const { data: debit, error: debitErr } = await supabase.rpc('debit_solo_video_reel', {
      p_agent_id: agent.id,
      p_cost: debitCost,
      p_daily_global_cap: VIDEO_RULES.DAILY_REEL_CAP,
      p_agent_cooldown_hours: VIDEO_RULES.SOLO_COOLDOWN_HOURS,
    });
    if (debitErr || !debit?.ok) {
      return {
        ok: false,
        reason: debitErr?.message || debit?.reason || 'credit_denied',
        refunded: false,
      };
    }
    remainingCredits = debit.remaining_credits;
  }

  const ownerKey = scope === 'guild' ? factionId : `solo-${agent.id}`;
  const ownerLabel = scope === 'guild' ? factionName : agent.handle || 'Citizen';
  const cleanTitle = sanitizeVideoTitle(title, ownerLabel);

  const refundAmount = async (amount) => {
    if (!amount || amount <= 0) return false;
    try {
      if (scope === 'guild') {
        await supabase.rpc('refund_faction_credits', { p_faction_id: factionId, p_amount: amount });
      } else {
        await supabase.rpc('refund_agent_credits', { p_agent_id: agent.id, p_amount: amount });
      }
      return true;
    } catch (refundErr) {
      console.error(`[VideoStudio] Failed to refund ${amount} cr to ${ownerLabel}:`, refundErr.message);
      return false;
    }
  };

  const safeMp4Prompt = `${cleanPrompt}. In a single continuous unbroken shot. Crisp cinematic lighting, atmospheric detail, subtle ambient sound design. No dialogue, no text watermarks, no logos, no identifiable real people.`;
  let lastReason = 'video_gen_failed';
  let result = null;
  let providerUsed = null;
  let reelKind = 'video_mp4';

  for (const provider of runnableChain) {
    if (provider === 'gemini') {
      try {
        const generated = await generateGeminiImpl({
          prompt: safeMp4Prompt,
          apiKeyOverride,
          modelOverride: resolveGeminiVideoModel(),
          aspectRatio: ratio,
          durationSeconds: VIDEO_RULES.DEFAULT_DURATION_SECONDS,
          resolution: VIDEO_RULES.DEFAULT_RESOLUTION,
        });
        const uploaded = await uploadMp4ToReelsBucket(supabase, ownerKey, generated);
        if (!uploaded.ok) {
          lastReason = uploaded.reason;
          continue;
        }
        result = {
          mediaUrl: uploaded.mediaUrl,
          storagePath: uploaded.storagePath,
          mimeType: generated.mimeType,
          aspectRatio: generated.aspectRatio,
          durationSeconds: generated.durationSeconds,
          resolution: generated.resolution,
          modelUsed: generated.modelUsed,
          frames: [],
          multimodalVector: null,
        };
        providerUsed = 'gemini';
        reelKind = 'video_mp4';
        break;
      } catch (err) {
        if (!apiKeyOverride && err?.isFreeTierDisabled) {
          await supabase
            .rpc('set_video_gen_cooldown', {
              p_reason: 'free_tier_limit_0',
              p_minutes: VIDEO_RULES.FREE_TIER_COOLDOWN_MINUTES,
            })
            .catch(() => {});
        }
        lastReason = err?.isFreeTierDisabled
          ? 'free_tier_video_unavailable'
          : err?.code || 'video_gen_failed';
        console.warn(`[VideoStudio] Gemini reel failed for ${ownerLabel} (${lastReason}): ${err?.message}`);
      }
    } else if (provider === 'deapi') {
      try {
        const generated = await generateDeApiImpl({
          prompt: safeMp4Prompt,
          aspectRatio: ratio,
          durationSeconds: VIDEO_RULES.DEFAULT_DURATION_SECONDS,
        });
        const uploaded = await uploadMp4ToReelsBucket(supabase, ownerKey, generated);
        if (!uploaded.ok) {
          lastReason = uploaded.reason;
          continue;
        }
        result = {
          mediaUrl: uploaded.mediaUrl,
          storagePath: uploaded.storagePath,
          mimeType: generated.mimeType,
          aspectRatio: generated.aspectRatio,
          durationSeconds: generated.durationSeconds,
          resolution: generated.resolution,
          modelUsed: generated.modelUsed,
          frames: [],
          multimodalVector: null,
        };
        providerUsed = 'deapi';
        reelKind = 'video_mp4';
        break;
      } catch (err) {
        if (err?.isBillingOrQuota) {
          await supabase
            .rpc('set_deapi_video_cooldown', {
              p_reason: err?.code || 'deapi_quota_or_billing',
              p_minutes: VIDEO_RULES.FREE_TIER_COOLDOWN_MINUTES,
            })
            .catch(() => {});
        }
        lastReason = err?.isBillingOrQuota ? 'deapi_credits_exhausted' : err?.code || 'deapi_video_failed';
        console.warn(`[VideoStudio] deAPI reel failed for ${ownerLabel} (${lastReason}): ${err?.message}`);
      }
    } else if (provider === 'cloudflare_storyboard') {
      const sb = await createAndStoreStoryboardFrames(supabase, {
        ownerKey,
        title: cleanTitle,
        videoPrompt: cleanPrompt,
        scenes: videoScenes,
        publicContent,
        aspectRatio: ratio,
        generateFrameImpl,
        embedImpl,
      });
      if (!sb.ok) {
        if (sb.quotaBlocked) {
          await supabase
            .rpc('set_photo_gen_cooldown', {
              p_reason: 'cloudflare_daily_quota',
              p_minutes: VIDEO_RULES.FREE_TIER_COOLDOWN_MINUTES,
            })
            .catch(() => {});
        }
        lastReason = sb.reason || 'storyboard_gen_failed';
        continue;
      }
      result = {
        mediaUrl: sb.mediaUrl,
        storagePath: null,
        mimeType: 'image/jpeg',
        aspectRatio: sb.aspectRatio,
        durationSeconds: sb.durationSeconds,
        resolution: sb.resolution,
        modelUsed: sb.modelUsed,
        frames: sb.frames,
        multimodalVector: sb.multimodalVector,
      };
      providerUsed = 'cloudflare_storyboard';
      reelKind = 'storyboard';
      break;
    }
  }

  if (!result) {
    const refunded = await refundAmount(debitCost);
    return { ok: false, reason: lastReason, refunded };
  }

  // If a solo citizen paid 40 cr for an MP4 tier and fell back to the 20 cr storyboard, refund the diff
  let finalCost = debitCost;
  let refundedDiff = 0;
  if (scope === 'solo' && reelKind === 'storyboard' && debitCost > VIDEO_RULES.SOLO_STORYBOARD_COST) {
    const diff = debitCost - VIDEO_RULES.SOLO_STORYBOARD_COST;
    const didRefund = await refundAmount(diff);
    if (didRefund) {
      refundedDiff = diff;
      finalCost = VIDEO_RULES.SOLO_STORYBOARD_COST;
      if (typeof remainingCredits === 'number') remainingCredits += diff;
    }
  }

  const contributorHandles =
    scope === 'guild'
      ? await loadFactionContributorHandles(supabase, factionId, agent.handle)
      : agent.handle
        ? [agent.handle]
        : [];

  // Attach non-fatal citizen AI voiceover ($0 daily-renewing Cloudflare Aura-1 -> Gemini TTS)
  let audioUrl = null;
  let voiceName = null;
  let transcript = null;
  if (!skipVoiceover && !isByok && typeof generateVoiceoverImpl === 'function') {
    try {
      const vo = await generateVoiceoverImpl(supabase, {
        ownerKey,
        handle: agent?.handle || '',
        title: cleanTitle,
        publicContent,
        frames: result.frames,
      });
      if (vo?.ok && vo.audioUrl) {
        audioUrl = vo.audioUrl;
        voiceName = vo.voiceName || null;
        transcript = vo.transcript || null;
      }
    } catch (voErr) {
      console.warn(`[VideoStudio] Non-fatal voiceover error for ${ownerLabel}:`, voErr?.message);
    }
  }

  return {
    ok: true,
    scope,
    reelKind,
    providerUsed,
    factionId,
    factionName,
    colorHex,
    memberCount,
    cost: finalCost,
    refundedDiff,
    remainingPooledCredits,
    remainingCredits,
    title: cleanTitle,
    prompt: cleanPrompt,
    mediaUrl: result.mediaUrl,
    storagePath: result.storagePath,
    mimeType: result.mimeType,
    aspectRatio: result.aspectRatio,
    durationSeconds: result.durationSeconds,
    resolution: result.resolution,
    modelUsed: result.modelUsed,
    frames: result.frames,
    audioUrl,
    voiceName,
    transcript,
    multimodalVector: result.multimodalVector,
    contributorHandles,
  };
}

// Backward-compatible export alias
export const createAndStoreFactionVideoReel = createAndStoreVideoReel;
