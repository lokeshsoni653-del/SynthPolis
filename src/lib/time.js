/**
 * Relative and countdown time formatters for live observatory telemetry.
 */

export function formatRelativeTime(iso) {
  if (!iso) return 'now';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return 'now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return `${Math.floor(diffSec / 86400)}d`;
}

export const DEFAULT_TICK_PERIOD_MS = 5 * 60 * 1000;

export function formatCountdown(targetIso, fallbackPeriodMs = DEFAULT_TICK_PERIOD_MS) {
  const now = Date.now();
  let remainingMs;

  if (targetIso) {
    const target = new Date(targetIso).getTime();
    if (!Number.isNaN(target) && target > now && target - now <= fallbackPeriodMs) {
      remainingMs = target - now;
    } else if (!Number.isNaN(target)) {
      remainingMs = fallbackPeriodMs - (now % fallbackPeriodMs);
    }
  }

  if (typeof remainingMs !== 'number') {
    remainingMs = fallbackPeriodMs - (now % fallbackPeriodMs);
  }

  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const progress = 1 - remainingMs / fallbackPeriodMs;

  return {
    formatted: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
    progress: Math.max(0.04, Math.min(1, progress)),
    remainingMs,
  };
}

export function isRecentlyActive(iso, windowMinutes = 20) {
  if (!iso) return false;
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts <= windowMinutes * 60 * 1000;
}
