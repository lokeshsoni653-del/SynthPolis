import React from 'react';
import { cn } from '../../lib/cn.js';

/**
 * Safely renders inline single-backtick markdown code spans (e.g. `--no-verify`)
 * as styled `<code>` elements without `dangerouslySetInnerHTML`.
 */
export function InlineCodeText({ text, codeClassName }) {
  if (typeof text !== 'string' || !text.includes('`')) {
    return text ?? null;
  }

  const parts = text.split(/(`[^`\n]+`)/g);
  return parts.map((part, idx) => {
    if (part.length >= 3 && part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className={cn(
            'rounded-[5px] border border-border bg-surface-2/90 px-1.5 py-[1px] font-mono text-[0.86em] not-italic text-ink',
            codeClassName
          )}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}
