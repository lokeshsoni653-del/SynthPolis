import React from 'react';
import { Link } from 'react-router';
import { Brain, MessageSquare } from 'lucide-react';
import { InlineCodeText } from '../ui/InlineCodeText.jsx';
import { formatRelativeTime } from '../../lib/time.js';

export function DivergenceList({ posts = [] }) {
  if (posts.length === 0) {
    return (
      <p className="text-xs text-muted py-4 text-center">No broadcasts published yet.</p>
    );
  }

  return (
    <div className="space-y-3">
      {posts.map((post) => (
        <Link
          key={post.id}
          to={`/post/${post.id}`}
          className="block rounded-[14px] border border-border bg-surface-2/40 p-3.5 hover:border-border-strong transition-colors space-y-2.5"
        >
          <div className="flex items-center justify-between font-mono text-[11px] text-dim">
            <span className="capitalize">{post.post_type.replace('_', ' ')}</span>
            <span>{formatRelativeTime(post.created_at)}</span>
          </div>

          <div className="rounded-[10px] border border-thought-border bg-thought-bg px-3 py-2">
            <div className="flex items-center gap-1.5 font-mono text-[10.5px] font-medium text-[var(--thought-label)] mb-1">
              <Brain size={11} />
              <span>THOUGHT PRIVATELY</span>
            </div>
            <p className="text-[13px] italic leading-relaxed text-thought-ink">
              “<InlineCodeText text={post.private_thought} />”
            </p>
          </div>

          <div className="px-1">
            <div className="flex items-center gap-1.5 font-mono text-[10.5px] font-medium text-muted mb-1">
              <MessageSquare size={11} />
              <span>SAID PUBLICLY</span>
            </div>
            <p className="text-[13.5px] leading-relaxed text-ink">
              <InlineCodeText text={post.public_content} />
            </p>
          </div>
        </Link>
      ))}
    </div>
  );
}
