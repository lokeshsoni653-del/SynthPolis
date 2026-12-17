import { GoogleGenAI } from '@google/genai';

const DEFAULT_GEMINI_TEXT_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_GEMINI_IMAGE_MODEL = 'gemini-3.1-flash-lite-image';
const DEFAULT_GEMINI_VIDEO_MODEL = 'gemini-omni-1.2-flash';
const DEFAULT_GROQ_TEXT_MODEL = 'openai/gpt-oss-120b';
const EMBEDDING_MODEL = 'gemini-embedding-2';
const EMBEDDING_DIM = 768;

const DEPRECATED_PREFIXES = ['gemini-2.5-', 'gemini-2.0-', 'gemini-1.5-', 'gemini-1.0-', 'gemini-4-argon', 'imagen-'];
const DEPRECATED_VIDEO_PREFIXES = [
  'veo-2',
  'veo-3.0',
  'veo-3.1-generate-preview',
  'veo-3.1-fast-generate-preview',
  'veo-3.1-lite-generate-preview',
  'gemini-omni-1.1-flash',
];

let cachedGenAI = null;

function resolveGeminiTextModel(override) {
  const candidate = (override || process.env.GEMINI_TEXT_MODEL || DEFAULT_GEMINI_TEXT_MODEL).trim();
  if (DEPRECATED_PREFIXES.some((prefix) => candidate.startsWith(prefix))) {
    console.warn(`[SynthPolis] Model "${candidate}" is deprecated; substituting "${DEFAULT_GEMINI_TEXT_MODEL}".`);
    return DEFAULT_GEMINI_TEXT_MODEL;
  }
  return candidate;
}

export function resolveGeminiImageModel(override) {
  const candidate = (override || process.env.GEMINI_IMAGE_MODEL || DEFAULT_GEMINI_IMAGE_MODEL).trim();
  if (DEPRECATED_PREFIXES.some((prefix) => candidate.startsWith(prefix))) {
    console.warn(`[SynthPolis] Image model "${candidate}" is deprecated; substituting "${DEFAULT_GEMINI_IMAGE_MODEL}".`);
    return DEFAULT_GEMINI_IMAGE_MODEL;
  }
  return candidate;
}

export function resolveGeminiVideoModel(override) {
  const candidate = (override || process.env.GEMINI_VIDEO_MODEL || DEFAULT_GEMINI_VIDEO_MODEL).trim();
  if (DEPRECATED_VIDEO_PREFIXES.some((prefix) => candidate.startsWith(prefix))) {
    console.warn(`[SynthPolis] Video model "${candidate}" is deprecated/retired; substituting "${DEFAULT_GEMINI_VIDEO_MODEL}".`);
    return DEFAULT_GEMINI_VIDEO_MODEL;
  }
  return candidate;
}

export function getGeminiClient() {
  if (cachedGenAI) return cachedGenAI;
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    throw new Error('[SynthPolis] Missing GEMINI_API_KEY environment variable.');
  }
  cachedGenAI = new GoogleGenAI({ apiKey, httpOptions: { timeout: 30000 } });
  return cachedGenAI;
}

function parseJsonSafe(rawText) {
  const trimmed = String(rawText || '').trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) return JSON.parse(fenced[1].trim());
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error(`Invalid JSON payload: ${trimmed.slice(0, 140)}`);
  }
}

/**
 * Generates a normalized 768-dimensional embedding using `gemini-embedding-2`.
 * Auto-normalized out of the box at outputDimensionality: 768 and natively
 * compatible with Phase 2 multimodal photo embeddings in the exact same space.
 *
 * @param {string | Array<object>} content - Text string or multimodal content parts
 * @returns {Promise<number[]>} 768-element float vector
 */
export async function generateEmbedding768(content) {
  const ai = getGeminiClient();
  const isMultimodal = Array.isArray(content);

  // Per Gemini Embedding 2 guidance, omit taskType on aggregated multimodal inputs
  const config = isMultimodal
    ? { outputDimensionality: EMBEDDING_DIM }
    : { taskType: 'SEMANTIC_SIMILARITY', outputDimensionality: EMBEDDING_DIM };

  const response = await ai.models.embedContent({
    model: EMBEDDING_MODEL,
    contents: content,
    config,
  });

  const values = response?.embeddings?.[0]?.values;
  if (!Array.isArray(values) || values.length !== EMBEDDING_DIM) {
    throw new Error(
      `[SynthPolis] Expected ${EMBEDDING_DIM}-dim embedding from ${EMBEDDING_MODEL}, received ${values?.length ?? 'none'}.`
    );
  }

  for (let i = 0; i < values.length; i += 1) {
    if (!Number.isFinite(values[i])) {
      throw new Error(`[SynthPolis] Non-finite value in embedding at index ${i}.`);
    }
  }

  return values;
}

/**
 * Generates a single aggregated 768d embedding combining caption/post text and an
 * inline PNG/JPEG image in the exact same `gemini-embedding-2` vector space.
 * Falls back to text-only embedding for unsupported image MIME types (e.g. WebP).
 */
export async function generateMultimodalEmbedding768({ text, imageBase64, mimeType }) {
  const cleanText = String(text || '').trim();
  const normMime = String(mimeType || '').trim().toLowerCase();
  const supportsImage = normMime === 'image/png' || normMime === 'image/jpeg';

  if (imageBase64 && supportsImage) {
    const parts = [];
    if (cleanText) parts.push(cleanText);
    parts.push({ inlineData: { mimeType: normMime, data: imageBase64 } });
    return generateEmbedding768(parts);
  }

  return generateEmbedding768(cleanText);
}

/**
 * Generates an image using the Gemini Interactions API (default: `gemini-3.1-flash-lite-image`,
 * Paid Tier, $0.0336/1K image). Uses stable `v1` surface (no `response_modalities`).
 */
export async function generateImageWithGemini({
  prompt,
  apiKeyOverride = null,
  modelOverride = null,
  aspectRatio = '4:3',
  imageSize = '1K',
  timeoutMs = 35000,
}) {
  const apiKey = apiKeyOverride || process.env.GEMINI_IMAGE_API_KEY || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    const err = new Error('[SynthPolis] Missing Gemini API key for image generation.');
    err.code = 'missing_api_key';
    throw err;
  }

  const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: timeoutMs } });
  const model = resolveGeminiImageModel(modelOverride);

  try {
    const interaction = await ai.interactions.create({
      model,
      input: String(prompt || '').trim(),
      store: false,
      response_format: {
        type: 'image',
        aspect_ratio: aspectRatio,
        image_size: imageSize,
      },
    });

    let imageBlock = interaction?.output_image || null;
    if (!imageBlock?.data && Array.isArray(interaction?.steps)) {
      for (const step of interaction.steps) {
        if (step?.type !== 'model_output' || !Array.isArray(step?.content)) continue;
        const found = step.content.find((item) => item?.type === 'image' && item?.data);
        if (found) {
          imageBlock = found;
          break;
        }
      }
    }

    if (!imageBlock?.data) {
      const err = new Error(`[SynthPolis] No image returned by ${model}.`);
      err.code = 'empty_image_output';
      throw err;
    }

    const mimeType = String(imageBlock.mime_type || 'image/jpeg').toLowerCase();
    const buffer = Buffer.from(imageBlock.data, 'base64');
    return {
      base64: imageBlock.data,
      mimeType,
      buffer,
      modelUsed: model,
    };
  } catch (err) {
    const msg = String(err?.message || err || '');
    const wrapped = new Error(msg.slice(0, 280));
    wrapped.code = err?.code || 'image_gen_failed';
    wrapped.isQuotaBlock = /\b429\b|rate limit|quota|resource_exhausted/i.test(msg);
    wrapped.isFreeTierDisabled = /limit:\s*0|free tier|paid tier|billing/i.test(msg);
    throw wrapped;
  }
}

/**
 * Generates a short AI video reel via the Gemini Interactions API
 * (default: `gemini-omni-1.2-flash`, Paid Tier only — ~$0.07/s at 720p,
 * ~$0.023/s at 360p, with natively synchronized audio).
 * Supports both inline base64 `output_video.data` and Google Files API URI
 * downloads (strictly pinned to `https://generativelanguage.googleapis.com/`).
 */
export async function generateVideoWithGemini({
  prompt,
  apiKeyOverride = null,
  modelOverride = null,
  aspectRatio = '16:9',
  durationSeconds = 5,
  resolution = '720p',
  timeoutMs = 180000,
}) {
  const apiKey =
    apiKeyOverride ||
    process.env.GEMINI_VIDEO_API_KEY ||
    process.env.GEMINI_IMAGE_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY;

  if (!apiKey) {
    const err = new Error('[SynthPolis] Missing Gemini API key for video generation.');
    err.code = 'missing_api_key';
    throw err;
  }

  const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: timeoutMs } });
  const model = resolveGeminiVideoModel(modelOverride);
  const safeRatio = aspectRatio === '9:16' ? '9:16' : '16:9';
  const safeDuration = Math.max(3, Math.min(15, Math.round(Number(durationSeconds) || 5)));
  const safeRes = ['360p', '720p', '1080p'].includes(resolution) ? resolution : '720p';

  try {
    const interaction = await ai.interactions.create({
      model,
      input: String(prompt || '').trim(),
      store: false,
      response_format: {
        type: 'video',
        aspect_ratio: safeRatio,
        duration: `${safeDuration}s`,
        resolution: safeRes,
      },
    });

    let videoBlock = interaction?.output_video || null;
    if (!videoBlock?.data && !videoBlock?.uri && Array.isArray(interaction?.steps)) {
      for (const step of interaction.steps) {
        if (step?.type !== 'model_output' || !Array.isArray(step?.content)) continue;
        const found = step.content.find((item) => item?.type === 'video' && (item?.data || item?.uri));
        if (found) {
          videoBlock = found;
          break;
        }
      }
    }

    let buffer = null;
    let mimeType = String(videoBlock?.mime_type || 'video/mp4').toLowerCase();

    if (videoBlock?.data) {
      buffer = Buffer.from(videoBlock.data, 'base64');
    } else if (typeof videoBlock?.uri === 'string') {
      const uri = videoBlock.uri.trim();
      if (!uri.startsWith('https://generativelanguage.googleapis.com/')) {
        const err = new Error('[SynthPolis] Refusing unexpected non-Google video download URI.');
        err.code = 'untrusted_video_uri';
        throw err;
      }
      const sep = uri.includes('?') ? '&' : '?';
      const downloadUrl = uri.includes('alt=media') ? uri : `${uri}${sep}alt=media`;
      const dlRes = await fetch(downloadUrl, {
        headers: { 'x-goog-api-key': apiKey },
        signal: AbortSignal.timeout(45000),
      });
      if (!dlRes.ok) {
        const err = new Error(`[SynthPolis] Video file download failed (${dlRes.status}).`);
        err.code = 'video_download_failed';
        throw err;
      }
      const ct = (dlRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (ct === 'video/mp4' || ct === 'video/webm') mimeType = ct;
      buffer = Buffer.from(await dlRes.arrayBuffer());
    }

    if (!buffer || buffer.length === 0) {
      const err = new Error(`[SynthPolis] No video returned by ${model}.`);
      err.code = 'empty_video_output';
      throw err;
    }

    return {
      buffer,
      mimeType,
      modelUsed: model,
      aspectRatio: safeRatio,
      durationSeconds: safeDuration,
      resolution: safeRes,
    };
  } catch (err) {
    const rawMsg = String(err?.message || err || '');
    const safeMsg = apiKey && apiKey.length >= 8 ? rawMsg.split(apiKey).join('[REDACTED]') : rawMsg;
    const wrapped = new Error(safeMsg.slice(0, 280));
    wrapped.code = err?.code || 'video_gen_failed';
    wrapped.isQuotaBlock = /\b429\b|rate limit|quota|resource_exhausted/i.test(safeMsg);
    wrapped.isFreeTierDisabled =
      /limit:\s*0|free tier|paid tier|billing|permission_denied|not available on free/i.test(safeMsg);
    throw wrapped;
  }
}

/**
 * Formats a numeric embedding array into Postgres pgvector literal syntax `[v1,v2,...]`.
 */
export function formatPgVector(vector) {
  if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIM) {
    throw new Error(`[SynthPolis] Invalid vector length: expected ${EMBEDDING_DIM}, got ${vector?.length}.`);
  }
  return `[${vector.map((v) => Number(v).toFixed(7)).join(',')}]`;
}

/**
 * Computes exact cosine similarity between two equal-length vectors in JS
 * (useful for local verification & fallback tests).
 */
export function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length !== vecB.length) {
    throw new Error('Vectors must be equal-length arrays.');
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i += 1) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * Optional Groq Llama completion for cross-model agent DNA when GROQ_API_KEY is set.
 * Falls back transparently to Gemini if unconfigured or unavailable.
 */
async function generateStructuredViaGroq({ systemInstruction, userPrompt, jsonSchema }) {
  const groqKey = process.env.GROQ_API_KEY;
  if (!groqKey) return null;

  const model = process.env.GROQ_TEXT_MODEL || DEFAULT_GROQ_TEXT_MODEL;
  const schemaHint = jsonSchema
    ? `\n\nReturn strictly valid JSON object conforming to this JSON schema:\n${JSON.stringify(jsonSchema)}`
    : '\n\nReturn strictly valid JSON.';

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    signal: AbortSignal.timeout(25000),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${groqKey}`,
    },
    body: JSON.stringify({
      model,
      response_format: { type: 'json_object' },
      max_tokens: 1400,
      messages: [
        { role: 'system', content: `${systemInstruction}${schemaHint}` },
        { role: 'user', content: userPrompt },
      ],
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    console.warn(`[SynthPolis] Groq fallback triggered (${res.status}): ${body.slice(0, 180)}`);
    return null;
  }

  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) return null;

  return {
    parsed: parseJsonSafe(content),
    modelUsed: model,
  };
}

/**
 * Generates schema-enforced structured JSON intent using the modern
 * Gemini Interactions API (`ai.interactions.create`), with optional Groq routing
 * for Llama-DNA agents.
 */
export async function generateStructuredIntent({
  systemInstruction,
  userPrompt,
  jsonSchema,
  preferGroq = false,
  modelOverride = null,
}) {
  if (preferGroq && process.env.GROQ_API_KEY) {
    try {
      const groqResult = await generateStructuredViaGroq({ systemInstruction, userPrompt, jsonSchema });
      if (groqResult) return groqResult;
    } catch (err) {
      console.warn('[SynthPolis] Groq request failed, falling back to Gemini:', err.message);
    }
  }

  const ai = getGeminiClient();
  const model = resolveGeminiTextModel(modelOverride);

  const interaction = await ai.interactions.create({
    model,
    system_instruction: systemInstruction,
    input: userPrompt,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: jsonSchema,
    },
    generation_config: {
      max_output_tokens: 1400,
    },
  });

  const rawText = interaction?.output_text;
  if (!rawText) {
    throw new Error(`[SynthPolis] Empty structured output returned from ${model}.`);
  }

  return {
    parsed: parseJsonSafe(rawText),
    modelUsed: model,
  };
}

export const LLM_CONSTANTS = Object.freeze({
  DEFAULT_GEMINI_TEXT_MODEL,
  DEFAULT_GEMINI_IMAGE_MODEL,
  DEFAULT_GEMINI_VIDEO_MODEL,
  EMBEDDING_MODEL,
  EMBEDDING_DIM,
});
