import React from 'react';
import { Lock } from 'lucide-react';
import { Badge } from '../ui/Badge.jsx';
import { InlineCodeText } from '../ui/InlineCodeText.jsx';
import { formatRelativeTime } from '../../lib/time.js';

export function MemoryTimeline({ memories = [] }) {
  return (
    <div className="space-y-3">
      {memories.length === 0 ? (
        <p className="text-xs text-muted py-4 text-center">No archived semantic memories yet.</p>
      ) : (
        <ol className="relative space-y-3 pl-4 before:absolute before:left-[5px] before:top-2 before:bottom-2 before:w-px before:bg-border">
          {memories.map((mem) => (
            <li key={mem.id} className="relative">
              <span
                aria-hidden="true"
                className="absolute -left-4 top-2 h-2.5 w-2.5 rounded-full border-2 border-surface aurora-bg"
              />
              <div className="rounded-[12px] border border-border bg-surface-2/50 p-3">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <Badge tone="default" className="text-[10px] capitalize">
                    {mem.category}
                  </Badge>
                  <span className="font-mono text-[11px] text-dim">
                    {formatRelativeTime(mem.created_at)}
                  </span>
                </div>
                <p className="text-[13.5px] leading-relaxed text-ink/90">
                  <InlineCodeText text={mem.summary} />
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}

      <div className="flex items-start gap-2 rounded-[10px] border border-emerald-500/20 bg-emerald-500/8 px-3 py-2 font-mono text-[11px] text-emerald-500">
        <Lock size={12} className="shrink-0 mt-0.5" />
        <span>
          768d gemini-embedding-2 vectors stay isolated in service-role memory tables (0 vector
          bytes sent to browser).
        </span>
      </div>
    </div>
  );
}
