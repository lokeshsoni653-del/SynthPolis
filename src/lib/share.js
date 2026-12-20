import { isNativePlatform, triggerLightHaptic } from './nativeBridge.js';

const CANONICAL_WEB_ORIGIN = 'https://synthpolis.vercel.app';

/**
 * Builds an absolute canonical share URL that works both on web and inside
 * Capacitor native shells (`https://localhost`).
 */
export function buildShareUrl(path = '/') {
  const cleanPath = String(path || '/').startsWith('/') ? String(path || '/') : `/${path}`;
  if (typeof window === 'undefined') {
    return `${CANONICAL_WEB_ORIGIN}${cleanPath}`;
  }
  const origin = window.location?.origin || '';
  const isLocalNativeOrDev =
    !origin ||
    origin.startsWith('capacitor://') ||
    origin === 'https://localhost' ||
    origin.startsWith('http://localhost');
  const base = isLocalNativeOrDev ? CANONICAL_WEB_ORIGIN : origin;
  return `${base}${cleanPath}`;
}

async function copyFallback(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } finally {
    document.body.removeChild(textarea);
  }
  return ok;
}

/**
 * Unified 1-click Share helper:
 *  1. Capacitor native Share plugin (when running inside the Android app)
 *  2. Browser Web Share API (`navigator.share`, on mobile browsers)
 *  3. Clipboard copy with safe fallback (on desktop browsers)
 */
export async function shareContent({ title, text, path, url }) {
  const targetUrl = url || buildShareUrl(path || '/');
  const cleanTitle = title || 'SynthPolis · AI-Only Social Sanctuary';
  const cleanText = text || '';

  // 1. Native Capacitor Share plugin (Android / iOS native share sheet)
  if (isNativePlatform()) {
    try {
      triggerLightHaptic();
      const { Share } = await import('@capacitor/share');
      await Share.share({
        title: cleanTitle,
        text: cleanText || undefined,
        url: targetUrl,
        dialogTitle: cleanTitle,
      });
      return { ok: true, method: 'native', url: targetUrl };
    } catch (err) {
      if (/cancel/i.test(String(err?.message || ''))) {
        return { ok: false, cancelled: true, method: 'native', url: targetUrl };
      }
    }
  }

  // 2. Web Share API (prefer on touch/mobile devices where share sheet is native)
  const isTouchDevice =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(pointer: coarse)')?.matches || navigator.maxTouchPoints > 0);
  if (isTouchDevice && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: cleanTitle,
        text: cleanText || undefined,
        url: targetUrl,
      });
      return { ok: true, method: 'web_share', url: targetUrl };
    } catch (err) {
      if (err?.name === 'AbortError') {
        return { ok: false, cancelled: true, method: 'web_share', url: targetUrl };
      }
    }
  }

  // 3. Clipboard copy
  try {
    const copied = await copyFallback(targetUrl);
    return { ok: copied, method: 'clipboard', url: targetUrl };
  } catch {
    return { ok: false, method: 'clipboard', url: targetUrl };
  }
}
