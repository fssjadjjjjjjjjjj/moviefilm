import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { AutoUploadPage } from './components/AutoUploadPage';
import { CinemaPlayer } from './components/CinemaPlayer';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { HeroShowcase, HeroSkeleton } from './components/HeroShowcase';
import { ManagePage } from './components/ManagePage';
import { MediaShelf, MediaShelfSkeleton } from './components/MediaShelf';
import { MobileTabBar } from './components/MobileTabBar';
import { MyListPage } from './components/MyListPage';
import { OfflineIndicator } from './components/OfflineIndicator';
import { SearchPage } from './components/SearchPage';
import { SeriesPortalPage } from './components/SeriesPortalPage';
import { SettingsModal } from './components/SettingsModal';
import { StartupSplash } from './components/StartupSplash';
import { TitleDetailModal } from './components/TitleDetailModal';
import { PageRoute, TopNav } from './components/TopNav';
import {
  deleteAllWatchProgress,
  deleteTitleWithEpisodes,
  deleteWatchProgress,
  fetchPublicEpisodesForTitle,
  fetchStudioTickSettings,
  getViewerDeviceId,
  purgeTitlesFromFirestore,
  saveTitleWithEpisodes,
  saveWatchProgress,
  subscribePublicCatalog,
  subscribeWatchProgress,
  toggleTitleMyList,
  updateHeroOrderBatch,
} from './services/firestoreService';
import { saveWatchedTickSettingsLocal } from './services/watchedTickSettings';
import {
  idbGetAllMovies,
  idbGetAllProgress,
  idbClearAllProgress,
  idbClearAllMovies,
  idbDeleteMovie,
  idbDeleteProgress,
  idbSaveMovie,
  idbSaveMoviesBatch,
  idbSaveMovieStrict,
  idbSaveProgress,
} from './services/indexedDbService';
import {
  fetchTmdbMovieForUpload,
  fetchTmdbSeasonEpisodes,
  fetchTmdbTitleDetails,
  TmdbSearchHit,
} from './services/tmdbService';
import {
  sequentialAutoUpload,
  SequentialAutoUploadSnapshot,
} from './services/tmdbAutoUploadService';
import {
  AutoSeriesUploadSnapshot,
  sequentialAutoSeriesUpload,
} from './services/tmdbAutoSeriesService';
import {
  backgroundUploadQueue,
  UploadQueueSnapshot,
} from './services/uploadQueueService';
import {
  buildCanonicalTmdbDocId,
  EpisodeItem,
  MediaTitleItem,
  normalizeMediaTitleItem,
  WatchProgressItem,
} from './types/cinema';
import {
  isProgressWatched,
  parseDurationLabelToSeconds,
} from './utils/watchProgress';

const VISITOR_MYLIST_KEY = 'splus_visitor_mylist_v1';
const STUDIO_SESSION_KEY = 'splus_studio_unlocked_v1';
const FIRST_OPEN_INTRO_KEY = 'splus_first_open_intro_v1';
const EASE_CINEMA = [0.22, 1, 0.36, 1] as const;

function readFirstOpenStatus(): boolean {
  try {
    return !localStorage.getItem(FIRST_OPEN_INTRO_KEY);
  } catch {
    return true;
  }
}

function readStudioSession(): boolean {
  try {
    return sessionStorage.getItem(STUDIO_SESSION_KEY) === 'true';
  } catch {
    return false;
  }
}

function readVisitorMyList(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(VISITOR_MYLIST_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function TheaterApp() {
  const [viewerId] = useState(() => getViewerDeviceId());
  const [isFirstOpen] = useState(() => readFirstOpenStatus());
  const [showSplash, setShowSplash] = useState(true);
  const [heroCycleOffset, setHeroCycleOffset] = useState(0);
  const [topTenSeed] = useState(() => Math.floor(Math.random() * 1_000_000_000));

  const [isOwnerAuthenticated, setIsOwnerAuthenticated] = useState<boolean>(() =>
    readStudioSession()
  );

  const [isHydrating, setIsHydrating] = useState(true);
  const [tmdbSyncSettled, setTmdbSyncSettled] = useState(false);
  const [tmdbError, setTmdbError] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [syncRetryNonce, setSyncRetryNonce] = useState(0);

  const [idbMovies, setIdbMovies] = useState<MediaTitleItem[]>([]);
  const [cloudTitles, setCloudTitles] = useState<MediaTitleItem[]>([]);
  const [visitorMyList, setVisitorMyList] = useState<Record<string, boolean>>(() =>
    readVisitorMyList()
  );

  const [idbProgress, setIdbProgress] = useState<Record<string, WatchProgressItem>>({});
  const [cloudProgress, setCloudProgress] = useState<Record<string, WatchProgressItem>>({});
  const [queueSnapshot, setQueueSnapshot] = useState<UploadQueueSnapshot>(() =>
    backgroundUploadQueue.getSnapshot()
  );
  const [autoUploadSnapshot, setAutoUploadSnapshot] = useState<SequentialAutoUploadSnapshot>(() =>
    sequentialAutoUpload.getSnapshot()
  );
  const [autoSeriesSnapshot, setAutoSeriesSnapshot] = useState<AutoSeriesUploadSnapshot>(() =>
    sequentialAutoSeriesUpload.getSnapshot()
  );

  const [activePage, setActivePage] = useState<PageRoute>('home');
  const [showSettings, setShowSettings] = useState(false);
  const [editingInitialItem, setEditingInitialItem] = useState<MediaTitleItem | null>(null);

  const [selectedCard, setSelectedCard] = useState<{
    movie: MediaTitleItem;
    layoutId: string;
  } | null>(null);

  const [playingState, setPlayingState] = useState<{
    title: MediaTitleItem;
    episode: EpisodeItem | null;
    initialPos: number;
    mode: 'main' | 'trailer';
  } | null>(null);

  const playerBackControlRef = useRef<(() => boolean) | null>(null);
  const suppressNextPopRef = useRef(false);
  const activePageRef = useRef<PageRoute>(activePage);
  activePageRef.current = activePage;
  const selectedCardRef = useRef(selectedCard);
  selectedCardRef.current = selectedCard;
  const playingStateRef = useRef(playingState);
  playingStateRef.current = playingState;

  useEffect(() => {
    return backgroundUploadQueue.subscribe(setQueueSnapshot);
  }, []);

  useEffect(() => {
    return sequentialAutoUpload.subscribe(setAutoUploadSnapshot);
  }, []);

  useEffect(() => {
    return sequentialAutoSeriesUpload.subscribe(setAutoSeriesSnapshot);
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(STUDIO_SESSION_KEY, String(isOwnerAuthenticated));
    } catch {
      // Ignore
    }
  }, [isOwnerAuthenticated]);

  useEffect(() => {
    if ((activePage === 'manage' || activePage === 'autoupload') && !isOwnerAuthenticated) {
      setActivePage('home');
    }
  }, [activePage, isOwnerAuthenticated]);

  useEffect(() => {
    try {
      localStorage.setItem(VISITOR_MYLIST_KEY, JSON.stringify(visitorMyList));
    } catch {
      // Ignore
    }
  }, [visitorMyList]);

  const hydrateFromIndexedDb = useCallback(async () => {
    try {
      setStorageError(null);
      // Completely remove all saved movies and stop auto-uploads for free tier usage
      await idbClearAllMovies().catch(() => {});

      const CLOUD_PURGE_ALL_KEY = 'splus_perm_purge_all_movies_v1';
      if (!localStorage.getItem(CLOUD_PURGE_ALL_KEY)) {
        localStorage.setItem(CLOUD_PURGE_ALL_KEY, 'done');
        void purgeTitlesFromFirestore({ deleteAll: true }).catch(() => {});
        sequentialAutoUpload.stop();
        sequentialAutoUpload.clearAutoUploadedRegistryAndReset();
        sequentialAutoSeriesUpload.stop();
        void sequentialAutoSeriesUpload.resetAll();
      }

      const progress = await idbGetAllProgress();
      setIdbMovies([]);
      setIdbProgress(progress);
    } catch (err) {
      setStorageError(
        err instanceof Error ? err.message : 'Unable to clear saved movies.'
      );
    } finally {
      setIsHydrating(false);
    }
  }, []);

  // Load Studio-configured watched tick placement & size from Firestore so all users see it in that exact place
  useEffect(() => {
    void fetchStudioTickSettings()
      .then((cloudSettings) => {
        if (cloudSettings) {
          saveWatchedTickSettingsLocal(cloudSettings);
        }
      })
      .catch(() => {});
  }, []);

  // Load saved IndexedDB movies & watch history immediately on mount
  useEffect(() => {
    void hydrateFromIndexedDb();
  }, [hydrateFromIndexedDb]);

  useEffect(() => {
    try {
      const unsubPublic = subscribePublicCatalog((items) => {
        const autoIds = new Set<string>();
        try {
          const rawAuto = localStorage.getItem('splus_auto_uploaded_tmdb_ids_v1');
          if (rawAuto) (JSON.parse(rawAuto) as unknown[]).forEach((id) => autoIds.add(String(id)));
          const rawSeries = localStorage.getItem('splus_auto_uploaded_series_ids_v1');
          if (rawSeries) (JSON.parse(rawSeries) as unknown[]).forEach((id) => autoIds.add(String(id)));
        } catch {
          // Ignore
        }

        const localUserIds = new Set<string>();
        const localUserTmdbIds = new Set<string>();
        for (const m of catalogRef.current) {
          if (m.isUserAdded) {
            localUserIds.add(m.id);
            if (m.tmdbId) localUserTmdbIds.add(String(Math.floor(m.tmdbId)));
          }
        }

        const normalized: MediaTitleItem[] = [];
        for (const raw of items) {
          const safe = normalizeMediaTitleItem(raw);
          if (!safe) continue;
          const isProtectedUser =
            safe.isUserAdded ||
            localUserIds.has(safe.id) ||
            (safe.tmdbId ? localUserTmdbIds.has(String(Math.floor(safe.tmdbId))) : false);

          if (
            isProtectedUser ||
            (!safe.isStarter &&
              !safe.id.startsWith('starter_') &&
              !safe.isAutoUploaded &&
              safe.isNew !== false &&
              !autoIds.has(safe.id) &&
              (!safe.tmdbId || !autoIds.has(String(Math.floor(safe.tmdbId)))))
          ) {
            normalized.push(
              isProtectedUser ? { ...safe, isUserAdded: true, isAutoUploaded: false } : safe
            );
          }
        }
        setCloudTitles(normalized);
        if (normalized.length > 0) {
          const existingByKey = new Map<string, MediaTitleItem>();
          for (const existing of catalogRef.current) {
            existingByKey.set(existing.id, existing);
            if (existing.tmdbId) {
              existingByKey.set(`${existing.mediaType}_${Math.floor(existing.tmdbId)}`, existing);
            }
          }
          const idbSafeBatch = normalized.map((cloudEntry) => {
            const localMatch =
              existingByKey.get(cloudEntry.id) ||
              (cloudEntry.tmdbId
                ? existingByKey.get(`${cloudEntry.mediaType}_${Math.floor(cloudEntry.tmdbId)}`)
                : undefined);
            if (!localMatch) return cloudEntry;
            return {
              ...localMatch,
              ...cloudEntry,
              isUserAdded: localMatch.isUserAdded || cloudEntry.isUserAdded,
              isAutoUploaded: localMatch.isUserAdded ? false : cloudEntry.isAutoUploaded,
              episodes:
                cloudEntry.episodes && cloudEntry.episodes.length > 0
                  ? cloudEntry.episodes
                  : localMatch.episodes || [],
              seasonNumbers:
                cloudEntry.seasonNumbers && cloudEntry.seasonNumbers.length > 0
                  ? cloudEntry.seasonNumbers
                  : localMatch.seasonNumbers,
              loadedSeasons:
                cloudEntry.loadedSeasons && cloudEntry.loadedSeasons.length > 0
                  ? cloudEntry.loadedSeasons
                  : localMatch.loadedSeasons,
              detailsLoaded: Boolean(localMatch.detailsLoaded || cloudEntry.detailsLoaded),
              embedUrl: localMatch.embedUrl || cloudEntry.embedUrl,
              hasLocalVideoBlob: Boolean(
                localMatch.hasLocalVideoBlob || cloudEntry.hasLocalVideoBlob
              ),
            };
          });
          void idbSaveMoviesBatch(idbSafeBatch);
        }
      });
      return unsubPublic;
    } catch {
      return undefined;
    }
  }, []);

  useEffect(() => {
    try {
      const unsubProgress = subscribeWatchProgress(viewerId, (map) => {
        setCloudProgress(map);
      });
      return unsubProgress;
    } catch {
      return undefined;
    }
  }, [viewerId]);

  const catalog = useMemo(() => {
    const mergedMap = new Map<string, MediaTitleItem>();
    const dedupeKeyFor = (item: MediaTitleItem) =>
      item.tmdbId ? `${item.mediaType}_${Math.floor(item.tmdbId)}` : item.id;

    for (const localItem of idbMovies) {
      const safe = normalizeMediaTitleItem(localItem);
      if (!safe) continue;
      const key = dedupeKeyFor(safe);
      const existing = mergedMap.get(key);
      if (!existing || (safe.addedAt || 0) >= (existing.addedAt || 0)) {
        mergedMap.set(key, safe);
      }
    }

    for (const cloudItem of cloudTitles) {
      const safeCloud = normalizeMediaTitleItem(cloudItem);
      if (!safeCloud) continue;
      const key = dedupeKeyFor(safeCloud);
      const existing = mergedMap.get(key);
      if (existing) {
        const epMap = new Map<string, EpisodeItem>();
        for (const ep of existing.episodes || []) {
          epMap.set(`${ep.seasonNumber}_${ep.episodeNumber}`, ep);
        }
        for (const ep of safeCloud.episodes || []) {
          epMap.set(`${ep.seasonNumber}_${ep.episodeNumber}`, ep);
        }
        const mergedEpisodes = Array.from(epMap.values()).sort(
          (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
        );
        const derivedSeasons = Array.from(
          new Set([
            ...(existing.seasonNumbers || []),
            ...(safeCloud.seasonNumbers || []),
            ...mergedEpisodes.map((e) => e.seasonNumber),
          ])
        ).sort((a, b) => a - b);
        const mergedLoadedSeasons = Array.from(
          new Set([
            ...(existing.loadedSeasons || []),
            ...(safeCloud.loadedSeasons || []),
            ...mergedEpisodes.map((e) => e.seasonNumber),
          ])
        ).sort((a, b) => a - b);

        mergedMap.set(key, {
          ...existing,
          ...safeCloud,
          id: safeCloud.id || existing.id,
          trailerUrl: safeCloud.trailerUrl || existing.trailerUrl,
          releaseDate: safeCloud.releaseDate || existing.releaseDate,
          isIndian: safeCloud.isIndian || existing.isIndian,
          voteAverage: safeCloud.voteAverage || existing.voteAverage,
          popularity: existing.popularity || safeCloud.popularity || 0,
          seasonNumbers: derivedSeasons.length > 0 ? derivedSeasons : undefined,
          loadedSeasons: mergedLoadedSeasons.length > 0 ? mergedLoadedSeasons : undefined,
          detailsLoaded: existing.detailsLoaded || safeCloud.detailsLoaded,
          addedAt: existing.addedAt || safeCloud.addedAt,
          embedUrl: existing.embedUrl || safeCloud.embedUrl,
          episodes: mergedEpisodes,
          hasLocalVideoBlob: existing.hasLocalVideoBlob || safeCloud.hasLocalVideoBlob,
          qualityBadges:
            safeCloud.qualityBadges && safeCloud.qualityBadges.length > 0
              ? safeCloud.qualityBadges
              : existing.qualityBadges,
        });
      } else {
        mergedMap.set(key, safeCloud);
      }
    }

    return Array.from(mergedMap.values()).map((item) => ({
      ...item,
      inMyList:
        item.id in visitorMyList ? Boolean(visitorMyList[item.id]) : Boolean(item.inMyList),
    }));
  }, [cloudTitles, idbMovies, visitorMyList]);

  const catalogRef = useRef<MediaTitleItem[]>([]);
  useEffect(() => {
    catalogRef.current = catalog;
  }, [catalog]);

  const cloudTitlesRef = useRef<MediaTitleItem[]>([]);
  useEffect(() => {
    cloudTitlesRef.current = cloudTitles;
  }, [cloudTitles]);

  const existingCanonicalIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const keys = new Set<string>();
    for (const item of catalog) {
      keys.add(item.id);
      if (item.tmdbId) {
        keys.add(String(Math.floor(item.tmdbId)));
        keys.add(buildCanonicalTmdbDocId(item.tmdbId, item.mediaType));
      }
    }
    existingCanonicalIdsRef.current = keys;
    backgroundUploadQueue.syncKnownIds(keys);
  }, [catalog]);

  const upsertLocalMovie = useCallback((saved: MediaTitleItem) => {
    const safe = normalizeMediaTitleItem(saved);
    if (!safe) return;
    setIdbMovies((prev) => {
      const idx = prev.findIndex((m) => m.id === safe.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...prev[idx], ...safe };
        return next;
      }
      return [safe, ...prev];
    });
  }, []);

  // Wire persistent background Auto-Upload (TMDB #1->#100, #101->#200) so it keeps running across all pages
  const handleSaveAutoUploadedMovie = useCallback(
    async (item: MediaTitleItem) => {
      const resolvedId =
        item.tmdbId && item.mediaType === 'movie' ? String(Math.floor(item.tmdbId)) : item.id;
      const published: MediaTitleItem = {
        ...item,
        id: resolvedId,
        visibility: 'public',
        isAutoUploaded: true,
        addedAt: Date.now(),
        detailsLoaded: true,
      };
      await idbSaveMovieStrict(published);
      upsertLocalMovie(published);

      const knownInCloud = cloudTitlesRef.current.some((t) => t.id === published.id);
      void saveTitleWithEpisodes(published, knownInCloud).catch((err) => {
        console.warn('Cloud sync deferred for auto-uploaded movie:', err);
      });
      return published;
    },
    [upsertLocalMovie]
  );

  useEffect(() => {
    sequentialAutoUpload.configureCallbacks({
      getKnownIds: () => existingCanonicalIdsRef.current,
      onMovieAdded: handleSaveAutoUploadedMovie,
    });
    sequentialAutoSeriesUpload.configureCallbacks({
      getKnownIds: () => existingCanonicalIdsRef.current,
      onSeriesAdded: handleSaveAutoUploadedMovie,
    });
  }, [handleSaveAutoUploadedMovie]);

  // Mark sync settled once local hydration completes; no automatic background discovery
  useEffect(() => {
    if (isHydrating) return;
    setTmdbError(null);
    setTmdbSyncSettled(true);
  }, [isHydrating]);

  const handleRetryLoad = useCallback(() => {
    setTmdbError(null);
    setStorageError(null);
    setTmdbSyncSettled(false);
    void hydrateFromIndexedDb();
    setSyncRetryNonce((n) => n + 1);
  }, [hydrateFromIndexedDb]);

  const progressMap = useMemo(() => {
    const merged: Record<string, WatchProgressItem> = { ...idbProgress };
    for (const [id, cloudItem] of Object.entries(cloudProgress)) {
      const localItem = merged[id];
      if (!localItem || (cloudItem.lastWatchedAt || 0) >= (localItem.lastWatchedAt || 0)) {
        merged[id] = cloudItem;
      }
    }
    return merged;
  }, [idbProgress, cloudProgress]);

  const progressMapRef = useRef<Record<string, WatchProgressItem>>({});
  useEffect(() => {
    progressMapRef.current = progressMap;
  }, [progressMap]);

  const activeDetailMovie = useMemo(() => {
    if (!selectedCard) return null;
    return catalog.find((m) => m.id === selectedCard.movie.id) || selectedCard.movie;
  }, [catalog, selectedCard]);

  const activePlayingTitle = useMemo(() => {
    if (!playingState) return null;
    return catalog.find((t) => t.id === playingState.title.id) || playingState.title;
  }, [catalog, playingState]);

  // Hero Banner: showcases the latest launched Indian movies first (newest launch date <= today), up to 7 rotating banners
  const heroItems = useMemo(() => {
    const MAX_HERO_MOVIES = 7;
    const nowEndTs = Date.now() + 24 * 60 * 60 * 1000;

    const parseReleaseTs = (item: MediaTitleItem): number => {
      if (item.releaseDate) {
        const ts = Date.parse(`${item.releaseDate}T00:00:00Z`);
        if (Number.isFinite(ts)) return ts;
      }
      const yr = Number(item.releaseYear);
      if (Number.isFinite(yr) && yr >= 1900 && yr <= 2100) {
        return Date.UTC(yr, 0, 1);
      }
      return 0;
    };

    const isIndianMovie = (item: MediaTitleItem) =>
      item.mediaType === 'movie' &&
      Boolean(item.isIndian || item.originCountries?.includes('IN')) &&
      Boolean(item.heroBannerUrl || item.posterUrl);

    // Owner manually curated hero slots (heroOrder < 99) if explicitly ordered
    const pinned = catalog
      .filter((item) => item.featuredInHero && (item.heroOrder ?? 99) < 99)
      .sort((a, b) => (a.heroOrder ?? 99) - (b.heroOrder ?? 99))
      .slice(0, MAX_HERO_MOVIES);

    const pinnedIds = new Set(pinned.map((p) => p.id));
    const remainingSlots = Math.max(0, MAX_HERO_MOVIES - pinned.length);
    if (remainingSlots === 0) return pinned;

    const launchedIndianMovies = catalog.filter((item) => {
      if (pinnedIds.has(item.id) || !isIndianMovie(item)) return false;
      const ts = parseReleaseTs(item);
      return ts > 0 && ts <= nowEndTs;
    });

    const indianAnyMovies = catalog.filter(
      (item) => !pinnedIds.has(item.id) && isIndianMovie(item)
    );
    const fallbackAny = catalog.filter(
      (item) => !pinnedIds.has(item.id) && Boolean(item.heroBannerUrl || item.posterUrl)
    );

    const rawPool =
      launchedIndianMovies.length > 0
        ? launchedIndianMovies
        : indianAnyMovies.length > 0
        ? indianAnyMovies
        : fallbackAny;

    // Sort newest launch date descending (latest launched first), preferring wide 16:9 backdrop on ties
    const sortedPool = [...rawPool].sort((a, b) => {
      const aTs = parseReleaseTs(a);
      const bTs = parseReleaseTs(b);
      if (bTs !== aTs) return bTs - aTs;
      const aHasBackdrop = a.heroBannerUrl && a.heroBannerUrl !== a.posterUrl ? 1 : 0;
      const bHasBackdrop = b.heroBannerUrl && b.heroBannerUrl !== b.posterUrl ? 1 : 0;
      if (bHasBackdrop !== aHasBackdrop) return bHasBackdrop - aHasBackdrop;
      return (b.popularity || 0) - (a.popularity || 0);
    });

    // Lead slot 0 is always the absolute latest launched Indian movie; rotate across latest 14 launches when cycling
    const latestWindow = sortedPool.slice(0, Math.max(remainingSlots, 14));
    if (latestWindow.length <= remainingSlots) {
      return [...pinned, ...latestWindow].slice(0, MAX_HERO_MOVIES);
    }

    const start = (heroCycleOffset * remainingSlots) % latestWindow.length;
    const rotated: MediaTitleItem[] = [];
    for (let i = 0; i < remainingSlots; i++) {
      rotated.push(latestWindow[(start + i) % latestWindow.length]);
    }
    return [...pinned, ...rotated];
  }, [catalog, heroCycleOffset]);

  // Continue Watching: smart movie + series progression (auto-hides once inside end credits)
  const continueWatchingItems = useMemo(() => {
    return catalog
      .filter((item) => {
        const p = progressMap[item.id];
        if (!p) return false;
        const isCompleted = isProgressWatched(p.positionSeconds, p.durationSeconds);
        if (item.mediaType === 'series' && p.episodeId) {
          const sortedEps = [...(item.episodes || [])].sort(
            (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
          );
          const epIdx = sortedEps.findIndex((e) => e.id === p.episodeId);
          if (isCompleted && (epIdx < 0 || epIdx === sortedEps.length - 1)) {
            return false;
          }
          return (
            p.positionSeconds > 1 ||
            epIdx > 0 ||
            (isCompleted && epIdx >= 0 && epIdx < sortedEps.length - 1)
          );
        }
        return p.positionSeconds > 1 || isCompleted;
      })
      .sort(
        (a, b) =>
          (progressMap[b.id]?.lastWatchedAt || 0) - (progressMap[a.id]?.lastWatchedAt || 0)
      );
  }, [catalog, progressMap]);

  // Recently Added: every newly uploaded or auto-added movie appears here immediately without refreshing
  const recentlyAddedItems = useMemo(() => {
    return [...catalog].sort((a, b) => {
      const aTime = a.addedAt || 0;
      const bTime = b.addedAt || 0;
      if (bTime !== aTime) return bTime - aTime;
      return (b.releaseDate || '').localeCompare(a.releaseDate || '');
    });
  }, [catalog]);

  // Top 10 row: truly randomized Top 10 Indian ranking per session/visit (and re-rollable via Shuffle)
  const topTenIndianItems = useMemo(() => {
    const indianOnly = catalog.filter(
      (item) =>
        Boolean(item.isIndian || item.originCountries?.includes('IN')) &&
        Boolean(item.posterUrl || item.heroBannerUrl)
    );
    const pool =
      indianOnly.length >= 10
        ? indianOnly
        : catalog.filter((item) => Boolean(item.posterUrl || item.heroBannerUrl));
    if (pool.length === 0) return [];

    // Canonical base order before seeded Fisher-Yates shuffle so catalog updates don't cause jitter mid-click
    const shuffled = [...pool].sort((a, b) => a.id.localeCompare(b.id));
    let state = (topTenSeed ^ 0x9e3779b9) >>> 0;
    const nextRand = () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(nextRand() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    return shuffled.slice(0, 10);
  }, [catalog, topTenSeed]);

  const movieItems = useMemo(() => {
    return catalog.filter((item) => item.mediaType === 'movie');
  }, [catalog]);

  const seriesItems = useMemo(() => {
    return catalog.filter((item) => item.mediaType === 'series');
  }, [catalog]);

  const myListItems = useMemo(() => catalog.filter((item) => item.inMyList), [catalog]);

  const pushHistoryLayer = useCallback((layer: string, extra?: Record<string, unknown>) => {
    try {
      window.history.pushState({ splusLayer: layer, ...(extra || {}) }, '');
    } catch {
      // Ignore history restrictions
    }
  }, []);

  const openDetailModal = useCallback(
    (movie: MediaTitleItem, layoutId: string) => {
      if (!selectedCardRef.current) {
        pushHistoryLayer('detail');
      }
      setSelectedCard({ movie, layoutId });
    },
    [pushHistoryLayer]
  );

  const handleGoHomeShortcut = useCallback(() => {
    setPlayingState(null);
    setSelectedCard(null);
    setActivePage('home');
    try {
      if (window.history.state?.splusLayer && window.history.state.splusLayer !== 'home') {
        window.history.replaceState({ splusLayer: 'home' }, '');
      }
    } catch {
      // Ignore
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  // Unified Android / Browser shallow back navigation:
  // Fullscreen Movie -> Portrait Movie -> Home Screen; Detail Modal -> close; ANY Subpage -> Home directly
  useEffect(() => {
    try {
      if (!window.history.state?.splusLayer) {
        window.history.replaceState({ splusLayer: 'home' }, '');
      }
    } catch {
      // Ignore
    }

    const onPopState = () => {
      if (suppressNextPopRef.current) {
        suppressNextPopRef.current = false;
        return;
      }

      if (playingStateRef.current) {
        const stayedInPortrait = playerBackControlRef.current?.() ?? false;
        if (stayedInPortrait) {
          return;
        }
        setPlayingState(null);
        setSelectedCard(null);
        setActivePage('home');
        if (window.history.state?.splusLayer === 'player') {
          suppressNextPopRef.current = true;
          window.history.back();
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      if (selectedCardRef.current) {
        setSelectedCard(null);
        return;
      }

      if (activePageRef.current !== 'home') {
        setActivePage('home');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleNavigate = (page: PageRoute) => {
    if (page === 'home') {
      handleGoHomeShortcut();
      return;
    }
    if ((page === 'manage' || page === 'autoupload') && !isOwnerAuthenticated) {
      handleGoHomeShortcut();
      return;
    }
    if (page !== activePage) {
      if (activePage === 'home') {
        // Push only 1 shallow history layer so Back ALWAYS jumps straight to Home
        pushHistoryLayer('page', { page });
      } else {
        try {
          window.history.replaceState({ splusLayer: 'page', page }, '');
        } catch {
          // Ignore
        }
      }
    }
    setActivePage(page);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleUnlockOwnerPortal = () => {
    setIsOwnerAuthenticated(true);
    if (activePageRef.current === 'home') {
      pushHistoryLayer('page', { page: 'manage' });
    } else {
      try {
        window.history.replaceState({ splusLayer: 'page', page: 'manage' }, '');
      } catch {
        // Ignore
      }
    }
    setActivePage('manage');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleLockOwnerPortal = useCallback(() => {
    try {
      sessionStorage.removeItem(STUDIO_SESSION_KEY);
    } catch {
      // Ignore
    }
    setIsOwnerAuthenticated(false);
    setEditingInitialItem(null);
    setActivePage((prev) => (prev === 'manage' || prev === 'autoupload' ? 'home' : prev));
  }, []);

  // Direct strict TMDB movie upload by TMDB ID -> IndexedDB (keyed by TMDB ID) + immediate Recently Added
  const handleUploadTmdbMovie = useCallback(
    async (
      tmdbId: number,
      optionalEmbedUrl?: string
    ): Promise<{ status: 'added' | 'already_added'; movie: MediaTitleItem }> => {
      if (!isOwnerAuthenticated) {
        throw new Error('Owner authentication required.');
      }
      const cleanTmdbId = Math.floor(tmdbId);
      const tmdbKey = String(cleanTmdbId);
      const legacyKey = buildCanonicalTmdbDocId(cleanTmdbId, 'movie');

      const duplicate = catalog.find(
        (m) =>
          m.id === tmdbKey ||
          m.id === legacyKey ||
          (m.tmdbId === cleanTmdbId && m.mediaType === 'movie')
      );
      if (duplicate) {
        return { status: 'already_added', movie: duplicate };
      }

      const fetched = await fetchTmdbMovieForUpload(cleanTmdbId, {
        embedUrl: optionalEmbedUrl,
      });

      const published: MediaTitleItem = {
        ...fetched,
        id: tmdbKey,
        visibility: 'public',
        isUserAdded: true,
        isAutoUploaded: false,
        isStarter: false,
        addedAt: Date.now(),
        detailsLoaded: true,
      };

      sequentialAutoUpload.removeAutoUploadedIds(new Set([tmdbKey, legacyKey]));
      await idbSaveMovieStrict(published);
      upsertLocalMovie(published);

      const knownInCloud = cloudTitlesRef.current.some((t) => t.id === published.id);
      await saveTitleWithEpisodes(published, knownInCloud).catch((err) => {
        console.warn('Cloud sync deferred for uploaded movie:', err);
      });

      return { status: 'added', movie: published };
    },
    [catalog, isOwnerAuthenticated, upsertLocalMovie]
  );

  // Strict immediate save for manual form / edits / search / studio -> IndexedDB + State + Cloud
  const handleSaveMovie = useCallback(
    async (
      item: MediaTitleItem,
      isEditMode = false,
      allowVisitor = false
    ): Promise<{ status: 'added' | 'already_added' | 'updated'; movie: MediaTitleItem }> => {
      if (!isOwnerAuthenticated && !allowVisitor) {
        throw new Error('Owner authentication required.');
      }

      const cleanTmdbId = item.tmdbId ? Math.floor(item.tmdbId) : null;
      let existingDuplicate: MediaTitleItem | undefined;

      if (cleanTmdbId) {
        existingDuplicate = catalog.find(
          (m) =>
            m.mediaType === item.mediaType &&
            (m.id === item.id ||
              m.id === buildCanonicalTmdbDocId(cleanTmdbId, item.mediaType) ||
              (item.mediaType === 'movie' && m.id === String(cleanTmdbId)) ||
              m.tmdbId === cleanTmdbId)
        );
      }

      const resolvedId =
        existingDuplicate?.id ||
        (!isEditMode && cleanTmdbId
          ? item.mediaType === 'series'
            ? buildCanonicalTmdbDocId(cleanTmdbId, 'series')
            : String(cleanTmdbId)
          : item.id);

      const published: MediaTitleItem = {
        ...(existingDuplicate || {}),
        ...item,
        id: resolvedId,
        visibility: 'public',
        isUserAdded: true,
        isAutoUploaded: false,
        isStarter: false,
        addedAt: existingDuplicate?.addedAt || Date.now(),
        detailsLoaded: true,
        episodes:
          item.episodes && item.episodes.length > 0
            ? item.episodes
            : existingDuplicate?.episodes || [],
      };

      // Unmark from auto-upload registries so manually added titles are never auto-purged
      const cleanKeys = new Set<string>([resolvedId, item.id]);
      if (cleanTmdbId) {
        const tidStr = String(cleanTmdbId);
        cleanKeys.add(tidStr);
        cleanKeys.add(buildCanonicalTmdbDocId(cleanTmdbId, item.mediaType));
      }
      if (item.mediaType === 'series') {
        void sequentialAutoSeriesUpload.removeUploadedIds(Array.from(cleanKeys));
      } else {
        sequentialAutoUpload.removeAutoUploadedIds(cleanKeys);
      }

      await idbSaveMovieStrict(published);
      upsertLocalMovie(published);

      const knownInCloud = cloudTitlesRef.current.some((t) => t.id === published.id);
      await saveTitleWithEpisodes(published, knownInCloud).catch((err) => {
        console.warn('Cloud sync deferred for saved title:', err);
      });

      return {
        status: existingDuplicate || isEditMode ? 'updated' : 'added',
        movie: published,
      };
    },
    [catalog, isOwnerAuthenticated, upsertLocalMovie]
  );

  // Enqueue TMDB hits into 3-concurrent background worker (skips duplicates, retries failures)
  const handleQueueTmdbHits = useCallback(
    (hits: TmdbSearchHit[]) => {
      if (!isOwnerAuthenticated || hits.length === 0) return;

      const tasks = hits.map((hit) => {
        const tmdbKey = String(Math.floor(hit.tmdbId));
        const canonicalId =
          hit.mediaType === 'movie'
            ? tmdbKey
            : buildCanonicalTmdbDocId(hit.tmdbId, hit.mediaType);
        return {
          id: canonicalId,
          title: hit.title,
          tmdbId: hit.tmdbId,
          mediaType: hit.mediaType,
          run: async () => {
            const detail =
              hit.mediaType === 'movie'
                ? await fetchTmdbMovieForUpload(hit.tmdbId)
                : await fetchTmdbTitleDetails(hit.tmdbId, hit.mediaType);
            if (!detail) return null;
            const stamped: MediaTitleItem = {
              ...detail,
              id: canonicalId,
              addedAt: Date.now(),
              detailsLoaded: true,
            };
            await idbSaveMovieStrict(stamped);
            upsertLocalMovie(stamped);
            const knownInCloud = cloudTitlesRef.current.some((t) => t.id === stamped.id);
            await saveTitleWithEpisodes(stamped, knownInCloud).catch(() => {});
            return stamped;
          },
        };
      });

      backgroundUploadQueue.enqueue(tasks);
    },
    [isOwnerAuthenticated, upsertLocalMovie]
  );

  const handleDeleteMovie = async (item: MediaTitleItem) => {
    if (!isOwnerAuthenticated) return;

    const idsToDelete = new Set<string>([item.id]);
    if (item.tmdbId) {
      const tid = String(Math.floor(item.tmdbId));
      idsToDelete.add(buildCanonicalTmdbDocId(item.tmdbId, item.mediaType));
      if (item.mediaType === 'series') {
        idsToDelete.add(`tv_${tid}`);
        idsToDelete.add(`tmdb_series_${tid}`);
        idsToDelete.add(`series_${tid}`);
      } else {
        idsToDelete.add(tid);
        idsToDelete.add(`movie_${tid}`);
        idsToDelete.add(`tmdb_movie_${tid}`);
        idsToDelete.add(`tmdb_${tid}`);
      }
    }

    const cloudEpisodeIds = (item.episodes || []).map((ep) => ep.id);
    const allCandidateIds = Array.from(idsToDelete);

    // Update UI state & local registry immediately so deletes feel instantaneous
    setIdbMovies((prev) => prev.filter((t) => !idsToDelete.has(t.id)));
    setCloudTitles((prev) => prev.filter((t) => !idsToDelete.has(t.id)));
    setSelectedCard((prev) => (prev && idsToDelete.has(prev.movie.id) ? null : prev));
    setPlayingState((prev) => (prev && idsToDelete.has(prev.title.id) ? null : prev));

    if (item.mediaType === 'series') {
      void sequentialAutoSeriesUpload.removeUploadedIds(allCandidateIds);
    } else {
      sequentialAutoUpload.removeAutoUploadedIds(idsToDelete);
    }

    // Delete from IndexedDB immediately
    await Promise.all(
      allCandidateIds.map((targetId) => idbDeleteMovie(targetId).catch(() => {}))
    );

    // Permanently delete all matching doc IDs from Firestore regardless of local cache state
    await Promise.all(
      allCandidateIds.map((targetId) =>
        deleteTitleWithEpisodes(targetId, cloudEpisodeIds).catch(() => {})
      )
    );
  };

  const handleClearAllCatalog = useCallback(async () => {
    if (!isOwnerAuthenticated) return;
    sequentialAutoUpload.stop();
    void sequentialAutoSeriesUpload.stop();

    // Instant UI wipe
    setIdbMovies([]);
    setCloudTitles([]);
    setSelectedCard(null);
    setPlayingState(null);

    try {
      sessionStorage.removeItem('splus_firestore_catalog_sync_ts_v1');
    } catch {
      // Ignore storage errors
    }

    await idbClearAllMovies().catch(() => {});
    sequentialAutoUpload.clearAutoUploadedRegistryAndReset();
    void sequentialAutoSeriesUpload.resetAll();

    await purgeTitlesFromFirestore({ deleteAll: true }).catch(() => {});
  }, [isOwnerAuthenticated]);

  const handlePurgeAutoUploaded = useCallback(async (): Promise<number> => {
    if (!isOwnerAuthenticated) return 0;
    sequentialAutoUpload.stop();
    void sequentialAutoSeriesUpload.stop();

    const autoIds = new Set<string>();
    try {
      const rawAuto = localStorage.getItem('splus_auto_uploaded_tmdb_ids_v1');
      if (rawAuto) (JSON.parse(rawAuto) as unknown[]).forEach((id) => autoIds.add(String(id)));
      const rawSeries = localStorage.getItem('splus_auto_uploaded_series_ids_v1');
      if (rawSeries) (JSON.parse(rawSeries) as unknown[]).forEach((id) => autoIds.add(String(id)));
    } catch {
      // Ignore
    }

    const userKept: MediaTitleItem[] = [];
    const targetDeleteItems: MediaTitleItem[] = [];
    for (const m of catalogRef.current) {
      if (m.isUserAdded && !m.isStarter) {
        userKept.push(m);
      } else {
        targetDeleteItems.push(m);
      }
    }

    const deletedIds = new Set<string>();
    for (const m of targetDeleteItems) {
      deletedIds.add(m.id);
      if (m.tmdbId) {
        const tid = String(Math.floor(m.tmdbId));
        autoIds.add(tid);
        deletedIds.add(tid);
        deletedIds.add(buildCanonicalTmdbDocId(m.tmdbId, m.mediaType));
      }
    }

    setIdbMovies((prev) => prev.filter((m) => !deletedIds.has(m.id)));
    setCloudTitles((prev) => prev.filter((m) => !deletedIds.has(m.id)));
    setSelectedCard((prev) => (prev && deletedIds.has(prev.movie.id) ? null : prev));

    await Promise.all(
      Array.from(deletedIds).map((id) => idbDeleteMovie(id).catch(() => {}))
    );

    const keepIds = new Set(userKept.map((m) => m.id));
    const keepTmdbIds = new Set(
      userKept.map((m) => (m.tmdbId ? String(Math.floor(m.tmdbId)) : '')).filter(Boolean)
    );

    const cloudRemoved = await purgeTitlesFromFirestore({
      deleteAllNonUserAdded: true,
      targetIds: deletedIds,
      targetTmdbIds: autoIds,
      keepIds,
      keepTmdbIds,
    }).catch(() => 0);

    sequentialAutoUpload.clearAutoUploadedRegistryAndReset();
    void sequentialAutoSeriesUpload.resetAll();

    return Math.max(targetDeleteItems.length, cloudRemoved);
  }, [isOwnerAuthenticated]);

  const handleDeleteAllAutoUploaded = useCallback(
    async (
      targets: MediaTitleItem[],
      onProgress: (deleted: number, total: number) => void
    ) => {
      if (!isOwnerAuthenticated) return;
      sequentialAutoUpload.stop();

      const total = targets.length;
      const allDeletedIds = new Set<string>();
      const cloudIdSet = new Set(cloudTitlesRef.current.map((t) => t.id));
      let completed = 0;

      const chunkSize = 6;
      for (let i = 0; i < targets.length; i += chunkSize) {
        const chunk = targets.slice(i, i + chunkSize);
        await Promise.all(
          chunk.map(async (item) => {
            const ids = new Set<string>([item.id]);
            if (item.tmdbId) {
              const tid = String(Math.floor(item.tmdbId));
              ids.add(buildCanonicalTmdbDocId(item.tmdbId, item.mediaType));
              if (item.mediaType === 'series') {
                ids.add(`tv_${tid}`);
                ids.add(`tmdb_series_${tid}`);
                ids.add(`series_${tid}`);
              } else {
                ids.add(tid);
                ids.add(`movie_${tid}`);
                ids.add(`tmdb_movie_${tid}`);
                ids.add(`tmdb_${tid}`);
              }
            }
            const epIds = (item.episodes || []).map((ep) => ep.id);
            for (const targetId of ids) {
              allDeletedIds.add(targetId);
              await idbDeleteMovie(targetId).catch(() => {});
              if (cloudIdSet.has(targetId)) {
                await deleteTitleWithEpisodes(targetId, epIds).catch(() => {});
              }
            }
            completed++;
            onProgress(completed, total);
          })
        );
      }

      setIdbMovies((prev) => prev.filter((t) => !allDeletedIds.has(t.id)));
      setCloudTitles((prev) => prev.filter((t) => !allDeletedIds.has(t.id)));
      setSelectedCard((prev) => (prev && allDeletedIds.has(prev.movie.id) ? null : prev));
      sequentialAutoUpload.clearAutoUploadedRegistryAndReset();
      void sequentialAutoSeriesUpload.resetAll();
    },
    [isOwnerAuthenticated]
  );

  const handleSaveHeroOrder = async (orderedHeroIds: string[]) => {
    if (!isOwnerAuthenticated) return;
    const updates = orderedHeroIds.map((id, index) => ({
      id,
      featuredInHero: true,
      heroOrder: index,
    }));

    for (const u of updates) {
      const target = catalog.find((m) => m.id === u.id);
      if (target) {
        const nextItem: MediaTitleItem = {
          ...target,
          heroOrder: u.heroOrder,
          featuredInHero: true,
        };
        await idbSaveMovie(nextItem);
        upsertLocalMovie(nextItem);
      }
    }

    const cloudUpdates = updates.filter((u) => cloudTitles.some((c) => c.id === u.id));
    if (cloudUpdates.length > 0) {
      await updateHeroOrderBatch(cloudUpdates).catch(() => {});
    }
  };

  const handleToggleMyList = async (item: MediaTitleItem) => {
    const nextInList = !item.inMyList;
    setVisitorMyList((prev) => ({ ...prev, [item.id]: nextInList }));

    if (isOwnerAuthenticated && cloudTitles.some((t) => t.id === item.id)) {
      await toggleTitleMyList(item.id, nextInList).catch(() => {});
    }
  };

  // Lazy enrichment: fetches Firestore episodes first (if series), then TMDB /details, /credits, /images, /videos on popup open
  const handleEnrichDetails = useCallback(
    async (item: MediaTitleItem) => {
      if (item.detailsLoaded && (item.mediaType !== 'series' || item.episodes.length > 0)) return;
      try {
        const cloudEpisodes =
          item.mediaType === 'series' && item.episodes.length === 0
            ? await fetchPublicEpisodesForTitle(item.id)
            : [];

        const enriched = item.tmdbId
          ? await fetchTmdbTitleDetails(
              item.tmdbId,
              item.mediaType,
              Boolean(item.isIndian),
              undefined,
              item
            )
          : null;

        const epMap = new Map<string, EpisodeItem>();
        for (const ep of enriched?.episodes || []) {
          epMap.set(`${ep.seasonNumber}_${ep.episodeNumber}`, ep);
        }
        for (const ep of cloudEpisodes) {
          epMap.set(`${ep.seasonNumber}_${ep.episodeNumber}`, ep);
        }
        for (const ep of item.episodes || []) {
          epMap.set(`${ep.seasonNumber}_${ep.episodeNumber}`, ep);
        }
        const mergedEpisodes = Array.from(epMap.values()).sort(
          (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
        );
        const mergedSeasons = Array.from(
          new Set([
            ...(item.seasonNumbers || []),
            ...(enriched?.seasonNumbers || []),
            ...mergedEpisodes.map((e) => e.seasonNumber),
          ])
        ).sort((a, b) => a - b);
        const mergedLoaded = Array.from(
          new Set([
            ...(item.loadedSeasons || []),
            ...(enriched?.loadedSeasons || []),
            ...mergedEpisodes.map((e) => e.seasonNumber),
          ])
        ).sort((a, b) => a - b);

        const merged: MediaTitleItem = {
          ...item,
          ...(enriched || {}),
          id: item.id,
          posterUrl: item.posterUrl || enriched?.posterUrl || '',
          heroBannerUrl: item.heroBannerUrl || enriched?.heroBannerUrl || '',
          logoUrl: item.logoUrl || enriched?.logoUrl || '',
          episodes: mergedEpisodes,
          seasonNumbers: mergedSeasons.length > 0 ? mergedSeasons : item.seasonNumbers,
          loadedSeasons: mergedLoaded.length > 0 ? mergedLoaded : item.loadedSeasons,
          addedAt: item.addedAt || enriched?.addedAt,
          detailsLoaded: true,
        };
        upsertLocalMovie(merged);
        await idbSaveMovie(merged);
      } catch {
        // Ignore gracefully; existing basic fields remain visible
      }
    },
    [upsertLocalMovie]
  );

  const handleLoadSeason = useCallback(
    async (item: MediaTitleItem, seasonNumber: number) => {
      if (!item.tmdbId || item.mediaType !== 'series') return;
      const alreadyHasEpisodes = (item.episodes || []).some(
        (e) => e.seasonNumber === seasonNumber
      );
      if (alreadyHasEpisodes || item.loadedSeasons?.includes(seasonNumber)) return;

      try {
        const updatedEpisodes = await fetchTmdbSeasonEpisodes(
          item.tmdbId,
          item.id,
          seasonNumber,
          item.posterUrl || item.heroBannerUrl,
          item.episodes || []
        );

        const nextLoadedSeasons = Array.from(
          new Set([...(item.loadedSeasons || []), seasonNumber])
        ).sort((a, b) => a - b);

        const nextSeasonNumbers = Array.from(
          new Set([
            ...(item.seasonNumbers || []),
            seasonNumber,
            ...updatedEpisodes.map((e) => e.seasonNumber),
          ])
        ).sort((a, b) => a - b);

        const updatedItem: MediaTitleItem = {
          ...item,
          episodes: updatedEpisodes,
          seasonNumbers: nextSeasonNumbers,
          loadedSeasons: nextLoadedSeasons,
        };

        upsertLocalMovie(updatedItem);
        await idbSaveMovie(updatedItem);
      } catch {
        // Do not crash modal if season fetch fails
      }
    },
    [upsertLocalMovie]
  );

  const handleClearWatchHistory = useCallback(async () => {
    setIdbProgress({});
    setCloudProgress({});
    await Promise.all([idbClearAllProgress(), deleteAllWatchProgress(viewerId)]);
  }, [viewerId]);

  const handlePlay = useCallback(
    async (
      item: MediaTitleItem,
      explicitEpisode?: EpisodeItem | null,
      startOver = false,
      mode?: 'main' | 'trailer'
    ) => {
      let activeItem = item;
      let sortedEps = [...(activeItem.episodes || [])].sort(
        (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
      );

      // If series has 0 episodes in memory, lazily fetch cloud episodes or season 1 so Play always starts Episode 1
      if (activeItem.mediaType === 'series' && sortedEps.length === 0) {
        try {
          let loadedEps = await fetchPublicEpisodesForTitle(activeItem.id);
          if (loadedEps.length === 0 && activeItem.tmdbId) {
            loadedEps = await fetchTmdbSeasonEpisodes(
              activeItem.tmdbId,
              activeItem.id,
              1,
              activeItem.posterUrl || activeItem.heroBannerUrl
            );
          }
          if (loadedEps.length > 0) {
            const updatedItem: MediaTitleItem = {
              ...activeItem,
              episodes: loadedEps,
              detailsLoaded: true,
            };
            activeItem = updatedItem;
            upsertLocalMovie(updatedItem);
            void idbSaveMovie(updatedItem);
            sortedEps = [...loadedEps].sort(
              (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
            );
          }
        } catch {
          // Fall through to regular playback logic
        }
      }

      const prog = progressMap[activeItem.id];
      const progCompleted = Boolean(
        prog && isProgressWatched(prog.positionSeconds, prog.durationSeconds)
      );
      let targetEp: EpisodeItem | null = explicitEpisode ?? null;

      if (!targetEp && mode !== 'trailer' && activeItem.mediaType === 'series' && sortedEps.length > 0) {
        if (!startOver && prog?.episodeId) {
          const savedIdx = sortedEps.findIndex((e) => e.id === prog.episodeId);
          if (savedIdx >= 0) {
            targetEp =
              progCompleted && savedIdx + 1 < sortedEps.length
                ? sortedEps[savedIdx + 1]
                : sortedEps[savedIdx];
          }
        }
        if (!targetEp) {
          targetEp = sortedEps[0];
        }
      }

      const resolvedMode: 'main' | 'trailer' =
        mode ||
        (targetEp?.embedUrl || activeItem.embedUrl || activeItem.hasLocalVideoBlob
          ? 'main'
          : activeItem.trailerUrl
          ? 'trailer'
          : 'main');

      if (startOver && resolvedMode === 'main') {
        setIdbProgress((prev) => {
          const copy = { ...prev };
          delete copy[activeItem.id];
          return copy;
        });
        setCloudProgress((prev) => {
          const copy = { ...prev };
          delete copy[activeItem.id];
          return copy;
        });
        idbDeleteProgress(activeItem.id).catch(() => {});
        deleteWatchProgress(viewerId, activeItem.id).catch(() => {});
      }

      const canResume =
        resolvedMode === 'main' &&
        !startOver &&
        prog &&
        prog.positionSeconds > 5 &&
        !progCompleted &&
        (!targetEp || prog.episodeId === targetEp.id);

      const initialPos = canResume && prog ? prog.positionSeconds : 0;

      // Immediately record active movie or series episode so Continue Watching reliably reflects playback even on embeds
      if (resolvedMode === 'main') {
        if (activeItem.mediaType === 'series' && targetEp) {
          const alreadyCompletedTarget =
            !startOver && progCompleted && prog?.episodeId === targetEp.id;
          if (!alreadyCompletedTarget) {
            const epProg: WatchProgressItem = {
              titleId: activeItem.id,
              episodeId: targetEp.id,
              positionSeconds: initialPos,
              durationSeconds:
                canResume && prog?.durationSeconds ? prog.durationSeconds : 0,
              lastWatchedAt: Date.now(),
            };
            setIdbProgress((prev) => ({ ...prev, [activeItem.id]: epProg }));
            setCloudProgress((prev) => ({ ...prev, [activeItem.id]: epProg }));
            idbSaveProgress(epProg).catch(() => {});
            saveWatchProgress(viewerId, epProg).catch(() => {});
          }
        } else if (activeItem.mediaType === 'movie') {
          const alreadyCompletedMovie = !startOver && progCompleted;
          if (!alreadyCompletedMovie) {
            const parsedMovieDur = parseDurationLabelToSeconds(activeItem.durationLabel);
            const movieProg: WatchProgressItem = {
              titleId: activeItem.id,
              episodeId: '',
              positionSeconds: initialPos > 1 ? initialPos : 2,
              durationSeconds:
                canResume && prog?.durationSeconds
                  ? prog.durationSeconds
                  : parsedMovieDur || 5400,
              lastWatchedAt: Date.now(),
            };
            setIdbProgress((prev) => ({ ...prev, [activeItem.id]: movieProg }));
            setCloudProgress((prev) => ({ ...prev, [activeItem.id]: movieProg }));
            idbSaveProgress(movieProg).catch(() => {});
            saveWatchProgress(viewerId, movieProg).catch(() => {});
          }
        }
      }

      // If transitioning from detail modal straight into player, replace detail history entry with player
      if (selectedCardRef.current) {
        setSelectedCard(null);
        try {
          if (window.history.state?.splusLayer === 'detail') {
            window.history.replaceState({ splusLayer: 'player' }, '');
          } else {
            pushHistoryLayer('player');
          }
        } catch {
          // Ignore
        }
      } else if (!playingStateRef.current) {
        pushHistoryLayer('player');
      }

      setPlayingState({ title: activeItem, episode: targetEp, initialPos, mode: resolvedMode });
    },
    [progressMap, viewerId, pushHistoryLayer, upsertLocalMovie]
  );

  const handleSaveProgress = useCallback(
    (titleId: string, episodeId: string, positionSeconds: number, durationSeconds: number) => {
      if (isProgressWatched(positionSeconds, durationSeconds)) {
        // For series, when a non-final episode completes, auto-advance Continue Watching to the next episode
        const targetItem = catalogRef.current.find((m) => m.id === titleId);
        if (targetItem?.mediaType === 'series' && targetItem.episodes.length > 0 && episodeId) {
          const sortedEps = [...targetItem.episodes].sort(
            (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
          );
          const idx = sortedEps.findIndex((e) => e.id === episodeId);
          if (idx >= 0 && idx + 1 < sortedEps.length) {
            const nextEp = sortedEps[idx + 1];
            const queuedProg: WatchProgressItem = {
              titleId,
              episodeId: nextEp.id,
              positionSeconds: 0,
              durationSeconds: 0,
              lastWatchedAt: Date.now(),
            };
            setIdbProgress((prev) => ({ ...prev, [titleId]: queuedProg }));
            setCloudProgress((prev) => ({ ...prev, [titleId]: queuedProg }));
            idbSaveProgress(queuedProg).catch(() => {});
            saveWatchProgress(viewerId, queuedProg).catch((err) => console.error(err));
            return;
          }
        }

        // Persist completed status for finished movies & final series episodes so watched badges stay visible
        const completedDuration = Math.max(durationSeconds, positionSeconds, 100);
        const completedProg: WatchProgressItem = {
          titleId,
          episodeId,
          positionSeconds: completedDuration,
          durationSeconds: completedDuration,
          lastWatchedAt: Date.now(),
        };
        setIdbProgress((prev) => ({ ...prev, [titleId]: completedProg }));
        setCloudProgress((prev) => ({ ...prev, [titleId]: completedProg }));
        idbSaveProgress(completedProg).catch(() => {});
        saveWatchProgress(viewerId, completedProg).catch((err) => console.error(err));
        return;
      }

      const existing = progressMapRef.current[titleId];
      const existingCompleted = Boolean(
        existing && isProgressWatched(existing.positionSeconds, existing.durationSeconds)
      );
      if (
        existingCompleted &&
        (!episodeId || existing.episodeId === episodeId) &&
        positionSeconds < 15
      ) {
        return;
      }

      const prog: WatchProgressItem = {
        titleId,
        episodeId,
        positionSeconds,
        durationSeconds,
        lastWatchedAt: Date.now(),
      };
      setIdbProgress((prev) => ({ ...prev, [titleId]: prog }));
      setCloudProgress((prev) => ({ ...prev, [titleId]: prog }));
      idbSaveProgress(prog).catch(() => {});
      saveWatchProgress(viewerId, prog).catch((err) => console.error(err));
    },
    [viewerId]
  );

  const closeDetailModal = useCallback(() => {
    setSelectedCard(null);
    if (window.history.state?.splusLayer === 'detail') {
      suppressNextPopRef.current = true;
      window.history.back();
    }
  }, []);

  const handleClosePlayerUI = useCallback(() => {
    setPlayingState(null);
    setSelectedCard(null);
    setActivePage('home');
    if (
      window.history.state?.splusLayer === 'fullscreen' ||
      window.history.state?.splusLayer === 'player'
    ) {
      suppressNextPopRef.current = true;
      window.history.back();
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handlePlayerEnterFullscreen = useCallback(() => {
    if (window.history.state?.splusLayer !== 'fullscreen') {
      pushHistoryLayer('fullscreen');
    }
  }, [pushHistoryLayer]);

  const bannerError = storageError || tmdbError;

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-black text-white pb-24 md:pb-8 flex flex-col">
        {/* Header renders immediately on initial load */}
        <TopNav
          activePage={activePage}
          isOwnerAuthenticated={isOwnerAuthenticated}
          onNavigate={handleNavigate}
          onLockOwnerPortal={handleLockOwnerPortal}
        />

        <div className="flex-1">
          <AnimatePresence mode="wait">
            {activePage === 'home' && (
              <motion.main
                key="page-home"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.3, ease: EASE_CINEMA }}
              >
                {/* Hero renders immediately as skeleton while hydrating/syncing, or live hero titles as soon as available */}
                {isHydrating ? (
                  <HeroSkeleton />
                ) : (
                  <HeroShowcase
                    items={heroItems}
                    progressMap={progressMap}
                    isLoading={!tmdbSyncSettled && heroItems.length === 0}
                    onPlay={(item, startOver) => handlePlay(item, null, startOver)}
                    onMoreInfo={(item) => openDetailModal(item, `hero-more-${item.id}`)}
                    onCycleComplete={() => setHeroCycleOffset((c) => c + 1)}
                  />
                )}



                <div className="space-y-12 md:space-y-14 pt-10 md:pt-12">
                  {continueWatchingItems.length > 0 && (
                    <MediaShelf
                      shelfId="continue"
                      title="Continue Watching"
                      items={continueWatchingItems}
                      progressMap={progressMap}
                      isContinueWatching
                      onPlay={(item) => handlePlay(item)}
                      onSelect={openDetailModal}
                    />
                  )}

                  {/* Recently Added: updates live as soon as user uploads or auto-add saves */}
                  {recentlyAddedItems.length > 0 ? (
                    <MediaShelf
                      shelfId="recent"
                      title="Recently Added"
                      items={recentlyAddedItems}
                      progressMap={progressMap}
                      onPlay={(item) => handlePlay(item)}
                      onSelect={openDetailModal}
                    />
                  ) : isHydrating || !tmdbSyncSettled ? (
                    <MediaShelfSkeleton title="Recently Added" />
                  ) : null}

                  {topTenIndianItems.length > 0 ? (
                    <MediaShelf
                      shelfId="trending"
                      title="Top 10 in India"
                      items={topTenIndianItems}
                      progressMap={progressMap}
                      showRankNumbers
                      onPlay={(item) => handlePlay(item)}
                      onSelect={openDetailModal}
                    />
                  ) : isHydrating || !tmdbSyncSettled ? (
                    <MediaShelfSkeleton title="Top 10 in India" />
                  ) : null}

                  {movieItems.length > 0 ? (
                    <MediaShelf
                      shelfId="movies"
                      title="Movies"
                      items={movieItems}
                      progressMap={progressMap}
                      onPlay={(item) => handlePlay(item)}
                      onSelect={openDetailModal}
                    />
                  ) : isHydrating ? (
                    <MediaShelfSkeleton title="Movies" />
                  ) : null}

                  {seriesItems.length > 0 && (
                    <MediaShelf
                      shelfId="series"
                      title="Hindi Series & TV Shows"
                      items={seriesItems}
                      progressMap={progressMap}
                      onPlay={(item) => handlePlay(item)}
                      onSelect={openDetailModal}
                    />
                  )}

                  {!isHydrating && catalog.length === 0 && tmdbSyncSettled && (
                    <div className="max-w-[1440px] mx-auto px-5 md:px-14 py-12 text-center space-y-4">
                      <p className="text-sm text-zinc-400">
                        No saved movies yet and TMDB could not load titles.
                      </p>
                      <button
                        type="button"
                        onClick={handleRetryLoad}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[14px] bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Retry TMDB Sync</span>
                      </button>
                    </div>
                  )}
                </div>
              </motion.main>
            )}

            {activePage === 'series' && (
              <motion.main
                key="page-series"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.35, ease: EASE_CINEMA }}
              >
                <SeriesPortalPage
                  seriesItems={seriesItems}
                  progressMap={progressMap}
                  onPlay={(item) => handlePlay(item)}
                  onSelect={openDetailModal}
                  onToggleMyList={handleToggleMyList}
                  onGoHome={handleGoHomeShortcut}
                />
              </motion.main>
            )}

            {activePage === 'manage' && isOwnerAuthenticated && (
              <motion.main
                key="page-manage"
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={{ duration: 0.35, ease: EASE_CINEMA }}
              >
                <ManagePage
                  catalog={catalog}
                  editingInitialItem={editingInitialItem}
                  queueSnapshot={queueSnapshot}
                  autoUploadSnapshot={autoUploadSnapshot}
                  onGoHome={handleGoHomeShortcut}
                  onOpenAutoUploadPage={() => handleNavigate('autoupload')}
                  onClearEditingInitial={() => setEditingInitialItem(null)}
                  onSaveMovie={(item, isEdit) => handleSaveMovie(item, isEdit, true)}
                  onUploadTmdbMovie={handleUploadTmdbMovie}
                  onQueueTmdbHits={handleQueueTmdbHits}
                  onDeleteMovie={handleDeleteMovie}
                  onClearAllCatalog={handleClearAllCatalog}
                  onPurgeAutoUploaded={handlePurgeAutoUploaded}
                  onSaveHeroOrder={handleSaveHeroOrder}
                  onOpenSettings={() => setShowSettings(true)}
                  onSignOutOwner={handleLockOwnerPortal}
                />
              </motion.main>
            )}

            {activePage === 'autoupload' && isOwnerAuthenticated && (
              <motion.main
                key="page-autoupload"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                transition={{ duration: 0.32, ease: EASE_CINEMA }}
              >
                <AutoUploadPage
                  snapshot={autoUploadSnapshot}
                  seriesSnapshot={autoSeriesSnapshot}
                  catalog={catalog}
                  onStart={() => sequentialAutoUpload.start()}
                  onStop={() => sequentialAutoUpload.stop()}
                  onStartSeries={() => {
                    void sequentialAutoSeriesUpload.start();
                  }}
                  onStopSeries={() => {
                    void sequentialAutoSeriesUpload.stop();
                  }}
                  onSetMode={(mode) => sequentialAutoUpload.setMode(mode)}
                  onGoHome={handleGoHomeShortcut}
                  onBackToStudio={() => handleNavigate('manage')}
                  onSelectMovie={openDetailModal}
                  onSaveMissingPosterMovie={handleSaveAutoUploadedMovie}
                  onDismissMissingPoster={(tmdbId, markUploaded) =>
                    sequentialAutoUpload.dismissMissingPoster(tmdbId, markUploaded)
                  }
                  onDeleteMovie={handleDeleteMovie}
                  onDeleteAllAutoUploaded={handleDeleteAllAutoUploaded}
                />
              </motion.main>
            )}

            {activePage === 'search' && (
              <motion.main
                key="page-search"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.35, ease: EASE_CINEMA }}
              >
                <SearchPage
                  catalog={catalog}
                  progressMap={progressMap}
                  onPlay={(item) => handlePlay(item)}
                  onSelect={openDetailModal}
                  onUnlockOwnerPortal={handleUnlockOwnerPortal}
                  onClearWatchHistory={handleClearWatchHistory}
                  onAutoUploadMovie={async (item) => {
                    await handleSaveMovie(item, false, true);
                  }}
                  onGoHome={handleGoHomeShortcut}
                />
              </motion.main>
            )}

            {activePage === 'mylist' && (
              <motion.main
                key="page-mylist"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.35, ease: EASE_CINEMA }}
              >
                <MyListPage
                  items={myListItems}
                  progressMap={progressMap}
                  onPlay={(item) => handlePlay(item)}
                  onSelect={openDetailModal}
                  onRemoveFromMyList={handleToggleMyList}
                  onBrowseHome={handleGoHomeShortcut}
                />
              </motion.main>
            )}
          </AnimatePresence>
        </div>

        <Footer />

        <MobileTabBar
          activePage={activePage}
          isOwnerAuthenticated={isOwnerAuthenticated}
          onNavigate={handleNavigate}
        />

        <AnimatePresence>
          {activeDetailMovie && selectedCard && (
            <TitleDetailModal
              item={activeDetailMovie}
              layoutId={selectedCard.layoutId}
              progress={progressMap[activeDetailMovie.id]}
              isOwnerAuthenticated={isOwnerAuthenticated}
              onClose={closeDetailModal}
              onPlay={(item, ep, startOver, mode) => handlePlay(item, ep, startOver, mode)}
              onToggleMyList={handleToggleMyList}
              onEdit={(item) => {
                if (!isOwnerAuthenticated) return;
                setSelectedCard(null);
                setEditingInitialItem(item);
                handleNavigate('manage');
              }}
              onLoadSeason={handleLoadSeason}
              onEnrichDetails={handleEnrichDetails}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {isOwnerAuthenticated && showSettings && (
            <SettingsModal
              catalog={catalog}
              onClose={() => setShowSettings(false)}
            />
          )}
        </AnimatePresence>

        <OfflineIndicator />

        <AnimatePresence>
          {showSplash && (
            <StartupSplash
              isFirstOpen={isFirstOpen}
              posterUrls={catalog
                .map((item) => item.posterUrl || item.heroBannerUrl)
                .filter((url): url is string => Boolean(url))}
              onComplete={() => {
                try {
                  localStorage.setItem(FIRST_OPEN_INTRO_KEY, '1');
                } catch {
                  // Ignore storage restrictions
                }
                setShowSplash(false);
              }}
            />
          )}
        </AnimatePresence>

        {activePlayingTitle && playingState && (
          <CinemaPlayer
            titleItem={activePlayingTitle}
            activeEpisode={playingState.episode}
            playbackMode={playingState.mode}
            initialPositionSeconds={playingState.initialPos}
            backControlRef={playerBackControlRef}
            onEnterFullscreen={handlePlayerEnterFullscreen}
            onSelectEpisode={(ep) => {
              const prog = progressMap[activePlayingTitle.id];
              const isCompleted = Boolean(
                prog && isProgressWatched(prog.positionSeconds, prog.durationSeconds)
              );
              const epInitial =
                prog?.episodeId === ep.id && !isCompleted ? prog.positionSeconds : 0;

              const switchedProg: WatchProgressItem = {
                titleId: activePlayingTitle.id,
                episodeId: ep.id,
                positionSeconds: epInitial,
                durationSeconds:
                  prog?.episodeId === ep.id && !isCompleted ? prog.durationSeconds : 0,
                lastWatchedAt: Date.now(),
              };
              setIdbProgress((prev) => ({ ...prev, [activePlayingTitle.id]: switchedProg }));
              setCloudProgress((prev) => ({ ...prev, [activePlayingTitle.id]: switchedProg }));
              idbSaveProgress(switchedProg).catch(() => {});
              saveWatchProgress(viewerId, switchedProg).catch(() => {});

              setPlayingState({
                title: activePlayingTitle,
                episode: ep,
                initialPos: epInitial,
                mode: ep.embedUrl || activePlayingTitle.embedUrl ? 'main' : 'trailer',
              });
            }}
            onBackgroundEpisodeShift={(titleId, nextEp, positionSeconds, durationSeconds) => {
              const shiftedProg: WatchProgressItem = {
                titleId,
                episodeId: nextEp.id,
                positionSeconds,
                durationSeconds,
                lastWatchedAt: Date.now(),
              };
              setIdbProgress((prev) => ({ ...prev, [titleId]: shiftedProg }));
              idbSaveProgress(shiftedProg).catch(() => {});
              saveWatchProgress(viewerId, shiftedProg).catch((err) => console.error(err));
            }}
            onSaveProgress={handleSaveProgress}
            onClose={handleClosePlayerUI}
          />
        )}
      </div>
    </MotionConfig>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <TheaterApp />
    </ErrorBoundary>
  );
}
