import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  Film,
  Play,
  Plus,
  Star,
  Trash2,
} from 'lucide-react';
import { MediaTitleItem, WatchProgressItem } from '../types/cinema';
import { formatTimecode } from '../utils/streamUrl';
import { isProgressWatched, isTitleFullyWatched } from '../utils/watchProgress';
import {
  isCardBottomRightConfig,
  useWatchedTickSettings,
} from '../services/watchedTickSettings';
import { WatchedTickBadge, WatchedTickSvg } from './WatchedTickBadge';

interface MovieCardProps {
  item: MediaTitleItem;
  layoutId: string;
  index: number;
  progress?: WatchProgressItem;
  isContinueWatching?: boolean;
  rankNumber?: number;
  onPlay: (item: MediaTitleItem) => void;
  onSelect: (item: MediaTitleItem, layoutId: string) => void;
  onRemove?: (item: MediaTitleItem) => void;
}

const EASE_CINEMA = [0.22, 1, 0.36, 1] as const;
const SHELF_PAGE_SIZE = 20;

export const MovieCard: React.FC<MovieCardProps> = ({
  item,
  layoutId,
  index,
  progress,
  isContinueWatching,
  rankNumber,
  onPlay,
  onSelect,
  onRemove,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  // Strict portrait 2:3 poster frame everywhere
  const imgSrc = item.posterUrl || item.heroBannerUrl;
  const hasImage = Boolean(imgSrc && !imgFailed);

  const matchedSeriesEpisode =
    item.mediaType === 'series' && progress?.episodeId
      ? (() => {
          const sorted = [...(item.episodes || [])].sort(
            (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
          );
          const idx = sorted.findIndex((e) => e.id === progress.episodeId);
          if (idx < 0) return null;
          const isCompleted = isProgressWatched(progress.positionSeconds, progress.durationSeconds);
          if (isCompleted && idx + 1 < sorted.length) {
            return { ep: sorted[idx + 1], isNextQueued: true };
          }
          return { ep: sorted[idx], isNextQueued: progress.positionSeconds <= 5 };
        })()
      : null;

  const [tickSettings] = useWatchedTickSettings();
  const isWatchedTitle = isTitleFullyWatched(item, progress);
  const isBottomRightTick = isCardBottomRightConfig(tickSettings.card);

  const progressPct =
    matchedSeriesEpisode?.isNextQueued
      ? 0
      : progress && progress.durationSeconds > 0
      ? Math.min(100, Math.max(4, (progress.positionSeconds / progress.durationSeconds) * 100))
      : progress && progress.positionSeconds > 1
      ? 18
      : 0;

  if (rankNumber) {
    return (
      <motion.article
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{
          duration: 0.38,
          delay: Math.min((index % 20) * 0.03, 0.24),
          ease: EASE_CINEMA,
        }}
        className="shrink-0 snap-start flex items-end group/rank w-[56vw] sm:w-[228px] md:w-[258px]"
      >
        {/* Sculptural Big Rank Numeral beside/overlapping portrait card */}
        <div className="relative shrink-0 select-none pointer-events-none -mr-4 sm:-mr-5 z-0 flex items-end pb-5">
          <span
            aria-hidden="true"
            className="font-display font-black text-[104px] sm:text-[126px] md:text-[146px] leading-[0.82] tracking-tighter select-none pointer-events-none text-transparent bg-clip-text bg-gradient-to-b from-white/90 via-zinc-300/40 to-transparent transition-all duration-300 group-hover/rank:from-white group-hover/rank:via-amber-200/55"
            style={{
              WebkitTextStroke: '2px rgba(255, 255, 255, 0.48)',
              filter: 'drop-shadow(0 8px 18px rgba(0,0,0,0.9))',
            }}
          >
            {rankNumber}
          </span>
        </div>

        {/* Portrait 2:3 Poster Card */}
        <div className="flex-1 min-w-0 space-y-2 z-10">
          <motion.div
            layoutId={layoutId}
            whileTap={{ scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 360, damping: 26 }}
            onClick={() => onSelect(item, layoutId)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelect(item, layoutId);
              }
            }}
            className="group relative aspect-[2/3] w-full rounded-[16px] sm:rounded-[18px] overflow-hidden bg-[#0c0c0e] border border-white/14 hover:border-white/30 cursor-pointer shadow-[0_12px_28px_rgba(0,0,0,0.65)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white transition-colors duration-200"
          >
            {hasImage ? (
              <img
                src={imgSrc}
                alt={item.title}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover brightness-[0.98] contrast-[1.02]"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-zinc-900 via-[#0b0b0d] to-black flex items-center justify-center p-4 text-center">
                <span className="font-display text-sm font-bold text-zinc-400 line-clamp-3">
                  {item.title}
                </span>
              </div>
            )}

            {/* Soft Inside Picture Bevel Effect */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-[16px] sm:rounded-[18px] shadow-[inset_0_1.5px_1px_rgba(255,255,255,0.32),inset_0_-1.5px_2px_rgba(0,0,0,0.8),inset_1px_0_1.5px_rgba(255,255,255,0.12),inset_-1px_0_1.5px_rgba(0,0,0,0.5)] border border-white/10"
            />
            <div
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-[38%] bg-gradient-to-t from-black/80 via-black/20 to-transparent pointer-events-none"
            />

            {isWatchedTitle && tickSettings.card.enabled && isBottomRightTick ? (
              <motion.button
                type="button"
                title={`Watched · Play ${item.title}`}
                aria-label={`Watched · Play ${item.title}`}
                initial={{ opacity: 0, scale: 0.55, rotate: -14 }}
                animate={{ opacity: 1, scale: 1, rotate: 0 }}
                whileTap={{ scale: 0.92 }}
                transition={{ type: 'spring', stiffness: 440, damping: 22 }}
                onClick={(e) => {
                  e.stopPropagation();
                  onPlay(item);
                }}
                className="absolute right-2.5 bottom-2.5 z-20 w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22c55e]"
              >
                <WatchedTickSvg sizePx={tickSettings.card.sizePx} />
              </motion.button>
            ) : (
              <>
                {isWatchedTitle && !isBottomRightTick && (
                  <WatchedTickBadge view="card" />
                )}
                <button
                  type="button"
                  aria-label={`Play ${item.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onPlay(item);
                  }}
                  className="absolute right-2.5 bottom-2.5 z-20 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white/95 hover:bg-white text-black backdrop-blur-xl flex items-center justify-center shadow-[0_0_20px_rgba(255,255,255,0.28)] transition-colors duration-200"
                >
                  <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-black ml-0.5" />
                </button>
              </>
            )}
          </motion.div>

          <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] sm:text-xs">
            <span className="text-zinc-200 font-medium truncate">{item.title}</span>
            {item.voteAverage && item.voteAverage > 0 && (
              <span className="text-amber-300/90 text-[10px] shrink-0 font-mono-num inline-flex items-center gap-0.5">
                <Star className="w-2.5 h-2.5 fill-amber-300 text-amber-300" />
                {item.voteAverage.toFixed(1)}
              </span>
            )}
          </div>
        </div>
      </motion.article>
    );
  }

  return (
    <motion.article
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: 0.38,
        delay: Math.min((index % 20) * 0.03, 0.24),
        ease: EASE_CINEMA,
      }}
      className="shrink-0 snap-start w-[41vw] sm:w-[168px] md:w-[192px] lg:w-[205px] space-y-2"
    >
      <motion.div
        layoutId={layoutId}
        whileTap={{ scale: 0.98 }}
        transition={{ type: 'spring', stiffness: 360, damping: 26 }}
        onClick={() => (isContinueWatching ? onPlay(item) : onSelect(item, layoutId))}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (isContinueWatching) {
              onPlay(item);
            } else {
              onSelect(item, layoutId);
            }
          }
        }}
        className="group relative aspect-[2/3] w-full rounded-[16px] sm:rounded-[18px] overflow-hidden bg-[#0b0b0d] border border-white/14 hover:border-white/30 cursor-pointer shadow-[0_12px_28px_rgba(0,0,0,0.65)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white transition-colors duration-200"
      >
        {hasImage ? (
          <img
            src={imgSrc}
            alt={item.title}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover brightness-[0.98] contrast-[1.02]"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-zinc-900 via-[#0b0b0d] to-black flex flex-col items-center justify-center p-4 text-center gap-2">
            <Film className="w-6 h-6 text-zinc-600" />
            <span className="font-display text-xs font-semibold text-zinc-400 line-clamp-2">
              {item.title}
            </span>
          </div>
        )}

        {/* Soft Inside Picture Bevel Effect */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[16px] sm:rounded-[18px] shadow-[inset_0_1.5px_1px_rgba(255,255,255,0.32),inset_0_-1.5px_2px_rgba(0,0,0,0.8),inset_1px_0_1.5px_rgba(255,255,255,0.12),inset_-1px_0_1.5px_rgba(0,0,0,0.5)] border border-white/10"
        />
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-[36%] bg-gradient-to-t from-black/75 via-black/15 to-transparent pointer-events-none"
        />

        {isWatchedTitle && !isBottomRightTick && <WatchedTickBadge view="card" />}

        {onRemove && (
          <button
            type="button"
            aria-label={`Remove ${item.title} from My List`}
            onClick={(e) => {
              e.stopPropagation();
              onRemove(item);
            }}
            className="absolute left-2.5 top-2.5 px-2.5 py-1 rounded-full bg-black/70 hover:bg-red-600/90 text-white border border-white/20 backdrop-blur-xl flex items-center gap-1 text-[11px] font-medium shadow-lg transition-colors"
          >
            <Trash2 className="w-3 h-3" />
            <span>Remove</span>
          </button>
        )}

        {isWatchedTitle && tickSettings.card.enabled && isBottomRightTick ? (
          <motion.button
            type="button"
            title={`Watched · Play ${item.title}`}
            aria-label={`Watched · Play ${item.title}`}
            initial={{ opacity: 0, scale: 0.55, rotate: -14 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            whileTap={{ scale: 0.92 }}
            transition={{ type: 'spring', stiffness: 440, damping: 22 }}
            onClick={(e) => {
              e.stopPropagation();
              onPlay(item);
            }}
            className={`absolute right-2.5 ${
              progressPct > 0 ? 'bottom-3' : 'bottom-2.5'
            } z-20 w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22c55e]`}
          >
            <WatchedTickSvg sizePx={tickSettings.card.sizePx} />
          </motion.button>
        ) : (
          <button
            type="button"
            aria-label={`Play ${item.title}`}
            onClick={(e) => {
              e.stopPropagation();
              onPlay(item);
            }}
            className={`absolute right-2.5 ${
              progressPct > 0 ? 'bottom-3' : 'bottom-2.5'
            } z-20 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white/95 hover:bg-white text-black backdrop-blur-xl flex items-center justify-center shadow-[0_0_20px_rgba(255,255,255,0.28)] transition-colors duration-200`}
          >
            <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-black ml-0.5" />
          </button>
        )}

        {progressPct > 0 && (
          <div className="absolute bottom-0 inset-x-0 h-1 bg-white/25">
            <div
              className={`h-full ${isWatchedTitle ? 'bg-[#22c55e]' : 'bg-white'}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}
      </motion.div>

      <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] sm:text-xs text-zinc-400">
        <div className="flex items-center gap-1.5 truncate min-w-0">
          {isContinueWatching && progress ? (
            <span
              className={`font-mono-num truncate ${
                isWatchedTitle ? 'text-[#22c55e] font-semibold' : 'text-zinc-300'
              }`}
            >
              {matchedSeriesEpisode
                ? matchedSeriesEpisode.isNextQueued
                  ? `S${matchedSeriesEpisode.ep.seasonNumber}:E${matchedSeriesEpisode.ep.episodeNumber} · Up Next`
                  : `S${matchedSeriesEpisode.ep.seasonNumber}:E${matchedSeriesEpisode.ep.episodeNumber} · ${formatTimecode(progress.positionSeconds)}`
                : isWatchedTitle
                ? `Watched · ${item.title}`
                : `Resume ${formatTimecode(progress.positionSeconds)}`}
            </span>
          ) : (
            <span className="text-zinc-200 font-medium truncate">{item.title}</span>
          )}
        </div>
        {item.releaseYear && (
          <span className="text-zinc-500 font-mono-num text-[10px] shrink-0">
            {item.releaseYear}
          </span>
        )}
      </div>
    </motion.article>
  );
};

export const MediaShelfSkeleton: React.FC<{ title?: string; count?: number }> = ({
  title,
  count = 6,
}) => (
  <section className="max-w-[1440px] mx-auto px-5 md:px-14 space-y-3.5">
    {title ? (
      <h2 className="text-lg sm:text-xl md:text-2xl font-bold tracking-tight text-white font-display">
        {title}
      </h2>
    ) : (
      <div className="h-7 w-44 rounded-lg bg-zinc-900 animate-pulse" />
    )}
    <div className="flex gap-3.5 sm:gap-5 overflow-hidden py-1">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="shrink-0 w-[41vw] sm:w-[168px] md:w-[192px] lg:w-[205px] space-y-2"
        >
          <div className="aspect-[2/3] w-full rounded-[16px] sm:rounded-[18px] bg-zinc-900/90 border border-white/5 animate-pulse" />
          <div className="h-3.5 w-3/4 rounded bg-zinc-900 animate-pulse" />
        </div>
      ))}
    </div>
  </section>
);

interface MediaShelfProps {
  shelfId: string;
  title: string;
  items: MediaTitleItem[];
  progressMap?: Record<string, WatchProgressItem>;
  isContinueWatching?: boolean;
  showRankNumbers?: boolean;
  onPlay: (item: MediaTitleItem) => void;
  onSelect: (item: MediaTitleItem, layoutId: string) => void;
}

export const MediaShelf: React.FC<MediaShelfProps> = ({
  shelfId,
  title,
  items,
  progressMap = {},
  isContinueWatching = false,
  showRankNumbers = false,
  onPlay,
  onSelect,
}) => {
  const railRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [visibleCount, setVisibleCount] = useState(SHELF_PAGE_SIZE);

  const displayedItems = showRankNumbers ? items.slice(0, 10) : items.slice(0, visibleCount);
  const hasMore = !showRankNumbers && items.length > visibleCount;

  const loadMore = useCallback(() => {
    setVisibleCount((prev) => (prev < items.length ? prev + SHELF_PAGE_SIZE : prev));
  }, [items.length]);

  useEffect(() => {
    if (!hasMore || !railRef.current || !sentinelRef.current) return;
    if (typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadMore();
        }
      },
      {
        root: railRef.current,
        rootMargin: '0px 320px 0px 0px',
        threshold: 0.01,
      }
    );

    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [hasMore, loadMore, displayedItems.length]);

  const handleRailScroll = useCallback(() => {
    const rail = railRef.current;
    if (!rail || !hasMore) return;
    if (rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 360) {
      loadMore();
    }
  }, [hasMore, loadMore]);

  if (items.length === 0) return null;

  const scrollRail = (direction: 'left' | 'right') => {
    if (!railRef.current) return;
    const distance = railRef.current.clientWidth * 0.78;
    railRef.current.scrollBy({
      left: direction === 'left' ? -distance : distance,
      behavior: 'smooth',
    });
  };

  return (
    <section className="max-w-[1440px] mx-auto px-5 md:px-14 space-y-3.5">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-lg sm:text-xl md:text-2xl font-bold tracking-tight text-white font-display">
            {title}
          </h2>
          {!showRankNumbers && items.length > SHELF_PAGE_SIZE && (
            <span className="text-xs font-mono-num text-zinc-500">
              {displayedItems.length}/{items.length}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <div className="hidden md:flex items-center gap-1.5">
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              aria-label={`Scroll ${title} left`}
              onClick={() => scrollRail('left')}
              className="w-9 h-9 rounded-full bg-white/10 backdrop-blur-xl border border-white/20 text-zinc-200 hover:text-white hover:bg-white/20 shadow-[0_0_18px_rgba(255,255,255,0.08)] flex items-center justify-center transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              aria-label={`Scroll ${title} right`}
              onClick={() => scrollRail('right')}
              className="w-9 h-9 rounded-full bg-white/10 backdrop-blur-xl border border-white/20 text-zinc-200 hover:text-white hover:bg-white/20 shadow-[0_0_18px_rgba(255,255,255,0.08)] flex items-center justify-center transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </motion.button>
          </div>
        </div>
      </div>

      <div
        ref={railRef}
        onScroll={handleRailScroll}
        className="flex gap-3.5 sm:gap-5 overflow-x-auto no-scrollbar py-3 -my-3 px-1 -mx-1 snap-x snap-mandatory scroll-smooth"
      >
        {displayedItems.map((item, idx) => (
          <MovieCard
            key={`${shelfId}-${item.id}`}
            item={item}
            layoutId={`card-${shelfId}-${item.id}`}
            index={idx}
            progress={progressMap[item.id]}
            isContinueWatching={isContinueWatching}
            rankNumber={showRankNumbers ? idx + 1 : undefined}
            onPlay={onPlay}
            onSelect={onSelect}
          />
        ))}

        {hasMore && (
          <div
            ref={sentinelRef}
            className="shrink-0 snap-start w-[41vw] sm:w-[168px] md:w-[192px] lg:w-[205px] space-y-2"
          >
            <button
              type="button"
              onClick={loadMore}
              className="aspect-[2/3] w-full rounded-[16px] sm:rounded-[18px] bg-white/[0.04] hover:bg-white/[0.1] border border-dashed border-white/15 hover:border-white/35 flex flex-col items-center justify-center gap-2 text-zinc-300 hover:text-white transition-all"
            >
              <div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center">
                <Plus className="w-5 h-5" />
              </div>
              <span className="text-xs font-semibold">Loading More</span>
              <span className="text-[11px] text-zinc-500 font-mono-num">
                +{Math.min(SHELF_PAGE_SIZE, items.length - displayedItems.length)} more
              </span>
            </button>
          </div>
        )}
      </div>
    </section>
  );
};
