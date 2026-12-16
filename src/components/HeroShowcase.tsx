import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Info, Play, RotateCcw } from 'lucide-react';
import { MediaTitleItem, WatchProgressItem } from '../types/cinema';
import { formatTimecode } from '../utils/streamUrl';
import { isProgressWatched } from '../utils/watchProgress';
import { fetchCleanTextlessHeroBanner } from '../services/tmdbService';
import { ProgressiveBlur } from './ProgressiveBlur';
import { QualityBadges } from './QualityBadges';

interface HeroShowcaseProps {
  items: MediaTitleItem[];
  progressMap: Record<string, WatchProgressItem>;
  isLoading?: boolean;
  onPlay: (item: MediaTitleItem, startOver?: boolean) => void;
  onMoreInfo: (item: MediaTitleItem) => void;
  onCycleComplete?: () => void;
}

const EASE_CINEMA = [0.22, 1, 0.36, 1] as const;

export const HeroSkeleton: React.FC = () => (
  <section className="relative w-full h-[85vh] sm:h-[90vh] min-h-[540px] flex items-end overflow-hidden bg-black pt-16 sm:pt-20">
    <div className="absolute inset-0 bg-gradient-to-b from-zinc-900/60 via-[#070709] to-black animate-pulse" />
    <div className="relative z-10 w-full max-w-[1440px] mx-auto px-5 md:px-14 pb-10 md:pb-16 space-y-4">
      <div className="h-12 sm:h-16 w-64 sm:w-96 rounded-2xl bg-white/10 animate-pulse mx-auto md:mx-0" />
      <div className="h-4 w-48 rounded-full bg-white/10 animate-pulse mx-auto md:mx-0" />
      <div className="h-12 w-full max-w-lg rounded-xl bg-white/5 animate-pulse mx-auto md:mx-0" />
      <div className="flex items-center justify-center md:justify-start gap-3 pt-1">
        <div className="h-11 w-32 rounded-[14px] bg-white/15 animate-pulse" />
        <div className="h-11 w-32 rounded-[14px] bg-white/10 animate-pulse" />
      </div>
    </div>
  </section>
);

export const HeroShowcase: React.FC<HeroShowcaseProps> = ({
  items,
  progressMap,
  isLoading,
  onPlay,
  onMoreInfo,
  onCycleComplete,
}) => {
  const heroRef = useRef<HTMLElement>(null);
  const heroItems = items.slice(0, 7);
  const [activeIndex, setActiveIndex] = useState(0);
  const [logoFailed, setLogoFailed] = useState<Record<string, boolean>>({});
  const [bannerFailed, setBannerFailed] = useState<Record<string, boolean>>({});
  const [cleanBackdrops, setCleanBackdrops] = useState<Record<string, string>>({});
  const touchStartXRef = useRef<number | null>(null);
  const onCycleCompleteRef = useRef(onCycleComplete);

  useEffect(() => {
    onCycleCompleteRef.current = onCycleComplete;
  }, [onCycleComplete]);

  useEffect(() => {
    if (activeIndex >= heroItems.length && heroItems.length > 0) {
      setActiveIndex(0);
    }
  }, [heroItems.length, activeIndex]);

  useEffect(() => {
    if (heroItems.length <= 1) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => {
        const next = prev + 1;
        if (next >= heroItems.length) {
          window.setTimeout(() => {
            onCycleCompleteRef.current?.();
          }, 0);
          return 0;
        }
        return next;
      });
    }, 6000);
    return () => window.clearInterval(timer);
  }, [heroItems.length, activeIndex]);

  if (heroItems.length === 0) {
    if (isLoading) {
      return <HeroSkeleton />;
    }
    return (
      <section className="relative w-full min-h-[70vh] flex items-end bg-black border-b border-white/10 pt-24 pb-16 px-5 md:px-14">
        <div className="max-w-[1440px] mx-auto w-full space-y-3">
          <h1 className="text-3xl md:text-5xl font-bold tracking-tight text-white">
            Featured Theater Empty
          </h1>
          <p className="text-sm text-zinc-400 max-w-lg">
            No featured movies are selected right now.
          </p>
        </div>
      </section>
    );
  }

  const current = heroItems[activeIndex] || heroItems[0];

  useEffect(() => {
    const tmdbId = current?.tmdbId;
    if (!current || !tmdbId || cleanBackdrops[current.id]) return;
    const controller = new AbortController();
    void fetchCleanTextlessHeroBanner(tmdbId, current.mediaType, controller.signal).then(
      (cleanUrl) => {
        if (cleanUrl) {
          setCleanBackdrops((prev) =>
            prev[current.id] === cleanUrl ? prev : { ...prev, [current.id]: cleanUrl }
          );
        }
      }
    );
    return () => controller.abort();
  }, [current?.id, current?.tmdbId, current?.mediaType, cleanBackdrops]);

  const progress = progressMap[current.id];
  const hasLogo = Boolean(current.logoUrl && !logoFailed[current.id]);
  const heroImage = cleanBackdrops[current.id] || current.heroBannerUrl || current.posterUrl;
  const hasBanner = Boolean(heroImage && !bannerFailed[current.id]);

  const isCompleted = Boolean(
    progress && isProgressWatched(progress.positionSeconds, progress.durationSeconds)
  );

  const seriesPlayTarget =
    current.mediaType === 'series' && (current.episodes?.length || 0) > 0
      ? (() => {
          const sorted = [...current.episodes].sort(
            (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
          );
          if (progress?.episodeId) {
            const idx = sorted.findIndex((e) => e.id === progress.episodeId);
            if (idx >= 0) {
              if (isCompleted && idx + 1 < sorted.length) {
                return { ep: sorted[idx + 1], isNextQueued: true };
              }
              return { ep: sorted[idx], isNextQueued: progress.positionSeconds <= 5 };
            }
          }
          return null;
        })()
      : null;

  const canResume = Boolean(
    progress &&
      progress.positionSeconds > 5 &&
      !isCompleted &&
      (!seriesPlayTarget || !seriesPlayTarget.isNextQueued)
  );
  const resumeStamp = canResume && progress ? formatTimecode(progress.positionSeconds) : null;
  const playButtonLabel = seriesPlayTarget
    ? seriesPlayTarget.isNextQueued
      ? `Continue S${seriesPlayTarget.ep.seasonNumber}:E${seriesPlayTarget.ep.episodeNumber}`
      : resumeStamp
      ? `Resume S${seriesPlayTarget.ep.seasonNumber}:E${seriesPlayTarget.ep.episodeNumber} (${resumeStamp})`
      : `Play S${seriesPlayTarget.ep.seasonNumber}:E${seriesPlayTarget.ep.episodeNumber}`
    : resumeStamp
    ? `Resume (${resumeStamp})`
    : 'Play';

  const metadataParts = [
    current.genre,
    current.releaseYear,
    current.durationLabel,
    current.maturityRating,
  ].filter(Boolean);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null || heroItems.length <= 1) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
    const delta = endX - touchStartXRef.current;
    touchStartXRef.current = null;
    if (Math.abs(delta) > 45) {
      if (delta < 0) {
        setActiveIndex((prev) => (prev + 1) % heroItems.length);
      } else {
        setActiveIndex((prev) => (prev - 1 + heroItems.length) % heroItems.length);
      }
    }
  };

  return (
    <section
      ref={heroRef}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className="relative w-full h-[88vh] sm:h-[92vh] min-h-[580px] flex items-end overflow-hidden bg-black pt-16 sm:pt-20 select-none"
    >
      {/* Full-bleed Backdrop with Natural Film Grade + Crossfade */}
      <div className="absolute inset-0 overflow-hidden">
        <AnimatePresence mode="wait">
          <motion.div
            key={current.id + heroImage}
            initial={{ opacity: 0, scale: 1.05 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{
              opacity: { duration: 0.75, ease: EASE_CINEMA },
              scale: { duration: 8, ease: 'linear' },
            }}
            className="absolute inset-0 will-change-transform"
          >
            {hasBanner ? (
              <img
                src={heroImage}
                alt={current.title}
                referrerPolicy="no-referrer"
                onError={() => setBannerFailed((p) => ({ ...p, [current.id]: true }))}
                className="w-full h-full object-cover object-[50%_28%] filter brightness-[0.9] contrast-[1.04] saturate-[1.12]"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-zinc-900 via-[#0b0b0d] to-black" />
            )}

            {/* Apple Music Style Seamless Full-Height Gaussian Blur Reaching Pure Black */}
            <ProgressiveBlur
              variant="hero"
              targetColor="#000000"
              imageSrc={hasBanner ? heroImage : undefined}
              fadeInOnMount
            />
          </motion.div>
        </AnimatePresence>
      </div>

      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/45 to-transparent pointer-events-none"
      />
      <div
        aria-hidden="true"
        className="hidden md:block absolute inset-0 bg-gradient-to-r from-black/50 via-black/15 to-transparent pointer-events-none"
      />

      {/* Content Container (Apple Glass Layout) */}
      <div className="relative z-10 w-full max-w-[1440px] mx-auto px-5 md:px-14 pb-10 md:pb-16 flex flex-col md:flex-row md:items-end justify-between gap-6">
        <AnimatePresence mode="wait">
          <motion.div
            key={current.id}
            initial="hidden"
            animate="visible"
            exit="exit"
            variants={{
              hidden: {},
              visible: {
                transition: { staggerChildren: 0.08 },
              },
              exit: { opacity: 0, transition: { duration: 0.22 } },
            }}
            className="max-w-2xl space-y-4 text-center md:text-left flex flex-col items-center md:items-start"
          >
            {/* Movie Logo or Title - Original Artwork with Subtle Legibility Shadow */}
            <motion.div
              variants={{
                hidden: { opacity: 0, y: 18, scale: 0.96 },
                visible: {
                  opacity: 1,
                  y: 0,
                  scale: 1,
                  transition: { duration: 0.6, ease: EASE_CINEMA },
                },
              }}
              className="py-1"
            >
              {hasLogo ? (
                <img
                  src={current.logoUrl}
                  alt={current.title}
                  referrerPolicy="no-referrer"
                  onError={() => setLogoFailed((p) => ({ ...p, [current.id]: true }))}
                  className="max-h-24 sm:max-h-36 md:max-h-44 w-auto max-w-[300px] sm:max-w-[480px] object-contain md:object-left drop-shadow-[0_4px_14px_rgba(0,0,0,0.55)] transition-all duration-300"
                />
              ) : (
                <h1 className="font-display text-4xl sm:text-6xl md:text-7xl font-black uppercase tracking-tight leading-[0.95] text-white text-balance drop-shadow-[0_4px_18px_rgba(0,0,0,0.65)]">
                  {current.title}
                </h1>
              )}
            </motion.div>

            {/* Quality Badges */}
            {current.qualityBadges && current.qualityBadges.length > 0 && (
              <motion.div
                variants={{
                  hidden: { opacity: 0, y: 12 },
                  visible: {
                    opacity: 1,
                    y: 0,
                    transition: { duration: 0.5, ease: EASE_CINEMA },
                  },
                }}
              >
                <QualityBadges badges={current.qualityBadges} variant="hero" />
              </motion.div>
            )}

            {/* Clean Unboxed Metadata */}
            {metadataParts.length > 0 && (
              <motion.div
                variants={{
                  hidden: { opacity: 0, y: 14 },
                  visible: {
                    opacity: 1,
                    y: 0,
                    transition: { duration: 0.6, ease: EASE_CINEMA },
                  },
                }}
                className="flex flex-wrap items-center justify-center md:justify-start gap-x-2.5 gap-y-1 text-xs sm:text-sm text-zinc-300 font-medium"
              >
                {metadataParts.map((part, i) => (
                  <React.Fragment key={`${part}-${i}`}>
                    {i > 0 && (
                      <span aria-hidden="true" className="text-zinc-500">
                        ·
                      </span>
                    )}
                    <span>{part}</span>
                  </React.Fragment>
                ))}
              </motion.div>
            )}

            {/* Synopsis */}
            {current.synopsis && (
              <motion.p
                variants={{
                  hidden: { opacity: 0, y: 14 },
                  visible: {
                    opacity: 1,
                    y: 0,
                    transition: { duration: 0.6, ease: EASE_CINEMA },
                  },
                }}
                className="text-xs sm:text-base text-zinc-200/90 leading-relaxed line-clamp-2 sm:line-clamp-3 max-w-xl"
              >
                {current.synopsis}
              </motion.p>
            )}

            {/* Liquid Glass Frosted & Glowing Action Buttons */}
            <motion.div
              variants={{
                hidden: { opacity: 0, y: 14 },
                visible: {
                  opacity: 1,
                  y: 0,
                  transition: { duration: 0.6, ease: EASE_CINEMA },
                },
              }}
              className="flex flex-wrap items-center justify-center md:justify-start gap-3 pt-2"
            >
              {/* Primary Crisp White Play Capsule */}
              <motion.button
                type="button"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.95 }}
                transition={{ type: 'spring', stiffness: 280, damping: 26 }}
                onClick={() => onPlay(current, false)}
                className="h-11 sm:h-12 inline-flex items-center justify-center gap-2.5 px-6 sm:px-8 rounded-full bg-white hover:bg-zinc-100 text-black text-[13px] sm:text-sm font-semibold backdrop-blur-2xl shadow-[0_0_32px_rgba(255,255,255,0.36),0_12px_28px_rgba(0,0,0,0.5)] transition-all whitespace-nowrap active:scale-95"
              >
                <Play className="w-4 h-4 fill-black" />
                <span>{playButtonLabel}</span>
              </motion.button>

              {/* Start Over / Replay Button */}
              {canResume && (
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.06 }}
                  whileTap={{ scale: 0.94 }}
                  transition={{ type: 'spring', stiffness: 280, damping: 26 }}
                  onClick={() => onPlay(current, true)}
                  title="Replay / Start over"
                  aria-label="Replay / Start over"
                  className="w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-white/12 hover:bg-white/22 text-white flex items-center justify-center backdrop-blur-2xl border border-white/25 shadow-[0_8px_24px_rgba(0,0,0,0.35),inset_0_1px_1px_rgba(255,255,255,0.3)] transition-all shrink-0 active:scale-95"
                >
                  <RotateCcw className="w-4 h-4" />
                </motion.button>
              )}

              {/* More Info Button */}
              <motion.button
                type="button"
                whileHover={{ scale: 1.06 }}
                whileTap={{ scale: 0.94 }}
                transition={{ type: 'spring', stiffness: 280, damping: 26 }}
                onClick={() => onMoreInfo(current)}
                title="More Info"
                aria-label="More Info"
                className="w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-white/12 hover:bg-white/22 text-white flex items-center justify-center backdrop-blur-2xl border border-white/25 shadow-[0_8px_24px_rgba(0,0,0,0.35),inset_0_1px_1px_rgba(255,255,255,0.3)] transition-all shrink-0 active:scale-95"
              >
                <Info className="w-4 h-4" />
              </motion.button>
            </motion.div>
          </motion.div>
        </AnimatePresence>

        {/* Progress Carousel Dots (Apple style pill capsules) */}
        {heroItems.length > 1 && (
          <div className="flex items-center gap-2 self-center md:self-end pt-2">
            {heroItems.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                aria-label={`Select hero ${item.title}`}
                onClick={() => setActiveIndex(idx)}
                className="p-1"
              >
                <span
                  className={`block h-1 rounded-full transition-all duration-500 ${
                    idx === activeIndex
                      ? 'w-8 bg-white shadow-[0_0_10px_rgba(255,255,255,0.65)]'
                      : 'w-2 bg-white/30 hover:bg-white/50'
                  }`}
                />
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

