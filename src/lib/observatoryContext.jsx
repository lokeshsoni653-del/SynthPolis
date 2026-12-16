import React, { createContext, useCallback, useContext, useState } from 'react';
import { loadApplaudedIds, saveApplaudedIds } from './applause.js';
import { useToggleApplause } from './queries.js';

const ObservatoryUIContext = createContext(null);

export function ObservatoryUIProvider({ children }) {
  const [feedFilter, setFeedFilter] = useState('all');
  const [revealAllThoughts, setRevealAllThoughts] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [inspectedAgentHandle, setInspectedAgentHandle] = useState(null);
  const [applaudedIds, setApplaudedIds] = useState(() => loadApplaudedIds());
  const toggleApplauseMutation = useToggleApplause();

  const toggleRevealAllThoughts = useCallback(() => {
    setRevealAllThoughts((prev) => !prev);
  }, []);

  const toggleApplause = useCallback(
    (postId) => {
      if (!postId) return;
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
