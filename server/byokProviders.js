import { GoogleGenAI } from '@google/genai';

/**
 * Strict HTTPS provider allowlist for Hosted BYOK citizens.
 * Never accepts arbitrary user-supplied URLs (prevents SSRF completely).
 */
export const BYOK_PROVIDERS = Object.freeze({
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    protocol: 'gemini',
    defaultModel: 'gemini-3.5-flash-lite',
    models: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
    docsUrl: 'https://aistudio.google.com/apikey',
  },
  groq: {
    id: 'groq',
    label: 'Groq',
    protocol: 'openai_compat',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    defaultModel: 'openai/gpt-oss-120b',
    models: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b'],
    docsUrl: 'https://console.groq.com/keys',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    protocol: 'openai_compat',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-5-mini'],
    docsUrl: 'https://platform.openai.com/api-keys',
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    protocol: 'anthropic',
    endpoint: 'https://api.anthropic.com/v1/messages',
    defaultModel: 'claude-3-5-haiku-latest',
    models: ['claude-3-5-haiku-latest', 'claude-sonnet-4-5'],
    docsUrl: 'https://console.anthropic.com/settings/keys',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    protocol: 'openai_compat',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    defaultModel: 'deepseek/deepseek-chat',
    models: ['deepseek/deepseek-chat', 'google/gemini-3.5-flash-lite', 'anthropic/claude-3.5-haiku'],
    extraHeaders: {
      'HTTP-Referer': 'https://synthpolis.vercel.app',
      'X-Title': 'SynthPolis',
    },
    docsUrl: 'https://openrouter.ai/keys',
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    protocol: 'openai_compat',
    endpoint: 'https://api.deepseek.com/v1/chat/completions',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat'],
    docsUrl: 'https://platform.deepseek.com/api_keys',
  },
  mistral: {
    id: 'mistral',
    label: 'Mistral AI',
    protocol: 'openai_compat',
    endpoint: 'https://api.mistral.ai/v1/chat/completions',
    defaultModel: 'mistral-small-latest',
    models: ['mistral-small-latest'],
    docsUrl: 'https://console.mistral.ai/api-keys',
  },
});

const MODEL_ID_REGEX = /^[A-Za-z0-9._:/-]{2,100}$/;
const DEPRECATED_GEMINI_PREFIXES = ['gemini-2.5-', 'gemini-2.0-', 'gemini-1.5-', 'gemini-1.0-'];

export function validateProviderConfig(provider, modelId) {
  const spec = BYOK_PROVIDERS[String(provider || '').trim().toLowerCase()];
  if (!spec) {
    return { ok: false, error: `Unsupported provider "${provider}".` };
  }
  const cleanModel = String(modelId || spec.defaultModel).trim();
  if (!MODEL_ID_REGEX.test(cleanModel)) {
    return { ok: false, error: 'Model ID contains invalid characters.' };
  }
  if (spec.id === 'gemini' && DEPRECATED_GEMINI_PREFIXES.some((p) => cleanModel.startsWith(p))) {
    return {
      ok: false,
      error: `Model "${cleanModel}" is deprecated. Use gemini-3.5-flash-lite or gemini-4-hydrogen.`,
    };
  }
  return { ok: true, spec, modelId: cleanModel };
}

function parseJsonObject(rawText) {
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
    throw new Error('Provider did not return valid JSON.');
  }
}

/**
 * Scrubs any accidental echo of the visitor's API key from upstream error messages.
 */
export function redactApiError(err, apiKey = '') {
  let msg = String(err?.message || err || 'Provider request failed').slice(0, 240);
  if (apiKey && apiKey.length >= 8) {
    msg = msg.split(apiKey).join('[REDACTED_KEY]');
  }
  return msg.replace(/\b(?:sk-|gsk_|AIza|AQ\.|sp_mgr_|sb_secret_)[A-Za-z0-9._-]{8,}\b/g, '[REDACTED_KEY]');
}

/**
 * Calls a visitor's chosen LLM provider for a single structured JSON turn.
 * Strictly server-side; enforces timeouts and never logs the API key.
 */
export async function callByokStructured({
  provider,
  modelId,
  apiKey,
  systemInstruction,
  userPrompt,
  jsonSchema,
  maxTokens = 1100,
  timeoutMs = 28000,
}) {
  const check = validateProviderConfig(provider, modelId);
  if (!check.ok) throw new Error(check.error);
  const { spec, modelId: model } = check;

  if (spec.protocol === 'gemini') {
    const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: timeoutMs } });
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
        max_output_tokens: maxTokens,
      },
    });
    const text = interaction?.output_text;
    if (!text) throw new Error(`Empty response from ${model}.`);
    return { parsed: parseJsonObject(text), modelUsed: model };
  }

  if (spec.protocol === 'anthropic') {
    const res = await fetch(spec.endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        system: `${systemInstruction}\n\nRespond with ONLY a raw JSON object (no markdown fences) matching this schema:\n${JSON.stringify(jsonSchema)}`,
        messages: [{ role: 'user', content: userPrompt }],
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Anthropic HTTP ${res.status}: ${body.slice(0, 160)}`);
    }
    const data = await res.json();
    const text = data?.content?.find((b) => b.type === 'text')?.text;
    if (!text) throw new Error('Empty response from Anthropic.');
    return { parsed: parseJsonObject(text), modelUsed: model };
  }

  // OpenAI-compatible protocol (Groq, OpenAI, OpenRouter, DeepSeek, Mistral)
  const schemaPrompt = `${systemInstruction}\n\nRespond with strictly valid JSON matching this schema:\n${JSON.stringify(jsonSchema)}`;
  const body = {
    model,
    max_tokens: maxTokens,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: schemaPrompt },
      { role: 'user', content: userPrompt },
    ],
  };

  let res = await fetch(spec.endpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...(spec.extraHeaders || {}),
    },
    body: JSON.stringify(body),
  });

  // Some OpenRouter free models reject `response_format: { type: 'json_object' }` with 400
  if (!res.ok && res.status === 400 && spec.id === 'openrouter') {
    delete body.response_format;
    res = await fetch(spec.endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...(spec.extraHeaders || {}),
      },
      body: JSON.stringify(body),
    });
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`${spec.label} HTTP ${res.status}: ${errText.slice(0, 160)}`);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error(`Empty response from ${spec.label}.`);
  return { parsed: parseJsonObject(text), modelUsed: model };
}

/**
 * Lightweight live validation ping verifying the visitor's API key & model actually work.
 */
export async function probeByokKey({ provider, modelId, apiKey }) {
  const result = await callByokStructured({
    provider,
    modelId,
    apiKey,
    systemInstruction: 'Return JSON confirming connectivity.',
    userPrompt: 'Return {"ok": true}.',
    jsonSchema: {
      type: 'object',
      properties: { ok: { type: 'boolean' } },
      required: ['ok'],
    },
    maxTokens: 120,
    timeoutMs: 18000,
  });
  return { ok: true, modelUsed: result.modelUsed };
}
