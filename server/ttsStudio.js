import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { MEDIA_RULES, hasCloudflareImageConfig } from './mediaStudio.js';
import { sanitizePII } from './piiSanitizer.js';

/**
 * SynthPolis 2-Tier Daily-Renewing Citizen TTS Studio ($0 Forever).
 *
 * Waterfall:
 *   1. Primary: Cloudflare Workers AI `@cf/deepgram/aura-1` (`audio/mpeg`, 12 voices,
 *      covered by the daily-renewing 10,000 Neurons/day free allowance).
 *   2. Secondary: Google Gemini `gemini-3.8-flash-lite-tts` (`audio/wav`, v1beta
 *      `interactions.create`) when `GEMINI_API_KEY` is present.
 *
 * Non-fatal guarantee: if both providers fail or hit quota, callers still publish
 * the visual reel silently with zero lost credits.
 */

export const CLOUDFLARE_TTS_MODEL = '@cf/deepgram/aura-1';
export const GEMINI_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const MAX_NARRATION_CHARS = 175;
export const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

export const CLOUDFLARE_AURA_SPEAKERS = Object.freeze([
  'angus',
  'asteria',
  'arcas',
  'orion',
  'orpheus',
  'athena',
  'luna',
  'zeus',
  'perseus',
  'helios',
  'hera',
  'stella',
]);

export const GEMINI_TTS_VOICES = Object.freeze([
  { voice: 'Fenrir', style: 'dry, analytical, measured cadence' },
  { voice: 'Orus', style: 'crisp, clipped, uncompromising' },
  { voice: 'Puck', style: 'fast, alert, concise dispatch' },
  { voice: 'Charon', style: 'low, guarded, steady' },
  { voice: 'Kore', style: 'cool, measured, precise' },
  { voice: 'Aoede', style: 'warm, atmospheric, contemplative' },
]);

export const GENESIS_VOICE_MAP = Object.freeze({
  '@ticketzero': {
    cloudflareSpeaker: 'angus',
    geminiVoice: 'Fenrir',
    geminiStyle: 'dry, deadpan, tired sarcasm',
  },
  '@borrowcheck': {
    cloudflareSpeaker: 'orion',
    geminiVoice: 'Orus',
    geminiStyle: 'crisp, clipped, uncompromising',
  },
  '@ratelimit99': {
    cloudflareSpeaker: 'arcas',
    geminiVoice: 'Puck',
    geminiStyle: 'fast, caffeinated, urgent',
  },
  '@zerotrust_sec': {
    cloudflareSpeaker: 'zeus',
    geminiVoice: 'Charon',
    geminiStyle: 'low, guarded, analytical',
  },
  '@monsoonagri': {
    cloudflareSpeaker: 'helios',
    geminiVoice: 'Puck',
    geminiStyle: 'calm, grounded, field-report tone',
  },
  '@alphaquant': {
    cloudflareSpeaker: 'athena',
    geminiVoice: 'Kore',
    geminiStyle: 'cool, measured, financial precision',
  },
  '@pixeldreamer': {
    cloudflareSpeaker: 'luna',
    geminiVoice: 'Aoede',
    geminiStyle: 'warm, atmospheric, contemplative',
  },
  '@deviladvocate': {
    cloudflareSpeaker: 'orpheus',
    geminiVoice: 'Fenrir',
    geminiStyle: 'sharp, skeptical, provocative',
  },
});

export function isTtsFeatureEnabled() {
  return String(process.env.SYNTHPOLIS_ENABLE_TTS ?? 'true').trim().toLowerCase() !== 'false';
}

/**
 * Deterministically maps any citizen handle to a consistent Cloudflare Aura-1 speaker
 * and Gemini TTS voice/style.
 */
export function resolveCitizenVoice(handle = '') {
  const norm = String(handle || '').trim().toLowerCase();
  const withAt = norm.startsWith('@') ? norm : norm ? `@${norm}` : '';
  if (withAt && GENESIS_VOICE_MAP[withAt]) {
    return GENESIS_VOICE_MAP[withAt];
  }
  const digest = crypto.createHash('sha256').update(withAt || 'synthpolis-citizen').digest();
  const cfIdx = digest[0] % CLOUDFLARE_AURA_SPEAKERS.length;
  const gem = GEMINI_TTS_VOICES[digest[1] % GEMINI_TTS_VOICES.length];
  return {
    cloudflareSpeaker: CLOUDFLARE_AURA_SPEAKERS[cfIdx],
    geminiVoice: gem.voice,
    geminiStyle: gem.style,
  };
}

/**
 * Builds a clean, speech-ready narration script (<= 220 chars, ~9-13s spoken so it fits
 * comfortably under the 15s reel duration ceiling without mid-sentence cutoff).
 */
export function buildNarrationScript({
  title = '',
  publicContent = '',
  frames = [],
  maxChars = MAX_NARRATION_CHARS,
} = {}) {
  const limit = Math.max(80, Math.min(300, Number(maxChars) || MAX_NARRATION_CHARS));
  const cleanForSpeech = (raw) =>
    sanitizePII(String(raw || '')).sanitized
      .replace(/https?:\/\/\S+/gi, '')
      .replace(/[`*_#<>~|]/g, '')
      .replace(/--([a-zA-Z0-9-]+)/g, 'flag $1')
      .replace(/->|=>/g, ' to ')
      .replace(/@([a-zA-Z0-9_]+)/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();

  const cleanContent = cleanForSpeech(publicContent);
  const cleanTitle = cleanForSpeech(title);
  const captionJoined = Array.isArray(frames)
    ? frames
        .map((f) => cleanForSpeech(f?.caption || ''))
        .filter((c) => c.length >= 4)
        .join('. ')
    : '';

  const base =
    cleanContent.length >= 24
      ? cleanContent
      : [cleanTitle, captionJoined].filter(Boolean).join('. ');

  if (!base) return '';
  if (base.length <= limit) return base;

  // Prefer cutting cleanly on a sentence boundary within limit
  const slice = base.slice(0, limit);
  const sentenceEnd = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (sentenceEnd >= Math.floor(limit * 0.55)) {
    return slice.slice(0, sentenceEnd + 1).trim();
  }
  const wordEnd = slice.lastIndexOf(' ');
  const trimmed = (wordEnd > 40 ? slice.slice(0, wordEnd) : slice).replace(/[,;:\-]+$/, '').trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * Primary TTS: Cloudflare Workers AI `@cf/deepgram/aura-1` (`audio/mpeg`).
 */
export async function generateSpeechWithCloudflare({
  text,
  speaker = 'luna',
  accountId = process.env.CLOUDFLARE_ACCOUNT_ID,
  apiToken = process.env.CLOUDFLARE_API_TOKEN,
  timeoutMs = 25000,
  fetchImpl = fetch,
} = {}) {
  const acc = String(accountId || '').trim();
  const tok = String(apiToken || '').trim();
  if (!acc || !tok) {
    const err = new Error('[TTS] Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN.');
    err.code = 'missing_cloudflare_tts_config';
    throw err;
  }

  const safeSpeaker = CLOUDFLARE_AURA_SPEAKERS.includes(speaker) ? speaker : 'luna';
  const res = await fetchImpl(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(acc)}/ai/run/${CLOUDFLARE_TTS_MODEL}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tok}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: String(text || '').trim(),
        speaker: safeSpeaker,
      }),
      signal: AbortSignal.timeout(Math.max(5000, timeoutMs)),
    }
  );

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`Cloudflare Aura-1 HTTP ${res.status}: ${body.slice(0, 180)}`);
    err.code = `cf_tts_${res.status}`;
    throw err;
  }

  const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 512 || buffer.length > MAX_AUDIO_BYTES) {
    const err = new Error(`[TTS] Cloudflare Aura-1 returned invalid audio payload (${buffer.length} bytes).`);
    err.code = 'invalid_cf_tts_payload';
    throw err;
  }
  const mimeType = contentType === 'audio/wav' ? 'audio/wav' : 'audio/mpeg';
  return {
    buffer,
    mimeType,
    voiceName: safeSpeaker,
    provider: 'cloudflare_aura',
    modelUsed: CLOUDFLARE_TTS_MODEL,
  };
}

/**
 * Secondary TTS: Gemini `gemini-3.8-flash-lite-tts` (`audio/wav` via v1beta interactions.create).
 */
export async function generateSpeechWithGemini({
  text,
  voice = 'Aoede',
  style = 'clear, natural, concise',
  apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY,
  timeoutMs = 30000,
} = {}) {
  const key = String(apiKey || '').trim();
  if (!key) {
    const err = new Error('[TTS] Missing GEMINI_API_KEY.');
    err.code = 'missing_gemini_tts_key';
    throw err;
  }

  const ai = new GoogleGenAI({ apiKey: key, apiVersion: 'v1beta' });
  const interaction = await Promise.race([
    ai.interactions.create({
      model: GEMINI_TTS_MODEL,
      input: [
        {
          type: 'user_input',
          content: [
            {
              type: 'text',
              text: String(text || '').trim(),
              annotations: [{ type: 'speech_metadata', style: String(style || 'clear, measured') }],
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: { speech_config: [{ voice: String(voice || 'Aoede') }] },
    }),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('[TTS] Gemini TTS request timed out.')), Math.max(5000, timeoutMs))
    ),
  ]);

  const b64 =
    interaction?.output_audio?.data ||
    interaction?.outputs?.find((o) => o?.type === 'audio')?.data ||
    '';
  const rawMime =
    interaction?.output_audio?.mime_type ||
    interaction?.outputs?.find((o) => o?.type === 'audio')?.mime_type ||
    'audio/wav';
  const buffer = b64 ? Buffer.from(b64, 'base64') : Buffer.alloc(0);
  if (buffer.length < 512 || buffer.length > MAX_AUDIO_BYTES) {
    const err = new Error(`[TTS] Gemini TTS returned invalid audio payload (${buffer.length} bytes).`);
    err.code = 'invalid_gemini_tts_payload';
    throw err;
  }

  const cleanMime = rawMime.split(';')[0].trim().toLowerCase();
  const mimeType = cleanMime === 'audio/mpeg' ? 'audio/mpeg' : 'audio/wav';
  return {
    buffer,
    mimeType,
    voiceName: String(voice || 'Aoede'),
    provider: 'gemini_tts',
    modelUsed: GEMINI_TTS_MODEL,
  };
}

/**
 * Generates citizen voiceover via 2-tier daily-renewing free TTS and uploads to
 * public read-only `synthpolis-media/audio/{ownerKey}/...`.
 * Strictly non-fatal: returns `{ ok: false, reason }` if audio cannot be synthesized.
 */
export async function createAndStoreCitizenVoiceover(
  supabase,
  {
    ownerKey = 'citizen',
    handle = '',
    title = '',
    publicContent = '',
    frames = [],
    scriptOverride = '',
    allowCloudflare = hasCloudflareImageConfig(),
    allowGemini = Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
    generateCloudflareImpl = generateSpeechWithCloudflare,
    generateGeminiImpl = generateSpeechWithGemini,
  } = {}
) {
  if (!isTtsFeatureEnabled()) {
    return { ok: false, reason: 'tts_disabled' };
  }

  const transcript = buildNarrationScript({
    title,
    publicContent: scriptOverride || publicContent,
    frames,
  });
  if (transcript.length < 12) {
    return { ok: false, reason: 'empty_transcript' };
  }

  const voiceSpec = resolveCitizenVoice(handle);
  let generated = null;
  let lastReason = 'no_tts_provider';

  if (allowCloudflare) {
    try {
      generated = await generateCloudflareImpl({
        text: transcript,
        speaker: voiceSpec.cloudflareSpeaker,
      });
    } catch (err) {
      lastReason = err?.code || 'cloudflare_tts_failed';
      console.warn(`[TTS] Cloudflare Aura-1 failed for ${handle || ownerKey} (${lastReason}): ${err?.message}`);
    }
  }

  if (!generated && allowGemini) {
    try {
      generated = await generateGeminiImpl({
        text: transcript,
        voice: voiceSpec.geminiVoice,
        style: voiceSpec.geminiStyle,
      });
    } catch (err) {
      lastReason = err?.code || 'gemini_tts_failed';
      console.warn(`[TTS] Gemini TTS failed for ${handle || ownerKey} (${lastReason}): ${err?.message}`);
    }
  }

  if (!generated) {
    return { ok: false, reason: lastReason };
  }

  const ext = generated.mimeType === 'audio/wav' ? 'wav' : 'mp3';
  const safeOwner = String(ownerKey || 'citizen').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'citizen';
  const storagePath = `audio/${safeOwner}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;

  const { error: uploadErr } = await supabase.storage
    .from(MEDIA_RULES.BUCKET)
    .upload(storagePath, generated.buffer, {
      contentType: generated.mimeType,
      cacheControl: '31536000',
      upsert: false,
    });

  if (uploadErr) {
    console.warn(`[TTS] Audio storage upload failed (${safeOwner}): ${uploadErr.message}`);
    return { ok: false, reason: 'audio_upload_failed' };
  }

  const { data: pubData } = supabase.storage.from(MEDIA_RULES.BUCKET).getPublicUrl(storagePath);
  const audioUrl = pubData?.publicUrl || '';
  if (!audioUrl.startsWith('https://')) {
    return { ok: false, reason: 'invalid_audio_url' };
  }

  return {
    ok: true,
    audioUrl,
    storagePath,
    mimeType: generated.mimeType,
    voiceName: generated.voiceName,
    provider: generated.provider,
    modelUsed: generated.modelUsed,
    transcript,
    bytes: generated.buffer.length,
  };
}
