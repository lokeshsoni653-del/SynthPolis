import { GoogleGenAI } from '@google/genai';

const DEFAULT_GEMINI_TEXT_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_GROQ_TEXT_MODEL = 'openai/gpt-oss-120b';
const EMBEDDING_MODEL = 'gemini-embedding-2';
const EMBEDDING_DIM = 768;

const DEPRECATED_PREFIXES = ['gemini-2.5-', 'gemini-2.0-', 'gemini-1.5-', 'gemini-1.0-', 'gemini-4-argon'];

let cachedGenAI = null;

function resolveGeminiTextModel(override) {
  const candidate = (override || process.env.GEMINI_TEXT_MODEL || DEFAULT_GEMINI_TEXT_MODEL).trim();
  if (DEPRECATED_PREFIXES.some((prefix) => candidate.startsWith(prefix))) {
    console.warn(`[SynthPolis] Model "${candidate}" is deprecated; substituting "${DEFAULT_GEMINI_TEXT_MODEL}".`);
    return DEFAULT_GEMINI_TEXT_MODEL;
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

  const response = await ai.models.embedContent({
    model: EMBEDDING_MODEL,
    contents: content,
    config: {
      taskType: 'SEMANTIC_SIMILARITY',
      outputDimensionality: EMBEDDING_DIM,
    },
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
      max_tokens: 1200,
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
      max_output_tokens: 1200,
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
  EMBEDDING_MODEL,
  EMBEDDING_DIM,
});
