import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Film,
  Image as ImageIcon,
  Loader2,
  Play,
  ShieldCheck,
  SkipForward,
  Sparkles,
  Square,
  Trash2,
  Tv,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  AutoUploadMode,
  buildBingeEmbedUrl,
  MissingPosterItem,
  pickRandomQualityBadges,
  SequentialAutoUploadSnapshot,
} from '../services/tmdbAutoUploadService';
import { AutoSeriesUploadSnapshot } from '../services/tmdbAutoSeriesService';
import { MediaTitleItem } from '../types/cinema';
import { compressImageFile } from '../utils/imageUpload';
import { extractUrlInput } from '../utils/streamUrl';
import {
  buildBingeProbeUrl,
  isDirectVideoUrl,
  LiveProbeSlot,
  PlaybackProbeResult,
  probeDirectVideoUrl,
  probeViaServerEndpoint,
} from '../utils/embedPlaybackProbe';
import { LiveBingeProbeMonitor } from './LiveBingeProbeMonitor';

interface AutoUploadPageProps {
  snapshot: SequentialAutoUploadSnapshot;
  seriesSnapshot: AutoSeriesUploadSnapshot;
  catalog: MediaTitleItem[];
  onStart: () => void;
  onStop: () => void;
  onStartSeries: () => void;
  onStopSeries: () => void;
  onSetMode: (mode: AutoUploadMode) => void;
  onGoHome: () => void;
  onBackToStudio: () => void;
  onSelectMovie: (movie: MediaTitleItem, layoutId: string) => void;
  onSaveMissingPosterMovie: (item: MediaTitleItem) => Promise<unknown>;
  onDismissMissingPoster: (tmdbId: number, markUploaded?: boolean) => void;
  onDeleteMovie: (item: MediaTitleItem) => Promise<void>;
  onDeleteAllAutoUploaded: (
    targets: MediaTitleItem[],
    onProgress: (deleted: number, total: number) => void
  ) => Promise<void>;
}

const CONFIRM_DELETE_SECONDS = 8;

export const AutoUploadPage: React.FC<AutoUploadPageProps> = ({
  snapshot,
  seriesSnapshot,
  catalog,
  onStart,
  onStop,
  onStartSeries,
  onStopSeries,
  onSetMode,
  onGoHome,
  onBackToStudio,
  onSelectMovie,
  onSaveMissingPosterMovie,
  onDismissMissingPoster,
  onDeleteMovie,
  onDeleteAllAutoUploaded,
}) => {
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [countdown, setCountdown] = useState(CONFIRM_DELETE_SECONDS);
  const [deletingState, setDeletingState] = useState<{
    active: boolean;
    deleted: number;
    total: number;
  } | null>(null);
  const [deleteBannerMsg, setDeleteBannerMsg] = useState('');

  // Inline poster upload prompt for Hindi movies discovered without a poster
  const missingFileInputRef = useRef<HTMLInputElement>(null);
  const [activeMissingItem, setActiveMissingItem] = useState<MissingPosterItem | null>(null);
  const [missingPosterUrl, setMissingPosterUrl] = useState('');
  const [missingLogoUrl, setMissingLogoUrl] = useState('');
  const [savingMissingPoster, setSavingMissingPoster] = useState(false);
  const [missingPosterError, setMissingPosterError] = useState('');

  // AI Check: verifies real video playback (muted live player probe) and auto-deletes "No stream available" movies
  const aiCheckAbortRef = useRef(false);
  const aiCheckAbortControllerRef = useRef<AbortController | null>(null);
  const aiQueueRef = useRef<MediaTitleItem[]>([]);
  const aiTargetMapRef = useRef<Map<string, MediaTitleItem>>(new Map());
  const aiSessionHealthyRef = useRef(false);
  const aiRetriedEarlyUncertainRef = useRef<Set<string>>(new Set());
  const aiEarlyUncertainQueueRef = useRef<MediaTitleItem[]>([]);
  const aiCountersRef = useRef({ checked: 0, total: 0, working: 0, deleted: 0, uncertain: 0 });
  const aiActiveNonBingeCountRef = useRef(0);
  const aiActiveSlotsRef = useRef<Map<number, LiveProbeSlot>>(new Map());

  const [aiCheckRunning, setAiCheckRunning] = useState(false);
  const [aiSessionHealthy, setAiSessionHealthy] = useState(false);
  const [liveProbeSlots, setLiveProbeSlots] = useState<LiveProbeSlot[]>([]);
  const [aiCheckStats, setAiCheckStats] = useState<{
    checked: number;
    total: number;
    working: number;
    deleted: number;
    uncertain: number;
    currentTitle: string;
  }>({
    checked: 0,
    total: 0,
    working: 0,
    deleted: 0,
    uncertain: 0,
    currentTitle: '',
  });
  const [aiCheckLogs, setAiCheckLogs] = useState<
    {
      id: string;
      title: string;
      status: 'available' | 'deleted' | 'uncertain';
      reason: string;
    }[]
  >([]);

  const checkableMovies = useMemo(() => {
    return catalog.filter((m) => m.mediaType === 'movie' && !m.hasLocalVideoBlob);
  }, [catalog]);

  useEffect(() => {
    return () => {
      aiCheckAbortRef.current = true;
      aiCheckAbortControllerRef.current?.abort();
    };
  }, []);

  const syncLiveSlotsState = () => {
    setLiveProbeSlots(Array.from(aiActiveSlotsRef.current.values()).sort((a, b) => a.slotId - b.slotId));
  };

  const finishAiCheckIfDone = () => {
    if (aiCheckAbortRef.current) return;
    if (
      aiQueueRef.current.length === 0 &&
      aiActiveSlotsRef.current.size === 0 &&
      aiActiveNonBingeCountRef.current === 0
    ) {
      // If early movies finished uncertain before BingeAPI session was confirmed healthy, re-verify them once
      if (aiSessionHealthyRef.current && aiEarlyUncertainQueueRef.current.length > 0) {
        const retryBatch = aiEarlyUncertainQueueRef.current.splice(0, aiEarlyUncertainQueueRef.current.length);
        aiCountersRef.current.checked = Math.max(0, aiCountersRef.current.checked - retryBatch.length);
        aiCountersRef.current.uncertain = Math.max(0, aiCountersRef.current.uncertain - retryBatch.length);
        aiQueueRef.current.push(...retryBatch);
        fillNextAiSlots();
        return;
      }

      setAiCheckRunning(false);
      const { checked, working, deleted } = aiCountersRef.current;
      setDeleteBannerMsg(
        deleted > 0
          ? `AI Check complete: checked ${checked} movies till playback, kept ${working} playable and deleted ${deleted} with no stream available.`
          : `AI Check complete: checked ${checked} movies till playback — no unavailable streams found.`
      );
    }
  };

  const recordProbeOutcome = async (result: PlaybackProbeResult) => {
    const item = aiTargetMapRef.current.get(result.id);
    let logStatus: 'available' | 'deleted' | 'uncertain' = 'uncertain';
    let logReason = result.reason;

    if (result.status === 'unavailable' && !result.available && item) {
      try {
        await onDeleteMovie(item);
        aiCountersRef.current.deleted += 1;
        logStatus = 'deleted';
        logReason = `Deleted · ${result.reason}`;
      } catch {
        aiCountersRef.current.uncertain += 1;
        logStatus = 'uncertain';
        logReason = 'Could not delete right now';
      }
    } else if (result.status === 'available') {
      aiCountersRef.current.working += 1;
      logStatus = 'available';
    } else {
      aiCountersRef.current.uncertain += 1;
      logStatus = 'uncertain';
      if (
        item &&
        !aiSessionHealthyRef.current &&
        !aiRetriedEarlyUncertainRef.current.has(item.id) &&
        aiEarlyUncertainQueueRef.current.length < 3
      ) {
        aiRetriedEarlyUncertainRef.current.add(item.id);
        aiEarlyUncertainQueueRef.current.push(item);
      }
    }

    aiCountersRef.current.checked += 1;

    setAiCheckStats({
      checked: aiCountersRef.current.checked,
      total: aiCountersRef.current.total,
      working: aiCountersRef.current.working,
      deleted: aiCountersRef.current.deleted,
      uncertain: aiCountersRef.current.uncertain,
      currentTitle:
        Array.from(aiActiveSlotsRef.current.values())[0]?.movie.title ||
        aiQueueRef.current[0]?.title ||
        result.title,
    });

    setAiCheckLogs((prev) =>
      [
        {
          id: result.id,
          title: item?.title || result.title,
          status: logStatus,
          reason: logReason,
        },
        ...prev,
      ].slice(0, 140)
    );
  };

  const fillNextAiSlots = () => {
    if (aiCheckAbortRef.current) return;
    const MAX_LIVE_SLOTS = 2;
    const controller = aiCheckAbortControllerRef.current;

    while (aiActiveSlotsRef.current.size < MAX_LIVE_SLOTS && aiQueueRef.current.length > 0) {
      const nextMovie = aiQueueRef.current.shift();
      if (!nextMovie) break;

      const bingeUrl = buildBingeProbeUrl(nextMovie);
      if (bingeUrl) {
        // Assign first free slot id (0 or 1)
        const slotId = aiActiveSlotsRef.current.has(0) ? 1 : 0;
        aiActiveSlotsRef.current.set(slotId, {
          slotId,
          movie: nextMovie,
          probeUrl: bingeUrl,
          stage: 'Loading embed player...',
          startedAt: Date.now(),
        });
        setAiCheckStats((prev) => ({
          ...prev,
          currentTitle: nextMovie.title,
        }));
        syncLiveSlotsState();
        continue;
      }

      // Non-BingeAPI link: missing URL, direct video (.mp4/.webm), or external embed (YouTube/Vimeo)
      const rawUrl = (nextMovie.embedUrl || '').trim();
      if (!rawUrl) {
        void recordProbeOutcome({
          id: nextMovie.id,
          title: nextMovie.title,
          available: false,
          status: 'unavailable',
          reason: 'No embed or video URL',
        }).then(() => {
          fillNextAiSlots();
          finishAiCheckIfDone();
        });
        continue;
      }

      aiActiveNonBingeCountRef.current += 1;
      const signal = controller ? controller.signal : new AbortController().signal;
      const promise = isDirectVideoUrl(rawUrl)
        ? probeDirectVideoUrl(nextMovie, signal)
        : probeViaServerEndpoint(nextMovie, signal);

      void promise.then(async (res) => {
        aiActiveNonBingeCountRef.current = Math.max(0, aiActiveNonBingeCountRef.current - 1);
        if (aiCheckAbortRef.current) return;
        await recordProbeOutcome(res);
        fillNextAiSlots();
        finishAiCheckIfDone();
      });
    }

    finishAiCheckIfDone();
  };

  const handleProbeSlotResolve = async (slotId: number, result: PlaybackProbeResult) => {
    if (!aiActiveSlotsRef.current.has(slotId)) return;
    aiActiveSlotsRef.current.delete(slotId);
    syncLiveSlotsState();

    if (aiCheckAbortRef.current) return;
    await recordProbeOutcome(result);
    if (aiCheckAbortRef.current) return;
    fillNextAiSlots();
    finishAiCheckIfDone();
  };

  const handleStopAiCheck = () => {
    aiCheckAbortRef.current = true;
    aiCheckAbortControllerRef.current?.abort();
    aiQueueRef.current = [];
    aiEarlyUncertainQueueRef.current = [];
    aiActiveSlotsRef.current.clear();
    aiActiveNonBingeCountRef.current = 0;
    syncLiveSlotsState();
    setAiCheckRunning(false);
  };

  const handleStartAiCheck = () => {
    if (aiCheckRunning) return;
    const targets = [...checkableMovies];
    if (targets.length === 0) {
      setDeleteBannerMsg('No movies with embed links to check right now.');
      return;
    }

    aiCheckAbortRef.current = false;
    aiCheckAbortControllerRef.current?.abort();
    aiCheckAbortControllerRef.current = new AbortController();

    aiSessionHealthyRef.current = false;
    setAiSessionHealthy(false);
    aiRetriedEarlyUncertainRef.current.clear();
    aiEarlyUncertainQueueRef.current = [];
    aiActiveSlotsRef.current.clear();
    aiActiveNonBingeCountRef.current = 0;
    aiQueueRef.current = [...targets];
    aiTargetMapRef.current = new Map(targets.map((m) => [m.id, m]));
    aiCountersRef.current = {
      checked: 0,
      total: targets.length,
      working: 0,
      deleted: 0,
      uncertain: 0,
    };

    setAiCheckRunning(true);
    setAiCheckLogs([]);
    setAiCheckStats({
      checked: 0,
      total: targets.length,
      working: 0,
      deleted: 0,
      uncertain: 0,
      currentTitle: targets[0]?.title || '',
    });

    fillNextAiSlots();
  };

  const catalogTmdbIds = useMemo(() => {
    const ids = new Set<string>();
    for (const m of catalog) {
      ids.add(m.id);
      if (m.tmdbId) ids.add(String(Math.floor(m.tmdbId)));
    }
    return ids;
  }, [catalog]);

  const pendingMissingPosterItems = useMemo(() => {
    return (snapshot.missingPosterItems || []).filter(
      (m) => !catalogTmdbIds.has(String(m.tmdbId))
    );
  }, [snapshot.missingPosterItems, catalogTmdbIds]);

  const handleUploadMissingPosterFile = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setMissingPosterError('Please choose a valid PNG, JPG, or WebP image file.');
      return;
    }
    setMissingPosterError('');
    try {
      const dataUrl = await compressImageFile(file, {
        maxWidth: 800,
        maxChars: 180000,
        preserveAlpha: false,
      });
      setMissingPosterUrl(dataUrl);
    } catch (err) {
      setMissingPosterError(err instanceof Error ? err.message : 'Could not read image file.');
    }
  };

  const handleSaveManualPoster = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMissingItem) return;
    const cleanPoster = missingPosterUrl.startsWith('data:image/')
      ? missingPosterUrl
      : extractUrlInput(missingPosterUrl);
    if (!cleanPoster) {
      setMissingPosterError('Paste a Poster URL or upload an image file first.');
      return;
    }
    const cleanLogo = missingLogoUrl.startsWith('data:image/')
      ? missingLogoUrl
      : extractUrlInput(missingLogoUrl);

    setSavingMissingPoster(true);
    setMissingPosterError('');
    try {
      const strId = String(activeMissingItem.tmdbId);
      const movieItem: MediaTitleItem = {
        id: strId,
        ownerId: 'owner_2611',
        visibility: 'public',
        title: activeMissingItem.title,
        mediaType: 'movie',
        sourceType: 'embed',
        posterUrl: cleanPoster,
        heroBannerUrl: activeMissingItem.backdropUrl || cleanPoster,
        logoUrl: cleanLogo || activeMissingItem.logoUrl || '',
        embedUrl: buildBingeEmbedUrl(strId),
        synopsis: activeMissingItem.synopsis || '',
        genre: activeMissingItem.genre || 'Cinema',
        releaseYear: activeMissingItem.releaseYear || '2026',
        releaseDate: activeMissingItem.releaseDate || '',
        durationLabel: activeMissingItem.durationLabel || '',
        maturityRating: activeMissingItem.maturityRating || 'PG-13',
        cast: activeMissingItem.cast || '',
        director: activeMissingItem.director || '',
        featuredInHero: false,
        heroOrder: 99,
        isTrending: true,
        isNew: false,
        inMyList: false,
        tmdbId: activeMissingItem.tmdbId,
        isIndian: true,
        voteAverage: activeMissingItem.voteAverage,
        qualityBadges: pickRandomQualityBadges(),
        episodes: [],
        addedAt: Date.now(),
        detailsLoaded: true,
        isAutoUploaded: true,
        hasLocalVideoBlob: false,
      };
      await onSaveMissingPosterMovie(movieItem);
      onDismissMissingPoster(activeMissingItem.tmdbId, true);
      setDeleteBannerMsg(`Uploaded "${movieItem.title}" (TMDB #${strId}) with your poster.`);
      setActiveMissingItem(null);
      setMissingPosterUrl('');
      setMissingLogoUrl('');
    } catch (err) {
      setMissingPosterError(
        err instanceof Error ? err.message : 'Failed to save movie with poster.'
      );
    } finally {
      setSavingMissingPoster(false);
    }
  };

  const autoUploadedIdSet = useMemo(
    () => new Set(snapshot.autoUploadedIds),
    [snapshot.autoUploadedIds]
  );

  const autoUploadedSeriesIdSet = useMemo(
    () => new Set(seriesSnapshot.autoUploadedSeriesIds || []),
    [seriesSnapshot.autoUploadedSeriesIds]
  );

  const autoUploadedSeries = useMemo(() => {
    return catalog
      .filter(
        (m) =>
          m.mediaType === 'series' &&
          (autoUploadedSeriesIdSet.has(m.id) ||
            Boolean(m.isAutoUploaded) ||
            (m.tmdbId !== undefined && autoUploadedSeriesIdSet.has(`tv_${Math.floor(m.tmdbId)}`)))
      )
      .sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  }, [catalog, autoUploadedSeriesIdSet]);

  const autoUploadedMovies = useMemo(() => {
    return catalog
      .filter(
        (m) =>
          Boolean(m.isAutoUploaded) ||
          autoUploadedIdSet.has(m.id) ||
          autoUploadedSeriesIdSet.has(m.id) ||
          (m.tmdbId !== undefined &&
            (autoUploadedIdSet.has(String(Math.floor(m.tmdbId))) ||
              autoUploadedSeriesIdSet.has(`tv_${Math.floor(m.tmdbId)}`)))
      )
      .sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  }, [catalog, autoUploadedIdSet, autoUploadedSeriesIdSet]);

  // 8-second confirmation countdown timer
  useEffect(() => {
    if (!showDeleteModal || deletingState?.active) return;
    setCountdown(CONFIRM_DELETE_SECONDS);

    const interval = window.setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          window.clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [showDeleteModal, deletingState?.active]);

  const batchPercent = useMemo(() => {
    if (snapshot.phase === 'scanning' && snapshot.scanTotalCount > 0) {
      return Math.min(100, Math.round((snapshot.scanCheckedCount / snapshot.scanTotalCount) * 100));
    }
    if (snapshot.batchSize <= 0) return 0;
    const clamped = Math.max(0, Math.min(snapshot.batchSize, snapshot.processedInBatch));
    return Math.round((clamped / snapshot.batchSize) * 100);
  }, [
    snapshot.phase,
    snapshot.scanCheckedCount,
    snapshot.scanTotalCount,
    snapshot.processedInBatch,
    snapshot.batchSize,
  ]);

  const seriesBatchPercent = useMemo(() => {
    if (seriesSnapshot.phase === 'scanning' && seriesSnapshot.scanTotalCount > 0) {
      return Math.min(
        100,
        Math.round((seriesSnapshot.scanCheckedCount / seriesSnapshot.scanTotalCount) * 100)
      );
    }
    if (seriesSnapshot.batchSize <= 0) return 0;
    const clamped = Math.max(
      0,
      Math.min(seriesSnapshot.batchSize, seriesSnapshot.processedInBatch)
    );
    return Math.round((clamped / seriesSnapshot.batchSize) * 100);
  }, [
    seriesSnapshot.phase,
    seriesSnapshot.scanCheckedCount,
    seriesSnapshot.scanTotalCount,
    seriesSnapshot.processedInBatch,
    seriesSnapshot.batchSize,
  ]);

  const handleOpenDeleteConfirm = () => {
    if (autoUploadedMovies.length === 0) return;
    setDeleteBannerMsg('');
    setCountdown(CONFIRM_DELETE_SECONDS);
    setShowDeleteModal(true);
  };

  const handleExecuteDeleteAll = async () => {
    if (countdown > 0 || deletingState?.active) return;
    const targets = [...autoUploadedMovies];
    if (targets.length === 0) {
      setShowDeleteModal(false);
      return;
    }

    if (snapshot.isRunning) {
      onStop();
    }
    if (seriesSnapshot.isRunning) {
      onStopSeries();
    }

    setDeletingState({ active: true, deleted: 0, total: targets.length });
    try {
      await onDeleteAllAutoUploaded(targets, (deleted, total) => {
        setDeletingState({ active: true, deleted, total });
      });
      setDeleteBannerMsg(
        `Deleted ${targets.length} auto-uploaded ${
          targets.length === 1 ? 'title' : 'titles'
        } and reset Auto Upload to #${snapshot.mode === 'indian_catalog' ? '1–#1000' : '12000–#12999'}.`
      );
      setShowDeleteModal(false);
    } finally {
      setDeletingState(null);
    }
  };

  const activeRangeLabel =
    snapshot.mode === 'indian_catalog'
      ? `Hindi #${snapshot.batchStart} – #${snapshot.batchEnd}`
      : `TMDB #${snapshot.batchStart} – #${snapshot.batchEnd}`;
  const nextRangeStart = snapshot.batchEnd + 1;
  const nextRangeEnd = snapshot.batchEnd + snapshot.batchSize;

  return (
    <div className="min-h-screen pt-20 md:pt-24 pb-32 px-5 md:px-14 max-w-[1440px] mx-auto space-y-8">
      {/* Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 border-b border-white/10 pb-6">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onGoHome}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.16] border border-white/15 text-xs font-medium text-white transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Home</span>
            </button>
            <button
              type="button"
              onClick={onBackToStudio}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-zinc-300 hover:text-white transition-colors whitespace-nowrap"
            >
              <span>Creator Studio</span>
            </button>
          </div>

          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-white">
            Hindi Movies Auto Upload
          </h1>

          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
            <span className="font-mono-num text-zinc-200">{activeRangeLabel}</span>
            <span aria-hidden="true">·</span>
            <span>Scans 1,000/cycle &amp; auto-starts next</span>
            <span aria-hidden="true">·</span>
            <span>Hindi movies only (skips Kannada, Tamil, etc.)</span>
            <span aria-hidden="true">·</span>
            <span className={snapshot.serverBacked ? 'text-emerald-400 font-medium' : ''}>
              {snapshot.serverBacked
                ? 'Active in Server Background (works if tab closed)'
                : 'Runs in background'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            onClick={snapshot.isRunning ? onStop : onStart}
            className={`min-h-[46px] inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-[14px] text-sm font-semibold transition-all whitespace-nowrap shrink-0 ${
              snapshot.isRunning
                ? 'bg-red-600 hover:bg-red-500 text-white shadow-[0_0_24px_rgba(220,38,38,0.3)]'
                : 'bg-white text-black hover:bg-zinc-200 shadow-[0_0_24px_rgba(255,255,255,0.22)]'
            }`}
          >
            {snapshot.isRunning ? (
              <>
                <Square className="w-4 h-4 fill-white" />
                <span>Stop Auto Upload</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4 fill-black" />
                <span>
                  {`Start Auto Upload (#${snapshot.batchStart} → #${snapshot.batchEnd})`}
                </span>
              </>
            )}
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            onClick={seriesSnapshot.isRunning ? onStopSeries : onStartSeries}
            className={`min-h-[46px] inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-[14px] text-sm font-semibold transition-all whitespace-nowrap shrink-0 ${
              seriesSnapshot.isRunning
                ? 'bg-red-600 hover:bg-red-500 text-white shadow-[0_0_24px_rgba(220,38,38,0.3)]'
                : 'bg-emerald-500 hover:bg-emerald-400 text-black shadow-[0_0_24px_rgba(16,185,129,0.28)]'
            }`}
          >
            {seriesSnapshot.isRunning ? (
              <>
                <Square className="w-4 h-4 fill-white" />
                <span>Stop Series Upload</span>
              </>
            ) : (
              <>
                <Tv className="w-4 h-4" />
                <span>Auto Series Upload</span>
              </>
            )}
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            disabled={autoUploadedMovies.length === 0 || Boolean(deletingState?.active)}
            onClick={handleOpenDeleteConfirm}
            className="min-h-[46px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-[14px] bg-red-950/50 hover:bg-red-900/60 border border-red-500/35 text-xs sm:text-sm font-semibold text-red-200 hover:text-white transition-all disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-4 h-4" />
            <span>Delete All Auto-Uploaded ({autoUploadedMovies.length})</span>
          </motion.button>
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#0b0b0d] border border-white/10 rounded-[18px] p-4">
        <div className="space-y-0.5">
          <p className="text-xs font-semibold text-white">Hindi Movie Source Mode</p>
          <p className="text-[11px] text-zinc-400">
            {snapshot.mode === 'tmdb_id_range'
              ? 'Fast-scans 1,000 TMDB IDs per cycle starting from #12000 (#12000–#12999, then #13000–#13999...), uploads strictly Hindi movies only, and keeps running even if browser closes.'
              : 'Fast-fetches 1,000 Hindi movies per cycle directly from TMDB Hindi catalog and auto-starts the next 1,000 continuously in background.'}
          </p>
        </div>

        <div className="inline-flex items-center p-1 bg-black border border-white/10 rounded-xl shrink-0">
          <button
            type="button"
            disabled={snapshot.isRunning}
            onClick={() => onSetMode('tmdb_id_range')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors disabled:opacity-60 ${
              snapshot.mode === 'tmdb_id_range'
                ? 'bg-white text-black'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            TMDB IDs (#12000+, 1K)
          </button>
          <button
            type="button"
            disabled={snapshot.isRunning}
            onClick={() => onSetMode('indian_catalog')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors disabled:opacity-60 ${
              snapshot.mode === 'indian_catalog'
                ? 'bg-white text-black'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Hindi Catalog (1,000)
          </button>
        </div>
      </div>

      {deleteBannerMsg && (
        <div className="px-4 py-3 rounded-[16px] bg-emerald-950/50 border border-emerald-500/30 text-xs text-emerald-200 flex items-center justify-between gap-3">
          <span>{deleteBannerMsg}</span>
          <button
            type="button"
            onClick={() => setDeleteBannerMsg('')}
            className="text-emerald-300 hover:text-white text-xs font-medium shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Primary Live Progress Focal Card */}
      <section className="bg-[#0b0b0d] border border-white/12 rounded-[22px] p-5 sm:p-7 space-y-6">
        <div className="flex flex-col md:flex-row gap-6 items-start">
          {/* Active Movie Poster Preview */}
          <div className="w-24 sm:w-28 aspect-[2/3] rounded-[16px] overflow-hidden bg-black border border-white/10 shrink-0 flex items-center justify-center">
            {snapshot.currentPosterUrl ? (
              <img
                src={snapshot.currentPosterUrl}
                alt={snapshot.currentMovieTitle || `TMDB #${snapshot.currentTmdbId}`}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="flex flex-col items-center justify-center gap-1.5 text-zinc-600 p-2 text-center">
                {snapshot.isRunning ? (
                  <Loader2 className="w-6 h-6 animate-spin text-zinc-400" />
                ) : (
                  <Film className="w-6 h-6 text-zinc-600" />
                )}
                <span className="font-mono-num text-[11px] text-zinc-500">
                  #{snapshot.currentTmdbId}
                </span>
              </div>
            )}
          </div>

          {/* Live Current Phase / Movie Progress (0% to 100%) */}
          <div className="flex-1 min-w-0 w-full space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
                  {snapshot.isRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400 shrink-0" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  )}
                  <span>
                    {snapshot.isRunning
                      ? snapshot.phase === 'scanning'
                        ? `Fast-Checking ${activeRangeLabel} · Found ${snapshot.foundIndianCount} Hindi`
                        : `Uploading Hindi Movie · TMDB #${snapshot.currentTmdbId}`
                      : snapshot.lastCompletedBatch
                      ? `Completed #${snapshot.lastCompletedBatch.start} – #${snapshot.lastCompletedBatch.end}`
                      : `Idle · Next ${activeRangeLabel}`}
                  </span>
                </div>
                <h2 className="text-xl sm:text-2xl font-bold text-white truncate">
                  {snapshot.currentMovieTitle
                    ? `${snapshot.currentMovieTitle} (TMDB #${snapshot.currentTmdbId})`
                    : snapshot.isRunning && snapshot.phase === 'scanning'
                    ? `Scanning ${activeRangeLabel} for Hindi Movies...`
                    : snapshot.isRunning
                    ? `Uploading TMDB No. ${snapshot.currentTmdbId}`
                    : `Ready for ${activeRangeLabel}`}
                </h2>
              </div>

              <span className="font-mono-num text-2xl sm:text-3xl font-bold text-white tabular-nums shrink-0">
                {snapshot.currentItemPercent}%
              </span>
            </div>

            {/* Individual Movie / Fast-Scan 0% -> 100% Progress Bar */}
            <div className="space-y-2">
              <div className="h-3 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-200 ${
                    snapshot.isRunning
                      ? snapshot.phase === 'scanning'
                        ? 'bg-sky-400'
                        : 'bg-white'
                      : 'bg-zinc-400'
                  }`}
                  style={{ width: `${Math.max(0, Math.min(100, snapshot.currentItemPercent))}%` }}
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
                <span className="truncate">{snapshot.currentItemStage}</span>
                <span className="font-mono-num text-[11px] text-zinc-500 shrink-0">0% – 100%</span>
              </div>
            </div>

            {/* Batch Range Progress (1 -> 100, then 101 -> 200) */}
            <div className="pt-4 border-t border-white/10 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-zinc-200">
                  {snapshot.phase === 'scanning'
                    ? `Fast Hindi Check (${activeRangeLabel})`
                    : `Batch Progress (${activeRangeLabel})`}
                </span>
                <span className="font-mono-num font-semibold text-white tabular-nums">
                  {snapshot.phase === 'scanning'
                    ? `${snapshot.scanCheckedCount} / ${snapshot.scanTotalCount}`
                    : `${snapshot.processedInBatch} / ${snapshot.batchSize}`}{' '}
                  ({batchPercent}%)
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                  style={{ width: `${batchPercent}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Clean Tabular Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-5 border-t border-white/10">
          <div className="space-y-0.5">
            <span className="text-xs text-zinc-500">Hindi Found (Batch)</span>
            <p className="font-mono-num text-xl font-bold text-white tabular-nums">
              {snapshot.foundIndianCount}
            </p>
          </div>
          <div className="space-y-0.5">
            <span className="text-xs text-zinc-500">Added (Batch)</span>
            <p className="font-mono-num text-xl font-bold text-emerald-400 tabular-nums">
              {snapshot.addedInBatch}
            </p>
          </div>
          <div className="space-y-0.5">
            <span className="text-xs text-zinc-500">Non-Hindi / Skipped</span>
            <p className="font-mono-num text-xl font-bold text-zinc-300 tabular-nums">
              {snapshot.skippedInBatch + snapshot.failedInBatch}
            </p>
          </div>
          <div className="space-y-0.5">
            <span className="text-xs text-zinc-500">Following Batch</span>
            <p className="font-mono-num text-xl font-bold text-zinc-300 tabular-nums">
              #{nextRangeStart}–#{nextRangeEnd}
            </p>
          </div>
        </div>

        {/* Completed / Last Batch Summary Banner */}
        {snapshot.lastCompletedBatch && (
          <div className="p-4 rounded-[16px] bg-emerald-950/35 border border-emerald-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-emerald-200">
                {snapshot.isRunning
                  ? `Batch #${snapshot.lastCompletedBatch.start}–#${snapshot.lastCompletedBatch.end} Finished — Now Scanning #${snapshot.batchStart}–#${snapshot.batchEnd}`
                  : `Last Batch #${snapshot.lastCompletedBatch.start}–#${snapshot.lastCompletedBatch.end} Complete`}
              </p>
              <p className="text-xs text-zinc-300">
                {`Found ${snapshot.lastCompletedBatch.foundIndian} Hindi movies, added ${snapshot.lastCompletedBatch.added} (${snapshot.lastCompletedBatch.skipped} skipped). Auto-continues 1,000 IDs per cycle until stopped.`}
              </p>
            </div>
            {!snapshot.isRunning && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onStart}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold whitespace-nowrap"
                >
                  Resume #{snapshot.batchStart}–#{snapshot.batchEnd}
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Hindi Series Auto Upload Focal Card (Checks total seasons & episodes, adds every episode with same poster) */}
      <section className="bg-[#0b0b0d] border border-emerald-500/25 rounded-[22px] p-5 sm:p-7 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10 pb-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Tv className="w-4 h-4 text-emerald-400 shrink-0" />
              <h2 className="text-lg sm:text-xl font-bold text-white">Hindi Series Auto Upload</h2>
            </div>
            <p className="text-xs text-zinc-400">
              Automatically finds Hindi series, checks total seasons &amp; episodes, adds every episode, and uses the same series poster for all episodes.
            </p>
          </div>

          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            onClick={seriesSnapshot.isRunning ? onStopSeries : onStartSeries}
            className={`min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-[14px] text-sm font-semibold transition-all whitespace-nowrap shrink-0 ${
              seriesSnapshot.isRunning
                ? 'bg-red-600 hover:bg-red-500 text-white shadow-[0_0_24px_rgba(220,38,38,0.3)]'
                : 'bg-emerald-500 hover:bg-emerald-400 text-black shadow-[0_0_24px_rgba(16,185,129,0.25)]'
            }`}
          >
            {seriesSnapshot.isRunning ? (
              <>
                <Square className="w-4 h-4 fill-white" />
                <span>Stop Series Upload</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4 fill-black" />
                <span>
                  {`Start Auto Series (#${seriesSnapshot.batchStart} → #${seriesSnapshot.batchEnd})`}
                </span>
              </>
            )}
          </motion.button>
        </div>

        <div className="flex flex-col md:flex-row gap-6 items-start">
          {/* Active Series Poster Preview */}
          <div className="w-24 sm:w-28 aspect-[2/3] rounded-[16px] overflow-hidden bg-black border border-white/10 shrink-0 flex items-center justify-center">
            {seriesSnapshot.currentPosterUrl ? (
              <img
                src={seriesSnapshot.currentPosterUrl}
                alt={seriesSnapshot.currentSeriesTitle || 'Hindi Series'}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="flex flex-col items-center justify-center gap-1.5 text-zinc-600 p-2 text-center">
                {seriesSnapshot.isRunning ? (
                  <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
                ) : (
                  <Tv className="w-6 h-6 text-zinc-600" />
                )}
                <span className="font-mono-num text-[11px] text-zinc-500">
                  {seriesSnapshot.currentTmdbId ? `#${seriesSnapshot.currentTmdbId}` : 'TV'}
                </span>
              </div>
            )}
          </div>

          <div className="flex-1 min-w-0 w-full space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
                  {seriesSnapshot.isRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400 shrink-0" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  )}
                  <span>
                    {seriesSnapshot.isRunning
                      ? seriesSnapshot.phase === 'scanning'
                        ? `Scanning Hindi Series #${seriesSnapshot.batchStart}–#${seriesSnapshot.batchEnd}`
                        : `Uploading Series${
                            seriesSnapshot.currentTotalEpisodes > 0
                              ? ` · ${seriesSnapshot.currentTotalSeasons}S · ${seriesSnapshot.currentAddedEpisodes}/${seriesSnapshot.currentTotalEpisodes} Eps`
                              : ''
                          }`
                      : `Idle · Hindi Series #${seriesSnapshot.batchStart}–#${seriesSnapshot.batchEnd}`}
                  </span>
                </div>
                <h3 className="text-xl sm:text-2xl font-bold text-white truncate">
                  {seriesSnapshot.currentSeriesTitle
                    ? `${seriesSnapshot.currentSeriesTitle}${
                        seriesSnapshot.currentTmdbId ? ` (TMDB #${seriesSnapshot.currentTmdbId})` : ''
                      }`
                    : seriesSnapshot.isRunning
                    ? `Scanning Hindi Series #${seriesSnapshot.batchStart}–#${seriesSnapshot.batchEnd}...`
                    : `Ready for Hindi Series #${seriesSnapshot.batchStart}–#${seriesSnapshot.batchEnd}`}
                </h3>
              </div>

              <span className="font-mono-num text-2xl sm:text-3xl font-bold text-white tabular-nums shrink-0">
                {seriesSnapshot.currentItemPercent}%
              </span>
            </div>

            <div className="space-y-2">
              <div className="h-3 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-400 transition-all duration-200"
                  style={{
                    width: `${Math.max(0, Math.min(100, seriesSnapshot.currentItemPercent))}%`,
                  }}
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
                <span className="truncate">{seriesSnapshot.currentItemStage}</span>
                <span className="font-mono-num text-[11px] text-zinc-500 shrink-0">Same Poster</span>
              </div>
            </div>

            <div className="pt-4 border-t border-white/10 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-zinc-200">
                  {`Series Batch (#${seriesSnapshot.batchStart} – #${seriesSnapshot.batchEnd})`}
                </span>
                <span className="font-mono-num font-semibold text-white tabular-nums">
                  {`${seriesSnapshot.processedInBatch} / ${seriesSnapshot.batchSize}`} ({seriesBatchPercent}%)
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                  style={{ width: `${seriesBatchPercent}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-5 border-t border-white/10">
          <div className="space-y-0.5">
            <span className="text-xs text-zinc-500">Hindi Series Found</span>
            <p className="font-mono-num text-xl font-bold text-white tabular-nums">
              {seriesSnapshot.foundSeriesCount}
            </p>
          </div>
          <div className="space-y-0.5">
            <span className="text-xs text-zinc-500">Series Added</span>
            <p className="font-mono-num text-xl font-bold text-emerald-400 tabular-nums">
              {seriesSnapshot.addedSeriesInBatch}
            </p>
          </div>
          <div className="space-y-0.5">
            <span className="text-xs text-zinc-500">Episodes Added</span>
            <p className="font-mono-num text-xl font-bold text-sky-400 tabular-nums">
              {seriesSnapshot.addedEpisodesInBatch}
            </p>
          </div>
          <div className="space-y-0.5">
            <span className="text-xs text-zinc-500">Auto-Uploaded Series</span>
            <p className="font-mono-num text-xl font-bold text-zinc-200 tabular-nums">
              {autoUploadedSeries.length}
            </p>
          </div>
        </div>

        {(seriesSnapshot.recentLogs.length > 0 || autoUploadedSeries.length > 0) && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 pt-4 border-t border-white/10">
            {seriesSnapshot.recentLogs.length > 0 && (
              <div className="xl:col-span-5 space-y-2">
                <p className="text-xs font-semibold text-zinc-300">Live Series Upload Feed</p>
                <div className="max-h-[260px] overflow-y-auto divide-y divide-white/8 pr-1">
                  {seriesSnapshot.recentLogs.slice(0, 30).map((entry, idx) => (
                    <div
                      key={`series-log-${entry.tmdbId}-${entry.timestamp}-${idx}`}
                      className="py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-white truncate">{entry.title}</p>
                        <p className="text-[11px] text-zinc-500 truncate">{entry.message}</p>
                      </div>
                      <span
                        className={`text-[11px] font-medium shrink-0 ${
                          entry.status === 'added'
                            ? 'text-emerald-400'
                            : entry.status === 'error'
                            ? 'text-red-400'
                            : 'text-zinc-500'
                        }`}
                      >
                        {entry.status === 'added'
                          ? 'Added'
                          : entry.status === 'already_exists'
                          ? 'Saved'
                          : entry.status === 'skipped'
                          ? 'Skipped'
                          : 'Error'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {autoUploadedSeries.length > 0 && (
              <div
                className={
                  seriesSnapshot.recentLogs.length > 0 ? 'xl:col-span-7 space-y-2' : 'xl:col-span-12 space-y-2'
                }
              >
                <p className="text-xs font-semibold text-zinc-300">
                  Auto-Uploaded Hindi Series ({autoUploadedSeries.length})
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-h-[280px] overflow-y-auto pr-1">
                  {autoUploadedSeries.map((series) => (
                    <button
                      key={series.id}
                      type="button"
                      onClick={() => onSelectMovie(series, `auto-series-${series.id}`)}
                      className="group text-left space-y-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white rounded-xl"
                    >
                      <div className="relative aspect-[2/3] w-full rounded-[14px] overflow-hidden bg-black border border-white/10">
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
                            <Tv className="w-5 h-5 text-zinc-700" />
                          </div>
                        )}
                        <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/90 to-transparent" />
                        <span className="absolute bottom-2 left-2 font-mono-num text-[10px] font-semibold text-emerald-300">
                          {series.episodes.length > 0
                            ? `${series.episodes.length} Eps`
                            : series.durationLabel || 'Series'}
                        </span>
                      </div>
                      <p className="text-xs font-medium text-white truncate">{series.title}</p>
                      <p className="text-[11px] text-zinc-500 truncate">
                        {[series.releaseYear, series.genre].filter(Boolean).join(' · ')}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Hindi Movies Missing a Poster — Ask User for Poster URL or Image Upload */}
      {pendingMissingPosterItems.length > 0 && (
        <section className="bg-[#0b0b0d] border border-amber-400/35 rounded-[22px] p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
            <div className="space-y-0.5">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Poster Needed ({pendingMissingPosterItems.length})</span>
              </div>
              <p className="text-xs text-zinc-400">
                These Hindi movies had no poster on TMDB/TheTVDB. Paste a poster URL or upload an image file to add them.
              </p>
            </div>
          </div>

          <input
            ref={missingFileInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => handleUploadMissingPosterFile(e.target.files?.[0])}
            className="hidden"
          />

          <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
            {pendingMissingPosterItems.map((m) => {
              const isEditingThis = activeMissingItem?.tmdbId === m.tmdbId;
              return (
                <div
                  key={`missing-${m.tmdbId}`}
                  className="rounded-[16px] bg-black border border-white/12 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">
                        <span className="font-mono-num text-zinc-400 mr-1.5">#{m.tmdbId}</span>
                        {m.title}
                      </p>
                      <p className="text-xs text-zinc-500">
                        {[m.releaseYear, m.genre].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (isEditingThis) {
                            setActiveMissingItem(null);
                          } else {
                            setActiveMissingItem(m);
                            setMissingPosterUrl('');
                            setMissingLogoUrl(m.logoUrl || '');
                            setMissingPosterError('');
                          }
                        }}
                        className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold whitespace-nowrap"
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>{isEditingThis ? 'Close' : 'Add Poster URL / Upload'}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Dismiss ${m.title}`}
                        onClick={() => {
                          if (isEditingThis) setActiveMissingItem(null);
                          onDismissMissingPoster(m.tmdbId, false);
                        }}
                        className="w-9 h-9 rounded-xl bg-white/8 hover:bg-white/15 text-zinc-400 hover:text-white flex items-center justify-center"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {isEditingThis && (
                    <form onSubmit={handleSaveManualPoster} className="pt-3 border-t border-white/10 space-y-3">
                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <input
                          type="text"
                          value={
                            missingPosterUrl.startsWith('data:image/')
                              ? 'Uploaded poster image ready'
                              : missingPosterUrl
                          }
                          onChange={(e) => {
                            setMissingPosterUrl(e.target.value);
                            setMissingPosterError('');
                          }}
                          placeholder="Paste Poster URL (https://...) or click Upload Image"
                          className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#0b0b0d] border border-white/20 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white"
                        />
                        <button
                          type="button"
                          onClick={() => missingFileInputRef.current?.click()}
                          className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold text-white shrink-0 whitespace-nowrap"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Upload Image</span>
                        </button>
                      </div>

                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                        <input
                          type="text"
                          value={missingLogoUrl}
                          onChange={(e) => setMissingLogoUrl(e.target.value)}
                          placeholder="Optional Title Logo URL (leave blank if none)"
                          className="flex-1 px-3.5 py-2 rounded-xl bg-[#0b0b0d] border border-white/12 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/50"
                        />
                        <button
                          type="submit"
                          disabled={savingMissingPoster}
                          className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-black text-xs font-semibold disabled:opacity-50 shrink-0 whitespace-nowrap"
                        >
                          {savingMissingPoster ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>Uploading...</span>
                            </>
                          ) : (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Upload Movie</span>
                            </>
                          )}
                        </button>
                      </div>

                      {missingPosterError && (
                        <p className="text-xs text-red-300">{missingPosterError}</p>
                      )}
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Two-Column Activity & Auto-Uploaded Movies Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-8 items-start">
        {/* Live TMDB Queue Feed */}
        <section className="xl:col-span-5 bg-[#0b0b0d] border border-white/10 rounded-[22px] p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
            <h3 className="text-base font-semibold text-white">Live Upload Feed</h3>
            <span className="font-mono-num text-xs text-zinc-400 tabular-nums">
              {snapshot.recentLogs.length} entries
            </span>
          </div>

          {snapshot.recentLogs.length === 0 ? (
            <div className="py-10 text-center space-y-1.5">
              <p className="text-sm font-medium text-zinc-300">No activity in this session yet</p>
              <p className="text-xs text-zinc-500">
                Press Start Auto Upload to fast-check #{snapshot.batchStart}–#{snapshot.batchEnd} and upload Hindi movies only.
              </p>
            </div>
          ) : (
            <div className="max-h-[480px] overflow-y-auto divide-y divide-white/8 pr-1">
              {snapshot.recentLogs.map((entry) => (
                <div
                  key={`${entry.tmdbId}-${entry.timestamp}`}
                  className="py-3 flex items-center gap-3"
                >
                  <div className="shrink-0">
                    {entry.status === 'added' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    ) : entry.status === 'already_exists' ? (
                      <SkipForward className="w-4 h-4 text-zinc-400" />
                    ) : entry.status === 'skipped' ? (
                      <SkipForward className="w-4 h-4 text-zinc-500" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-400" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-white truncate">
                        <span className="font-mono-num text-zinc-400 mr-1.5">
                          #{entry.tmdbId}
                        </span>
                        {entry.title}
                      </p>
                      <span
                        className={`text-[11px] font-medium shrink-0 ${
                          entry.status === 'added'
                            ? 'text-emerald-400'
                            : entry.status === 'error'
                            ? 'text-red-400'
                            : 'text-zinc-500'
                        }`}
                      >
                        {entry.status === 'added'
                          ? 'Added'
                          : entry.status === 'already_exists'
                          ? 'Exists'
                          : entry.status === 'skipped'
                          ? 'Skipped'
                          : 'Error'}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-500 truncate">{entry.message}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Auto-Uploaded Movies Grid */}
        <section className="xl:col-span-7 bg-[#0b0b0d] border border-white/10 rounded-[22px] p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
            <h3 className="text-base font-semibold text-white">
              Auto-Uploaded Movies ({autoUploadedMovies.length})
            </h3>
            <span className="text-xs text-zinc-500">Tap any poster to preview or play</span>
          </div>

          {autoUploadedMovies.length === 0 ? (
            <div className="py-12 text-center space-y-1.5">
              <p className="text-sm font-medium text-zinc-300">No auto-uploaded movies yet</p>
              <p className="text-xs text-zinc-500">
                Hindi movies uploaded by Auto Upload will appear here and on Home immediately.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5 max-h-[540px] overflow-y-auto pr-1">
              {autoUploadedMovies.map((movie) => (
                <button
                  key={movie.id}
                  type="button"
                  onClick={() => onSelectMovie(movie, `auto-movie-${movie.id}`)}
                  className="group text-left space-y-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white rounded-xl"
                >
                  <div className="relative aspect-[2/3] w-full rounded-[14px] overflow-hidden bg-black border border-white/10">
                    {movie.posterUrl ? (
                      <img
                        src={movie.posterUrl}
                        alt={movie.title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-zinc-950">
                        <Film className="w-5 h-5 text-zinc-700" />
                      </div>
                    )}
                    <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/85 to-transparent" />
                    {movie.tmdbId && (
                      <span className="absolute bottom-2 left-2 font-mono-num text-[10px] font-medium text-zinc-200">
                        #{movie.tmdbId}
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-medium text-white truncate">{movie.title}</p>
                  <p className="text-[11px] text-zinc-500 truncate">
                    {[movie.releaseYear, movie.genre].filter(Boolean).join(' · ')}
                  </p>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Down Section: AI Check Live Video Playback Verifier & Auto-Cleaner */}
      <section className="bg-[#0b0b0d] border border-white/12 rounded-[22px] p-5 sm:p-7 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10 pb-5">
          <div className="space-y-1">
            <h3 className="text-lg sm:text-xl font-bold text-white">AI Check</h3>
            <p className="text-xs text-zinc-400">
              Tests each movie embed silently until the video actually plays ({checkableMovies.length} movies) and automatically deletes any title that shows &ldquo;No stream available&rdquo;.
            </p>
          </div>

          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            disabled={!aiCheckRunning && checkableMovies.length === 0}
            onClick={aiCheckRunning ? handleStopAiCheck : handleStartAiCheck}
            className={`min-h-[46px] inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-[14px] text-sm font-semibold transition-all disabled:opacity-40 whitespace-nowrap shrink-0 ${
              aiCheckRunning
                ? 'bg-red-600 hover:bg-red-500 text-white shadow-[0_0_24px_rgba(220,38,38,0.28)]'
                : 'bg-white text-black hover:bg-zinc-200 shadow-[0_0_24px_rgba(255,255,255,0.22)]'
            }`}
          >
            {aiCheckRunning ? (
              <>
                <Square className="w-4 h-4 fill-white" />
                <span>Stop AI Check</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" />
                <span>AI Check ({checkableMovies.length})</span>
              </>
            )}
          </motion.button>
        </div>

        {(aiCheckRunning || aiCheckStats.total > 0) && (
          <div className="space-y-5">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="inline-flex items-center gap-2 text-zinc-200 font-medium truncate">
                  {aiCheckRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  )}
                  <span className="truncate">
                    {aiCheckRunning
                      ? `Testing video playback: ${aiCheckStats.currentTitle || '...'}`
                      : 'AI Check finished'}
                  </span>
                </span>
                <span className="font-mono-num font-bold text-white tabular-nums shrink-0">
                  {aiCheckStats.checked} / {aiCheckStats.total} (
                  {aiCheckStats.total > 0
                    ? Math.round((aiCheckStats.checked / aiCheckStats.total) * 100)
                    : 0}
                  %)
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-400 transition-all duration-200"
                  style={{
                    width: `${
                      aiCheckStats.total > 0
                        ? Math.min(100, Math.round((aiCheckStats.checked / aiCheckStats.total) * 100))
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>

            {/* Live Muted Stream Playback Monitors (2 concurrent real player probes) */}
            {aiCheckRunning && liveProbeSlots.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {liveProbeSlots.map((slot) => (
                  <LiveBingeProbeMonitor
                    key={`${slot.movie.id}-${slot.startedAt}`}
                    slot={slot}
                    sessionHealthy={aiSessionHealthy}
                    onBingeEventSeen={() => {
                      if (!aiSessionHealthyRef.current) {
                        aiSessionHealthyRef.current = true;
                        setAiSessionHealthy(true);
                      }
                    }}
                    onResolve={handleProbeSlotResolve}
                  />
                ))}
              </div>
            )}

            <div className="grid grid-cols-3 gap-4 pt-2 border-t border-white/10">
              <div className="space-y-0.5">
                <span className="text-xs text-zinc-500">Playing Verified</span>
                <p className="font-mono-num text-xl font-bold text-emerald-400 tabular-nums">
                  {aiCheckStats.working}
                </p>
              </div>
              <div className="space-y-0.5">
                <span className="text-xs text-zinc-500">Deleted (No Stream)</span>
                <p className="font-mono-num text-xl font-bold text-red-400 tabular-nums">
                  {aiCheckStats.deleted}
                </p>
              </div>
              <div className="space-y-0.5">
                <span className="text-xs text-zinc-500">Kept Safely</span>
                <p className="font-mono-num text-xl font-bold text-zinc-300 tabular-nums">
                  {aiCheckStats.uncertain}
                </p>
              </div>
            </div>

            {aiCheckLogs.length > 0 && (
              <div className="max-h-[260px] overflow-y-auto divide-y divide-white/8 border-t border-white/10 pt-2 pr-1">
                {aiCheckLogs.map((log, idx) => (
                  <div
                    key={`${log.id}-${idx}`}
                    className="py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 flex items-center gap-2.5">
                      {log.status === 'deleted' ? (
                        <Trash2 className="w-3.5 h-3.5 text-red-400 shrink-0" />
                      ) : log.status === 'available' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      )}
                      <span className="font-medium text-white truncate">{log.title}</span>
                    </div>
                    <span
                      className={`text-[11px] shrink-0 truncate max-w-[50%] ${
                        log.status === 'deleted'
                          ? 'text-red-300 font-medium'
                          : log.status === 'available'
                          ? 'text-emerald-400'
                          : 'text-zinc-400'
                      }`}
                    >
                      {log.reason}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 8-Second Confirm Delete All Auto-Uploaded Movies Modal */}
      <AnimatePresence>
        {showDeleteModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/82 backdrop-blur-xl flex items-center justify-center p-5"
            onClick={() => {
              if (!deletingState?.active) setShowDeleteModal(false);
            }}
          >
            <motion.div
              initial={{ scale: 0.94, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.94, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 260, damping: 28 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-[#0b0b0d] border border-white/15 rounded-[22px] p-6 space-y-5 shadow-2xl"
            >
              <div className="flex items-start gap-3.5">
                <div className="w-11 h-11 rounded-full bg-red-500/15 text-red-400 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-lg font-bold text-white">
                    Delete All Auto-Uploaded Movies?
                  </h3>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    This will permanently delete{' '}
                    <strong className="text-white font-mono-num">
                      {autoUploadedMovies.length}
                    </strong>{' '}
                    auto-uploaded {autoUploadedMovies.length === 1 ? 'movie' : 'movies'} from both
                    Local storage and Cloud Firestore, and reset the Auto Upload range back to
                    {snapshot.mode === 'indian_catalog' ? ' #1–#1000' : ' #12000–#12999'}.
                  </p>
                </div>
              </div>

              {deletingState?.active ? (
                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-2 text-zinc-200 font-medium">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-red-400" />
                      <span>Deleting auto-uploaded movies...</span>
                    </span>
                    <span className="font-mono-num font-bold text-white tabular-nums">
                      {deletingState.deleted} / {deletingState.total}
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-red-500 transition-all duration-200"
                      style={{
                        width: `${
                          deletingState.total > 0
                            ? Math.round((deletingState.deleted / deletingState.total) * 100)
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-400">
                      {countdown > 0
                        ? 'Safety lock active — please wait to confirm'
                        : 'Safety countdown complete — ready to confirm'}
                    </span>
                    <span className="font-mono-num font-bold text-white tabular-nums">
                      {countdown}s
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-1000 ease-linear ${
                        countdown > 0 ? 'bg-amber-400' : 'bg-red-500'
                      }`}
                      style={{
                        width: `${
                          ((CONFIRM_DELETE_SECONDS - countdown) / CONFIRM_DELETE_SECONDS) * 100
                        }%`,
                      }}
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={Boolean(deletingState?.active)}
                  onClick={() => setShowDeleteModal(false)}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-xs font-medium text-zinc-300 hover:text-white disabled:opacity-40 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={countdown > 0 || Boolean(deletingState?.active)}
                  onClick={handleExecuteDeleteAll}
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-semibold text-white disabled:bg-zinc-800 disabled:text-zinc-500 disabled:cursor-not-allowed transition-colors font-mono-num"
                >
                  {deletingState?.active
                    ? 'Deleting...'
                    : countdown > 0
                    ? `Confirm in ${countdown}s`
                    : `Delete All (${autoUploadedMovies.length})`}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
