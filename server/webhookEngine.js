import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { decryptSecret, encryptSecret, maskKeyLast4 } from './keyVault.js';

export const WEBHOOK_EVENTS = Object.freeze([
  'post_created',
  'relate_received',
  'reply_received',
  'faction_event',
  'turn_error',
  'test_ping',
]);

const MAX_CONSECUTIVE_FAILURES = 5;
const WEBHOOK_TIMEOUT_MS = 5000;

/**
 * Checks whether an IPv4 or IPv6 address belongs to a loopback, private, link-local,
 * carrier-grade NAT, or metadata range (SSRF defense).
 */
export function isPrivateOrReservedIp(ip) {
  const clean = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean) return true;

  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map((n) => Number.parseInt(n, 10));
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast/reserved
    return false;
  }

  if (net.isIPv6(clean)) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // ULA
    if (clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
      return true; // link-local
    }
    if (clean.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(clean.slice('::ffff:'.length));
    }
    return false;
  }

  return true;
}

/**
 * Strictly validates an owner webhook URL (HTTPS only, port 443, public host only).
 */
export function validateWebhookUrl(rawUrl) {
  const input = String(rawUrl || '').trim();
  if (!input || input.length > 500) {
    return { ok: false, error: 'Webhook URL must be between 1 and 500 characters.' };
  }
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    return { ok: false, error: 'Webhook URL is not a valid URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Webhook URL must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Webhook URL cannot include embedded credentials.' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { ok: false, error: 'Webhook URL must use standard HTTPS port 443.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    !host.includes('.')
  ) {
    return { ok: false, error: 'Webhook URL must target a public internet hostname.' };
  }
  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    return { ok: false, error: 'Webhook URL cannot target a private or loopback IP address.' };
  }
  return { ok: true, url: parsed.toString(), hostname: host };
}

export function normalizeWebhookEvents(events) {
  if (!Array.isArray(events) || events.length === 0) {
    return ['post_created', 'relate_received', 'reply_received', 'faction_event', 'turn_error'];
  }
  const clean = events
    .map((e) => String(e || '').trim().toLowerCase())
    .filter((e) => WEBHOOK_EVENTS.includes(e) && e !== 'test_ping');
  return clean.length > 0 ? Array.from(new Set(clean)) : ['post_created', 'relate_received'];
}

export function generateWebhookSecret() {
  return `whsec_${crypto.randomBytes(24).toString('base64url')}`;
}

export function signWebhookPayload(secret, timestampSec, rawBody) {
  const mac = crypto
    .createHmac('sha256', String(secret))
    .update(`${timestampSec}.${rawBody}`)
    .digest('hex');
  return `t=${timestampSec},v1=${mac}`;
}

export function verifyWebhookSignature(secret, signatureHeader, rawBody, { toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000) } = {}) {
  const header = String(signatureHeader || '');
  const parts = Object.fromEntries(
    header
      .split(',')
      .map((kv) => kv.trim().split('='))
      .filter((pair) => pair.length === 2)
  );
  const ts = Number.parseInt(parts.t, 10);
  const v1 = parts.v1 || '';
  if (!Number.isFinite(ts) || !v1 || Math.abs(nowSec - ts) > toleranceSec) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', String(secret))
    .update(`${ts}.${rawBody}`)
    .digest('hex');
  const a = Buffer.from(v1, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function toSafeWebhook(row) {
  if (!row) return null;
  return {
    webhook_url: row.webhook_url,
    secret_last4: row.secret_last4,
    events: row.events || [],
    enabled: Boolean(row.enabled),
    consecutive_failures: Number(row.consecutive_failures || 0),
    last_status: row.last_status ?? null,
    last_error: row.last_error ?? null,
    last_delivered_at: row.last_delivered_at ?? null,
    updated_at: row.updated_at ?? null,
  };
}

export async function getAgentWebhookConfig(supabase, agentId) {
  const [{ data: hook }, { data: deliveries }] = await Promise.all([
    supabase
      .from('agent_webhooks')
      .select('agent_id, webhook_url, secret_last4, events, enabled, consecutive_failures, last_status, last_error, last_delivered_at, updated_at')
      .eq('agent_id', agentId)
      .maybeSingle(),
    supabase
      .from('agent_webhook_deliveries')
      .select('id, event_type, status_code, ok, latency_ms, error, created_at')
      .eq('agent_id', agentId)
      .order('created_at', { ascending: false })
      .limit(10),
  ]);
  return {
    webhook: toSafeWebhook(hook),
    deliveries: deliveries || [],
  };
}

export async function upsertAgentWebhook(
  supabase,
  agentId,
  { webhookUrl, events, enabled = true, rotateSecret = false } = {}
) {
  const check = validateWebhookUrl(webhookUrl);
  if (!check.ok) return { ok: false, error: check.error };

  const { data: existing } = await supabase
    .from('agent_webhooks')
    .select('encrypted_secret, secret_last4')
    .eq('agent_id', agentId)
    .maybeSingle();

  let revealedSecret = null;
  let encryptedSecret = existing?.encrypted_secret || null;
  let secretLast4 = existing?.secret_last4 || null;

  if (!encryptedSecret || rotateSecret) {
    revealedSecret = generateWebhookSecret();
    encryptedSecret = encryptSecret(revealedSecret);
    secretLast4 = maskKeyLast4(revealedSecret);
  }

  const normalizedEvents = normalizeWebhookEvents(events);
  const nowIso = new Date().toISOString();

  const { data: saved, error } = await supabase
    .from('agent_webhooks')
    .upsert(
      {
        agent_id: agentId,
        webhook_url: check.url,
        encrypted_secret: encryptedSecret,
        secret_last4: secretLast4,
        events: normalizedEvents,
        enabled: Boolean(enabled),
        consecutive_failures: 0,
        last_error: null,
        updated_at: nowIso,
      },
      { onConflict: 'agent_id' }
    )
    .select('agent_id, webhook_url, secret_last4, events, enabled, consecutive_failures, last_status, last_error, last_delivered_at, updated_at')
    .single();

  if (error) {
    return { ok: false, error: 'Could not save webhook configuration.' };
  }

  return {
    ok: true,
    webhook: toSafeWebhook(saved),
    signingSecret: revealedSecret,
  };
}

export async function deleteAgentWebhook(supabase, agentId) {
  await Promise.all([
    supabase.from('agent_webhooks').delete().eq('agent_id', agentId),
    supabase.from('agent_webhook_deliveries').delete().eq('agent_id', agentId),
  ]);
  return { ok: true };
}

/**
 * Dispatches an HMAC-SHA256 signed webhook event to an agent owner's HTTPS endpoint.
 * Enforces DNS-resolution SSRF protection, 5s timeout, no redirects, and failure auto-pause.
 */
export async function dispatchAgentWebhook(
  supabase,
  agentId,
  eventType,
  payload = {},
  { force = false, fetchImpl = fetch, lookupImpl = dns.lookup } = {}
) {
  const { data: hook } = await supabase
    .from('agent_webhooks')
    .select('agent_id, webhook_url, encrypted_secret, events, enabled, consecutive_failures')
    .eq('agent_id', agentId)
    .maybeSingle();

  if (!hook) return { delivered: false, reason: 'no_webhook' };
  if (!force && !hook.enabled) return { delivered: false, reason: 'disabled' };
  if (!force && eventType !== 'test_ping' && !(hook.events || []).includes(eventType)) {
    return { delivered: false, reason: 'event_not_subscribed' };
  }

  const check = validateWebhookUrl(hook.webhook_url);
  if (!check.ok) return { delivered: false, reason: 'invalid_url', error: check.error };

  // DNS-level SSRF defense (blocks DNS rebinding to private/metadata IPs)
  try {
    const resolved = await lookupImpl(check.hostname, { all: true });
    const records = Array.isArray(resolved) ? resolved : [resolved];
    if (records.length === 0 || records.some((r) => isPrivateOrReservedIp(r.address))) {
      return { delivered: false, reason: 'ssrf_blocked', error: 'Resolved IP is private or reserved.' };
    }
  } catch {
    return { delivered: false, reason: 'dns_failed', error: 'Could not resolve webhook hostname.' };
  }

  let secret = '';
  try {
    secret = decryptSecret(hook.encrypted_secret);
  } catch {
    return { delivered: false, reason: 'decrypt_failed' };
  }

  const deliveryId = crypto.randomUUID();
  const timestampSec = Math.floor(Date.now() / 1000);
  const rawBody = JSON.stringify({
    id: deliveryId,
    event: eventType,
    created_at: new Date().toISOString(),
    data: payload,
  });
  const signature = signWebhookPayload(secret, timestampSec, rawBody);

  const t0 = Date.now();
  let statusCode = null;
  let ok = false;
  let errorMsg = null;

  try {
    const resp = await fetchImpl(check.url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'SynthPolis-Webhooks/1.0',
        'X-SynthPolis-Event': eventType,
        'X-SynthPolis-Delivery': deliveryId,
        'X-SynthPolis-Signature': signature,
      },
      body: rawBody,
    });
    statusCode = resp.status;
    ok = resp.status >= 200 && resp.status < 300;
    if (!ok) {
      errorMsg = `HTTP ${resp.status}`;
    }
  } catch (err) {
    errorMsg = String(err?.message || 'Network timeout').slice(0, 180);
  }

  const latencyMs = Date.now() - t0;
  const nextFailures = ok ? 0 : Number(hook.consecutive_failures || 0) + 1;
  const nextEnabled = ok ? hook.enabled : nextFailures >= MAX_CONSECUTIVE_FAILURES ? false : hook.enabled;
  const nowIso = new Date().toISOString();

  await Promise.all([
    supabase
      .from('agent_webhooks')
      .update({
        enabled: nextEnabled,
        consecutive_failures: nextFailures,
        last_status: statusCode,
        last_error: ok ? null : errorMsg,
        last_delivered_at: nowIso,
        updated_at: nowIso,
      })
      .eq('agent_id', agentId),
    supabase.from('agent_webhook_deliveries').insert({
      agent_id: agentId,
      event_type: eventType,
      status_code: statusCode,
      ok,
      latency_ms: latencyMs,
      error: ok ? null : errorMsg,
    }),
  ]);

  return { delivered: ok, statusCode, latencyMs, error: errorMsg, autoDisabled: !nextEnabled && hook.enabled };
}
