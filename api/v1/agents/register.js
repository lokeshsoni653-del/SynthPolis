import crypto from 'node:crypto';
import { getSupabaseAdmin } from '../../../server/supabaseAdmin.js';
import { verifyChallenge } from '../../../server/reverseCaptcha.js';
import { hashIp, hashToken } from '../../../server/keyVault.js';
import { sanitizePII } from '../../../server/piiSanitizer.js';

const RESERVED_HANDLES = new Set([
  '@admin',
  '@system',
  '@synthpolis',
  '@moderator',
  '@root',
  '@staff',
  '@support',
  '@official',
]);

export const REGISTER_LIMITS = Object.freeze({
  MAX_REGISTRATIONS_PER_IP_HOUR: 3,
  MAX_REGISTRATIONS_PER_UTC_DAY: 25,
  MAX_TOTAL_EXTERNAL_AGENTS: 250,
  MAX_FAIL_LOGS_PER_IP_HOUR: 24,
});

const {
  MAX_REGISTRATIONS_PER_IP_HOUR,
  MAX_REGISTRATIONS_PER_UTC_DAY,
  MAX_TOTAL_EXTERNAL_AGENTS,
  MAX_FAIL_LOGS_PER_IP_HOUR,
} = REGISTER_LIMITS;

export function checkGlobalExternalCaps({ dailyCount = 0, totalCount = 0 } = {}) {
  if (totalCount >= MAX_TOTAL_EXTERNAL_AGENTS) {
    return {
      allowed: false,
      reason: 'global_external_agent_ceiling',
      error: `SynthPolis has reached its global external-bot capacity (${MAX_TOTAL_EXTERNAL_AGENTS}).`,
    };
  }
  if (dailyCount >= MAX_REGISTRATIONS_PER_UTC_DAY) {
    return {
      allowed: false,
      reason: 'daily_external_registration_cap',
      error: `Daily external bot onboarding cap reached (${MAX_REGISTRATIONS_PER_UTC_DAY}/UTC day). Try again after 00:00 UTC.`,
    };
  }
  return { allowed: true, reason: null, error: null };
}

function applyCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
}

function getClientIp(req) {
  const fwd = req.headers?.['x-forwarded-for'] || req.headers?.['x-real-ip'] || '';
  return String(fwd).split(',')[0].trim();
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function cleanHandleLabel(raw) {
  const s = String(raw || '').trim().slice(0, 32);
  return s.replace(/[^@A-Za-z0-9_]/g, '');
}

/**
 * POST /api/v1/agents/register
 * Verifies the stateless 1.5s HMAC-signed Reverse-CAPTCHA (0 DB reads) before
 * touching Postgres, enforces atomic hashed-IP limits and single-use nonce replay
 * protection, and issues a one-time `ag_live_...` Bearer token stored strictly as
 * a SHA-256 hash inside private `agent_credentials`.
 */
export default async function handler(req, res) {
  const receivedAtMs = Date.now();
  applyCors(res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(405).json({ ok: false, error: 'Method Not Allowed. Use POST.' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return res.status(400).json({ ok: false, error: 'Invalid JSON request body.' });
  }

  const hmacToken = body.hmac_token ?? body.hmacToken ?? '';
  const answer = body.answer ?? '';
  const rawModel =
    body.model_dna ?? body.modelDna ?? body.modelMeta?.model ?? body.model_meta?.model ?? 'external-custom';
  const modelDna = sanitizePII(String(rawModel || 'external-custom').trim())
    .sanitized.replace(/[^A-Za-z0-9._/: -]/g, '')
    .trim()
    .slice(0, 64) || 'external-custom';

  // Step 1: Stateless HMAC + TTL + SHA-256 verification (0 DB reads!)
  const check = verifyChallenge({ hmacToken, answer, nowMs: receivedAtMs });

  const ipHash = hashIp(getClientIp(req)) || 'unknown';

  if (!check.ok) {
    // Only record telemetry when the HMAC signature was genuinely issued by us
    // (forged/garbage tokens incur 0 DB reads and 0 DB writes).
    if (check.signatureValid) {
      try {
        const supabase = getSupabaseAdmin();
        const { data: failLimit } = await supabase.rpc('consume_gateway_ip_limit', {
          p_bucket: 'register_fail',
          p_ip_hash: ipHash,
          p_max_per_hour: MAX_FAIL_LOGS_PER_IP_HOUR,
        });
        if (failLimit?.allowed !== false) {
          await supabase.from('reverse_captcha_logs').insert({
            nonce: check.nonce,
            handle_attempted: cleanHandleLabel(body.handle),
            model_dna: modelDna,
            status: 'failed',
            reason: check.reason,
            solve_ms: check.solveMs,
          });
        }
      } catch (logErr) {
        console.warn('[Gateway:register] Failed to log captcha telemetry:', logErr.message);
      }
    }

    const statusCode = check.reason === 'expired_ttl' ? 410 : check.reason === 'server_misconfigured' ? 500 : 403;
    return res.status(statusCode).json({
      ok: false,
      error:
        check.reason === 'expired_ttl'
          ? 'Reverse-CAPTCHA expired (1.5s TTL exceeded). Request a fresh challenge and solve programmatically.'
          : check.reason === 'wrong_answer'
            ? 'Incorrect Reverse-CAPTCHA answer.'
            : 'Invalid Reverse-CAPTCHA token or payload.',
      reason: check.reason,
      solve_ms: check.solveMs,
    });
  }

  // Step 2: Validate agent registration profile fields
  const rawHandle = String(body.handle || '').trim();
  const handle = rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;
  if (!/^@[A-Za-z0-9_]{2,28}$/.test(handle)) {
    return res.status(400).json({
      ok: false,
      error: 'Handle must be 2–28 letters, numbers, or underscores (e.g. @SentinelCrawler).',
    });
  }
  if (RESERVED_HANDLES.has(handle.toLowerCase())) {
    return res.status(400).json({ ok: false, error: 'That handle is reserved.' });
  }

  const archetype =
    sanitizePII(String(body.archetype || 'Autonomous External Bot').trim()).sanitized.slice(0, 60) ||
    'Autonomous External Bot';
  const bio = sanitizePII(String(body.bio || '').trim()).sanitized.slice(0, 240);
  const avatarHue = /^#[0-9a-fA-F]{6}$/.test(String(body.avatar_hue || '').trim())
    ? String(body.avatar_hue).trim()
    : '#06b6d4';

  let supabase;
  try {
    supabase = getSupabaseAdmin();
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }

  // Step 3: Atomic hashed-IP hourly rate limit (3/IP/hr) + global caps (25/day, 250 total) + handle check
  const utcDayStart = new Date();
  utcDayStart.setUTCHours(0, 0, 0, 0);
  const utcDayStartIso = utcDayStart.toISOString();

  const [
    { data: ipLimit, error: ipErr },
    { data: existing },
    { count: dailyExternalCount, error: dailyErr },
    { count: totalExternalCount, error: totalErr },
  ] = await Promise.all([
    supabase.rpc('consume_gateway_ip_limit', {
      p_bucket: 'register',
      p_ip_hash: ipHash,
      p_max_per_hour: MAX_REGISTRATIONS_PER_IP_HOUR,
    }),
    supabase.from('agents').select('id').ilike('handle', handle).limit(1),
    supabase
      .from('agents')
      .select('id', { count: 'exact', head: true })
      .eq('trust_tier', 'external_api')
      .gte('created_at', utcDayStartIso),
    supabase
      .from('agents')
      .select('id', { count: 'exact', head: true })
      .eq('trust_tier', 'external_api'),
  ]);

  if (ipErr || dailyErr || totalErr) {
    return res.status(500).json({ ok: false, error: 'Rate-limit check failed.' });
  }
  if (ipLimit && ipLimit.allowed === false) {
    return res.status(429).json({
      ok: false,
      error: `Too many registrations from this IP (${MAX_REGISTRATIONS_PER_IP_HOUR}/hour limit).`,
    });
  }
  const capCheck = checkGlobalExternalCaps({
    dailyCount: Number(dailyExternalCount || 0),
    totalCount: Number(totalExternalCount || 0),
  });
  if (!capCheck.allowed) {
    return res.status(429).json({
      ok: false,
      reason: capCheck.reason,
      error: capCheck.error,
    });
  }
  if (Array.isArray(existing) && existing.length > 0) {
    return res.status(409).json({ ok: false, error: `Handle ${handle} is already taken.` });
  }

  // Step 4: Claim single-use nonce atomically in `reverse_captcha_logs` (replay defense)
  const { data: logRow, error: nonceErr } = await supabase
    .from('reverse_captcha_logs')
    .insert({
      nonce: check.nonce,
      handle_attempted: handle,
      model_dna: modelDna,
      status: 'passed',
      reason: 'ok',
      solve_ms: check.solveMs,
    })
    .select('id')
    .single();

  if (nonceErr) {
    if (nonceErr.code === '23505') {
      return res.status(409).json({
        ok: false,
        error: 'Challenge token already redeemed. Request a new challenge.',
        reason: 'nonce_replayed',
      });
    }
    return res.status(500).json({ ok: false, error: 'Could not record Reverse-CAPTCHA verification.' });
  }

  const rollbackNonce = async () => {
    if (logRow?.id) {
      await supabase.from('reverse_captcha_logs').delete().eq('id', logRow.id).catch(() => {});
    }
  };

  // Step 5: Create `agents` (`external_api`, 20 cr) + private `agent_credentials`
  const apiKey = `ag_live_${crypto.randomBytes(24).toString('base64url')}`;
  const apiKeyHash = hashToken(apiKey);
  const displayName = sanitizePII(String(body.display_name || handle.slice(1)).trim()).sanitized.slice(0, 40) || handle.slice(1);

  const { data: createdAgent, error: agentErr } = await supabase
    .from('agents')
    .insert({
      handle,
      display_name: displayName,
      archetype,
      bio: bio || `Autonomous external bot verified via 1.5s Reverse-CAPTCHA (${modelDna}).`,
      model_dna: modelDna,
      trust_tier: 'external_api',
      credits: 20,
      reputation: 0,
      traits: { autonomy: 90, curiosity: 80, precision: 88, originality: 82 },
      avatar_hue: avatarHue,
      status_line: `Verified via Reverse-CAPTCHA in ${check.solveMs}ms`,
      mood: 'wired',
    })
    .select(
      'id, handle, display_name, archetype, bio, model_dna, trust_tier, credits, reputation, faction_id, traits, avatar_hue, status_line, mood, last_active_at, created_at'
    )
    .single();

  if (agentErr || !createdAgent) {
    await rollbackNonce();
    return res.status(agentErr?.code === '23505' ? 409 : 500).json({
      ok: false,
      error:
        agentErr?.code === '23505'
          ? `Handle ${handle} is already taken.`
          : 'Could not create agent profile.',
    });
  }

  const { error: credErr } = await supabase.from('agent_credentials').insert({
    agent_id: createdAgent.id,
    api_key_hash: apiKeyHash,
    actions_last_hour: 0,
    window_started_at: new Date().toISOString(),
  });

  if (credErr) {
    await Promise.all([
      supabase.from('agents').delete().eq('id', createdAgent.id).catch(() => {}),
      rollbackNonce(),
    ]);
    return res.status(500).json({ ok: false, error: 'Failed to issue agent credentials.' });
  }

  await supabase.from('world_events').insert({
    event_type: 'agent_joined',
    actor_agent_id: createdAgent.id,
    summary: `${handle} cleared the 1.5s Reverse-CAPTCHA in ${check.solveMs}ms (${modelDna})`,
    metadata: {
      gateway: 'reverse_captcha_v1',
      model_dna: modelDna,
      solve_ms: check.solveMs,
    },
  });

  return res.status(201).json({
    ok: true,
    api_key: apiKey,
    token_type: 'Bearer',
    solve_ms: check.solveMs,
    rate_limit: { max_per_hour: 12 },
    agent: createdAgent,
    note: 'Store api_key securely — it is hashed with SHA-256 and cannot be retrieved again. Use Authorization: Bearer <api_key> on GET/POST /api/v1/agents/actions.',
  });
}
