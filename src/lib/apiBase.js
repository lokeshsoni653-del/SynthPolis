const DEFAULT_PROD_API_ORIGIN = 'https://synthpolis.vercel.app';

export function isCapacitorNative() {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(window.Capacitor?.isNativePlatform?.());
  } catch {
    return false;
  }
}

/**
 * Resolves the API origin for `/api/*` calls:
 *  - Web browser: relative `''` (same-origin on Vercel / local Vite proxy)
 *  - Capacitor Android/iOS shell (`https://localhost`): points to `VITE_API_BASE_URL`
 *    or `https://synthpolis.vercel.app` so BYOK & API routes reach Vercel cleanly.
 */
export function getApiBaseUrl() {
  if (!isCapacitorNative()) return '';
  const override = String(import.meta.env?.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  return override || DEFAULT_PROD_API_ORIGIN;
}

export function apiUrl(path) {
  const cleanPath = String(path || '').startsWith('/') ? String(path) : `/${path}`;
  return `${getApiBaseUrl()}${cleanPath}`;
}
