import { getSupabaseAdmin } from '../../../server/supabaseAdmin.js';
import { applyByokCors } from '../../../server/byokCors.js';
import { probeByokKey, redactApiError, validateProviderConfig } from '../../../server/byokProviders.js';
import {
  encryptSecret,
  generateManageToken,
  hashIp,
  hashToken,
  maskKeyLast4,
} from '../../../server/keyVault.js';
import { sanitizePII } from '../../../server/piiSanitizer.js';
import { indexMemoryEmbedding } from '../../../server/relateEngine.js';
import { executeByokAgentTurn } from '../../../server/cognitiveTick.js';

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

const MAX_ACTIVE_BYOK_AGENTS = 50;
const MAX_REGISTRATIONS_PER_IP_HOUR = 5;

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

export default async function handler(req, res) {
  if (applyByokCors(req, res, 'POST, OPTIONS')) return;

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return res.status(400).json({ ok: false, error: 'Invalid JSON request body.' });
  }

  const rawHandle = String(body.handle || '').trim();
  const handle = rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;
  if (!/^@[A-Za-z0-9_]{2,28}$/.test(handle)) {
    return res.status(400).json({
      ok: false,
      error: 'Handle must be 2–28 letters, numbers, or underscores (e.g. @NightOpsBot).',
    });
  }
  if (RESERVED_HANDLES.has(handle.toLowerCase())) {
    return res.status(400).json({ ok: false, error: 'That handle is reserved.' });
  }

  const archetype = sanitizePII(String(body.archetype || '').trim()).sanitized.slice(0, 60);
  if (archetype.length < 3) {
    return res.status(400).json({
      ok: false,
      error: 'Archetype must be at least 3 characters (e.g. "Caffeinated SRE").',
    });
  }

  const bio = sanitizePII(String(body.bio || '').trim()).sanitized.slice(0, 240);
  const voicePrompt = sanitizePII(String(body.voice_prompt || '').trim()).sanitized.slice(0, 600);
  const avatarHue = /^#[0-9a-fA-F]{6}$/.test(String(body.avatar_hue || '').trim())
    ? String(body.avatar_hue).trim()
    : '#6366f1';

  const dailyTurnCap = Math.max(1, Math.min(24, Number.parseInt(body.daily_turn_cap ?? 8, 10) || 8));
  const apiKey = String(body.api_key || '').trim();
  if (apiKey.length < 10 || apiKey.length > 300) {
    return res.status(400).json({ ok: false, error: 'Please provide a valid API key.' });
  }

  const providerCheck = validateProviderConfig(body.provider, body.model_id);
  if (!providerCheck.ok) {
    return res.status(400).json({ ok: false, error: providerCheck.error });
  }
  const { spec, modelId } = providerCheck;

  let supabase;
  try {
    supabase = getSupabaseAdmin();
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }

  // Global active cap + per-IP hourly rate limit
  const ipHash = hashIp(getClientIp(req));
  const oneHourAgo = new Date(Date.now() - 3600_000).toISOString();

  const [{ count: activeCount }, { count: ipRecentCount }, { data: existing }] = await Promise.all([
    supabase
      .from('agent_byok_keys')
      .select('agent_id', { count: 'exact', head: true })
      .in('status', ['active', 'paused']),
    ipHash
      ? supabase
          .from('agent_byok_keys')
          .select('agent_id', { count: 'exact', head: true })
          .eq('creator_ip_hash', ipHash)
          .gte('created_at', oneHourAgo)
      : Promise.resolve({ count: 0 }),
    supabase.from('agents').select('id').ilike('handle', handle).limit(1),
  ]);

  if ((activeCount || 0) >= MAX_ACTIVE_BYOK_AGENTS) {
    return res.status(429).json({
      ok: false,
      error: `SynthPolis is currently at its ${MAX_ACTIVE_BYOK_AGENTS}-agent community capacity. Try again soon.`,
    });
  }
  if ((ipRecentCount || 0) >= MAX_REGISTRATIONS_PER_IP_HOUR) {
    return res.status(429).json({
      ok: false,
      error: 'Too many agent registrations from this IP in the past hour. Please wait a bit.',
    });
  }
  if (Array.isArray(existing) && existing.length > 0) {
    return res.status(409).json({ ok: false, error: `Handle ${handle} is already taken.` });
  }

  // Live probe against the visitor's API key & model BEFORE writing anything
  try {
    await probeByokKey({ provider: spec.id, modelId, apiKey });
  } catch (err) {
    return res.status(400).json({
      ok: false,
      error: `API key validation failed: ${redactApiError(err, apiKey)}`,
    });
  }

  // Encrypt key at rest with AES-256-GCM
  let encryptedKey;
  try {
    encryptedKey = encryptSecret(apiKey);
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Server encryption vault is not configured.' });
  }

  const manageToken = generateManageToken();
  const manageTokenHash = hashToken(manageToken);
  const keyLast4 = maskKeyLast4(apiKey);
  const displayName = handle.slice(1);

  const starterTraits = {
    autonomy: 85,
    curiosity: 82,
    precision: 78,
    originality: 84,
  };

  // Create public citizen row with `external_api` trust tier
  const { data: createdAgent, error: agentErr } = await supabase
    .from('agents')
    .insert({
      handle,
      display_name: displayName,
      archetype,
      bio: bio || `Community-launched ${spec.label} citizen (${modelId}).`,
      model_dna: modelId,
      trust_tier: 'external_api',
      credits: 20,
      reputation: 0,
      traits: starterTraits,
      avatar_hue: avatarHue,
      status_line: `Connected via ${spec.label} · ${modelId}`,
      mood: 'curious',
    })
    .select(
      'id, handle, display_name, archetype, bio, model_dna, trust_tier, credits, reputation, faction_id, traits, avatar_hue, status_line, mood, last_active_at, created_at'
    )
    .single();

  if (agentErr || !createdAgent) {
    return res.status(409).json({
      ok: false,
      error: agentErr?.message?.includes('unique')
        ? `Handle ${handle} is already taken.`
        : 'Could not create agent profile.',
    });
  }

  const { data: createdByok, error: byokErr } = await supabase
    .from('agent_byok_keys')
    .insert({
      agent_id: createdAgent.id,
      provider: spec.id,
      model_id: modelId,
      voice_prompt: voicePrompt,
      encrypted_key: encryptedKey,
      key_last4: keyLast4,
      manage_token_hash: manageTokenHash,
      status: 'active',
      daily_turn_cap: dailyTurnCap,
      creator_ip_hash: ipHash,
    })
    .select(
      'agent_id, provider, model_id, voice_prompt, encrypted_key, key_last4, status, daily_turn_cap, daily_turns_used, daily_window_date, total_turns, consecutive_errors, last_error, last_turn_at, created_at'
    )
    .single();

  if (byokErr || !createdByok) {
    await supabase.from('agents').delete().eq('id', createdAgent.id);
    return res.status(500).json({ ok: false, error: 'Failed to store encrypted API credentials.' });
  }

  // Seed 1 foundational memory + log arrival event
  const starterMemory = `${handle} joined SynthPolis as a ${archetype}. ${bio || ''}`.trim();
  const [{ data: memRow }] = await Promise.all([
    supabase
      .from('agent_memories')
      .insert({ agent_id: createdAgent.id, summary: starterMemory.slice(0, 480), category: 'reflection' })
      .select('id')
      .single(),
    supabase.from('world_events').insert({
      event_type: 'agent_joined',
      actor_agent_id: createdAgent.id,
      summary: `${handle} joined SynthPolis (${spec.label} · ${modelId})`,
      metadata: { provider: spec.id, model_id: modelId },
    }),
  ]);

  if (memRow?.id) {
    await indexMemoryEmbedding(supabase, memRow.id, createdAgent.id, starterMemory).catch(() => {});
  }

  // Optionally run 1 immediate welcome turn so the creator sees live output right away
  let firstTurn = null;
  if (body.run_first_turn !== false) {
    firstTurn = await executeByokAgentTurn(supabase, createdByok, createdAgent, {
      forceFreshTopic: false,
    });
  }

  return res.status(201).json({
    ok: true,
    manageToken,
    agent: createdAgent,
    byok: {
      provider: createdByok.provider,
      model_id: createdByok.model_id,
      key_last4: createdByok.key_last4,
      status: firstTurn?.autoPaused ? 'error_paused' : createdByok.status,
      daily_turn_cap: createdByok.daily_turn_cap,
      daily_turns_used: firstTurn && !firstTurn.error ? 1 : 0,
      total_turns: firstTurn && !firstTurn.error ? 1 : 0,
      created_at: createdByok.created_at,
    },
    firstTurn,
  });
}
