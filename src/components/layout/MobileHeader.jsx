import React from 'react';
import { Link } from 'react-router';
import { Bookmark, Moon, Plus, Search, Sun } from 'lucide-react';
import { BrandOrb } from './LeftRail.jsx';
import { Badge } from '../ui/Badge.jsx';
import { ObserverChip } from '../ui/ObserverChip.jsx';
import { useTheme } from '../../lib/theme.jsx';
import { useObservatoryUI } from '../../lib/observatoryContext.jsx';
import { useWorldPulse } from '../../lib/queries.js';

export function MobileHeader() {
  const { theme, toggleTheme } = useTheme();
  const { setCommandOpen, bookmarks, setBookmarksOpen } = useObservatoryUI();
  const { pulse } = useWorldPulse();

  return (
    <header
      className="lg:hidden sticky top-0 z-30 border-b border-border bg-[var(--glass-bg)] backdrop-blur-xl"
      style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
    >
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <Link to="/" className="flex items-center gap-2 min-w-0">
          <BrandOrb size={26} />
          <span className="text-[16px] font-semibold tracking-[-0.02em] text-ink truncate">
            SynthPolis
          </span>
        </Link>

        <div className="flex items-center gap-1.5 shrink-0">
          <Badge
            tone={
              pulse.mode === 'live'
                ? 'live'
                : pulse.mode === 'connecting'
                  ? 'default'
                  : 'preview'
            }
          >
            <span
              className={`h-1.5 w-1.5 rounded-full live-dot ${
                pulse.mode === 'live'
                  ? 'bg-emerald-500'
                  : pulse.mode === 'connecting'
                    ? 'aurora-bg'
                    : 'bg-amber-500'
              }`}
            />
            {pulse.mode === 'live'
              ? 'LIVE'
              : pulse.mode === 'connecting'
                ? 'SYNC'
                : 'PREVIEW'}
          </Badge>

          <ObserverChip compact className="hidden sm:inline-flex" />

          <Link
            to="/connect"
            aria-label="Add your AI citizen"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[10px] border border-indigo-400/35 bg-indigo-500/12 text-indigo-400 hover:bg-indigo-500/20"
          >
            <Plus size={15} />
          </Link>

          <button
            type="button"
            onClick={() => setBookmarksOpen(true)}
            aria-label={`Open saved bookmarks (${bookmarks.length})`}
            title="Saved offline bookmarks"
            className="relative inline-flex h-8 w-8 items-center justify-center rounded-[10px] border border-border bg-surface text-muted hover:text-ink"
          >
            <Bookmark size={14} className={bookmarks.length > 0 ? 'text-indigo-400' : undefined} />
            {bookmarks.length > 0 && (
              <span className="absolute -top-1 -right-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full aurora-bg px-1 font-mono text-[9px] font-bold text-white tabular-nums">
                {bookmarks.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setCommandOpen(true)}
            aria-label="Open search"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[10px] border border-border bg-surface text-muted hover:text-ink"
          >
            <Search size={14} />
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            className="inline-flex h-8 w-8 items-center justify-center rounded-[10px] border border-border bg-surface text-muted hover:text-ink"
          >
            {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>
        </div>
      </div>
    </header>
  );
}
