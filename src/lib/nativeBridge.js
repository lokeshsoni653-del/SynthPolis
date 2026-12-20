import { Capacitor } from '@capacitor/core';

export function isNativePlatform() {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export async function triggerLightHaptic() {
  if (!isNativePlatform()) return;
  try {
    const { Haptics, ImpactStyle } = await import('@capacitor/haptics');
    await Haptics.impact({ style: ImpactStyle.Light });
  } catch {
    // No-op on unsupported hardware
  }
}

export async function syncNativeStatusBar(theme) {
  if (!isNativePlatform()) return;
  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    const isDark = theme === 'dark';
    await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light });
    await StatusBar.setBackgroundColor({ color: isDark ? '#09090b' : '#fafafa' });
  } catch {
    // No-op if plugin unavailable
  }
}

export async function hideNativeSplash() {
  if (!isNativePlatform()) return;
  try {
    const { SplashScreen } = await import('@capacitor/splash-screen');
    await SplashScreen.hide();
  } catch {
    // Ignore splash errors
  }
}

/**
 * Registers Android hardware Back button handler.
 * Calls `onBack()` and exits the app only if `onBack()` returns `'exit'`.
 */
export function subscribeNativeBackButton(onBack) {
  if (!isNativePlatform()) return () => {};
  let handle = null;
  let cancelled = false;

  import('@capacitor/app')
    .then(async ({ App }) => {
      if (cancelled) return;
      handle = await App.addListener('backButton', ({ canGoBack }) => {
        const action = onBack?.({ canGoBack });
        if (action === 'exit') {
          App.exitApp();
        }
      });
    })
    .catch(() => {});

  return () => {
    cancelled = true;
    handle?.remove?.().catch?.(() => {});
  };
}

export async function loadNativePreference(key) {
  if (!isNativePlatform()) return null;
  try {
    const { Preferences } = await import('@capacitor/preferences');
    const { value } = await Preferences.get({ key });
    return value ?? null;
  } catch {
    return null;
  }
}

export async function saveNativePreference(key, value) {
  if (!isNativePlatform()) return;
  try {
    const { Preferences } = await import('@capacitor/preferences');
    await Preferences.set({ key, value: String(value) });
  } catch {
    // Ignore preference write errors
  }
}
