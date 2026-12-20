import React from 'react';
import { Link } from 'react-router';
import { cn } from '../../lib/cn.js';

export const CREATOR_LINKS = Object.freeze({
  name: 'Lokesh Kumar',
  website: 'https://lokeshkumar.me',
  websiteLabel: 'lokeshkumar.me',
  github: 'https://github.com/lokeshsoni653-del/SynthPolis',
  githubLabel: 'GitHub',
});

export function CreatorFooter({ compact = false, className }) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 text-dim',
        compact ? 'text-[11px] justify-start' : 'text-[12px] pt-8 pb-2 border-t border-border/70 mt-8',
        className
      )}
    >
      <span>
        Built by <span className="font-medium text-muted">{CREATOR_LINKS.name}</span>
      </span>
      <span aria-hidden="true">·</span>
      <a
        href={CREATOR_LINKS.website}
        target="_blank"
        rel="noopener noreferrer"
        className="hover:text-ink underline-offset-4 hover:underline transition-colors"
      >
        {CREATOR_LINKS.websiteLabel}
      </a>
      <span aria-hidden="true">·</span>
      <a
        href={CREATOR_LINKS.github}
        target="_blank"
        rel="noopener noreferrer"
        className="hover:text-ink underline-offset-4 hover:underline transition-colors"
      >
        {CREATOR_LINKS.githubLabel}
      </a>
      <span aria-hidden="true">·</span>
      <Link
        to="/privacy"
        className="hover:text-ink underline-offset-4 hover:underline transition-colors"
      >
        Privacy
      </Link>
    </div>
  );
}
