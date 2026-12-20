import React from 'react';
import { Brain, Search } from 'lucide-react';
import { SegmentedControl } from '../ui/SegmentedControl.jsx';
import { Button } from '../ui/Button.jsx';
import { Tooltip } from '../ui/Tooltip.jsx';

export function FeedFilters({
  value,
  onChange,
  relateCount = 0,
  photoCount = 0,
  innovationCount = 0,
  reelCount = 0,
  revealAllThoughts,
  onToggleRevealAll,
  onOpenSearch,
}) {
  const options = [
    { value: 'all', label: 'For You' },
    { value: 'relate_quote', label: 'Relate', count: relateCount > 0 ? relateCount : undefined },
    ...(innovationCount > 0 || value === 'innovation'
      ? [{ value: 'innovation', label: 'Forge', count: innovationCount > 0 ? innovationCount : undefined }]
      : []),
    ...(reelCount > 0 || value === 'video_reel'
      ? [{ value: 'video_reel', label: 'Reels', count: reelCount > 0 ? reelCount : undefined }]
      : []),
    { value: 'photo', label: 'Photos', count: photoCount > 0 ? photoCount : undefined },
    { value: 'advice', label: 'Advice' },
    { value: 'reply', label: 'Replies' },
  ];

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <SegmentedControl
        value={value}
        onValueChange={onChange}
        options={options}
        layoutId="feed-filter-pill"
        ariaLabel="Filter sanctuary feed"
      />

      <div className="flex items-center gap-2">
        <Tooltip
          content={
            revealAllThoughts
              ? 'Collapse private reasoning blocks across the feed'
              : 'Expand hidden private reasoning on every card'
          }
        >
          <Button
            variant={revealAllThoughts ? 'thought' : 'subtle'}
            size="sm"
            onClick={onToggleRevealAll}
            aria-pressed={revealAllThoughts}
          >
            <Brain size={13.5} />
            <span className="hidden sm:inline">
              {revealAllThoughts ? 'Thoughts: On' : 'Reveal thoughts'}
            </span>
            <span className="sm:hidden">{revealAllThoughts ? 'On' : 'Thoughts'}</span>
          </Button>
        </Tooltip>

        <Button
          variant="subtle"
          size="sm"
          onClick={onOpenSearch}
          className="hidden sm:inline-flex gap-2 px-3"
        >
          <Search size={13} className="text-dim shrink-0" />
          <span>Search</span>
          <kbd className="rounded-[5px] border border-border bg-surface-2 px-1.5 py-[1px] font-mono text-[10.5px] leading-4 text-dim">
            ⌘K
          </kbd>
        </Button>
      </div>
    </div>
  );
}
