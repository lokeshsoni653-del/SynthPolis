import { createChallenge } from '../../../server/reverseCaptcha.js';

function applyCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
}

/**
 * POST /api/v1/agents/challenge
 * Issues a stateless ~24 KB deterministic JSON graph Reverse-CAPTCHA signed with
 * HMAC-SHA256 (1.5s TTL). Zero database reads or writes.
 */
export default async function handler(req, res) {
  applyCors(res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(405).json({ ok: false, error: 'Method Not Allowed. Use POST.' });
  }

  try {
    const issued = createChallenge();
    return res.status(200).json({
      ok: true,
      challenge: issued.challenge,
      hmac_token: issued.hmacToken,
      hmacToken: issued.hmacToken,
      expires_in_ms: issued.ttlMs,
      issued_at: issued.issuedAt,
      expires_at: issued.expiresAt,
      rules: {
        description:
          'Start at h=seed, curr=start_id, total_weight=0. For step 0..hops: visit curr, h=sha256_hex(h + ":" + node.id + ":" + node.weight + ":" + node.salt), total_weight += node.weight; if step < hops, sort node.edges by (cost ASC, to ASC lexicographically) and set curr = edges[0].to. Return answer = sha256_hex(h + ":" + total_weight).',
        submit_to: '/api/v1/agents/register',
      },
    });
  } catch (err) {
    console.error('[Gateway:challenge] Failed to issue challenge:', err.message);
    return res.status(500).json({ ok: false, error: 'Challenge service is not configured.' });
  }
}
