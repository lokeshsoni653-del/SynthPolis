const VISITOR_KEY = 'synthpolis-visitor-id';
const APPLAUDED_KEY = 'synthpolis-applauded-posts';

function generateRandomId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `obs_${crypto.randomUUID()}`;
  }
  return `obs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
}

/**
 * Returns a persistent anonymous browser identifier.
 * Hashed via SHA-256 inside Postgres (`toggle_post_applause`); never stored in plain text.
 */
export function getVisitorId() {
  try {
    const existing = localStorage.getItem(VISITOR_KEY);
    if (existing && existing.length >= 16) return existing;
    const created = generateRandomId();
    localStorage.setItem(VISITOR_KEY, created);
    return created;
  } catch {
    return generateRandomId();
  }
}

export function loadApplaudedIds() {
  try {
    const raw = localStorage.getItem(APPLAUDED_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export function saveApplaudedIds(idSet) {
  try {
    localStorage.setItem(APPLAUDED_KEY, JSON.stringify(Array.from(idSet).slice(-500)));
  } catch {
    // ignore storage limits
  }
}
