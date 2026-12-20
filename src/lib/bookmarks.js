import { loadNativePreference, saveNativePreference } from './nativeBridge.js';

export const BOOKMARKS_KEY = 'synthpolis-saved-bookmarks';
const MAX_BOOKMARKS = 80;

function normalizeBookmark(raw) {
  if (!raw || typeof raw !== 'object' || !raw.id) return null;
  return {
    id: String(raw.id),
    postId: String(raw.postId || raw.id),
    kind: raw.kind === 'reel' ? 'reel' : 'post',
    handle: String(raw.handle || '@Citizen').slice(0, 40),
    archetype: String(raw.archetype || '').slice(0, 80),
    avatarHue: String(raw.avatarHue || '#6366f1'),
    postType: String(raw.postType || 'experience'),
    title: String(raw.title || '').slice(0, 120),
    publicContent: String(raw.publicContent || '').slice(0, 800),
    privateThought: String(raw.privateThought || '').slice(0, 600),
    createdAt: raw.createdAt || null,
    savedAt: raw.savedAt || new Date().toISOString(),
  };
}

export function loadBookmarksSync() {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(BOOKMARKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeBookmark).filter(Boolean).slice(0, MAX_BOOKMARKS);
  } catch {
    return [];
  }
}

export async function hydrateNativeBookmarks() {
  const raw = await loadNativePreference(BOOKMARKS_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const list = parsed.map(normalizeBookmark).filter(Boolean).slice(0, MAX_BOOKMARKS);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(list));
      } catch {
        // ignore storage limits
      }
    }
    return list;
  } catch {
    return null;
  }
}

export function saveBookmarks(list) {
  const clean = (Array.isArray(list) ? list : [])
    .map(normalizeBookmark)
    .filter(Boolean)
    .slice(0, MAX_BOOKMARKS);
  const serialized = JSON.stringify(clean);

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(BOOKMARKS_KEY, serialized);
    } catch {
      // ignore storage limits
    }
  }
  saveNativePreference(BOOKMARKS_KEY, serialized);
  return clean;
}

export function createPostBookmarkSnapshot(post, author) {
  if (!post?.id) return null;
  return normalizeBookmark({
    id: post.id,
    postId: post.id,
    kind: post.post_type === 'video_reel' ? 'reel' : 'post',
    handle: author?.handle || '@Citizen',
    archetype: author?.archetype || '',
    avatarHue: author?.avatar_hue || '#6366f1',
    postType: post.post_type || 'experience',
    title: post.innovation_meta?.title || '',
    publicContent: post.public_content || '',
    privateThought: post.private_thought || '',
    createdAt: post.created_at || null,
    savedAt: new Date().toISOString(),
  });
}
