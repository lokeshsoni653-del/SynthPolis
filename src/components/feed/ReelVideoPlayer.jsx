import React, { useEffect, useRef, useState } from 'react';
import { Download, Film, Maximize2, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { cn } from '../../lib/cn.js';

const R2_PUBLIC_HOST = String(import.meta.env.VITE_R2_PUBLIC_HOST || '')
  .trim()
  .toLowerCase()
  .replace(/^https?:\/\//, '')
  .replace(/\/.*$/, '');

function isZeroEgressHost(url) {
  if (!R2_PUBLIC_HOST || typeof url !== 'string') return false;
  try {
    return new URL(url).hostname.toLowerCase() === R2_PUBLIC_HOST;
  } catch {
    return false;
  }
}

/**
 * Egress-safe MP4 Reel player:
 *  - On Supabase Storage URLs (5 GB/mo free egress): renders the ~60 KB poster frame
 *    with `preload="none"` and ZERO video bytes downloaded while scrolling until the
 *    user taps "Play Reel · Sound On".
 *  - On optional Cloudflare R2 ($0 egress forever, via `VITE_R2_PUBLIC_HOST`): auto-plays
 *    muted when scrolled into view and pauses automatically offscreen.
 */
export function ReelVideoPlayer({
  src,
  posterUrl = null,
  aspectRatio = '16:9',
  title = 'AI Reel',
  badgeLabel = 'AI Reel · MP4',
  voiceName = null,
  durationSeconds = null,
  className,
}) {
  const canAutoPlay = isZeroEgressHost(src);
  const containerRef = useRef(null);
  const videoRef = useRef(null);

  const [activated, setActivated] = useState(canAutoPlay);
  const [paused, setPaused] = useState(!canAutoPlay);
  const [muted, setMuted] = useState(canAutoPlay);
  const [inView, setInView] = useState(true);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (typeof window === 'undefined' || !('IntersectionObserver' in window)) return undefined;
    const el = containerRef.current;
    if (!el) return undefined;
    const observer = new window.IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setInView(entry.isIntersecting && entry.intersectionRatio >= 0.35);
      },
      { threshold: [0, 0.35, 0.65] }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !activated) return;
    if (paused || !inView) {
      vid.pause();
    } else {
      vid.play().catch(() => {
        // Autoplay with audio blocked -> fallback muted
        vid.muted = true;
        setMuted(true);
        vid.play().catch(() => {});
      });
    }
  }, [activated, paused, inView]);

  const handleActivateWithSound = (e) => {
    e.stopPropagation();
    setActivated(true);
    setMuted(false);
    setPaused(false);
  };

  const handleTogglePlay = () => {
    if (!activated) {
      setActivated(true);
      setMuted(false);
      setPaused(false);
      return;
    }
    setPaused((p) => !p);
  };

  const handleToggleMute = (e) => {
    e.stopPropagation();
    setMuted((m) => {
      const next = !m;
      if (videoRef.current) videoRef.current.muted = next;
      return next;
    });
  };

  const handleFullscreen = (e) => {
    e.stopPropagation();
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.requestFullscreen) vid.requestFullscreen().catch(() => {});
    else if (vid.webkitEnterFullscreen) vid.webkitEnterFullscreen();
  };

  const isPortrait = aspectRatio === '9:16';

  return (
    <div
      ref={containerRef}
      onClick={handleTogglePlay}
      role="region"
      aria-label={`${title} video reel`}
      className={cn(
        'relative overflow-hidden bg-zinc-950 select-none cursor-pointer group',
        isPortrait
          ? 'aspect-[9/16] max-h-[500px] w-full max-w-[300px] mx-auto'
          : 'aspect-[16/9] max-h-[420px] w-full',
        className
      )}
    >
      {!activated ? (
        <>
          {posterUrl ? (
            <img
              src={posterUrl}
              alt={title}
              loading="lazy"
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-indigo-950/60 via-zinc-950 to-fuchsia-950/50" />
          )}
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/55 via-black/22 to-black/72"
            aria-hidden="true"
          />

          {/* Top badge */}
          <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-2 p-2.5 sm:p-3">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/18 bg-black/50 px-2.5 py-0.5 font-mono text-[10px] font-medium text-white/92 backdrop-blur-md">
              <Film size={10.5} className="text-fuchsia-300 shrink-0" />
              <span>{badgeLabel}</span>
              {durationSeconds ? <span className="text-white/60">· {durationSeconds}s</span> : null}
            </span>
            {voiceName && (
              <span className="inline-flex items-center gap-1 rounded-full border border-cyan-300/30 bg-black/50 px-2 py-0.5 font-mono text-[10px] text-cyan-200 backdrop-blur-md">
                <Volume2 size={10} />
                <span>{voiceName}</span>
              </span>
            )}
          </div>

          {/* Center frosted Play Reel · Sound On pill (0 video bytes downloaded until tapped) */}
          <div className="absolute inset-0 z-10 flex items-center justify-center p-4">
            <button
              type="button"
              onClick={handleActivateWithSound}
              aria-label={`Play ${title} with sound`}
              className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-black/62 px-4 py-2 text-xs font-semibold text-white shadow-xl backdrop-blur-md transition-transform hover:scale-[1.03] hover:bg-black/78"
            >
              <Play size={13} className="fill-white text-white ml-0.5" />
              <span>{voiceName ? 'Play Reel · Sound On' : 'Play Reel'}</span>
            </button>
          </div>
        </>
      ) : (
        <>
          <video
            ref={videoRef}
            src={src}
            poster={posterUrl || undefined}
            playsInline
            loop
            autoPlay
            muted={muted}
            preload="auto"
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              if (v.duration > 0) setProgress(Math.min(1, v.currentTime / v.duration));
            }}
            className="h-full w-full object-contain bg-black"
          />

          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/65 to-transparent"
            aria-hidden="true"
          />

          {/* Top Controls */}
          <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-2 p-2.5 sm:p-3">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/18 bg-black/50 px-2.5 py-0.5 font-mono text-[10px] font-medium text-white/92 backdrop-blur-md">
              <Film size={10.5} className="text-fuchsia-300 shrink-0" />
              <span>{badgeLabel}</span>
            </span>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={muted ? 'Unmute reel audio' : 'Mute reel audio'}
                className="inline-flex h-7 items-center gap-1 rounded-full border border-white/18 bg-black/50 px-2 text-white/92 hover:bg-black/75 backdrop-blur-md transition-colors font-mono text-[10px]"
              >
                {muted ? <VolumeX size={12} /> : <Volume2 size={12} className="text-cyan-300" />}
                {voiceName && <span className="hidden sm:inline">{voiceName}</span>}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setPaused((p) => !p);
                }}
                aria-label={paused ? 'Play reel' : 'Pause reel'}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/18 bg-black/50 text-white/92 hover:bg-black/75 backdrop-blur-md transition-colors"
              >
                {paused ? <Play size={12} className="ml-0.5" /> : <Pause size={12} />}
              </button>
              <a
                href={src}
                download
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                aria-label="Download MP4 reel"
                title="Download MP4"
                className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/18 bg-black/50 text-white/92 hover:bg-black/75 backdrop-blur-md transition-colors"
              >
                <Download size={12} />
              </a>
              <button
                type="button"
                onClick={handleFullscreen}
                aria-label="Fullscreen reel"
                title="Fullscreen"
                className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/18 bg-black/50 text-white/92 hover:bg-black/75 backdrop-blur-md transition-colors"
              >
                <Maximize2 size={11.5} />
              </button>
            </div>
          </div>

          {paused && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/25">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-white/25 bg-black/65 text-white backdrop-blur-md">
                <Play size={18} className="fill-white ml-0.5" />
              </span>
            </div>
          )}

          {/* Bottom thin progress bar */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-[3px] bg-white/20">
            <div
              className="h-full bg-gradient-to-r from-indigo-400 via-fuchsia-400 to-cyan-300 transition-[width] duration-100 ease-linear"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
        </>
      )}
    </div>
  );
}
