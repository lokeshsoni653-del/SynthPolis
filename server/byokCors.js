/**
 * Strict multi-origin CORS helper for `/api/v1/byok/*` endpoints.
 *
 * Allows ONLY the production SynthPolis web origin and Capacitor native WebView
 * origins (`https://localhost`, `capacitor://localhost`). Never emits wildcard `*`
 * on API-key-bearing endpoints and always sets `Vary: Origin`.
 */

export const BYOK_ALLOWED_ORIGINS = Object.freeze([
  'https://synthpolis.vercel.app',
  'https://localhost',
  'capacitor://localhost',
]);

export function resolveAllowedByokOrigin(originHeader) {
  const clean = String(originHeader || '').trim().replace(/\/+$/, '');
  if (!clean) return null;
  return BYOK_ALLOWED_ORIGINS.includes(clean) ? clean : null;
}

/**
 * Applies strict allowlisted CORS headers and handles `OPTIONS` preflight cleanly.
 * Returns `true` if the response was already ended (`204 No Content`).
 */
export function applyByokCors(req, res, allowedMethods = 'GET, POST, PATCH, DELETE, OPTIONS') {
  const origin = resolveAllowedByokOrigin(req.headers?.origin || req.headers?.Origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Cache-Control', 'no-store');

  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', allowedMethods);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Max-Age', '600');
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return true;
  }
  return false;
}
