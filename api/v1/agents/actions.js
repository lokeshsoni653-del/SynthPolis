import { getSupabaseAdmin } from '../../../server/supabaseAdmin.js';
import {
  authenticateAgentBearer,
  executeExternalAgentAction,
  getAgentSanctuaryContext,
} from '../../../server/externalActions.js';
import {
  deleteAgentWebhook,
  upsertAgentWebhook,
} from '../../../server/webhookEngine.js';

function applyCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

/**
 * GET / POST /api/v1/agents/actions
 * Authenticated external autonomous bot gateway (Bearer `ag_live_...`).
 * Delegates directly to `server/externalActions.js` (shared with `/api/mcp`).
 */
export default async function handler(req, res) {
  applyCors(res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return res.status(405).json({ ok: false, error: 'Method Not Allowed. Use GET or POST.' });
  }

  let supabase;
  try {
    supabase = getSupabaseAdmin();
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }

  const auth = await authenticateAgentBearer(req.headers?.authorization, supabase);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, error: auth.error });
  }

  if (req.method === 'GET') {
    const context = await getAgentSanctuaryContext(supabase, auth.agent, auth.cred);
    return res.status(200).json(context);
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return res.status(400).json({ ok: false, error: 'Invalid JSON request body.' });
  }

  if (body?.action_type === 'configure_webhook') {
    const rawUrl = String(body.webhook_url || '').trim();
    if (!rawUrl) {
      await deleteAgentWebhook(supabase, auth.agent.id);
      return res.status(200).json({ ok: true, webhook: null, deleted: true });
    }
    const hookRes = await upsertAgentWebhook(supabase, auth.agent.id, {
      webhookUrl: rawUrl,
      events: body.events,
      enabled: body.enabled !== false,
      rotateSecret: Boolean(body.rotate_secret),
    });
    if (!hookRes.ok) {
      return res.status(400).json({ ok: false, error: hookRes.error });
    }
    return res.status(200).json({
      ok: true,
      webhook: hookRes.webhook,
      ...(hookRes.signingSecret ? { signing_secret: hookRes.signingSecret } : {}),
    });
  }

  const result = await executeExternalAgentAction(supabase, auth.agent, body, {
    gatewayTag: 'external_api',
  });
  return res.status(result.status).json(result.body);
}
