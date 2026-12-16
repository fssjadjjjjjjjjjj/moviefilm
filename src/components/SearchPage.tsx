import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Download,
  Film,
  Loader2,
  Play,
  Search,
  Smartphone,
  Sparkles,
  Tv,
  X,
} from 'lucide-react';
import {
  resolveMovieForAiUpload,
  resolveSeriesForAiUpload,
  resolveSmartTmdbUpload,
} from '../services/tmdbAutoUploadService';
import {
  buildCanonicalTmdbDocId,
  MediaTitleItem,
  WatchProgressItem,
} from '../types/cinema';
import { MovieCard } from './MediaShelf';

export interface ParsedSearchTmdbCommand {
  tmdbId: number;
  isSeries: boolean;
  isAmbiguous?: boolean;
}

export function parseSearchTmdbCommand(input: string): ParsedSearchTmdbCommand | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // 1. Direct bingeapi.st links
  const bingeMovieMatch = trimmed.match(/bingeapi\.st\/embed\/movie\/(\d+)/i);
  if (bingeMovieMatch) {
    return { tmdbId: Number(bingeMovieMatch[1]), isSeries: false, isAmbiguous: false };
  }
  const bingeTvMatch = trimmed.match(/bingeapi\.st\/embed\/tv\/(\d+)/i);
  if (bingeTvMatch) {
    return { tmdbId: Number(bingeTvMatch[1]), isSeries: true, isAmbiguous: false };
  }

  const lower = trimmed.toLowerCase();
  const isSeriesExplicit =
    lower.includes('series') ||
    lower.includes(' tv') ||
    lower.startsWith('tv ') ||
    lower.includes('show') ||
    lower.includes('shows') ||
    lower.includes('season') ||
    lower.includes('episode');

  const isMovieExplicit =
    lower.includes('movie') ||
    lower.includes('movies') ||
    lower.includes('film') ||
    lower.includes('films');

  // Strip known keywords to check if remainder is purely a numeric TMDB ID
  const stripped = lower
    .replace(/tmdb/g, '')
    .replace(/series/g, '')
    .replace(/tv/g, '')
    .replace(/show/g, '')
    .replace(/shows/g, '')
    .replace(/movie/g, '')
    .replace(/movies/g, '')
    .replace(/film/g, '')
    .replace(/films/g, '')
    .replace(/upload/g, '')
    .replace(/add/g, '')
    .replace(/no\./g, '')
    .replace(/no/g, '')
    .replace(/num/g, '')
    .replace(/id/g, '')
    .replace(/#/g, '')
    .replace(/:/g, '')
    .replace(/-/g, ' ')
    .trim();

  const numMatch = stripped.match(/^(\d{1,9})$/);
  if (numMatch) {
    const id = Number(numMatch[1]);
    if (id > 0) {
      return {
        tmdbId: id,
        isSeries: isSeriesExplicit,
        isAmbiguous: !isSeriesExplicit && !isMovieExplicit,
      };
    }
  }

  // Also check if words contain exactly 1 numeric ID and all other words are allowed command words
  const words = trimmed.split(/[\s,+#:]+/).filter(Boolean);
  const numWords = words.filter((w) => /^\d{1,9}$/.test(w));
  const nonNumWords = words.filter((w) => !/^\d{1,9}$/.test(w));

  const allowedNonNum = new Set([
    'tmdb',
    'series',
    'tv',
    'show',
    'shows',
    'movie',
    'movies',
    'film',
    'films',
    'upload',
    'add',
    'no',
    'num',
    'id',
    'season',
    's',
    'ep',
    'episode',
  ]);
  const isAllAllowed = nonNumWords.every((w) => allowedNonNum.has(w.toLowerCase()));

  if (numWords.length === 1 && (nonNumWords.length === 0 || isAllAllowed)) {
    const id = Number(numWords[0]);
    if (id > 0) {
      return {
        tmdbId: id,
        isSeries: isSeriesExplicit,
        isAmbiguous: !isSeriesExplicit && !isMovieExplicit,
      };
    }
  }

  return null;
}

export interface TmdbSearchUploadState {
  isUploading: boolean;
  tmdbId: number;
  isSeries: boolean;
  percent: number;
  stage: string;
  detail?: string;
  title?: string;
  posterUrl?: string;
  item?: MediaTitleItem | null;
  error?: string | null;
}

interface SearchPageProps {
  catalog: MediaTitleItem[];
  progressMap: Record<string, WatchProgressItem>;
  onPlay: (item: MediaTitleItem) => void;
  onSelect: (item: MediaTitleItem, layoutId: string) => void;
  onUnlockOwnerPortal: () => void;
  onClearWatchHistory: () => Promise<void>;
  onAutoUploadMovie?: (item: MediaTitleItem) => Promise<void> | void;
  onGoHome: () => void;
}

const SEARCH_PAGE_SIZE = 24;

export const SearchPage: React.FC<SearchPageProps> = ({
  catalog,
  progressMap,
  onPlay,
  onSelect,
  onUnlockOwnerPortal,
  onClearWatchHistory,
  onAutoUploadMovie,
  onGoHome,
}) => {
  const [queryText, setQueryText] = useState('');
  const [selectedGenre, setSelectedGenre] = useState<string>('All');
  const [focused, setFocused] = useState(false);
  const [visibleCount, setVisibleCount] = useState(SEARCH_PAGE_SIZE);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [clearingHistory, setClearingHistory] = useState(false);
  const [historyClearedBanner, setHistoryClearedBanner] = useState(false);
  const [showApkModal, setShowApkModal] = useState(false);
  const [apkDownloading, setApkDownloading] = useState(false);
  const [apkDownloaded, setApkDownloaded] = useState(false);
  const [apkError, setApkError] = useState<string | null>(null);
  const [tmdbUploadState, setTmdbUploadState] = useState<TmdbSearchUploadState | null>(null);

  const indexedCatalog = useMemo(() => {
    return catalog.map((item) => {
      const episodeText = (item.episodes || [])
        .map((ep) => ep.episodeTitle)
        .join(' ');
      return {
        item,
        titleLower: item.title.toLowerCase(),
        genresList: (item.genre || '')
          .split(/[·,|/]/)
          .map((g) => g.trim())
          .filter(Boolean),
        searchBlob: [
          item.title,
          item.genre,
          item.cast,
          item.director,
          item.releaseYear,
          item.synopsis,
          episodeText,
        ]
          .join(' ')
          .toLowerCase(),
      };
    });
  }, [catalog]);

  const genres = useMemo(() => {
    const set = new Set<string>();
    for (const entry of indexedCatalog) {
      for (const g of entry.genresList) {
        set.add(g);
      }
    }
    return ['All', ...Array.from(set).sort()];
  }, [indexedCatalog]);

  const handleQueryChange = (val: string) => {
    const trimmed = val.trim();
    if (trimmed === '2611') {
      setQueryText('');
      onUnlockOwnerPortal();
      return;
    }
    if (trimmed === '8383') {
      setQueryText('');
      setShowClearConfirm(true);
      return;
    }
    if (trimmed === '2011') {
      setQueryText('');
      setApkError(null);
      setApkDownloaded(false);
      setShowApkModal(true);
      return;
    }
    setVisibleCount(SEARCH_PAGE_SIZE);
    setQueryText(val);
    if (!tmdbUploadState?.isUploading) {
      setTmdbUploadState(null);
    }
  };

  const handleDownloadApk = async () => {
    if (apkDownloading) return;
    setApkDownloading(true);
    setApkError(null);
    try {
      const response = await fetch('/api/download-apk', { cache: 'no-store' });
      if (!response.ok) {
        throw new Error('Could not fetch SPlus-Cinema.apk');
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = 'SPlus-Cinema.apk';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
      setApkDownloaded(true);
    } catch {
      setApkError('Download failed. Tap below to try again.');
    } finally {
      setApkDownloading(false);
    }
  };

  const handleConfirmClearHistory = async () => {
    setClearingHistory(true);
    try {
      await onClearWatchHistory();
      setShowClearConfirm(false);
      setHistoryClearedBanner(true);
      window.setTimeout(() => setHistoryClearedBanner(false), 3500);
    } finally {
      setClearingHistory(false);
    }
  };

  const results = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const matched: { item: MediaTitleItem; score: number }[] = [];

    for (const entry of indexedCatalog) {
      if (selectedGenre !== 'All' && !entry.genresList.includes(selectedGenre)) {
        continue;
      }
      if (tokens.length === 0) {
        matched.push({ item: entry.item, score: 0 });
        continue;
      }
      const allMatch = tokens.every((t) => entry.searchBlob.includes(t));
      if (!allMatch) continue;

      let score = 1;
      if (entry.titleLower.startsWith(q)) score = 3;
      else if (entry.titleLower.includes(q)) score = 2;
      matched.push({ item: entry.item, score });
    }

    if (tokens.length > 0) {
      matched.sort((a, b) => b.score - a.score);
    }

    return matched.map((m) => m.item);
  }, [indexedCatalog, queryText, selectedGenre]);

  const parsedTmdbCmd = useMemo(() => parseSearchTmdbCommand(queryText), [queryText]);

  const handleDirectTmdbUpload = async (tmdbId: number, isSeries?: boolean) => {
    if (tmdbUploadState?.isUploading) return;

    // Check if title is already in catalog
    const existing = catalog.find((m) => {
      if (isSeries !== false && m.mediaType === 'series') {
        if (
          m.tmdbId === tmdbId ||
          m.id === buildCanonicalTmdbDocId(tmdbId, 'series') ||
          m.id === `tv_${tmdbId}` ||
          m.id === `tmdb_series_${tmdbId}`
        ) {
          return true;
        }
      }
      if (isSeries !== true && m.mediaType === 'movie') {
        if (
          m.tmdbId === tmdbId ||
          m.id === String(tmdbId) ||
          m.id === buildCanonicalTmdbDocId(tmdbId, 'movie') ||
          m.id === `movie_${tmdbId}` ||
          m.id === `tmdb_movie_${tmdbId}`
        ) {
          return true;
        }
      }
      return false;
    });

    if (existing) {
      const existingIsSeries = existing.mediaType === 'series';
      setTmdbUploadState({
        isUploading: false,
        tmdbId,
        isSeries: existingIsSeries,
        percent: 100,
        stage: `Already in catalog: "${existing.title}"`,
        detail: existingIsSeries
          ? `${existing.episodes?.length || 0} episodes ready to stream`
          : 'Ready to stream on Cinema Player',
        title: existing.title,
        posterUrl: existing.posterUrl || existing.heroBannerUrl,
        item: existing,
        error: null,
      });
      setQueryText(existing.title);
      return;
    }

    setTmdbUploadState({
      isUploading: true,
      tmdbId,
      isSeries: Boolean(isSeries),
      percent: 10,
      stage: isSeries
        ? `Fetching TV Series #${tmdbId} from TMDB...`
        : `Checking TMDB database for #${tmdbId}...`,
      detail: isSeries ? 'Scanning all seasons and episodes' : 'Detecting TV series or Movie release',
      title: `TMDB #${tmdbId}`,
      posterUrl: '',
      item: null,
      error: null,
    });

    try {
      let finalItem: MediaTitleItem;
      let resolvedIsSeries: boolean;

      const handleBannerFirst = async (bannerItem: MediaTitleItem) => {
        const previewUrl = bannerItem.posterUrl || bannerItem.heroBannerUrl;
        const readyBannerItem: MediaTitleItem = {
          ...bannerItem,
          posterUrl: previewUrl,
        };
        setTmdbUploadState((prev) =>
          prev
            ? {
                ...prev,
                isUploading: true,
                isSeries: true,
                title: readyBannerItem.title,
                posterUrl: previewUrl,
              }
            : prev
        );
        if (onAutoUploadMovie && previewUrl) {
          await onAutoUploadMovie(readyBannerItem);
        }
      };

      if (isSeries === true) {
        const seriesRes = await resolveSeriesForAiUpload(String(tmdbId), {
          featuredInHero: false,
          heroOrder: 99,
          isTrending: true,
          isNew: true,
          autoSelectQualityBadges: true,
          allowMissingPoster: true,
          onBannerReady: handleBannerFirst,
          onProgress: (step) => {
            setTmdbUploadState((prev) => ({
              ...prev!,
              isUploading: true,
              percent: Math.min(94, Math.max(prev?.percent || 10, step.percent)),
              stage: step.stage,
              detail: step.detail,
              title: prev?.title || `TMDB #${tmdbId}`,
              posterUrl: prev?.posterUrl || step.posterUrl || step.bannerUrl || '',
            }));
          },
        });
        finalItem = seriesRes.item;
        resolvedIsSeries = true;
      } else {
        const smart = await resolveSmartTmdbUpload(String(tmdbId), {
          preferredType: isSeries === false ? 'movie' : undefined,
          featuredInHero: false,
          heroOrder: 99,
          isTrending: true,
          isNew: true,
          autoSelectQualityBadges: true,
          allowMissingPoster: true,
          onBannerReady: handleBannerFirst,
          onProgress: (step) => {
            setTmdbUploadState((prev) => ({
              ...prev!,
              isUploading: true,
              percent: Math.min(94, Math.max(prev?.percent || 10, step.percent)),
              stage: step.stage,
              detail: step.detail,
              title: prev?.title || `TMDB #${tmdbId}`,
              posterUrl: prev?.posterUrl || step.posterUrl || step.bannerUrl || '',
            }));
          },
        });
        finalItem = smart.result.item;
        resolvedIsSeries = smart.mode === 'series';
      }

      if (!finalItem.posterUrl && finalItem.heroBannerUrl) {
        finalItem.posterUrl = finalItem.heroBannerUrl;
      }

      setTmdbUploadState((prev) => ({
        ...prev!,
        isUploading: true,
        isSeries: resolvedIsSeries,
        percent: 96,
        stage: `Saving "${finalItem.title}" to catalog & syncing...`,
        detail: resolvedIsSeries
          ? `${finalItem.episodes.length} episodes across seasons ready`
          : 'Saving 4K bingeapi.st embed to catalog',
        title: finalItem.title,
        posterUrl: finalItem.posterUrl || finalItem.heroBannerUrl,
      }));

      if (onAutoUploadMovie) {
        await onAutoUploadMovie(finalItem);
      }

      setTmdbUploadState({
        isUploading: false,
        tmdbId,
        isSeries: resolvedIsSeries,
        percent: 100,
        stage: `Uploaded "${finalItem.title}" (100%)`,
        detail: resolvedIsSeries
          ? `${finalItem.episodes.length} episodes across all seasons ready to stream`
          : 'Ready to stream on Cinema Player',
        title: finalItem.title,
        posterUrl: finalItem.posterUrl || finalItem.heroBannerUrl,
        item: finalItem,
        error: null,
      });

      setQueryText(finalItem.title);
    } catch (err) {
      const errMsg =
        err instanceof Error
          ? err.message
          : `TMDB #${tmdbId} upload failed. Check the ID and try again.`;
      setTmdbUploadState((prev) => ({
        isUploading: false,
        tmdbId,
        isSeries: Boolean(isSeries),
        percent: 0,
        stage: 'Upload Failed',
        detail: errMsg,
        title: prev?.title || `#${tmdbId}`,
        posterUrl: prev?.posterUrl || '',
        item: null,
        error: errMsg,
      }));
    }
  };

  const handleSearchKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && parsedTmdbCmd && !parsedTmdbCmd.isAmbiguous) {
      e.preventDefault();
      await handleDirectTmdbUpload(parsedTmdbCmd.tmdbId, parsedTmdbCmd.isSeries);
    }
  };

  const getAiStatusText = (state: TmdbSearchUploadState): string => {
    const noun = state.isSeries ? 'series' : 'movie';
    if (state.percent < 24) return `Analysing ${noun}...`;
    if (state.percent < 52) return 'Finding clean hero art & poster...';
    if (state.percent < 84) {
      return state.isSeries
        ? 'Adding seasons, episodes & streams...'
        : 'Adding poster, details & streams...';
    }
    return 'Finalising & adding to library...';
  };

  const visibleResults = results.slice(0, visibleCount);
  const topQuickMatch = queryText.trim().length > 0 ? results[0] : null;

  return (
    <div className="min-h-screen pt-20 md:pt-24 pb-32 px-5 md:px-14 max-w-[1440px] mx-auto space-y-8">
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onGoHome}
              className="min-h-[40px] px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 backdrop-blur-xl transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Home</span>
            </button>
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight text-white">
              Search
            </h1>
          </div>
          <span className="text-xs text-zinc-500 font-mono-num shrink-0">
            {results.length} {results.length === 1 ? 'title' : 'titles'}
          </span>
        </div>

        <AnimatePresence>
          {historyClearedBanner && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="max-w-[540px] px-4 py-3 rounded-[14px] bg-emerald-950/60 border border-emerald-500/35 text-xs text-emerald-200 flex items-center gap-2.5"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>All watch history cleared.</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Expanding Liquid Glass Search Bar */}
        <motion.div
          animate={{ maxWidth: focused || queryText ? 760 : 540 }}
          transition={{ type: 'spring', stiffness: 260, damping: 30 }}
          className="relative w-full"
        >
          <Search className="w-5 h-5 text-zinc-300 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            autoFocus
            value={queryText}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(e) => handleQueryChange(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder="Search titles, or enter TMDB ID (e.g. 27205 or 84105 series) + Enter..."
            className="w-full h-13 pl-12 pr-12 rounded-[18px] bg-white/[0.08] backdrop-blur-2xl backdrop-saturate-150 border border-white/20 shadow-[0_12px_36px_rgba(0,0,0,0.45),0_0_24px_rgba(255,255,255,0.06),inset_0_1px_0_rgba(255,255,255,0.22)] text-base text-white placeholder:text-zinc-400 focus:outline-none focus:border-white/55 transition-colors"
          />
          {queryText && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setQueryText('');
                if (!tmdbUploadState?.isUploading) setTmdbUploadState(null);
              }}
              className="absolute right-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-zinc-300 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </motion.div>

        {/* Two Down Buttons (Movie / Series) whenever a numeric/TMDB ID is searched */}
        {parsedTmdbCmd && !tmdbUploadState && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="max-w-[540px] flex items-center gap-2.5"
          >
            <button
              type="button"
              onClick={() => void handleDirectTmdbUpload(parsedTmdbCmd.tmdbId, false)}
              className="flex-1 min-h-[44px] px-4 py-2.5 rounded-[16px] bg-white/[0.08] hover:bg-white/[0.14] border border-white/20 hover:border-white/40 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 backdrop-blur-xl shadow-[0_8px_24px_rgba(0,0,0,0.35)] transition-colors"
            >
              <Film className="w-4 h-4 text-sky-300" />
              <span>Movie</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDirectTmdbUpload(parsedTmdbCmd.tmdbId, true)}
              className="flex-1 min-h-[44px] px-4 py-2.5 rounded-[16px] bg-white/[0.08] hover:bg-white/[0.14] border border-white/20 hover:border-white/40 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 backdrop-blur-xl shadow-[0_8px_24px_rgba(0,0,0,0.35)] transition-colors"
            >
              <Tv className="w-4 h-4 text-fuchsia-300" />
              <span>Series</span>
            </button>
          </motion.div>
        )}

        {/* Siri / Apple Intelligence AI Upload & Completion Card */}
        {tmdbUploadState && (
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            className="relative max-w-[540px]"
          >
            {/* Ambient Siri Gradient Aura */}
            <div
              aria-hidden="true"
              className={`absolute -inset-1 rounded-[24px] blur-xl opacity-55 transition-opacity duration-500 pointer-events-none ${
                tmdbUploadState.error
                  ? 'bg-red-500/40'
                  : tmdbUploadState.item && !tmdbUploadState.isUploading
                  ? 'bg-gradient-to-r from-emerald-400/50 via-teal-400/45 to-sky-400/45'
                  : 'ai-siri-gradient'
              }`}
            />

            {/* Iridescent Siri Rim */}
            <div
              className={`relative p-[1.5px] rounded-[22px] ${
                tmdbUploadState.error
                  ? 'bg-red-500/60'
                  : tmdbUploadState.item && !tmdbUploadState.isUploading
                  ? 'bg-gradient-to-r from-emerald-400/80 via-teal-300/75 to-sky-400/75'
                  : 'ai-siri-gradient'
              }`}
            >
              <div className="rounded-[20.5px] bg-[#07070c]/95 backdrop-blur-2xl px-5 py-4 sm:py-5">
                {tmdbUploadState.isUploading ? (
                  <div className="space-y-3.5">
                    <div className="flex items-center gap-3">
                      <span className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full ai-siri-gradient shadow-[0_0_18px_rgba(168,85,247,0.55)]">
                        <Sparkles className="w-3.5 h-3.5 text-white" />
                      </span>
                      <p className="text-sm sm:text-base font-semibold tracking-tight ai-shimmer-text truncate">
                        {getAiStatusText(tmdbUploadState)}
                      </p>
                    </div>

                    <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full ai-siri-progress-fill transition-[width] duration-300 ease-out"
                        style={{
                          width: `${Math.max(8, Math.min(100, tmdbUploadState.percent))}%`,
                        }}
                      />
                    </div>
                  </div>
                ) : tmdbUploadState.error ? (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs sm:text-sm font-medium text-red-300 truncate">
                      {tmdbUploadState.error}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleDirectTmdbUpload(
                          tmdbUploadState.tmdbId,
                          tmdbUploadState.isSeries
                        )
                      }
                      className="px-3.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold shrink-0 transition-colors"
                    >
                      Retry
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => tmdbUploadState.item && onPlay(tmdbUploadState.item)}
                    className="w-full flex items-center justify-between gap-3 text-left group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <motion.span
                        initial={{ scale: 0.4, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ type: 'spring', stiffness: 460, damping: 22 }}
                        className="w-8 h-8 rounded-full bg-[#22c55e] text-black flex items-center justify-center shrink-0"
                      >
                        <Check className="w-4.5 h-4.5 stroke-[3]" />
                      </motion.span>
                      <div className="min-w-0">
                        <p className="text-sm sm:text-base font-semibold text-white">
                          {tmdbUploadState.isSeries ? 'Series added' : 'Movie added'}
                        </p>
                        {tmdbUploadState.title && (
                          <p className="text-xs text-zinc-400 truncate">
                            {tmdbUploadState.title}
                          </p>
                        )}
                      </div>
                    </div>
                    <span className="w-8 h-8 rounded-full bg-white text-black flex items-center justify-center shrink-0">
                      <Play className="w-3.5 h-3.5 fill-black ml-0.5" />
                    </span>
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        )}

        {/* Instant Top Match Quick Bar (Portrait 2:3 thumb) */}
        {topQuickMatch && (
          <div className="max-w-[760px] flex items-center justify-between gap-4 p-3 rounded-[18px] bg-white/[0.08] backdrop-blur-xl border border-white/20 shadow-[0_0_24px_rgba(255,255,255,0.08)]">
            <button
              type="button"
              onClick={() => onSelect(topQuickMatch, `card-search-top-${topQuickMatch.id}`)}
              className="flex items-center gap-3 min-w-0 text-left flex-1"
            >
              {topQuickMatch.posterUrl && (
                <img
                  src={topQuickMatch.posterUrl}
                  alt={topQuickMatch.title}
                  referrerPolicy="no-referrer"
                  className="w-11 aspect-[2/3] rounded-lg object-cover bg-black shrink-0"
                />
              )}
              <div className="min-w-0">
                <p className="text-[11px] uppercase tracking-wider text-zinc-400">Top Match</p>
                <p className="text-sm font-semibold text-white truncate">{topQuickMatch.title}</p>
              </div>
            </button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.94 }}
              onClick={() => onPlay(topQuickMatch)}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-[14px] bg-white/90 hover:bg-white text-black text-xs font-semibold backdrop-blur-xl shadow-[0_0_20px_rgba(255,255,255,0.24)] shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-black" />
              <span>Play</span>
            </motion.button>
          </div>
        )}

        {genres.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            {genres.map((g) => {
              const active = selectedGenre === g;
              return (
                <motion.button
                  key={g}
                  type="button"
                  whileTap={{ scale: 0.95 }}
                  onClick={() => {
                    setSelectedGenre(g);
                    setVisibleCount(SEARCH_PAGE_SIZE);
                  }}
                  className={`px-4 py-2 rounded-[14px] text-xs font-medium whitespace-nowrap backdrop-blur-xl transition-all ${
                    active
                      ? 'bg-white/90 text-black border border-white/60 shadow-[0_0_20px_rgba(255,255,255,0.25)]'
                      : 'bg-white/[0.08] border border-white/15 text-zinc-200 hover:text-white hover:bg-white/[0.15]'
                  }`}
                >
                  {g}
                </motion.button>
              );
            })}
          </div>
        )}
      </div>

      {results.length === 0 ? (
        <div className="bg-[#0b0b0d] border border-white/10 rounded-[20px] p-12 text-center space-y-3">
          <p className="text-lg font-semibold text-white">No matching titles found</p>
          <p className="text-sm text-zinc-400">
            Try a different title, actor, or genre filter.
          </p>
          {(queryText || selectedGenre !== 'All') && (
            <button
              type="button"
              onClick={() => {
                setQueryText('');
                setSelectedGenre('All');
              }}
              className="mt-2 px-5 py-2.5 rounded-[14px] bg-white/90 hover:bg-white text-black text-xs font-semibold backdrop-blur-xl shadow-[0_0_20px_rgba(255,255,255,0.22)]"
            >
              Reset Search
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-8">
          <motion.div
            initial="hidden"
            animate="visible"
            className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-6 [&>article]:w-full"
          >
            {visibleResults.map((item, idx) => (
              <MovieCard
                key={`search-${item.id}`}
                item={item}
                layoutId={`card-search-${item.id}`}
                index={idx}
                progress={progressMap[item.id]}
                onPlay={onPlay}
                onSelect={onSelect}
              />
            ))}
          </motion.div>

          {results.length > visibleCount && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => prev + SEARCH_PAGE_SIZE)}
                className="min-h-[44px] px-7 py-2.5 rounded-[14px] bg-white/10 hover:bg-white/20 border border-white/20 text-xs font-semibold text-white backdrop-blur-xl transition-colors"
              >
                Load More ({results.length - visibleCount} remaining)
              </button>
            </div>
          )}
        </div>
      )}

      {/* 8383 Confirmation Modal: Delete all watch history? */}
      <AnimatePresence>
        {showClearConfirm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xl flex items-center justify-center p-5"
            onClick={() => !clearingHistory && setShowClearConfirm(false)}
          >
            <motion.div
              initial={{ scale: 0.94, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.94, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 260, damping: 30 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm bg-[#0b0b0d] border border-white/15 rounded-[22px] p-6 space-y-5 shadow-2xl"
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-red-500/15 text-red-400 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-semibold text-white">
                    Delete all watch history?
                  </h3>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    This clears all Continue Watching entries and saved playback timestamps from this device and Cloud sync.
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={clearingHistory}
                  onClick={() => setShowClearConfirm(false)}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-zinc-900 text-xs font-medium text-zinc-300 hover:text-white disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={clearingHistory}
                  onClick={handleConfirmClearHistory}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {clearingHistory ? 'Deleting...' : 'Delete All'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 2011 Secret Modal: Download Android .apk Package */}
      <AnimatePresence>
        {showApkModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/82 backdrop-blur-2xl flex items-center justify-center p-5"
            onClick={() => !apkDownloading && setShowApkModal(false)}
          >
            <motion.div
              initial={{ scale: 0.94, opacity: 0, y: 12 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.94, opacity: 0, y: 12 }}
              transition={{ type: 'spring', stiffness: 260, damping: 28 }}
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-sm bg-zinc-950/95 border border-white/20 rounded-[24px] p-6 space-y-5 shadow-[0_24px_80px_rgba(0,0,0,0.92)]"
            >
              <button
                type="button"
                aria-label="Close download modal"
                onClick={() => setShowApkModal(false)}
                className="absolute top-4 right-4 w-8 h-8 rounded-full bg-black/75 hover:bg-black/90 border border-white/20 flex items-center justify-center text-zinc-300 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-3.5 pr-8">
                <img
                  src="/pwa-192x192.png"
                  alt="S+ App Icon"
                  className="w-14 h-14 rounded-2xl border border-white/15 bg-black object-cover shrink-0 shadow-lg"
                />
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-emerald-400">
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Android App Package</span>
                  </div>
                  <h3 className="text-lg font-bold text-white truncate">SPlus-Cinema.apk</h3>
                  <p className="text-xs text-zinc-400">v1.0 · Signed APK · ~958 KB</p>
                </div>
              </div>

              <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-3.5 text-xs text-zinc-300 leading-relaxed space-y-1.5">
                <p>
                  Download the official <span className="text-white font-semibold">S+</span> Android
                  installer directly to your device.
                </p>
                <p className="text-zinc-400">
                  After downloading, tap <span className="text-zinc-200 font-medium">SPlus-Cinema.apk</span> in your notifications or Downloads folder to install.
                </p>
              </div>

              {apkError && (
                <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/25 rounded-xl px-3 py-2">
                  {apkError}
                </p>
              )}

              {apkDownloaded && (
                <div className="flex items-center gap-2 text-xs text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 rounded-xl px-3 py-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Download started — open SPlus-Cinema.apk to install.</span>
                </div>
              )}

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={apkDownloading}
                  onClick={handleDownloadApk}
                  className="flex-1 min-h-[46px] px-4 py-2.5 rounded-2xl bg-white hover:bg-zinc-100 active:scale-[0.98] text-black text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-[0_0_24px_rgba(255,255,255,0.2)] disabled:opacity-60 transition-all"
                >
                  {apkDownloading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Preparing APK...</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span>{apkDownloaded ? 'Download Again' : 'Download .apk'}</span>
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
