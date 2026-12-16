import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowLeft, Check, Pencil, Play, Plus, RotateCcw, SkipForward, X } from 'lucide-react';
import { EpisodeItem, MediaTitleItem, WatchProgressItem } from '../types/cinema';
import { formatTimecode } from '../utils/streamUrl';
import { isProgressWatched } from '../utils/watchProgress';
import { QualityBadges } from './QualityBadges';
import { WatchedTickBadge } from './WatchedTickBadge';

interface TitleDetailModalProps {
  item: MediaTitleItem;
  layoutId: string;
  progress?: WatchProgressItem;
  isOwnerAuthenticated: boolean;
  onClose: () => void;
  onPlay: (
    item: MediaTitleItem,
    episode?: EpisodeItem | null,
    startOver?: boolean,
    mode?: 'main' | 'trailer'
  ) => void;
  onToggleMyList: (item: MediaTitleItem) => void;
  onEdit: (item: MediaTitleItem) => void;
  onLoadSeason?: (item: MediaTitleItem, seasonNumber: number) => Promise<void> | void;
  onEnrichDetails?: (item: MediaTitleItem) => Promise<void> | void;
}

const EASE_CINEMA = [0.22, 1, 0.36, 1] as const;

export const TitleDetailModal: React.FC<TitleDetailModalProps> = ({
  item,
  layoutId,
  progress,
  isOwnerAuthenticated,
  onClose,
  onPlay,
  onToggleMyList,
  onEdit,
  onLoadSeason,
  onEnrichDetails,
}) => {
  const [logoFailed, setLogoFailed] = useState(false);
  const [loadingSeason, setLoadingSeason] = useState<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const enrichedIdsRef = useRef<Set<string>>(new Set());
  const initializedTitleIdRef = useRef<string | null>(null);
  const requestedSeasonsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setLogoFailed(false);
  }, [item.id, item.logoUrl]);

  useEffect(() => {
    if (
      onEnrichDetails &&
      item.tmdbId &&
      !item.detailsLoaded &&
      !enrichedIdsRef.current.has(item.id)
    ) {
      enrichedIdsRef.current.add(item.id);
      void onEnrichDetails(item);
    }
  }, [item.id, item.tmdbId, item.detailsLoaded, onEnrichDetails]);

  // Lock background page scroll while modal is open
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Support Escape key (History back gesture is managed centrally in App.tsx)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const sortedEpisodes = useMemo(
    () =>
      [...(item.episodes || [])].sort(
        (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
      ),
    [item.episodes]
  );

  const seasons = useMemo(() => {
    const fromMeta = Array.isArray(item.seasonNumbers) ? item.seasonNumbers : [];
    const fromEps = Array.from(new Set(sortedEpisodes.map((e) => e.seasonNumber)));
    const merged = Array.from(new Set([...fromMeta, ...fromEps])).sort((a, b) => a - b);
    return merged.length > 0 ? merged : [1];
  }, [sortedEpisodes, item.seasonNumbers]);

  const isSavedEpCompleted = Boolean(
    progress && isProgressWatched(progress.positionSeconds, progress.durationSeconds)
  );

  const resumeEpisode = useMemo(() => {
    if (sortedEpisodes.length === 0) return null;
    if (progress?.episodeId) {
      const idx = sortedEpisodes.findIndex((e) => e.id === progress.episodeId);
      if (idx >= 0) {
        if (isSavedEpCompleted && idx + 1 < sortedEpisodes.length) {
          return sortedEpisodes[idx + 1];
        }
        return sortedEpisodes[idx];
      }
    }
    return sortedEpisodes[0];
  }, [sortedEpisodes, progress?.episodeId, isSavedEpCompleted]);

  const [selectedSeason, setSelectedSeason] = useState<number>(
    resumeEpisode?.seasonNumber || seasons[0] || 1
  );

  // Only initialize selectedSeason when opening a different series; never reset the user's chosen season on catalog refreshes
  useEffect(() => {
    if (initializedTitleIdRef.current !== item.id) {
      initializedTitleIdRef.current = item.id;
      const initialSeason =
        resumeEpisode?.seasonNumber && seasons.includes(resumeEpisode.seasonNumber)
          ? resumeEpisode.seasonNumber
          : seasons[0] || 1;
      setSelectedSeason(initialSeason);
      return;
    }
    setSelectedSeason((prev) => (seasons.includes(prev) ? prev : seasons[0] || 1));
  }, [item.id, seasons, resumeEpisode?.seasonNumber]);

  useEffect(() => {
    const alreadyHasSeasonEpisodes = sortedEpisodes.some(
      (e) => e.seasonNumber === selectedSeason
    );
    if (alreadyHasSeasonEpisodes || item.loadedSeasons?.includes(selectedSeason)) {
      setLoadingSeason((prev) => (prev === selectedSeason ? null : prev));
      return;
    }
    if (item.mediaType === 'series' && onLoadSeason && item.tmdbId) {
      const seasonKey = `${item.id}::${selectedSeason}`;
      if (requestedSeasonsRef.current.has(seasonKey)) return;
      requestedSeasonsRef.current.add(seasonKey);
      let cancelled = false;
      setLoadingSeason(selectedSeason);
      void Promise.resolve(onLoadSeason(item, selectedSeason)).finally(() => {
        if (!cancelled) {
          setLoadingSeason((prev) => (prev === selectedSeason ? null : prev));
        }
      });
      return () => {
        cancelled = true;
      };
    }
  }, [item, selectedSeason, onLoadSeason, sortedEpisodes]);

  const filteredEpisodes = useMemo(
    () => sortedEpisodes.filter((e) => e.seasonNumber === selectedSeason),
    [sortedEpisodes, selectedSeason]
  );

  const nextEpisodeAfterResume = useMemo(() => {
    if (!resumeEpisode) return null;
    const idx = sortedEpisodes.findIndex((e) => e.id === resumeEpisode.id);
    if (idx >= 0 && idx + 1 < sortedEpisodes.length) {
      return sortedEpisodes[idx + 1];
    }
    return null;
  }, [sortedEpisodes, resumeEpisode]);

  const isResumingSameEpisode = Boolean(
    resumeEpisode && progress?.episodeId === resumeEpisode.id && !isSavedEpCompleted
  );
  const canResume = Boolean(
    progress &&
      progress.positionSeconds > 5 &&
      !isSavedEpCompleted &&
      (!resumeEpisode || isResumingSameEpisode)
  );
  const isQueuedNextEpisode = Boolean(
    resumeEpisode &&
      progress?.episodeId &&
      !canResume &&
      (isSavedEpCompleted || sortedEpisodes.findIndex((e) => e.id === resumeEpisode.id) > 0)
  );
  const resumeStamp = canResume && progress ? formatTimecode(progress.positionSeconds) : null;

  const handleTouchStart = (e: React.TouchEvent) => {
    if ((scrollContainerRef.current?.scrollTop || 0) <= 4) {
      touchStartYRef.current = e.touches[0]?.clientY ?? null;
    } else {
      touchStartYRef.current = null;
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartYRef.current === null) return;
    const endY = e.changedTouches[0]?.clientY ?? touchStartYRef.current;
    if (endY - touchStartYRef.current > 95) {
      onClose();
    }
    touchStartYRef.current = null;
  };

  const posterImage = item.posterUrl || item.heroBannerUrl;
  const metadataParts = [
    item.genre,
    item.releaseYear,
    item.durationLabel,
    item.maturityRating,
  ].filter(Boolean);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-center items-end sm:items-center sm:p-6"
      onClick={onClose}
    >
      {/* Backdrop Overlay */}
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.24 }}
        className="fixed inset-0 bg-black/80 backdrop-blur-2xl"
      />

      <motion.div
        ref={scrollContainerRef}
        initial={{ opacity: 0, y: 80 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 80 }}
        transition={{ type: 'spring', damping: 28, stiffness: 340 }}
        onClick={(e) => e.stopPropagation()}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="relative z-10 w-full max-w-xl max-h-[88dvh] bg-black border-t sm:border border-white/20 rounded-t-[28px] sm:rounded-[28px] overflow-y-auto shadow-[0_32px_90px_rgba(0,0,0,0.95)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="hero">
          {posterImage ? (
            <img
              src={posterImage}
              className="blurred-all"
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="blurred-all bg-gradient-to-br from-zinc-900 to-black" />
          )}
          <div className="shade" />

          <motion.button
            type="button"
            whileHover={{ scale: 1.06 }}
            whileTap={{ scale: 0.92 }}
            transition={{ duration: 0.18 }}
            aria-label="Back to Home"
            onClick={onClose}
            className="absolute top-3.5 left-3.5 z-10 w-10 h-10 rounded-full bg-black/72 border border-white/25 text-white hover:bg-black/88 flex items-center justify-center backdrop-blur-2xl shadow-[0_8px_24px_rgba(0,0,0,0.75)] transition-colors"
          >
            <ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5" />
          </motion.button>

          <motion.button
            type="button"
            whileHover={{ scale: 1.06 }}
            whileTap={{ scale: 0.92 }}
            transition={{ duration: 0.18 }}
            aria-label="Close popup"
            onClick={onClose}
            className="absolute top-3.5 right-3.5 z-10 w-10 h-10 rounded-full bg-black/72 border border-white/25 text-white hover:bg-black/88 flex items-center justify-center backdrop-blur-2xl shadow-[0_8px_24px_rgba(0,0,0,0.75)] transition-colors"
          >
            <X className="w-4 h-4 sm:w-5 sm:h-5" />
          </motion.button>

          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.36, delay: 0.08, ease: EASE_CINEMA }}
            className="content space-y-2.5"
          >
            {item.logoUrl && !logoFailed ? (
              <img
                src={item.logoUrl}
                alt={item.title}
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
                className="max-h-16 sm:max-h-22 md:max-h-24 w-auto max-w-[80%] sm:max-w-[340px] mx-auto object-contain object-center drop-shadow-[0_12px_32px_rgba(0,0,0,0.92)]"
              />
            ) : (
              <h2 className="font-display text-2xl sm:text-4xl font-black uppercase tracking-tight leading-[0.96] text-white text-center drop-shadow-[0_8px_26px_rgba(0,0,0,0.9)]">
                {item.title}
              </h2>
            )}

            {/* Sound & Quality Badges centered directly below Movie Icon */}
            <QualityBadges badges={item.qualityBadges} variant="popup" className="justify-center" />
          </motion.div>
        </div>

        {/* Compact Popup Body (#000 seamless with hero) */}
        <motion.div
          initial="hidden"
          animate="visible"
          variants={{
            hidden: {},
            visible: { transition: { staggerChildren: 0.06, delayChildren: 0.12 } },
          }}
          className="bg-black px-5 pb-6 pt-2.5 sm:px-6 sm:pb-7 space-y-4"
        >
          {/* Metadata line */}
          {metadataParts.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-zinc-300 font-medium">
              {metadataParts.map((part, i) => (
                <React.Fragment key={`${part}-${i}`}>
                  {i > 0 && (
                    <span aria-hidden="true" className="text-zinc-600">
                      ·
                    </span>
                  )}
                  <span>{part}</span>
                </React.Fragment>
              ))}
            </div>
          )}

          {/* Action Buttons: Play + Icon-only Start Over, Next, My List, and Edit */}
          <div className="flex items-center gap-2 sm:gap-2.5 pt-1">
            <motion.button
              type="button"
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.96 }}
              transition={{ duration: 0.18 }}
              onClick={() => onPlay(item, resumeEpisode, false)}
              className="h-10 sm:h-11 flex-1 min-w-0 inline-flex items-center justify-center gap-2 px-4 rounded-[14px] bg-white hover:bg-zinc-100 text-black text-xs sm:text-sm font-semibold shadow-[0_0_22px_rgba(255,255,255,0.22)] transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-black shrink-0" />
              <span className="truncate">
                {resumeEpisode
                  ? resumeStamp
                    ? `Resume S${resumeEpisode.seasonNumber}:E${resumeEpisode.episodeNumber} (${resumeStamp})`
                    : isQueuedNextEpisode
                    ? `Continue S${resumeEpisode.seasonNumber}:E${resumeEpisode.episodeNumber}`
                    : `Play S${resumeEpisode.seasonNumber}:E${resumeEpisode.episodeNumber}`
                  : resumeStamp
                  ? `Resume (${resumeStamp})`
                  : 'Play'}
              </span>
            </motion.button>

            {canResume && (
              <motion.button
                type="button"
                whileHover={{ scale: 1.06 }}
                whileTap={{ scale: 0.94 }}
                transition={{ duration: 0.18 }}
                onClick={() => onPlay(item, resumeEpisode, true)}
                title="Start over"
                aria-label="Start over"
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-[14px] bg-white/14 hover:bg-white/22 text-white flex items-center justify-center backdrop-blur-xl border border-white/25 shadow-[0_0_18px_rgba(255,255,255,0.10)] transition-colors shrink-0"
              >
                <RotateCcw className="w-4 h-4" />
              </motion.button>
            )}

            {nextEpisodeAfterResume && (
              <motion.button
                type="button"
                whileHover={{ scale: 1.06 }}
                whileTap={{ scale: 0.94 }}
                transition={{ duration: 0.18 }}
                onClick={() => onPlay(item, nextEpisodeAfterResume, false)}
                title={`Next: E${nextEpisodeAfterResume.episodeNumber}`}
                aria-label={`Next: E${nextEpisodeAfterResume.episodeNumber}`}
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-[14px] bg-white/14 hover:bg-white/22 text-white flex items-center justify-center backdrop-blur-xl border border-white/25 shadow-[0_0_18px_rgba(255,255,255,0.10)] transition-colors shrink-0"
              >
                <SkipForward className="w-4 h-4" />
              </motion.button>
            )}

            <motion.button
              type="button"
              whileHover={{ scale: 1.06 }}
              whileTap={{ scale: 0.94 }}
              transition={{ duration: 0.18 }}
              onClick={() => onToggleMyList(item)}
              title={item.inMyList ? 'In My List' : 'Add to My List'}
              aria-label={item.inMyList ? 'In My List' : 'Add to My List'}
              className={`w-10 h-10 sm:w-11 sm:h-11 rounded-[14px] ${
                item.inMyList
                  ? 'bg-emerald-500/20 text-emerald-400 border-emerald-400/40 hover:bg-emerald-500/30'
                  : 'bg-white/14 hover:bg-white/22 text-white border-white/25'
              } flex items-center justify-center backdrop-blur-xl border shadow-[0_0_18px_rgba(255,255,255,0.10)] transition-colors shrink-0`}
            >
              {item.inMyList ? (
                <Check className="w-4 h-4 text-emerald-400" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
            </motion.button>

            {isOwnerAuthenticated && (
              <motion.button
                type="button"
                whileHover={{ scale: 1.06 }}
                whileTap={{ scale: 0.94 }}
                transition={{ duration: 0.18 }}
                onClick={() => onEdit(item)}
                title="Edit title details"
                aria-label="Edit title details"
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-[14px] bg-white/14 hover:bg-white/22 text-white flex items-center justify-center backdrop-blur-xl border border-white/25 shadow-[0_0_18px_rgba(255,255,255,0.10)] transition-colors shrink-0"
              >
                <Pencil className="w-4 h-4" />
              </motion.button>
            )}
          </div>

          {/* Episodes Section */}
          {(item.mediaType === 'series' || sortedEpisodes.length > 0) && (
            <motion.div
              variants={{
                hidden: { opacity: 0, y: 14 },
                visible: { opacity: 1, y: 0, transition: { duration: 0.45, ease: EASE_CINEMA } },
              }}
              className="pt-5 border-t border-white/10 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h3 className="text-lg font-semibold text-white">Episodes</h3>
                  {filteredEpisodes.length > 0 && (
                    <span className="text-xs font-mono-num text-zinc-400">
                      · {filteredEpisodes.length}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {seasons.length > 1 && (
                    <div className="flex items-center gap-1 p-1 bg-zinc-900/95 border border-white/10 rounded-xl overflow-x-auto max-w-full no-scrollbar">
                      {seasons.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setSelectedSeason(s)}
                          className={`shrink-0 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                            selectedSeason === s
                              ? 'bg-white text-black shadow-sm'
                              : 'text-zinc-300 hover:text-white hover:bg-white/5'
                          }`}
                        >
                          Season {s}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {loadingSeason === selectedSeason && filteredEpisodes.length === 0 ? (
                <div className="py-8 flex items-center justify-center gap-2.5 text-sm text-zinc-300 rounded-2xl border border-white/10 bg-zinc-950/70">
                  <span className="w-4 h-4 rounded-full border-2 border-white/25 border-t-white animate-spin" />
                  <span>Loading Season {selectedSeason} episodes...</span>
                </div>
              ) : filteredEpisodes.length === 0 ? (
                <p className="text-sm text-zinc-500">No episodes added yet.</p>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5">
                  {filteredEpisodes.map((ep, epIndex) => {
                    const resumeIdx = resumeEpisode
                      ? sortedEpisodes.findIndex((e) => e.id === resumeEpisode.id)
                      : -1;
                    const thisIdx = sortedEpisodes.findIndex((e) => e.id === ep.id);
                    const isWatchedEp = Boolean(
                      progress?.episodeId &&
                        ((resumeIdx >= 0 && thisIdx >= 0 && thisIdx < resumeIdx) ||
                          (progress.episodeId === ep.id && isSavedEpCompleted))
                    );
                    const isActiveEp =
                      !isWatchedEp &&
                      resumeEpisode?.id === ep.id &&
                      Boolean(progress?.episodeId);
                    const epPct =
                      isActiveEp && canResume && progress
                        ? progress.durationSeconds > 0
                          ? Math.min(
                              100,
                              Math.max(8, (progress.positionSeconds / progress.durationSeconds) * 100)
                            )
                          : 30
                        : isWatchedEp
                        ? 100
                        : 0;
                    return (
                      <motion.button
                        key={ep.id}
                        type="button"
                        initial={{ opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        whileTap={{ scale: 0.98 }}
                        transition={{
                          duration: 0.3,
                          delay: Math.min(epIndex * 0.03, 0.24),
                          ease: EASE_CINEMA,
                        }}
                        onClick={() => onPlay(item, ep, false)}
                        className={`group text-left rounded-[14px] sm:rounded-[16px] bg-zinc-900/60 border overflow-hidden transition-colors flex flex-col ${
                          isActiveEp
                            ? 'border-white/55 shadow-[0_0_20px_rgba(255,255,255,0.12)]'
                            : 'border-white/10 hover:border-white/30'
                        }`}
                      >
                        <div className="relative aspect-video w-full bg-black overflow-hidden">
                          {(ep.thumbnailUrl || item.heroBannerUrl || item.posterUrl) && (
                            <img
                              src={ep.thumbnailUrl || item.heroBannerUrl || item.posterUrl}
                              alt={ep.episodeTitle}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          )}
                          {isWatchedEp ? (
                            <WatchedTickBadge view="episode" />
                          ) : isActiveEp ? (
                            <span className="absolute left-2 top-2 px-2 py-0.5 rounded-md bg-black/80 backdrop-blur-md text-[10px] font-semibold text-white">
                              {canResume ? 'Resume' : 'Up Next'}
                            </span>
                          ) : null}
                          <div
                            className={`absolute bottom-2 w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-white text-black flex items-center justify-center shadow-lg ${
                              isWatchedEp ? 'left-2 z-20' : 'right-2'
                            }`}
                          >
                            <Play className="w-3 h-3 sm:w-3.5 sm:h-3.5 fill-black ml-0.5" />
                          </div>
                          {epPct > 0 && (
                            <div className="absolute bottom-0 inset-x-0 h-1 bg-white/25 z-30">
                              <div
                                className={`h-full ${isWatchedEp ? 'bg-[#22c55e]' : 'bg-white'}`}
                                style={{ width: `${epPct}%` }}
                              />
                            </div>
                          )}
                        </div>
                        <div className="p-2.5 sm:p-3.5 space-y-0.5 sm:space-y-1">
                          <div className="flex items-center justify-between gap-1 text-[10px] sm:text-xs text-zinc-400 font-mono-num">
                            <span className="truncate">
                              S{ep.seasonNumber} · E{ep.episodeNumber}
                            </span>
                            {ep.durationLabel && <span className="shrink-0">{ep.durationLabel}</span>}
                          </div>
                          <h4 className="text-xs sm:text-sm font-semibold text-white line-clamp-2 leading-snug">
                            {ep.episodeTitle}
                          </h4>
                        </div>
                      </motion.button>
                    );
                  })}
                </div>
              )}
            </motion.div>
          )}
        </motion.div>
      </motion.div>
    </div>
  );
};
