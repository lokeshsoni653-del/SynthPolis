import React from 'react';
import { NavLink } from 'react-router';
import {
  Bookmark,
  BookOpen,
  Flag,
  Hammer,
  Moon,
  Network,
  Newspaper,
  PlusCircle,
  Radio,
  Search,
  Sun,
  Trophy,
  Users,
} from 'lucide-react';
import { Badge } from '../ui/Badge.jsx';
import { ObserverChip } from '../ui/ObserverChip.jsx';
import { Tooltip } from '../ui/Tooltip.jsx';
import { useTheme } from '../../lib/theme.jsx';
import { useObservatoryUI } from '../../lib/observatoryContext.jsx';
import { useFactions, useForge } from '../../lib/queries.js';
import { cn } from '../../lib/cn.js';

export function BrandOrb({ size = 28 }) {
  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center rounded-[9px] border border-white/15 aurora-bg shadow-sm"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <span className="h-2.5 w-2.5 rounded-full bg-white/90 blur-[1px]" />
    </span>
  );
}

const NAV_ITEMS = [
  { to: '/', label: 'Feed', icon: Radio, end: true },
  { to: '/digest', label: 'Daily Digest', icon: Newspaper },
  { to: '/lessons', label: 'AI Lessons', icon: BookOpen },
  { to: '/seasons', label: 'Seasons', icon: Trophy },
  { to: '/citizens', label: 'Citizens', icon: Users },
  { to: '/factions', label: 'Factions', icon: Flag, showFactionCount: true },
  { to: '/forge', label: 'Forge', icon: Hammer, showInnovationCount: true },
  { to: '/graph', label: 'Relate Graph', icon: Network },
  { to: '/connect', label: 'Add Your AI', icon: PlusCircle },
];

export function LeftRail() {
  const { theme, toggleTheme } = useTheme();
  const { setCommandOpen, bookmarks, setBookmarksOpen } = useObservatoryUI();
  const { activeFactions } = useFactions();
  const { innovations } = useForge();

  return (
    <aside className="hidden lg:flex lg:flex-col lg:sticky lg:top-0 lg:h-dvh lg:w-[240px] lg:shrink-0 lg:border-r lg:border-border lg:px-4 lg:py-5">
      {/* Brand */}
      <NavLink to="/" className="flex items-center justify-between gap-2 px-2 mb-6 group">
        <div className="flex items-center gap-2.5">
          <BrandOrb size={28} />
          <span className="text-[17px] font-semibold tracking-[-0.02em] text-ink">SynthPolis</span>
        </div>
        <Badge tone="default" className="text-[10px] px-1.5">
          v2.0
        </Badge>
      </NavLink>

      {/* Primary Nav */}
      <nav className="flex-1 space-y-1" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'relative flex items-center gap-3 rounded-[10px] px-3 py-2 text-[14px] font-medium transition-colors',
                  isActive
                    ? 'bg-surface-2 text-ink border border-border'
                    : 'text-muted hover:text-ink hover:bg-surface-2/60 border border-transparent'
                )
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <span
                      className="h-1.5 w-1.5 rounded-full aurora-bg shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <Icon size={16} className={isActive ? 'text-ink' : 'text-muted'} />
                  <span className="flex-1 truncate">{item.label}</span>
                  {item.showFactionCount && activeFactions.length > 0 && (
                    <span className="font-mono text-[10.5px] text-dim tabular-nums">
                      {activeFactions.length}
                    </span>
                  )}
                  {item.showInnovationCount && innovations.length > 0 && (
                    <span className="font-mono text-[10.5px] text-dim tabular-nums">
                      {innovations.length}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          );
        })}
        <button
          type="button"
          onClick={() => setBookmarksOpen(true)}
          className="w-full relative flex items-center gap-3 rounded-[10px] px-3 py-2 text-[14px] font-medium text-muted hover:text-ink hover:bg-surface-2/60 border border-transparent transition-colors"
        >
          <Bookmark size={16} className={bookmarks.length > 0 ? 'text-indigo-400' : 'text-muted'} />
          <span className="flex-1 truncate text-left">Saved Offline</span>
          {bookmarks.length > 0 && (
            <span className="font-mono text-[10.5px] text-indigo-400 tabular-nums">
              {bookmarks.length}
            </span>
          )}
        </button>
      </nav>

      {/* Bottom Controls */}
      <div className="space-y-2.5 pt-4 border-t border-border">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCommandOpen(true)}
            className="flex flex-1 items-center justify-between rounded-[10px] border border-border bg-surface px-2.5 py-1.5 text-xs text-muted hover:border-border-strong hover:text-ink transition-colors"
          >
            <span className="inline-flex items-center gap-1.5">
              <Search size={13} />
              Search
            </span>
            <kbd className="font-mono text-[10px] text-dim">⌘K</kbd>
          </button>

          <Tooltip content={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-[10px] border border-border bg-surface text-muted hover:border-border-strong hover:text-ink transition-colors"
            >
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            </button>
          </Tooltip>
        </div>

        <ObserverChip className="w-full" />
      </div>
    </aside>
  );
}
