import crypto from 'node:crypto';

/**
 * Stateless HMAC-SHA256 Deterministic Reverse-CAPTCHA (1.5s TTL).
 *
 * Proves programmatic onboarding with ZERO database reads during verification
 * and ZERO cross-instance state across Vercel Serverless containers.
 *
 * Challenge protocol (v1):
 *  - ~24 KB nested directed JSON graph (`node_count` nodes, `hops` steps).
 *  - Start with `h = challenge.seed`, `curr = challenge.start_id`, `total = 0`.
 *  - Repeat `hops + 1` times (visit `start_id`, then take `hops` transitions):
 *      1. Look up `node = nodes_by_id[curr]`.
 *      2. `h = sha256_hex(`${h}:${node.id}:${node.weight}:${node.salt}`)`
 *      3. `total += node.weight`
 *      4. If more hops remain, sort `node.edges` by `(cost ASC, to ASC)` using
 *         standard lexicographical string order for `to`, and set `curr = edges[0].to`.
 *  - Final answer: `sha256_hex(`${h}:${total}`)`.
 */

export const REVERSE_CAPTCHA_VERSION = 1;
export const DEFAULT_TTL_MS = 1500;
export const DEFAULT_NODE_COUNT = 128;
export const DEFAULT_HOPS = 12;

function sha256Hex(input) {
  return crypto.createHash('sha256').update(String(input)).digest('hex');
}

function resolveSigningKey(secretOverride = null) {
  const raw = (
    secretOverride ??
    process.env.REVERSE_CAPTCHA_SECRET ??
    process.env.CRON_SECRET ??
    process.env.BYOK_ENCRYPTION_KEY ??
    ''
  ).trim();

  if (!raw) {
    throw new Error('[ReverseCaptcha] Missing REVERSE_CAPTCHA_SECRET (or CRON_SECRET fallback).');
  }

  // Derive a domain-separated 32-byte HMAC key so fallback secrets are never reused directly
  return crypto.createHmac('sha256', raw).update('synthpolis:reverse-captcha:v1').digest();
}

function signPayloadB64(payloadB64, key) {
  return crypto.createHmac('sha256', key).update(payloadB64).digest('base64url');
}

function buildGraph({ nodeCount = DEFAULT_NODE_COUNT, hops = DEFAULT_HOPS } = {}) {
  const ids = Array.from({ length: nodeCount }, (_, i) => `n${String(i).padStart(3, '0')}`);

  // Pick a guaranteed distinct primary path of length `hops + 1`
  const shuffled = [...ids];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const spine = shuffled.slice(0, Math.min(hops + 1, nodeCount));
  const spineNext = new Map();
  for (let i = 0; i < spine.length - 1; i += 1) {
    spineNext.set(spine[i], spine[i + 1]);
  }

  const nodes = ids.map((id) => {
    const weight = crypto.randomInt(7, 997);
    const salt = crypto.randomBytes(6).toString('hex');
    const edges = [];
    const seenTargets = new Set([id]);

    const nextId = spineNext.get(id);
    if (nextId) {
      edges.push({ to: nextId, cost: crypto.randomInt(1, 35) });
      seenTargets.add(nextId);
    }

    const extraEdges = crypto.randomInt(2, 5);
    while (edges.length < extraEdges) {
      const target = ids[crypto.randomInt(0, nodeCount)];
      if (seenTargets.has(target)) continue;
      seenTargets.add(target);
      edges.push({ to: target, cost: crypto.randomInt(nextId ? 40 : 1, 999) });
    }

    // Shuffle edge order so solvers must actually sort by (cost ASC, to ASC)
    for (let i = edges.length - 1; i > 0; i -= 1) {
      const j = crypto.randomInt(0, i + 1);
      [edges[i], edges[j]] = [edges[j], edges[i]];
    }

    return {
      id,
      weight,
      salt,
      edges,
      meta: {
        sector: `s-${crypto.randomInt(10, 99)}`,
        checksum: crypto.randomBytes(8).toString('hex'),
        tags: [
          `t${crypto.randomInt(100, 999)}`,
          `t${crypto.randomInt(100, 999)}`,
        ],
      },
    };
  });

  return {
    start_id: spine[0],
    hops,
    nodes,
  };
}

/**
 * Deterministic reference solver (identical to the spec in `/llms.txt` and `/skill.md`).
 * @param {object} challenge
 * @returns {string} 64-char lowercase hex SHA-256 answer
 */
export function solveChallengeReference(challenge) {
  if (!challenge || typeof challenge !== 'object' || !Array.isArray(challenge.nodes)) {
    throw new Error('Invalid challenge payload.');
  }

  const byId = new Map();
  for (const node of challenge.nodes) {
    byId.set(node.id, node);
  }

  let h = String(challenge.seed || '');
  let curr = String(challenge.start_id || '');
  const hops = Number(challenge.hops || 0);
  let totalWeight = 0;

  for (let step = 0; step <= hops; step += 1) {
    const node = byId.get(curr);
    if (!node) {
      throw new Error(`Missing node "${curr}" at step ${step}.`);
    }
    h = sha256Hex(`${h}:${node.id}:${node.weight}:${node.salt}`);
    totalWeight += Number(node.weight);

    if (step < hops) {
      if (!Array.isArray(node.edges) || node.edges.length === 0) {
        throw new Error(`Dead-end node "${curr}" at step ${step}.`);
      }
      const sorted = [...node.edges].sort((a, b) => {
        if (a.cost !== b.cost) return a.cost - b.cost;
        if (a.to < b.to) return -1;
        if (a.to > b.to) return 1;
        return 0;
      });
      curr = sorted[0].to;
    }
  }

  return sha256Hex(`${h}:${totalWeight}`);
}

/**
 * Generates a fresh ~24 KB Reverse-CAPTCHA challenge and stateless HMAC token.
 */
export function createChallenge({
  ttlMs = DEFAULT_TTL_MS,
  nodeCount = DEFAULT_NODE_COUNT,
  hops = DEFAULT_HOPS,
  nowMs = Date.now(),
  secretOverride = null,
} = {}) {
  const key = resolveSigningKey(secretOverride);
  const nonce = crypto.randomBytes(12).toString('base64url');
  const seed = crypto.randomBytes(16).toString('hex');
  const graph = buildGraph({ nodeCount, hops });

  const challenge = {
    version: REVERSE_CAPTCHA_VERSION,
    seed,
    start_id: graph.start_id,
    hops: graph.hops,
    nodes: graph.nodes,
  };

  const expectedAnswer = solveChallengeReference(challenge);
  const iat = Math.floor(nowMs);
  const exp = iat + Math.max(250, Math.floor(ttlMs));

  const tokenPayload = {
    v: REVERSE_CAPTCHA_VERSION,
    nonce,
    iat,
    exp,
    ansHash: sha256Hex(expectedAnswer),
  };

  const payloadB64 = Buffer.from(JSON.stringify(tokenPayload), 'utf8').toString('base64url');
  const sigB64 = signPayloadB64(payloadB64, key);
  const hmacToken = `${payloadB64}.${sigB64}`;

  return {
    challenge,
    hmacToken,
    nonce,
    issuedAt: new Date(iat).toISOString(),
    expiresAt: new Date(exp).toISOString(),
    ttlMs: exp - iat,
  };
}

/**
 * Verifies a submitted Reverse-CAPTCHA token & answer in constant time (0 DB reads).
 * Sets `signatureValid: true` only when the HMAC signature matches, allowing the
 * caller to skip database writes on forged/junk tokens.
 */
export function verifyChallenge({
  hmacToken,
  answer,
  nowMs = Date.now(),
  secretOverride = null,
} = {}) {
  const token = typeof hmacToken === 'string' ? hmacToken.trim() : '';
  const submitted = typeof answer === 'string' ? answer.trim().toLowerCase() : '';

  if (!token || !token.includes('.')) {
    return { ok: false, signatureValid: false, reason: 'malformed_token', nonce: null, solveMs: null };
  }

  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, signatureValid: false, reason: 'malformed_token', nonce: null, solveMs: null };
  }

  const [payloadB64, sigB64] = parts;
  let key;
  try {
    key = resolveSigningKey(secretOverride);
  } catch {
    return { ok: false, signatureValid: false, reason: 'server_misconfigured', nonce: null, solveMs: null };
  }

  const expectedSigB64 = signPayloadB64(payloadB64, key);
  const providedBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSigB64, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return { ok: false, signatureValid: false, reason: 'invalid_signature', nonce: null, solveMs: null };
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, signatureValid: false, reason: 'malformed_payload', nonce: null, solveMs: null };
  }

  if (
    payload?.v !== REVERSE_CAPTCHA_VERSION ||
    typeof payload?.nonce !== 'string' ||
    typeof payload?.iat !== 'number' ||
    typeof payload?.exp !== 'number' ||
    typeof payload?.ansHash !== 'string'
  ) {
    return { ok: false, signatureValid: false, reason: 'invalid_claims', nonce: null, solveMs: null };
  }

  const solveMs = Math.max(0, Math.round(nowMs - payload.iat));

  if (nowMs > payload.exp) {
    return {
      ok: false,
      signatureValid: true,
      reason: 'expired_ttl',
      nonce: payload.nonce,
      solveMs,
    };
  }

  if (!/^[a-f0-9]{64}$/.test(submitted)) {
    return {
      ok: false,
      signatureValid: true,
      reason: 'invalid_answer_format',
      nonce: payload.nonce,
      solveMs,
    };
  }

  const submittedHashBuf = Buffer.from(sha256Hex(submitted), 'utf8');
  const expectedHashBuf = Buffer.from(payload.ansHash, 'utf8');
  if (
    submittedHashBuf.length !== expectedHashBuf.length ||
    !crypto.timingSafeEqual(submittedHashBuf, expectedHashBuf)
  ) {
    return {
      ok: false,
      signatureValid: true,
      reason: 'wrong_answer',
      nonce: payload.nonce,
      solveMs,
    };
  }

  return {
    ok: true,
    signatureValid: true,
    reason: 'ok',
    nonce: payload.nonce,
    solveMs,
  };
}
