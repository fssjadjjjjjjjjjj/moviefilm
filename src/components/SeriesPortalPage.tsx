import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Bookmark, Check, Info, Play, Search, Tv, X } from 'lucide-react';
import { MediaTitleItem, WatchProgressItem } from '../types/cinema';
import { QualityBadges } from './QualityBadges';
import { WatchedTickBadge } from './WatchedTickBadge';
import { isProgressWatched, isTitleFullyWatched } from '../utils/watchProgress';

interface SeriesPortalPageProps {
  seriesItems: MediaTitleItem[];
  progressMap: Record<string, WatchProgressItem>;
  onPlay: (item: MediaTitleItem) => void;
  onSelect: (item: MediaTitleItem, layoutId: string) => void;
  onToggleMyList: (item: MediaTitleItem) => void;
  onGoHome: () => void;
}

export const SeriesPortalPage: React.FC<SeriesPortalPageProps> = ({
  seriesItems,
  progressMap,
  onPlay,
  onSelect,
  onToggleMyList,
  onGoHome,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGenre, setSelectedGenre] = useState('All');
  const [heroIndex, setHeroIndex] = useState(0);

  // Sort series: newest / highest rated first
  const sortedSeries = useMemo(() => {
    return [...seriesItems].sort((a, b) => {
      const aScore = (a.voteAverage || 0) * 12 + (a.episodes.length > 0 ? 20 : 0);
      const bScore = (b.voteAverage || 0) * 12 + (b.episodes.length > 0 ? 20 : 0);
      if (bScore !== aScore) return bScore - aScore;
      return (b.addedAt || 0) - (a.addedAt || 0);
    });
  }, [seriesItems]);

  // Top 7 spotlight series for full-bleed Series Portal hero
  const spotlightSeries = useMemo(() => {
    return sortedSeries
      .filter((s) => Boolean(s.heroBannerUrl || s.posterUrl))
      .slice(0, 7);
  }, [sortedSeries]);

  useEffect(() => {
    if (spotlightSeries.length <= 1) return;
    const id = window.setInterval(() => {
      setHeroIndex((prev) => (prev + 1) % spotlightSeries.length);
    }, 6500);
    return () => window.clearInterval(id);
  }, [spotlightSeries.length]);

  useEffect(() => {
    if (heroIndex >= spotlightSeries.length) {
      setHeroIndex(0);
    }
  }, [heroIndex, spotlightSeries.length]);

  const activeHero = spotlightSeries[heroIndex] || spotlightSeries[0] || null;

  // Continue watching series with smart episode progress
  const continueSeries = useMemo(() => {
    return sortedSeries
      .filter((s) => {
        const p = progressMap[s.id];
        if (!p) return false;
        const eps = [...(s.episodes || [])].sort(
          (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
        );
        const epIdx = p.episodeId ? eps.findIndex((e) => e.id === p.episodeId) : -1;
        const isDone = isProgressWatched(p.positionSeconds, p.durationSeconds);
        if (isDone && (epIdx < 0 || epIdx === eps.length - 1)) return false;
        return p.positionSeconds > 1 || epIdx > 0 || (isDone && epIdx >= 0 && epIdx < eps.length - 1);
      })
      .sort(
        (a, b) =>
          (progressMap[b.id]?.lastWatchedAt || 0) - (progressMap[a.id]?.lastWatchedAt || 0)
      );
  }, [sortedSeries, progressMap]);

  const genres = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sortedSeries) {
      const parts = (s.genre || '')
        .split(/[·,/|]+/)
        .map((g) => g.trim())
        .filter((g) => g.length > 0 && g.toLowerCase() !== 'series' && g.toLowerCase() !== 'hindi series');
      for (const g of parts) {
        counts.set(g, (counts.get(g) || 0) + 1);
      }
    }
    const topGenres = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 7)
      .map(([name]) => name);
    return ['All', ...topGenres];
  }, [sortedSeries]);

  const filteredSeries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedSeries.filter((s) => {
      const matchesGenre =
        selectedGenre === 'All' ||
        (s.genre || '').toLowerCase().includes(selectedGenre.toLowerCase());
      if (!matchesGenre) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        (s.genre || '').toLowerCase().includes(q) ||
        (s.cast || '').toLowerCase().includes(q) ||
        (s.releaseYear || '').includes(q)
      );
    });
  }, [sortedSeries, selectedGenre, searchQuery]);

  const getEpisodeCountLabel = (item: MediaTitleItem): string => {
    const epCount = item.episodes.length;
    if (epCount > 0) {
      const seasonCount = new Set(item.episodes.map((e) => e.seasonNumber)).size;
      return seasonCount > 1
        ? `${seasonCount}S · ${epCount} Eps`
        : `${epCount} ${epCount === 1 ? 'Ep' : 'Eps'}`;
    }
    return item.durationLabel || 'Series';
  };

  const getResumeLabel = (item: MediaTitleItem): string => {
    const p = progressMap[item.id];
    if (!p?.episodeId || item.episodes.length === 0) return 'Play S1 E1';
    const sortedEps = [...item.episodes].sort(
      (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
    );
    const idx = sortedEps.findIndex((e) => e.id === p.episodeId);
    if (idx < 0) return 'Play S1 E1';
    const isCompleted = isProgressWatched(p.positionSeconds, p.durationSeconds);
    if (isCompleted && idx + 1 < sortedEps.length) {
      const next = sortedEps[idx + 1];
      return `Play S${next.seasonNumber} E${next.episodeNumber}`;
    }
    const cur = sortedEps[idx];
    return `Resume S${cur.seasonNumber} E${cur.episodeNumber}`;
  };

  return (
    <div className="min-h-screen pb-32">
      {/* Full-bleed Series Spotlight Hero */}
      {activeHero ? (
        <section className="relative w-full h-[68vh] min-h-[460px] max-h-[680px] overflow-hidden bg-black">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeHero.id}
              initial={{ opacity: 0, scale: 1.03 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
              className="absolute inset-0"
            >
              <img
                src={activeHero.heroBannerUrl || activeHero.posterUrl}
                alt={activeHero.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover object-center"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black via-black/45 to-black/35" />
              <div className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/30 to-transparent" />
            </motion.div>
          </AnimatePresence>

          <div className="relative z-10 h-full max-w-[1440px] mx-auto px-5 md:px-14 pb-10 md:pb-14 flex flex-col justify-end">
            <div className="max-w-2xl space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-300">
                <Tv className="w-3.5 h-3.5 text-white" />
                <span>Series Portal</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-num">{getEpisodeCountLabel(activeHero)}</span>
              </div>

              {activeHero.logoUrl ? (
                <img
                  src={activeHero.logoUrl}
                  alt={activeHero.title}
                  referrerPolicy="no-referrer"
                  className="max-h-20 sm:max-h-24 max-w-[280px] sm:max-w-[380px] object-contain object-left drop-shadow-[0_6px_24px_rgba(0,0,0,0.85)]"
                />
              ) : (
                <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white drop-shadow-lg">
                  {activeHero.title}
                </h1>
              )}

              <div className="flex flex-wrap items-center gap-2.5 text-xs sm:text-sm text-zinc-200">
                {activeHero.releaseYear && <span>{activeHero.releaseYear}</span>}
                {activeHero.genre && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{activeHero.genre}</span>
                  </>
                )}
                {activeHero.maturityRating && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-zinc-300">{activeHero.maturityRating}</span>
                  </>
                )}
                {activeHero.qualityBadges && activeHero.qualityBadges.length > 0 && (
                  <QualityBadges badges={activeHero.qualityBadges} variant="hero" />
                )}
              </div>

              {activeHero.synopsis && (
                <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed line-clamp-2 max-w-xl">
                  {activeHero.synopsis}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  onClick={() => onPlay(activeHero)}
                  className="min-h-[46px] inline-flex items-center gap-2 px-6 py-2.5 rounded-[14px] bg-white text-black hover:bg-zinc-200 text-sm font-semibold shadow-[0_0_28px_rgba(255,255,255,0.28)] transition-colors"
                >
                  <Play className="w-4 h-4 fill-black" />
                  <span>{getResumeLabel(activeHero)}</span>
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  onClick={() => onSelect(activeHero, `series-hero-${activeHero.id}`)}
                  className="min-h-[46px] inline-flex items-center gap-2 px-5 py-2.5 rounded-[14px] bg-white/14 hover:bg-white/22 backdrop-blur-xl border border-white/20 text-white text-sm font-semibold transition-colors"
                >
                  <Info className="w-4 h-4" />
                  <span>Episodes</span>
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.94 }}
                  aria-label={activeHero.inMyList ? 'In My List' : 'Add to My List'}
                  onClick={() => onToggleMyList(activeHero)}
                  className="w-[46px] h-[46px] rounded-[14px] bg-white/14 hover:bg-white/22 backdrop-blur-xl border border-white/20 text-white flex items-center justify-center transition-colors"
                >
                  {activeHero.inMyList ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Bookmark className="w-4 h-4" />
                  )}
                </motion.button>
              </div>
            </div>

            {spotlightSeries.length > 1 && (
              <div className="flex items-center gap-1.5 mt-6">
                {spotlightSeries.map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-label={`Spotlight ${s.title}`}
                    onClick={() => setHeroIndex(idx)}
                    className={`h-1 rounded-full transition-all ${
                      idx === heroIndex ? 'w-7 bg-white' : 'w-2 bg-white/35 hover:bg-white/60'
                    }`}
                  />
                ))}
              </div>
            )}
          </div>
        </section>
      ) : (
        <div className="pt-24 md:pt-28 px-5 md:px-14 max-w-[1440px] mx-auto">
          <div className="rounded-[22px] bg-[#0b0b0d] border border-white/10 p-10 text-center space-y-3">
            <Tv className="w-10 h-10 text-zinc-500 mx-auto" />
            <h1 className="text-2xl font-bold text-white">Series Portal</h1>
            <p className="text-sm text-zinc-400 max-w-md mx-auto">
              No series uploaded yet. Use Auto Series Upload in Studio to automatically add Hindi series with all episodes.
            </p>
            <button
              type="button"
              onClick={onGoHome}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-white text-black text-xs font-semibold"
            >
              Back to Home
            </button>
          </div>
        </div>
      )}

      {/* Main Series Portal Content */}
      {seriesItems.length > 0 && (
        <div className="max-w-[1440px] mx-auto px-5 md:px-14 pt-8 space-y-10">
          {/* Continue Watching Series Strip */}
          {continueSeries.length > 0 && (
            <section className="space-y-4">
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-white">
                Continue Watching Series
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {continueSeries.slice(0, 8).map((series) => {
                  const p = progressMap[series.id];
                  const pct =
                    p && p.durationSeconds > 0
                      ? Math.min(100, Math.round((p.positionSeconds / p.durationSeconds) * 100))
                      : 0;
                  return (
                    <button
                      key={`cont-series-${series.id}`}
                      type="button"
                      onClick={() => onPlay(series)}
                      className="group text-left rounded-[16px] bg-[#0b0b0d] border border-white/10 hover:border-white/25 overflow-hidden transition-colors"
                    >
                      <div className="relative aspect-video w-full bg-black overflow-hidden">
                        <img
                          src={series.heroBannerUrl || series.posterUrl}
                          alt={series.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-transparent" />
                        <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-white truncate">
                            {getResumeLabel(series)}
                          </span>
                          <span className="w-8 h-8 rounded-full bg-white text-black flex items-center justify-center shrink-0">
                            <Play className="w-3.5 h-3.5 fill-black ml-0.5" />
                          </span>
                        </div>
                        <div className="absolute inset-x-0 bottom-0 h-1 bg-white/20">
                          <div className="h-full bg-white" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                      <div className="p-3">
                        <p className="text-sm font-semibold text-white truncate">{series.title}</p>
                        <p className="text-[11px] text-zinc-400 truncate">
                          {getEpisodeCountLabel(series)}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Filter & Search Header */}
          <section className="space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                  All Series{' '}
                  <span className="font-mono-num text-base font-medium text-zinc-400">
                    ({filteredSeries.length})
                  </span>
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Tap any series to browse all seasons and episodes
                </p>
              </div>

              <div className="relative w-full md:w-72">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search series..."
                  className="w-full min-h-[42px] pl-10 pr-9 py-2 rounded-xl bg-[#0b0b0d] border border-white/15 focus:border-white/40 focus:outline-none text-sm text-white placeholder:text-zinc-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {genres.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
                {genres.map((genre) => {
                  const active = selectedGenre === genre;
                  return (
                    <button
                      key={genre}
                      type="button"
                      onClick={() => setSelectedGenre(genre)}
                      className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-white text-black'
                          : 'bg-[#0b0b0d] border border-white/12 text-zinc-300 hover:text-white hover:border-white/25'
                      }`}
                    >
                      {genre}
                    </button>
                  );
                })}
              </div>
            )}

            {filteredSeries.length === 0 ? (
              <div className="py-16 text-center space-y-2">
                <p className="text-sm font-medium text-zinc-300">No series match your search</p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedGenre('All');
                  }}
                  className="text-xs text-white underline underline-offset-4"
                >
                  Show all series
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
                {filteredSeries.map((series) => {
                  const isSeriesCompleted = isTitleFullyWatched(series, progressMap[series.id]);
                  return (
                  <motion.button
                    key={series.id}
                    type="button"
                    whileTap={{ scale: 0.98 }}
                    transition={{ type: 'spring', stiffness: 360, damping: 26 }}
                    onClick={() => onSelect(series, `series-portal-${series.id}`)}
                    className="group text-left space-y-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white rounded-2xl"
                  >
                    <div className="relative aspect-[2/3] w-full rounded-[16px] overflow-hidden bg-[#0b0b0d] border border-white/10 hover:border-white/25 transition-colors">
                      {series.posterUrl ? (
                        <img
                          src={series.posterUrl}
                          alt={series.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-zinc-950">
                          <Tv className="w-7 h-7 text-zinc-700" />
                        </div>
                      )}
                      {isSeriesCompleted && (
                        <WatchedTickBadge view="card" />
                      )}
                      <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />
                      <span className="absolute bottom-2.5 left-2.5 font-mono-num text-[11px] font-semibold text-white/95">
                        {getEpisodeCountLabel(series)}
                      </span>
                    </div>
                    <div className="space-y-0.5 px-0.5">
                      <p className="text-xs sm:text-sm font-semibold text-white truncate">
                        {series.title}
                      </p>
                      <p className="text-[11px] text-zinc-400 truncate">
                        {[series.releaseYear, series.genre].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  </motion.button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
