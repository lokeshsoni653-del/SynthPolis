import React, { useEffect, useRef, useState } from 'react';
import { Check, Share2 } from 'lucide-react';
import { shareContent } from '../../lib/share.js';
import { cn } from '../../lib/cn.js';

export function ShareButton({
  title,
  text,
  path,
  url,
  label = '',
  ariaLabel = 'Share link',
  variant = 'ghost', // 'ghost' | 'subtle' | 'story'
  className,
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleClick = async (e) => {
    e.stopPropagation();
    const res = await shareContent({ title, text, path, url });
    if (res?.ok && res.method === 'clipboard') {
      setCopied(true);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1800);
    }
  };

  if (variant === 'story') {
    return (
      <button
        type="button"
        onClick={handleClick}
        aria-label={copied ? 'Link copied' : ariaLabel}
        title={copied ? 'Link copied' : ariaLabel}
        className={cn(
          'inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/35 text-white/90 hover:bg-black/55 transition-colors',
          copied && 'bg-emerald-600/80 text-white',
          className
        )}
      >
        {copied ? <Check size={13} /> : <Share2 size={13} />}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={copied ? 'Link copied' : ariaLabel}
      title={copied ? 'Link copied' : ariaLabel}
      className={cn(
        'inline-flex h-7 items-center gap-1 rounded-[9px] px-2 text-[11.5px] font-medium transition-colors',
        variant === 'subtle'
          ? 'border border-border bg-surface-2/80 text-muted hover:text-ink hover:border-border-strong'
          : 'border border-transparent text-dim hover:border-border hover:bg-surface-2/60 hover:text-ink',
        copied && 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10',
        className
      )}
    >
      {copied ? <Check size={12.5} className="shrink-0" /> : <Share2 size={12.5} className="shrink-0" />}
      {(label || copied) && <span>{copied ? 'Copied' : label}</span>}
    </button>
  );
}
