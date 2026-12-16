import React, { useCallback, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import {
  AiAutoUploadResult,
  AiSeriesUploadResult,
  AiUploadProgressState,
  DEFAULT_AI_QUALITY_BADGES,
  extractTmdbMovieId,
  parseSeriesInputHints,
  resolveMovieForAiUpload,
  resolveSeriesForAiUpload,
  SequentialAutoUploadSnapshot,
} from '../services/tmdbAutoUploadService';
import { idbClearAllMovies } from '../services/indexedDbService';
import { TmdbSearchHit } from '../services/tmdbService';
import { UploadQueueSnapshot } from '../services/uploadQueueService';
import { MediaTitleItem, MediaType } from '../types/cinema';
import { compressImageFile } from '../utils/imageUpload';
import { QualityBadges } from './QualityBadges';

interface ManagePageProps {
  catalog: MediaTitleItem[];
  editingInitialItem: MediaTitleItem | null;
  queueSnapshot?: UploadQueueSnapshot;
  autoUploadSnapshot?: SequentialAutoUploadSnapshot;
  onOpenAutoUploadPage?: () => void;
  onClearEditingInitial?: () => void;
  onSaveMovie: (item: MediaTitleItem, isEditMode?: boolean) => Promise<unknown>;
  onUploadTmdbMovie?: (
    tmdbId: number,
    optionalEmbedUrl?: string
  ) => Promise<{ status: 'added' | 'already_added'; movie: MediaTitleItem }>;
  onQueueTmdbHits?: (hits: TmdbSearchHit[]) => void;
  onDeleteMovie: (item: MediaTitleItem) => Promise<void>;
  onClearAllCatalog?: () => Promise<void>;
  onPurgeAutoUploaded?: () => Promise<number>;
  onSaveHeroOrder?: (orderedHeroIds: string[]) => Promise<void>;
  onOpenSettings?: () => void;
  onGoHome: () => void;
  onSignOutOwner: () => void;
}

type StudioUploadMode = 'movie' | 'series';

interface MissingPosterPrompt {
  item: MediaTitleItem;
  mode: StudioUploadMode;
  tmdbId: string;
}

const POPULAR_MOVIE_SUGGESTIONS = [
  { id: '27205', name: 'Inception' },
  { id: '157336', name: 'Interstellar' },
  { id: '872585', name: 'Oppenheimer' },
  { id: '19995', name: 'Avatar' },
  { id: '49026', name: 'The Dark Knight Rises' },
];

const POPULAR_SERIES_SUGGESTIONS = [
  { id: '84105', name: 'Mirzapur' },
  { id: '60625', name: 'Rick and Morty' },
  { id: '1399', name: 'Game of Thrones' },
  { id: '94605', name: 'Arcane' },
  { id: '66732', name: 'Stranger Things' },
];

export const ManagePage: React.FC<ManagePageProps> = ({
  catalog,
  onSaveMovie,
  onDeleteMovie,
  onClearAllCatalog,
  onPurgeAutoUploaded,
  onOpenSettings,
  onGoHome,
  onSignOutOwner,
}) => {
  const [activeMode, setActiveMode] = useState<StudioUploadMode>('movie');
  const [inputVal, setInputVal] = useState('');
  const [isResolving, setIsResolving] = useState(false);
  const [progressState, setProgressState] = useState<AiUploadProgressState | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successItem, setSuccessItem] = useState<MediaTitleItem | null>(null);

  // Missing poster interactive prompt state
  const [missingPosterPrompt, setMissingPosterPrompt] = useState<MissingPosterPrompt | null>(null);
  const [customPosterUrl, setCustomPosterUrl] = useState('');
  const [isCompressingPoster, setIsCompressingPoster] = useState(false);
  const [posterUploadError, setPosterUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Catalog manager state
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogFilter, setCatalogFilter] = useState<'all' | 'movie' | 'series'>('all');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const moviesCount = useMemo(
    () => catalog.filter((m) => m.mediaType === 'movie').length,
    [catalog]
  );
  const seriesCount = useMemo(
    () => catalog.filter((m) => m.mediaType === 'series').length,
    [catalog]
  );

  const filteredCatalog = useMemo(() => {
    let list = catalog;
    if (catalogFilter !== 'all') {
      list = list.filter((m) => m.mediaType === catalogFilter);
    }
    const q = catalogSearch.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (m) =>
          m.title.toLowerCase().includes(q) ||
          (m.genre && m.genre.toLowerCase().includes(q)) ||
          String(m.tmdbId || '').includes(q)
      );
    }
    return list;
  }, [catalog, catalogFilter, catalogSearch]);

  // Execute deep resolve and auto upload
  const handleAutoUpload = useCallback(async () => {
    const raw = inputVal.trim();
    if (!raw) {
      setErrorMsg('Please enter a TMDB ID (e.g. 27205) or streaming link.');
      return;
    }

    setErrorMsg(null);
    setSuccessItem(null);
    setIsResolving(true);
    setProgressState({
      percent: 5,
      stage: `Initializing deep scan for ${activeMode}...`,
      detail: 'Connecting to TMDB database',
    });

    try {
      if (activeMode === 'series') {
        setProgressState({
          percent: 10,
          stage: 'Phase 1: Checking Banner & Poster online...',
          detail: 'Checking TMDB, TheTVDB, Cinemeta, TVmaze & Web',
        });

        let savedBannerFirst = false;
        const result = await resolveSeriesForAiUpload(raw, {
          featuredInHero: false,
          heroOrder: 99,
          isTrending: true,
          isNew: true,
          autoSelectQualityBadges: true,
          allowMissingPoster: true,
          onBannerReady: async (bannerItem) => {
            if (bannerItem.posterUrl) {
              await onSaveMovie({ ...bannerItem, isUserAdded: true, isAutoUploaded: false });
              savedBannerFirst = true;
            }
          },
          onProgress: (state) => setProgressState(state),
        });

        // Check if series poster is missing
        if (result.missingPoster) {
          setProgressState({
            percent: 92,
            stage: 'Series resolved — poster required',
            detail: 'No portrait poster was found online. Please provide an image to save.',
            bannerUrl: result.item.heroBannerUrl,
          });
          setMissingPosterPrompt({
            item: result.item,
            mode: 'series',
            tmdbId: result.tmdbId,
          });
          setCustomPosterUrl('');
          setIsResolving(false);
          return;
        }

        // Phase 2 save: update series with all scanned seasons & episodes
        setProgressState({
          percent: 95,
          stage: 'Saving all seasons & episodes to library...',
          detail: `Saving ${result.totalEpisodes} episodes across ${result.seasonsUploaded.length} season(s)`,
          posterUrl: result.item.posterUrl,
          bannerUrl: result.item.heroBannerUrl,
        });

        await onSaveMovie({ ...result.item, isUserAdded: true, isAutoUploaded: false }, savedBannerFirst);
        setProgressState({
          percent: 100,
          stage: 'Series Upload Complete!',
          detail: `"${result.item.title}" (${result.totalEpisodes} episodes across ${result.seasonsUploaded.length} season(s)) saved to catalog.`,
          posterUrl: result.item.posterUrl,
          bannerUrl: result.item.heroBannerUrl,
        });
        setSuccessItem(result.item);
        setInputVal('');
      } else {
        setProgressState({
          percent: 10,
          stage: 'Connecting to TMDB Movie database...',
          detail: 'Fetching 4K movie metadata, poster & stream',
        });

        const result = await resolveMovieForAiUpload(raw, {
          featuredInHero: false,
          heroOrder: 99,
          isTrending: true,
          isNew: true,
          autoSelectQualityBadges: true,
          allowMissingPoster: true,
          onProgress: (state) => setProgressState(state),
        });

        if (result.missingPoster) {
          setProgressState({
            percent: 92,
            stage: 'Title resolved — poster required',
            detail: 'No portrait poster was found on TMDB. Please provide an image to save.',
          });
          setMissingPosterPrompt({
            item: result.item,
            mode: 'movie',
            tmdbId: result.tmdbId,
          });
          setCustomPosterUrl('');
          setIsResolving(false);
          return;
        }

        // Standard case: poster is present, save immediately
        setProgressState({
          percent: 95,
          stage: 'Saving to library...',
          detail: 'Writing metadata, high-res posters and streaming links',
        });

        await onSaveMovie({ ...result.item, isUserAdded: true, isAutoUploaded: false });
        setProgressState({
          percent: 100,
          stage: 'Upload Complete!',
          detail: `"${result.item.title}" successfully added to your catalog.`,
        });
        setSuccessItem(result.item);
        setInputVal('');
      }
    } catch (err) {
      console.error('Auto upload error:', err);
      const msg = err instanceof Error ? err.message : String(err || 'Failed to auto-upload.');
      setErrorMsg(msg);
      setProgressState(null);
    } finally {
      setIsResolving(false);
    }
  }, [activeMode, inputVal, onSaveMovie]);

  // Handle poster image file compression & selection
  const handlePosterFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setPosterUploadError(null);
    setIsCompressingPoster(true);
    try {
      const compressedDataUrl = await compressImageFile(file, {
        maxWidth: 720,
        maxChars: 350_000,
        preserveAlpha: false,
      });
      setCustomPosterUrl(compressedDataUrl);
    } catch (err) {
      setPosterUploadError('Could not process image file. Try a JPEG/PNG under 10MB or use an image URL.');
    } finally {
      setIsCompressingPoster(false);
    }
  };

  // Complete upload once custom poster is provided
  const handleSaveMissingPoster = async () => {
    if (!missingPosterPrompt) return;
    const finalPoster = customPosterUrl.trim();
    if (!finalPoster) {
      setPosterUploadError('Please select an image file or enter an image URL.');
      return;
    }

    setIsResolving(true);
    try {
      const updatedItem: MediaTitleItem = {
        ...missingPosterPrompt.item,
        isUserAdded: true,
        isAutoUploaded: false,
        posterUrl: finalPoster,
        episodes: (missingPosterPrompt.item.episodes || []).map((ep) => ({
          ...ep,
          thumbnailUrl: ep.thumbnailUrl || finalPoster,
        })),
      };

      await onSaveMovie(updatedItem);
      setSuccessItem(updatedItem);
      setMissingPosterPrompt(null);
      setCustomPosterUrl('');
      setProgressState({
        percent: 100,
        stage: 'Upload Complete!',
        detail: `"${updatedItem.title}" saved with custom poster.`,
      });
      setInputVal('');
    } catch (err) {
      setPosterUploadError(err instanceof Error ? err.message : 'Failed to save title with poster.');
    } finally {
      setIsResolving(false);
    }
  };

  // Handle single title deletion immediately (no blocking window.confirm in iframe/WebView)
  const handleDeleteItem = async (item: MediaTitleItem) => {
    setDeletingId(item.id);
    setCleanNotice(null);
    try {
      await onDeleteMovie(item);
      setCleanNotice(`Deleted "${item.title}" from catalog.`);
    } catch (err) {
      console.error('Delete error:', err);
      setErrorMsg(`Could not delete "${item.title}". Please try again.`);
    } finally {
      setDeletingId(null);
    }
  };

  const [isCleaningCatalog, setIsCleaningCatalog] = useState(false);
  const [cleanNotice, setCleanNotice] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<'clean_non_user' | 'delete_all' | null>(null);

  const handleCleanNonAddedTitles = async () => {
    setConfirmAction(null);
    setIsCleaningCatalog(true);
    setCleanNotice(null);
    try {
      if (onPurgeAutoUploaded) {
        const deletedCount = await onPurgeAutoUploaded();
        setCleanNotice(
          `Permanently deleted ${deletedCount} auto-uploaded title(s) from device and cloud. Only your added titles remain!`
        );
      } else {
        const targets = catalog.filter(
          (m) => Boolean(m.isStarter || m.id.startsWith('starter_') || m.isAutoUploaded) && !m.isUserAdded
        );
        const chunkSize = 12;
        for (let i = 0; i < targets.length; i += chunkSize) {
          await Promise.all(
            targets.slice(i, i + chunkSize).map((item) => onDeleteMovie(item).catch(() => {}))
          );
        }
        setCleanNotice(`Permanently cleaned ${targets.length} auto-uploaded title(s).`);
      }
    } catch (err) {
      console.error('Clean library error:', err);
      setErrorMsg('Failed to permanently delete auto-uploaded titles.');
    } finally {
      setIsCleaningCatalog(false);
    }
  };

  const handleClearEntireCatalog = async () => {
    setConfirmAction(null);
    setIsCleaningCatalog(true);
    setCleanNotice(null);
    try {
      if (onClearAllCatalog) {
        await onClearAllCatalog();
      } else {
        await idbClearAllMovies();
        const chunkSize = 15;
        for (let i = 0; i < catalog.length; i += chunkSize) {
          await Promise.all(
            catalog.slice(i, i + chunkSize).map((item) => onDeleteMovie(item).catch(() => {}))
          );
        }
      }
      setSuccessItem(null);
      setCleanNotice('All titles deleted. Your library is clean and ready for new TMDB uploads.');
    } catch (err) {
      console.error('Wipe catalog error:', err);
      setErrorMsg('Failed to delete all titles. Please try again.');
    } finally {
      setIsCleaningCatalog(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#070709] text-white selection:bg-white/30 pt-20 pb-36 px-4 sm:px-6 lg:px-8">
      {/* Ambient background glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute top-1/6 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[720px] h-[520px] bg-gradient-to-b from-blue-600/10 via-purple-600/10 to-transparent blur-[140px] rounded-full" />
        <div className="absolute top-1/2 right-1/4 w-[420px] h-[420px] bg-rose-600/8 blur-[160px] rounded-full" />
      </div>

      <div className="relative max-w-4xl mx-auto space-y-8">
        {/* Apple Top Navigation Bar */}
        <header className="flex items-center justify-between backdrop-blur-2xl bg-white/[0.04] border border-white/10 rounded-3xl p-4 sm:p-5 shadow-[0_20px_50px_rgba(0,0,0,0.5)]">
          <div className="flex items-center gap-3">
            <button
              onClick={onGoHome}
              aria-label="Back to Cinema"
              className="group flex items-center justify-center w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 transition-all text-white/90 hover:text-white border border-white/10 backdrop-blur-md"
            >
              <ArrowLeft className="w-5 h-5 transition-transform group-hover:-translate-x-0.5" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold tracking-wider uppercase text-white/50">
                  Creator Studio
                </span>
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              </div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight bg-gradient-to-r from-white via-white/95 to-white/70 bg-clip-text text-transparent">
                Auto Upload Engine
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                title="Display & Tick Settings"
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/[0.08] hover:bg-white/[0.16] active:scale-95 transition-all text-xs font-medium text-white/90 hover:text-white border border-white/15"
              >
                <Settings className="w-3.5 h-3.5" />
                <span>Settings</span>
              </button>
            )}
            <button
              onClick={onSignOutOwner}
              title="Lock Studio"
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] active:scale-95 transition-all text-xs font-medium text-white/70 hover:text-white border border-white/10"
            >
              <Lock className="w-3.5 h-3.5 text-white/50" />
              <span>Lock Studio</span>
            </button>
          </div>
        </header>

        {/* 2 Apple Mode Buttons: Movie & Series */}
        <section className="backdrop-blur-2xl bg-white/[0.04] border border-white/10 rounded-3xl p-6 sm:p-8 shadow-[0_24px_70px_rgba(0,0,0,0.6)] space-y-6">
          <div className="flex flex-col items-center text-center space-y-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.06] border border-white/10 text-xs font-medium text-white/80">
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              Instant TMDB Deep Resolver & BingeAPI Streamer
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              Choose Upload Type
            </h2>
            <p className="text-sm text-white/60 max-w-lg">
              Select Movie or Series to automatically extract 4K master artwork, title logos, runtimes, and all episodes in one touch.
            </p>
          </div>

          {/* Dual Apple Liquid Glass Segmented Switcher */}
          <div className="grid grid-cols-2 gap-3 p-1.5 rounded-2xl bg-black/40 border border-white/10 backdrop-blur-xl max-w-md mx-auto">
            <button
              type="button"
              onClick={() => {
                setActiveMode('movie');
                setErrorMsg(null);
                setSuccessItem(null);
              }}
              className={`relative flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-semibold transition-all duration-300 active:scale-95 ${
                activeMode === 'movie'
                  ? 'text-black shadow-[0_4px_20px_rgba(255,255,255,0.3)]'
                  : 'text-white/70 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              {activeMode === 'movie' && (
                <motion.div
                  layoutId="activeStudioMode"
                  className="absolute inset-0 rounded-xl bg-white"
                  transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                />
              )}
              <Film className="relative z-10 w-4 h-4" />
              <span className="relative z-10">Movie</span>
              <span
                className={`relative z-10 text-[11px] px-2 py-0.5 rounded-full font-bold ${
                  activeMode === 'movie'
                    ? 'bg-black/15 text-black'
                    : 'bg-white/10 text-white/60'
                }`}
              >
                {moviesCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveMode('series');
                setErrorMsg(null);
                setSuccessItem(null);
              }}
              className={`relative flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-semibold transition-all duration-300 active:scale-95 ${
                activeMode === 'series'
                  ? 'text-black shadow-[0_4px_20px_rgba(255,255,255,0.3)]'
                  : 'text-white/70 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              {activeMode === 'series' && (
                <motion.div
                  layoutId="activeStudioMode"
                  className="absolute inset-0 rounded-xl bg-white"
                  transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                />
              )}
              <Tv className="relative z-10 w-4 h-4" />
              <span className="relative z-10">Series</span>
              <span
                className={`relative z-10 text-[11px] px-2 py-0.5 rounded-full font-bold ${
                  activeMode === 'series'
                    ? 'bg-black/15 text-black'
                    : 'bg-white/10 text-white/60'
                }`}
              >
                {seriesCount}
              </span>
            </button>
          </div>

          {/* Input & Action Form */}
          <div className="space-y-4 pt-2">
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-white/40">
                {activeMode === 'movie' ? (
                  <Film className="w-5 h-5" />
                ) : (
                  <Tv className="w-5 h-5" />
                )}
              </div>
              <input
                type="text"
                value={inputVal}
                onChange={(e) => setInputVal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isResolving) {
                    void handleAutoUpload();
                  }
                }}
                disabled={isResolving}
                placeholder={
                  activeMode === 'movie'
                    ? 'Enter TMDB Movie ID (e.g. 27205) or link...'
                    : 'Enter TMDB Series ID (e.g. 84105) or link...'
                }
                className="w-full pl-12 pr-32 py-4 rounded-2xl bg-black/50 border border-white/15 focus:border-white/50 focus:ring-4 focus:ring-white/10 text-white placeholder:text-white/40 text-base font-medium outline-none transition-all backdrop-blur-xl"
              />
              <button
                type="button"
                onClick={() => void handleAutoUpload()}
                disabled={isResolving || !inputVal.trim()}
                className="absolute right-2 top-2 bottom-2 px-5 rounded-xl bg-white text-black font-semibold text-sm hover:bg-white/90 active:scale-95 disabled:opacity-40 disabled:pointer-events-none transition-all flex items-center gap-1.5 shadow-[0_4px_16px_rgba(255,255,255,0.25)]"
              >
                {isResolving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-black" />
                    <span>Scanning...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>Upload</span>
                  </>
                )}
              </button>
            </div>

            {/* Quick Suggestion Chips */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-xs text-white/40">Quick test:</span>
              {(activeMode === 'movie'
                ? POPULAR_MOVIE_SUGGESTIONS
                : POPULAR_SERIES_SUGGESTIONS
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => {
                    setInputVal(chip.id);
                  }}
                  disabled={isResolving}
                  className="px-2.5 py-1 rounded-full text-xs bg-white/[0.05] hover:bg-white/[0.12] border border-white/10 text-white/70 hover:text-white active:scale-95 transition-all"
                >
                  {chip.name} <span className="text-white/40 font-mono">#{chip.id}</span>
                </button>
              ))}
            </div>

            {/* Mode Description Note */}
            <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/5 text-xs text-white/50 flex items-start gap-2.5">
              <div className="mt-0.5 w-1.5 h-1.5 rounded-full bg-blue-400 shrink-0" />
              <div>
                {activeMode === 'movie' ? (
                  <span>
                    <strong className="text-white/80">Movie Deep Scan:</strong> Auto-fetches portrait poster, high-definition backdrop, Dolby/4K badges, and sets up <code>https://bingeapi.st/embed/movie/[id]</code>.
                  </span>
                ) : (
                  <span>
                    <strong className="text-white/80">Series Deep Scan:</strong> Deep-scans every season and episode on TMDB, assigns the same series portrait poster to all episodes, and builds <code>https://bingeapi.st/embed/tv/[id]/[s]/[e]</code>.
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Resolving & Live Progress Bar Card */}
          <AnimatePresence>
            {isResolving && progressState && (
              <motion.div
                initial={{ opacity: 0, y: 10, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.98 }}
                className="p-5 rounded-2xl bg-white/[0.05] border border-white/15 backdrop-blur-xl space-y-3 shadow-xl"
              >
                <div className="flex items-start gap-4">
                  {(progressState.posterUrl || progressState.bannerUrl) && (
                    <img
                      src={progressState.posterUrl || progressState.bannerUrl}
                      alt="Resolved series artwork"
                      referrerPolicy="no-referrer"
                      className="w-12 h-18 object-cover rounded-xl border border-white/20 shadow-md shrink-0"
                    />
                  )}
                  <div className="flex-1 min-w-0 space-y-3">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <div className="flex items-center gap-2 min-w-0">
                        <Loader2 className="w-4 h-4 animate-spin text-blue-400 shrink-0" />
                        <span className="font-semibold text-white truncate">
                          {progressState.stage}
                        </span>
                      </div>
                      <span className="font-mono text-xs font-bold text-white/80 shrink-0">
                        {progressState.percent}%
                      </span>
                    </div>

                    <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                      <motion.div
                        className="h-full bg-gradient-to-r from-blue-500 via-indigo-400 to-emerald-400 rounded-full"
                        initial={{ width: 0 }}
                        animate={{ width: `${progressState.percent}%` }}
                        transition={{ ease: 'easeOut', duration: 0.3 }}
                      />
                    </div>

                    {progressState.detail && (
                      <p className="text-xs text-white/60 truncate">{progressState.detail}</p>
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Success Card */}
          <AnimatePresence>
            {successItem && !isResolving && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="p-5 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 backdrop-blur-xl flex flex-col sm:flex-row items-center gap-4"
              >
                {successItem.posterUrl ? (
                  <img
                    src={successItem.posterUrl}
                    alt={successItem.title}
                    className="w-16 h-24 object-cover rounded-xl border border-white/20 shadow-md shrink-0"
                  />
                ) : (
                  <div className="w-16 h-24 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
                    <Film className="w-6 h-6 text-white/40" />
                  </div>
                )}
                <div className="flex-1 text-center sm:text-left space-y-1">
                  <div className="flex items-center justify-center sm:justify-start gap-1.5 text-emerald-400 text-xs font-semibold uppercase tracking-wider">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Upload & Save Successful</span>
                  </div>
                  <h3 className="text-lg font-bold text-white">{successItem.title}</h3>
                  <p className="text-xs text-white/60">
                    {successItem.mediaType === 'series'
                      ? `Series • ${successItem.episodes?.length || 0} episodes uploaded`
                      : `Movie • ${successItem.releaseYear || '2024'} • ${successItem.durationLabel || '120 min'}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onGoHome}
                  className="px-4 py-2.5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-white/90 active:scale-95 transition-all shadow-md shrink-0"
                >
                  View on Home
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Error Message */}
          <AnimatePresence>
            {errorMsg && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-300 text-sm flex items-start gap-3"
              >
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-rose-400" />
                <div className="flex-1">
                  <strong className="font-semibold block">Auto-Upload Notice:</strong>
                  <span>{errorMsg}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setErrorMsg(null)}
                  className="text-rose-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* Missing Poster Intercept Prompt Modal / Card */}
        <AnimatePresence>
          {missingPosterPrompt && (
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="backdrop-blur-3xl bg-white/[0.06] border border-amber-400/30 rounded-3xl p-6 sm:p-8 shadow-[0_30px_90px_rgba(0,0,0,0.8)] space-y-6"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-semibold">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Poster Required
                  </div>
                  <h3 className="text-xl sm:text-2xl font-bold text-white">
                    Upload Poster for &ldquo;{missingPosterPrompt.item.title}&rdquo;
                  </h3>
                  <p className="text-xs sm:text-sm text-white/60">
                    No portrait poster was found on TMDB for #{missingPosterPrompt.tmdbId}. Please upload an image file or provide an image URL to complete and save.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMissingPosterPrompt(null)}
                  className="p-2 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition-all"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 items-center">
                {/* Poster Preview */}
                <div className="flex flex-col items-center justify-center space-y-2">
                  <div className="w-40 aspect-[2/3] rounded-2xl bg-black/60 border border-white/20 overflow-hidden flex items-center justify-center relative shadow-xl">
                    {customPosterUrl ? (
                      <img
                        src={customPosterUrl}
                        alt="Poster preview"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="text-center p-4 text-white/40 space-y-2">
                        <ImageIcon className="w-10 h-10 mx-auto opacity-40" />
                        <span className="text-xs block">Preview will appear here</span>
                      </div>
                    )}
                  </div>
                  <span className="text-[11px] text-white/40">Portrait Aspect 2:3</span>
                </div>

                {/* File Upload & URL Inputs */}
                <div className="sm:col-span-2 space-y-4">
                  {/* File Upload Box */}
                  <div>
                    <label className="block text-xs font-medium text-white/70 mb-1.5">
                      Option A: Upload Image File (From Phone Gallery or PC)
                    </label>
                    <input
                      type="file"
                      ref={fileInputRef}
                      accept="image/*"
                      onChange={(e) => void handlePosterFileChange(e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isCompressingPoster}
                      className="w-full py-4 px-4 rounded-2xl bg-white/[0.05] hover:bg-white/[0.1] active:scale-[0.99] border border-dashed border-white/25 hover:border-white/50 text-white/80 hover:text-white transition-all flex flex-col items-center justify-center gap-1.5 text-xs font-medium"
                    >
                      {isCompressingPoster ? (
                        <>
                          <Loader2 className="w-5 h-5 animate-spin text-white" />
                          <span>Optimizing image for Cloud storage...</span>
                        </>
                      ) : (
                        <>
                          <Upload className="w-5 h-5 text-amber-300" />
                          <span>Tap to choose poster photo</span>
                          <span className="text-[10px] text-white/40">
                            Auto-compressed to high-res WebP/JPEG
                          </span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* URL Input */}
                  <div>
                    <label className="block text-xs font-medium text-white/70 mb-1.5">
                      Option B: Or Paste Image URL
                    </label>
                    <input
                      type="url"
                      value={customPosterUrl.startsWith('data:') ? '' : customPosterUrl}
                      onChange={(e) => {
                        setCustomPosterUrl(e.target.value);
                        setPosterUploadError(null);
                      }}
                      placeholder="https://example.com/poster.jpg"
                      className="w-full px-4 py-3 rounded-xl bg-black/40 border border-white/15 focus:border-white/50 text-white text-xs placeholder:text-white/30 outline-none"
                    />
                  </div>

                  {posterUploadError && (
                    <p className="text-xs text-rose-400 font-medium">{posterUploadError}</p>
                  )}

                  <div className="flex items-center gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => void handleSaveMissingPoster()}
                      disabled={!customPosterUrl.trim() || isResolving}
                      className="flex-1 py-3 px-5 rounded-xl bg-white text-black font-semibold text-xs hover:bg-white/90 active:scale-95 disabled:opacity-40 disabled:pointer-events-none transition-all flex items-center justify-center gap-2 shadow-lg"
                    >
                      <Check className="w-4 h-4" />
                      <span>Save & Complete Upload</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMissingPosterPrompt(null)}
                      className="py-3 px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white/70 hover:text-white text-xs font-medium transition-all"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Uploaded Titles Catalog Management */}
        <section className="backdrop-blur-2xl bg-white/[0.04] border border-white/10 rounded-3xl p-6 sm:p-8 shadow-[0_24px_70px_rgba(0,0,0,0.6)] space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-xl font-bold text-white tracking-tight">
                  Catalog Library
                </h3>
                <span className="px-2.5 py-0.5 rounded-full bg-white/10 text-xs font-semibold text-white/80">
                  {catalog.length}
                </span>
              </div>
              <p className="text-xs text-white/50">
                Manage all uploaded movies and series across your streaming platform.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Filter buttons */}
              <div className="flex items-center gap-1.5 p-1 rounded-xl bg-black/40 border border-white/10 text-xs">
                <button
                  type="button"
                  onClick={() => setCatalogFilter('all')}
                  className={`px-3 py-1.5 rounded-lg font-medium transition-all ${
                    catalogFilter === 'all'
                      ? 'bg-white text-black'
                      : 'text-white/60 hover:text-white'
                  }`}
                >
                  All ({catalog.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCatalogFilter('movie')}
                  className={`px-3 py-1.5 rounded-lg font-medium transition-all ${
                    catalogFilter === 'movie'
                      ? 'bg-white text-black'
                      : 'text-white/60 hover:text-white'
                  }`}
                >
                  Movies ({moviesCount})
                </button>
                <button
                  type="button"
                  onClick={() => setCatalogFilter('series')}
                  className={`px-3 py-1.5 rounded-lg font-medium transition-all ${
                    catalogFilter === 'series'
                      ? 'bg-white text-black'
                      : 'text-white/60 hover:text-white'
                  }`}
                >
                  Series ({seriesCount})
                </button>
              </div>

              {/* Clean Library action button */}
              <button
                type="button"
                onClick={() =>
                  setConfirmAction((prev) =>
                    prev === 'clean_non_user' ? null : 'clean_non_user'
                  )
                }
                disabled={isCleaningCatalog}
                title="Delete all non-user / auto-synced movies and keep only titles you added"
                className="px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 active:scale-95 text-amber-300 hover:text-amber-200 border border-amber-500/30 text-xs font-medium transition-all flex items-center gap-1.5 disabled:opacity-40"
              >
                {isCleaningCatalog ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>{isCleaningCatalog ? 'Cleaning...' : 'Keep My Titles Only'}</span>
              </button>

              {/* Delete All Movies button */}
              <button
                type="button"
                onClick={() =>
                  setConfirmAction((prev) => (prev === 'delete_all' ? null : 'delete_all'))
                }
                disabled={isCleaningCatalog || catalog.length === 0}
                title="Delete all movies and series from catalog to start completely clean"
                className="px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 active:scale-95 text-rose-300 hover:text-rose-200 border border-rose-500/30 text-xs font-medium transition-all flex items-center gap-1.5 disabled:opacity-40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete All</span>
              </button>
            </div>
          </div>

          <AnimatePresence>
            {confirmAction && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 backdrop-blur-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 text-xs text-rose-100">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>
                    {confirmAction === 'delete_all'
                      ? `Permanently delete all ${catalog.length} title(s) from your catalog? You can re-upload anytime by TMDB number.`
                      : 'Remove all auto-discovered titles and keep only titles you uploaded yourself?'}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                  <button
                    type="button"
                    disabled={isCleaningCatalog}
                    onClick={() => setConfirmAction(null)}
                    className="px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white/80 text-xs font-medium transition-all"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isCleaningCatalog}
                    onClick={() =>
                      void (confirmAction === 'delete_all'
                        ? handleClearEntireCatalog()
                        : handleCleanNonAddedTitles())
                    }
                    className="px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-95 text-white text-xs font-semibold transition-all shadow-md"
                  >
                    {confirmAction === 'delete_all' ? 'Confirm Delete All' : 'Confirm Clean'}
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {cleanNotice && (
            <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-xs flex items-center justify-between">
              <span>{cleanNotice}</span>
              <button
                type="button"
                onClick={() => setCleanNotice(null)}
                className="text-emerald-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Search Catalog Input */}
          <div className="relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-white/40" />
            <input
              type="text"
              value={catalogSearch}
              onChange={(e) => setCatalogSearch(e.target.value)}
              placeholder="Search catalog by title, TMDB ID, or genre..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-black/40 border border-white/10 focus:border-white/30 text-white placeholder:text-white/30 text-xs outline-none transition-all"
            />
          </div>

          {/* Titles Grid */}
          {filteredCatalog.length === 0 ? (
            <div className="py-16 text-center space-y-2 border border-dashed border-white/10 rounded-2xl">
              <Film className="w-8 h-8 mx-auto text-white/20" />
              <p className="text-sm font-medium text-white/60">No titles match your filter</p>
              <p className="text-xs text-white/40">
                Use the auto upload box above to add movies or series by TMDB ID.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {filteredCatalog.map((item) => (
                <div
                  key={item.id}
                  className="group relative rounded-2xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/10 hover:border-white/25 overflow-hidden transition-all duration-300 flex flex-col shadow-lg"
                >
                  {/* Poster Thumbnail */}
                  <div className="relative aspect-[2/3] w-full bg-black/60 overflow-hidden">
                    {item.posterUrl ? (
                      <img
                        src={item.posterUrl}
                        alt={item.title}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-white/30">
                        <Film className="w-8 h-8" />
                      </div>
                    )}

                    {/* Type Badge */}
                    <div className="absolute top-2 left-2">
                      <span className="px-2 py-0.5 rounded-md bg-black/70 backdrop-blur-md border border-white/15 text-[10px] font-bold uppercase tracking-wider text-white">
                        {item.mediaType === 'series'
                          ? `Series • ${item.episodes?.length || 0} Ep`
                          : 'Movie'}
                      </span>
                    </div>

                    {/* Delete Quick Action (always visible on mobile/touch, hover-reveal on desktop) */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteItem(item);
                      }}
                      disabled={deletingId === item.id}
                      aria-label={`Delete ${item.title}`}
                      title="Delete from Catalog"
                      className="absolute top-2 right-2 p-2 rounded-full bg-black/75 hover:bg-rose-600/90 text-white/90 hover:text-white border border-white/20 backdrop-blur-md transition-all active:scale-95 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 shadow-lg"
                    >
                      {deletingId === item.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  {/* Title Info */}
                  <div className="p-3 space-y-1 flex-1 flex flex-col justify-between">
                    <div>
                      <h4
                        className="text-xs font-semibold text-white line-clamp-1 group-hover:text-white"
                        title={item.title}
                      >
                        {item.title}
                      </h4>
                      <p className="text-[11px] text-white/50">
                        {item.releaseYear || '2024'}
                        {item.tmdbId ? ` • #${Math.floor(item.tmdbId)}` : ''}
                      </p>
                    </div>

                    {item.qualityBadges && item.qualityBadges.length > 0 && (
                      <div className="pt-1">
                        <QualityBadges
                          badges={item.qualityBadges.slice(0, 2)}
                          variant="popup"
                        />
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
