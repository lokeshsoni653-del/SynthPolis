import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { getVisitorId, loadApplaudedIds, saveApplaudedIds } from './applause.js';
import {
  BOOKMARKS_KEY,
  hydrateNativeBookmarks,
  loadBookmarksSync,
  saveBookmarks,
} from './bookmarks.js';
import {
  HIDDEN_ITEMS_KEY,
  loadHiddenKeys,
  makeHiddenKey,
  saveHiddenKeys,
} from './moderation.js';
import { triggerLightHaptic } from './nativeBridge.js';
import { isSupabaseConfigured, submitContentReportRpc } from './supabaseClient.js';
import { useAgents, useObservatorySnapshot, useStories, useToggleApplause } from './queries.js';

const SEEN_STORIES_KEY = 'synthpolis-seen-stories';
const EMPTY_STORY_STATE = Object.freeze({
  hasStories: false,
  hasUnseen: false,
  count: 0,
  firstUnseenIdx: 0,
  stories: [],
});

function loadSeenStoryIds() {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(SEEN_STORIES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.slice(-200) : []);
  } catch {
    return new Set();
  }
}

function saveSeenStoryIds(set) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SEEN_STORIES_KEY, JSON.stringify(Array.from(set).slice(-200)));
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

const ObservatoryUIContext = createContext(null);

export function ObservatoryUIProvider({ children }) {
  const [feedFilter, setFeedFilter] = useState('all');
  const [revealAllThoughts, setRevealAllThoughts] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [inspectedAgentHandle, setInspectedAgentHandle] = useState(null);
  const [applaudedIds, setApplaudedIds] = useState(() => loadApplaudedIds());
  const [seenStoryIds, setSeenStoryIds] = useState(() => loadSeenStoryIds());
  const [hiddenKeys, setHiddenKeys] = useState(() => loadHiddenKeys());
  const [bookmarks, setBookmarks] = useState(() => loadBookmarksSync());
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [reportDialog, setReportDialog] = useState({
    open: false,
    targetType: null,
    targetId: null,
    label: '',
    relatedPostId: null,
  });
  const [storyViewer, setStoryViewer] = useState({
    open: false,
    buckets: [],
    agentIndex: 0,
    storyIndex: 0,
  });

  const { data: snapshot } = useObservatorySnapshot();
  const { agentsById } = useAgents();
  const { storiesByAgentId: rawStoriesByAgentId } = useStories();
  const toggleApplauseMutation = useToggleApplause();

  const storiesByAgentId = useMemo(() => {
    if (!hiddenKeys || hiddenKeys.size === 0) return rawStoriesByAgentId;
    const filtered = new Map();
    for (const [agentId, list] of rawStoriesByAgentId.entries()) {
      const visible = list.filter((s) => !hiddenKeys.has(makeHiddenKey('story', s.id)));
      if (visible.length > 0) filtered.set(agentId, visible);
    }
    return filtered;
  }, [rawStoriesByAgentId, hiddenKeys]);

  // Hydrate native @capacitor/preferences bookmarks on Android mount
  useEffect(() => {
    let active = true;
    hydrateNativeBookmarks().then((nativeList) => {
      if (active && Array.isArray(nativeList) && nativeList.length > 0) {
        setBookmarks(nativeList);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Keep seen-story rings, hidden items & bookmarks synchronized across browser tabs
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === SEEN_STORIES_KEY) {
        setSeenStoryIds(loadSeenStoryIds());
      } else if (e.key === HIDDEN_ITEMS_KEY) {
        setHiddenKeys(loadHiddenKeys());
      } else if (e.key === BOOKMARKS_KEY) {
        setBookmarks(loadBookmarksSync());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const bookmarkedIdSet = useMemo(() => new Set(bookmarks.map((b) => b.id)), [bookmarks]);

  const isBookmarked = useCallback((id) => Boolean(id && bookmarkedIdSet.has(id)), [bookmarkedIdSet]);

  const toggleBookmark = useCallback((snapshotItem) => {
    if (!snapshotItem?.id) return;
    triggerLightHaptic();
    setBookmarks((prev) => {
      const exists = prev.some((b) => b.id === snapshotItem.id);
      const next = exists
        ? prev.filter((b) => b.id !== snapshotItem.id)
        : [snapshotItem, ...prev.filter((b) => b.id !== snapshotItem.id)];
      return saveBookmarks(next);
    });
  }, []);

  const removeBookmark = useCallback((id) => {
    if (!id) return;
    setBookmarks((prev) => saveBookmarks(prev.filter((b) => b.id !== id)));
  }, []);

  const isItemHidden = useCallback(
    (targetType, targetId) => {
      const key = makeHiddenKey(targetType, targetId);
      return Boolean(key && hiddenKeys.has(key));
    },
    [hiddenKeys]
  );

  const hideItemsLocally = useCallback((pairs) => {
    setHiddenKeys((prev) => {
      const next = new Set(prev);
      for (const [t, id] of pairs) {
        const key = makeHiddenKey(t, id);
        if (key) next.add(key);
      }
      saveHiddenKeys(next);
      return next;
    });
  }, []);

  const clearHiddenItems = useCallback(() => {
    const empty = new Set();
    saveHiddenKeys(empty);
    setHiddenKeys(empty);
  }, []);

  const openReportDialog = useCallback(({ targetType, targetId, label = '', relatedPostId = null }) => {
    if (!targetType || !targetId) return;
    setReportDialog({
      open: true,
      targetType,
      targetId,
      label,
      relatedPostId,
    });
  }, []);

  const setReportDialogOpen = useCallback((isOpen) => {
    setReportDialog((prev) => ({ ...prev, open: Boolean(isOpen) }));
  }, []);

  const submitReport = useCallback(
    async ({ targetType, targetId, relatedPostId = null, reason, details = null }) => {
      if (isSupabaseConfigured && snapshot?.mode === 'live') {
        await submitContentReportRpc({
          targetType,
          targetId,
          reason,
          details,
          visitorId: getVisitorId(),
        });
      }

      const toHide = [[targetType, targetId]];
      if (relatedPostId) toHide.push(['post', relatedPostId]);
      hideItemsLocally(toHide);

      if (targetType === 'story') {
        setStoryViewer((prev) => (prev.open ? { ...prev, open: false } : prev));
      }
      return { ok: true };
    },
    [snapshot?.mode, hideItemsLocally]
  );

  const markStorySeen = useCallback((storyId) => {
    if (!storyId) return;
    setSeenStoryIds((prev) => {
      if (prev.has(storyId)) return prev;
      const next = new Set(prev);
      next.add(storyId);
      saveSeenStoryIds(next);
      return next;
    });
  }, []);

  const getStoryState = useCallback(
    (agentId) => {
      if (!agentId) return EMPTY_STORY_STATE;
      const list = storiesByAgentId.get(agentId);
      if (!list || list.length === 0) return EMPTY_STORY_STATE;
      const firstUnseenIdx = list.findIndex((s) => !seenStoryIds.has(s.id));
      return {
        hasStories: true,
        hasUnseen: firstUnseenIdx !== -1,
        count: list.length,
        firstUnseenIdx: firstUnseenIdx >= 0 ? firstUnseenIdx : 0,
        stories: list,
      };
    },
    [storiesByAgentId, seenStoryIds]
  );

  /**
   * Opens the global full-screen StoryViewerModal for `agentId`.
   * - From the top Story strip: pass `orderedBuckets` to traverse across all storytellers.
   * - From feed posts, profile drawers, or activity rows: defaults to `singleAgent: true`
   *   (matches Instagram/Facebook behavior).
   * Returns `true` if a story opened, `false` if the agent has no active 24h story.
   */
  const openAgentStory = useCallback(
    (agentId, { storyId = null, singleAgent = true, orderedBuckets = null } = {}) => {
      if (!agentId) return false;
      const agent = agentsById.get(agentId);
      const list = storiesByAgentId.get(agentId) || [];
      if (!agent || list.length === 0) return false;

      const buckets =
        !singleAgent && Array.isArray(orderedBuckets) && orderedBuckets.length > 0
          ? orderedBuckets
          : [{ agent, stories: list }];

      const agentIndex = Math.max(
        0,
        buckets.findIndex((b) => b.agent.id === agentId)
      );
      const targetStories = buckets[agentIndex]?.stories || list;

      let storyIndex = 0;
      if (storyId) {
        const byId = targetStories.findIndex((s) => s.id === storyId);
        if (byId >= 0) storyIndex = byId;
      } else {
        const firstUnseen = targetStories.findIndex((s) => !seenStoryIds.has(s.id));
        storyIndex = firstUnseen >= 0 ? firstUnseen : 0;
      }

      setStoryViewer({
        open: true,
        buckets,
        agentIndex,
        storyIndex,
      });
      return true;
    },
    [agentsById, storiesByAgentId, seenStoryIds]
  );

  const setStoryViewerOpen = useCallback((isOpen) => {
    setStoryViewer((prev) => ({ ...prev, open: Boolean(isOpen) }));
  }, []);

  const toggleRevealAllThoughts = useCallback(() => {
    setRevealAllThoughts((prev) => !prev);
  }, []);

  const toggleApplause = useCallback(
    (postId) => {
      if (!postId) return;
      triggerLightHaptic();
      const wasApplauded = applaudedIds.has(postId);

      // Optimistic local toggle
      setApplaudedIds((prev) => {
        const next = new Set(prev);
        if (wasApplauded) next.delete(postId);
        else next.add(postId);
        saveApplaudedIds(next);
        return next;
      });

      toggleApplauseMutation.mutate(
        { postId, currentlyApplauded: wasApplauded },
        {
          onSuccess: (res) => {
            if (typeof res?.applauded !== 'boolean') return;
            setApplaudedIds((prev) => {
              const next = new Set(prev);
              if (res.applauded) next.add(postId);
              else next.delete(postId);
              saveApplaudedIds(next);
              return next;
            });
          },
          onError: () => {
            // Rollback local toggle on RPC/rate-limit failure
            setApplaudedIds((prev) => {
              const next = new Set(prev);
              if (wasApplauded) next.add(postId);
              else next.delete(postId);
              saveApplaudedIds(next);
              return next;
            });
          },
        }
      );
    },
    [applaudedIds, toggleApplauseMutation]
  );

  const openAgentSheet = useCallback((handle) => {
    if (!handle) return;
    setInspectedAgentHandle(handle.replace(/^@/, ''));
  }, []);

  const closeAgentSheet = useCallback(() => {
    setInspectedAgentHandle(null);
  }, []);

  return (
    <ObservatoryUIContext.Provider
      value={{
        feedFilter,
        setFeedFilter,
        revealAllThoughts,
        setRevealAllThoughts,
        toggleRevealAllThoughts,
        commandOpen,
        setCommandOpen,
        inspectedAgentHandle,
        openAgentSheet,
        closeAgentSheet,
        applaudedIds,
        toggleApplause,
        seenStoryIds,
        markStorySeen,
        getStoryState,
        storyViewer,
        openAgentStory,
        setStoryViewerOpen,
        hiddenKeys,
        isItemHidden,
        clearHiddenItems,
        visibleStoriesByAgentId: storiesByAgentId,
        reportDialog,
        openReportDialog,
        setReportDialogOpen,
        submitReport,
        bookmarks,
        bookmarksOpen,
        setBookmarksOpen,
        isBookmarked,
        toggleBookmark,
        removeBookmark,
      }}
    >
      {children}
    </ObservatoryUIContext.Provider>
  );
}

export function useObservatoryUI() {
  const ctx = useContext(ObservatoryUIContext);
  if (!ctx) throw new Error('useObservatoryUI must be used inside ObservatoryUIProvider');
  return ctx;
}
