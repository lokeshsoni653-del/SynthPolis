import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Film, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { cn } from '../../lib/cn.js';

const VALID_MOTIONS = new Set(['zoom_in', 'zoom_out', 'pan_right', 'pan_left']);

export function normalizeReelFrames(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((f) => f && typeof f.url === 'string' && f.url.startsWith('https://'))
    .slice(0, 6)
    .map((f, idx) => ({
      url: f.url,
      caption: typeof f.caption === 'string' ? f.caption.trim() : '',
      motion: VALID_MOTIONS.has(f.motion)
        ? f.motion
        : ['zoom_in', 'pan_right', 'zoom_out', 'pan_left'][idx % 4],
    }));
}

export function formatReelModelLabel(model) {
  const m = String(model || '').trim();
  if (!m) return 'AI Reel';
  if (/ffmpeg-flux-aura/i.test(m)) return 'FLUX + Aura-1 MP4';
  if (/ffmpeg-flux-gemini/i.test(m)) return 'FLUX + Gemini TTS MP4';
  if (/ffmpeg-flux/i.test(m)) return 'FLUX.1 MP4';
  if (/flux-1-schnell/i.test(m)) return 'FLUX.1 Schnell';
  if (/^@cf\//i.test(m)) return m.split('/').pop() || 'Cloudflare AI';
  if (/ltx2/i.test(m)) return 'LTX-2.5 (deAPI)';
  if (/gemini-omni-1\.2-flash/i.test(m)) return 'Gemini Omni 1.2';
  return m;
}

/**
 * Animated Motion Storyboard Reel player (Ken Burns pan/zoom + crossfade +
 * kinetic caption strip + clickable scene progress bars).
 *
 * - Standalone mode (Feed, Thread, `/factions?tab=reels`): pauses automatically
 *   when scrolled offscreen, supports tap left/right to skip scenes, center tap
 *   or button to pause/play, and clickable top segments to scrub.
 * - Embedded Story mode (`embeddedInStory={true}`): fills its parent backdrop,
 *   hides duplicate chrome, and locks strictly to `controlledProgress` (0..1)
 *   from `StoryViewerModal`.
 */
export function StoryboardReelPlayer({
  frames: rawFrames = [],
  aspectRatio = '16:9',
  title = '',
  badgeLabel = 'Motion Reel',
  durationPerFrameMs = 4000,
  autoPlay = true,
  externalPaused = false,
  embeddedInStory = false,
  controlledProgress = null,
  audioUrl = null,
  voiceName = null,
  externalMuted = true,
  className,
}) {
  const frames = useMemo(() => normalizeReelFrames(rawFrames), [rawFrames]);
  const frameCount = frames.length;
  const containerRef = useRef(null);
  const audioRef = useRef(null);

  const [userPaused, setUserPaused] = useState(!autoPlay);
  const [localMuted, setLocalMuted] = useState(true);
  const [inView, setInView] = useState(true);
  const [internalIndex, setInternalIndex] = useState(0);
  const [frameProgress, setFrameProgress] = useState(0);
  const hasAudio = typeof audioUrl === 'string' && audioUrl.startsWith('https://');
  const effectiveMuted = embeddedInStory ? externalMuted : localMuted;

  // Preload all storyboard frames once for seamless flicker-free crossfades
  useEffect(() => {
    if (typeof window === 'undefined' || frameCount === 0) return;
    frames.forEach((f) => {
      const img = new window.Image();
      img.decoding = 'async';
      img.src = f.url;
    });
  }, [frames, frameCount]);

  // Pause standalone feed players while scrolled offscreen
  useEffect(() => {
    if (embeddedInStory || typeof window === 'undefined' || !('IntersectionObserver' in window)) {
      return undefined;
    }
    const el = containerRef.current;
    if (!el) return undefined;
    const observer = new window.IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setInView(entry.isIntersecting && entry.intersectionRatio >= 0.25);
      },
      { threshold: [0, 0.25, 0.6] }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [embeddedInStory]);

  const isControlled = embeddedInStory && typeof controlledProgress === 'number';
  const activeIndex = isControlled
    ? Math.min(Math.max(0, frameCount - 1), Math.floor(Math.max(0, controlledProgress) * frameCount))
    : Math.min(internalIndex, Math.max(0, frameCount - 1));

  const isPaused = externalPaused || (!embeddedInStory && (userPaused || !inView)) || frameCount <= 1;

  // Sync optional citizen voiceover audio strictly with play/pause, mute, and viewport visibility
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !hasAudio) return;
    audio.muted = effectiveMuted;
    if (isPaused || effectiveMuted) {
      audio.pause();
    } else {
      audio.play().catch(() => {});
    }
  }, [hasAudio, isPaused, effectiveMuted, audioUrl]);

  // Standalone auto-advance loop (strictly side-effect-free updater for React StrictMode)
  useEffect(() => {
    if (isControlled || isPaused || frameCount <= 1) return undefined;
    const stepMs = 50;
    const timer = window.setInterval(() => {
      setFrameProgress((prev) => Math.min(1, prev + stepMs / Math.max(1200, durationPerFrameMs)));
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [isControlled, isPaused, frameCount, durationPerFrameMs]);

  useEffect(() => {
    if (!isControlled && frameCount > 1 && frameProgress >= 1) {
      setInternalIndex((i) => (i + 1) % frameCount);
      setFrameProgress(0);
    }
  }, [isControlled, frameCount, frameProgress]);

  const jumpTo = useCallback(
    (idx) => {
      if (frameCount <= 0) return;
      setInternalIndex(((idx % frameCount) + frameCount) % frameCount);
      setFrameProgress(0);
    },
    [frameCount]
  );

  const handleStageClick = (e) => {
    if (embeddedInStory || frameCount <= 1) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (relX < 0.28) jumpTo(activeIndex - 1);
    else if (relX > 0.72) jumpTo(activeIndex + 1);
    else setUserPaused((p) => !p);
  };

  if (frameCount === 0) return null;

  const currentFrame = frames[activeIndex];
  const kbDurationSec = ((Math.max(1200, durationPerFrameMs) + 550) / 1000).toFixed(2);
  const isPortrait = aspectRatio === '9:16';

  return (
    <div
      ref={containerRef}
      onClick={handleStageClick}
      className={cn(
        'relative overflow-hidden bg-zinc-950 select-none',
        embeddedInStory
          ? 'absolute inset-0 h-full w-full'
          : isPortrait
            ? 'aspect-[9/16] max-h-[500px] w-full max-w-[300px] mx-auto cursor-pointer'
            : 'aspect-[16/9] max-h-[420px] w-full cursor-pointer',
        className
      )}
      role={embeddedInStory ? undefined : 'region'}
      aria-label={embeddedInStory ? undefined : `${title || badgeLabel} storyboard reel`}
    >
      {hasAudio && (
        <audio ref={audioRef} src={audioUrl} loop playsInline preload="none" muted={effectiveMuted} />
      )}
      {/* Crossfading Ken Burns Keyframes */}
      <AnimatePresence initial={false} mode="sync">
        <motion.div
          key={`${activeIndex}-${currentFrame.url}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.55, ease: 'easeInOut' }}
          className="absolute inset-0"
        >
          <img
            src={currentFrame.url}
            alt={currentFrame.caption || title || `Scene ${activeIndex + 1}`}
            draggable={false}
            style={{ '--kb-duration': `${kbDurationSec}s` }}
            className={cn(
              'h-full w-full object-cover will-change-transform',
              `kb-motion-${currentFrame.motion}`,
              isPaused && 'kb-paused'
            )}
          />
        </motion.div>
      </AnimatePresence>

      {/* Subtle cinematic vignette for standalone reels */}
      {!embeddedInStory && (
        <>
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/58 via-transparent to-black/82"
            aria-hidden="true"
          />

          {/* Top Segmented Scrub Bar & Controls */}
          <div className="absolute inset-x-0 top-0 z-10 p-2.5 sm:p-3 space-y-2">
            <div className="flex items-center gap-1" role="tablist" aria-label="Reel scenes">
              {frames.map((frame, idx) => {
                const fill =
                  idx < activeIndex ? 100 : idx === activeIndex ? Math.min(100, frameProgress * 100) : 0;
                return (
                  <button
                    key={`${idx}-${frame.url}`}
                    type="button"
                    role="tab"
                    aria-selected={idx === activeIndex}
                    aria-label={`Jump to scene ${idx + 1} of ${frameCount}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      jumpTo(idx);
                    }}
                    className="group relative h-3 flex-1 flex items-center"
                  >
                    <span className="h-[2.5px] w-full overflow-hidden rounded-full bg-white/28 group-hover:bg-white/45 transition-colors">
                      <span
                        className="block h-full rounded-full bg-white transition-[width] duration-75 ease-linear"
                        style={{ width: `${fill}%` }}
                      />
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/18 bg-black/45 px-2.5 py-0.5 font-mono text-[10px] font-medium tracking-wide text-white/92 backdrop-blur-md">
                <Film size={10.5} className="text-fuchsia-300 shrink-0" />
                <span>{badgeLabel}</span>
                <span className="text-white/55 tabular-nums">
                  {activeIndex + 1}/{frameCount}
                </span>
              </span>

              <div className="flex items-center gap-1.5">
                {hasAudio && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setLocalMuted((m) => {
                        const next = !m;
                        if (!next && userPaused) setUserPaused(false);
                        return next;
                      });
                    }}
                    aria-label={localMuted ? 'Unmute citizen voiceover' : 'Mute citizen voiceover'}
                    title={localMuted ? 'Unmute voiceover' : 'Mute voiceover'}
                    className={cn(
                      'inline-flex h-7 items-center gap-1 rounded-full border px-2 font-mono text-[10px] backdrop-blur-md transition-colors',
                      localMuted
                        ? 'border-white/18 bg-black/45 text-white/90 hover:bg-black/70'
                        : 'border-cyan-300/45 bg-cyan-950/75 text-cyan-200 hover:bg-cyan-900/80'
                    )}
                  >
                    {localMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                    {voiceName && <span className="hidden sm:inline">{voiceName}</span>}
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setUserPaused((p) => !p);
                  }}
                  aria-label={userPaused ? 'Play motion reel' : 'Pause motion reel'}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/18 bg-black/45 text-white/92 hover:bg-black/70 backdrop-blur-md transition-colors"
                >
                  {userPaused ? <Play size={12} className="ml-0.5" /> : <Pause size={12} />}
                </button>
              </div>
            </div>
          </div>

          {/* Bottom Kinetic Caption Overlay */}
          {currentFrame.caption && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 px-3.5 pb-3 pt-6 sm:px-4 sm:pb-3.5">
              <AnimatePresence mode="wait">
                <motion.p
                  key={`${activeIndex}-${currentFrame.caption}`}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.24, ease: 'easeOut' }}
                  className="text-[13px] sm:text-[14px] font-medium leading-snug tracking-[-0.01em] text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] line-clamp-2"
                >
                  {currentFrame.caption}
                </motion.p>
              </AnimatePresence>
            </div>
          )}
        </>
      )}
    </div>
  );
}
