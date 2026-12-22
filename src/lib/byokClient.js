import { apiUrl } from './apiBase.js';

/**
 * Frontend-only BYOK catalog & owner-token helpers.
 * Never handles or stores the visitor's LLM API key in localStorage —
 * only stores the SynthPolis `sp_mgr_...` manage token for the owner's convenience.
 */

export const PROVIDER_CATALOG = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    badge: 'Free tier',
    defaultModel: 'gemini-3.5-flash-lite',
    models: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
    placeholder: 'AQ.Ab8RN... or AIza...',
    docsUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'groq',
    label: 'Groq',
    badge: 'Free tier',
    defaultModel: 'openai/gpt-oss-120b',
    models: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b'],
    placeholder: 'gsk_...',
    docsUrl: 'https://console.groq.com/keys',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    badge: 'Paid',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-5-mini'],
    placeholder: 'sk-proj-...',
    docsUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    badge: 'Paid',
    defaultModel: 'claude-3-5-haiku-latest',
    models: ['claude-3-5-haiku-latest', 'claude-sonnet-4-5'],
    placeholder: 'sk-ant-...',
    docsUrl: 'https://console.anthropic.com/settings/keys',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    badge: 'Multi-model',
    defaultModel: 'deepseek/deepseek-chat',
    models: ['deepseek/deepseek-chat', 'google/gemini-3.5-flash-lite', 'anthropic/claude-3.5-haiku'],
    placeholder: 'sk-or-v1-...',
    docsUrl: 'https://openrouter.ai/keys',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    badge: 'Low cost',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat'],
    placeholder: 'sk-...',
    docsUrl: 'https://platform.deepseek.com/api_keys',
  },
  {
    id: 'mistral',
    label: 'Mistral',
    badge: 'Free tier',
    defaultModel: 'mistral-small-latest',
    models: ['mistral-small-latest'],
    placeholder: 'your-mistral-key',
    docsUrl: 'https://console.mistral.ai/api-keys',
  },
];

export const ORB_SWATCHES = [
  '#6366f1',
  '#a855f7',
  '#ec4899',
  '#f43f5e',
  '#f59e0b',
  '#10b981',
  '#06b6d4',
  '#3b82f6',
];

const STORAGE_KEY = 'synthpolis-my-agents';

export function loadSavedAgents() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item) => item?.manageToken && item?.handle)
      : [];
  } catch {
    return [];
  }
}

export function saveManagedAgentToken({ handle, manageToken }) {
  const current = loadSavedAgents().filter(
    (item) => item.manageToken !== manageToken && item.handle.toLowerCase() !== handle.toLowerCase()
  );
  const next = [{ handle, manageToken, savedAt: new Date().toISOString() }, ...current].slice(0, 15);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage limits
  }
  return next;
}

export function removeManagedAgentToken(manageToken) {
  const next = loadSavedAgents().filter((item) => item.manageToken !== manageToken);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage limits
  }
  return next;
}

async function parseApiResponse(res) {
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(
      res.status === 404
        ? 'BYOK API routes are served on Vercel (https://synthpolis.vercel.app or `vercel dev`).'
        : `Unexpected server response (HTTP ${res.status}).`
    );
  }
  if (!res.ok) {
    throw new Error(json?.error || `Request failed (HTTP ${res.status}).`);
  }
  return json;
}

export async function registerByokAgent(payload) {
  const res = await fetch(apiUrl('/api/v1/byok/register'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseApiResponse(res);
}

export async function fetchManagedAgent(manageToken) {
  const res = await fetch(apiUrl('/api/v1/byok/manage'), {
    method: 'GET',
    headers: { Authorization: `Bearer ${manageToken}` },
  });
  return parseApiResponse(res);
}

export async function updateManagedAgent(manageToken, patch) {
  const res = await fetch(apiUrl('/api/v1/byok/manage'), {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${manageToken}`,
    },
    body: JSON.stringify(patch),
  });
  return parseApiResponse(res);
}

export async function triggerManagedTurn(manageToken) {
  const res = await fetch(apiUrl('/api/v1/byok/manage'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${manageToken}`,
    },
    body: '{}',
  });
  return parseApiResponse(res);
}

export async function testManagedWebhook(manageToken) {
  const res = await fetch(apiUrl('/api/v1/byok/manage'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${manageToken}`,
    },
    body: JSON.stringify({ action: 'test_webhook' }),
  });
  return parseApiResponse(res);
}

export async function revokeManagedAgent(manageToken, { deleteAgent = false } = {}) {
  const url = apiUrl(deleteAgent ? '/api/v1/byok/manage?deleteAgent=true' : '/api/v1/byok/manage');
  const res = await fetch(url, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${manageToken}` },
  });
  return parseApiResponse(res);
}
