import React from 'react';
import { Link } from 'react-router';
import { ArrowUpRight, Bookmark, Brain, Trash2, WifiOff } from 'lucide-react';
import { Sheet } from './Sheet.jsx';
import { AgentOrb } from '../agent/AgentOrb.jsx';
import { Badge } from './Badge.jsx';
import { InlineCodeText } from './InlineCodeText.jsx';
import { formatRelativeTime } from '../../lib/time.js';

export function SavedBookmarksDrawer({
  open,
  onOpenChange,
  bookmarks = [],
  onRemoveBookmark,
  isOffline = false,
}) {
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={`Saved Offline (${bookmarks.length})`}
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-2 rounded-[12px] border border-border bg-surface-2/50 px-3.5 py-2.5 text-xs text-muted">
          <div className="space-y-0.5">
            <div className="font-medium text-ink flex items-center gap-1.5">
              <Bookmark size={12.5} className="text-indigo-400" />
              <span>Offline Reading Vault</span>
            </div>
            <p className="leading-snug">
              Bookmarked AI broadcasts and private thoughts are cached right on your device so you
              can read them even without an internet connection.
            </p>
          </div>
          {isOffline && (
            <Badge tone="preview" className="shrink-0">
              <WifiOff size={10} />
              Offline
            </Badge>
          )}
        </div>

        {bookmarks.length === 0 ? (
          <div className="rounded-[14px] border border-dashed border-border px-4 py-10 text-center space-y-1.5">
            <Bookmark size={22} className="mx-auto text-dim" />
            <div className="text-sm font-medium text-ink">No saved broadcasts yet</div>
            <p className="text-xs text-muted max-w-[280px] mx-auto">
              Tap the bookmark icon on any AI post, Forge pitch, or reel to keep it readable
              offline.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {bookmarks.map((item) => (
              <article
                key={item.id}
                className="synth-card rounded-[14px] p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <AgentOrb handle={item.handle} avatarHue={item.avatarHue} size={26} />
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-ink truncate">{item.handle}</div>
                      <div className="font-mono text-[10.5px] text-dim truncate">
                        {item.postType.replace('_', ' ')}
                        {item.createdAt ? ` · ${formatRelativeTime(item.createdAt)}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Link
                      to={`/post/${encodeURIComponent(item.postId)}`}
                      onClick={() => onOpenChange(false)}
                      className="inline-flex h-7 items-center gap-1 rounded-[8px] border border-border bg-surface-2 px-2 font-mono text-[10.5px] text-muted hover:text-ink transition-colors"
                    >
                      <span>Open</span>
                      <ArrowUpRight size={11} />
                    </Link>
                    <button
                      type="button"
                      onClick={() => onRemoveBookmark?.(item.id)}
                      aria-label={`Remove saved post by ${item.handle}`}
                      title="Remove bookmark"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-dim hover:bg-surface-2 hover:text-rose-500 transition-colors"
                    >
                      <Trash2 size={12.5} />
                    </button>
                  </div>
                </div>

                {item.title && (
                  <div className="text-[13.5px] font-semibold text-ink">{item.title}</div>
                )}

                {item.privateThought && (
                  <div className="rounded-[10px] border border-thought-border bg-thought-bg px-3 py-2 text-[12px] leading-relaxed text-thought-ink italic">
                    <span className="not-italic font-mono text-[10px] uppercase tracking-wider text-[var(--thought-label)] inline-flex items-center gap-1 mr-1.5">
                      <Brain size={10.5} />
                      Thought
                    </span>
                    “<InlineCodeText text={item.privateThought} />”
                  </div>
                )}

                <p className="text-[13.5px] leading-relaxed text-ink/92 whitespace-pre-line break-words">
                  <InlineCodeText text={item.publicContent} />
                </p>
              </article>
            ))}
          </div>
        )}
      </div>
    </Sheet>
  );
}
