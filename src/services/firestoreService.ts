import {
  collection,
  deleteDoc,
  doc,
  DocumentData,
  getDoc,
  getDocs,
  limit,
  query,
  Query,
  QueryDocumentSnapshot,
  QuerySnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  EpisodeItem,
  FIELD_LIMITS,
  generateSafeId,
  MediaTitleItem,
  QUALITY_BADGE_IDS,
  QualityBadgeId,
  sanitizeId,
  VideoSourceType,
  WatchProgressItem,
} from '../types/cinema';
import { detectSourceTypeFromUrl, extractUrlInput } from '../utils/streamUrl';
import {
  clampTickPct,
  clampTickSize,
  DEFAULT_WATCHED_TICK_SETTINGS,
  WatchedTickSettings,
} from './watchedTickSettings';

const PUBLIC_OWNER_ID = 'owner_2611';
const VIEWER_ID_KEY = 'splus_viewer_device_id_v1';
const QUOTA_COOLDOWN_KEY = 'splus_firestore_quota_cooldown_until_v1';
const CATALOG_SYNC_STAMP_KEY = 'splus_firestore_catalog_sync_ts_v1';
const CATALOG_SYNC_TTL_MS = 10 * 60 * 1000;
const QUOTA_COOLDOWN_MS = 30 * 60 * 1000;

export function isFirestoreQuotaError(error: unknown): boolean {
  if (!error) return false;
  const code = (error as { code?: unknown })?.code;
  if (code === 'resource-exhausted') return true;
  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();
  return (
    lower.includes('resource-exhausted') ||
    lower.includes('quota limit exceeded') ||
    lower.includes('quota exceeded')
  );
}

function isQuotaCooldownActive(): boolean {
  try {
    const raw = localStorage.getItem(QUOTA_COOLDOWN_KEY);
    if (!raw) return false;
    const until = Number(raw);
    return Number.isFinite(until) && until > Date.now();
  } catch {
    return false;
  }
}

function markQuotaCooldown(): void {
  try {
    localStorage.setItem(QUOTA_COOLDOWN_KEY, String(Date.now() + QUOTA_COOLDOWN_MS));
  } catch {
    // Ignore storage restriction
  }
}

export function getViewerDeviceId(): string {
  try {
    const existing = localStorage.getItem(VIEWER_ID_KEY);
    if (existing && FIELD_LIMITS.ID_PATTERN.test(existing)) {
      return existing;
    }
    const fresh = generateSafeId('viewer');
    localStorage.setItem(VIEWER_ID_KEY, fresh);
    return fresh;
  } catch {
    return 'viewer_default';
  }
}

function clampString(value: string, max: number): string {
  return (value ?? '').trim().slice(0, max);
}

function sanitizeImageOrUrl(raw: string, max: number): string {
  const trimmed = (raw ?? '').trim();
  if (trimmed.startsWith('data:image/')) {
    return trimmed.slice(0, max);
  }
  if (trimmed.startsWith('blob:')) {
    return '';
  }
  return clampString(extractUrlInput(trimmed), max);
}

function sanitizeVideoOrEmbedUrl(raw: string, max: number): string {
  const trimmed = (raw ?? '').trim();
  if (trimmed.startsWith('blob:')) {
    return '';
  }
  return clampString(extractUrlInput(trimmed), max);
}

function resolveSourceType(raw: unknown, url: string): VideoSourceType {
  if (url) {
    const detected = detectSourceTypeFromUrl(url);
    if (detected === 'youtube' || detected === 'vimeo' || detected === 'embed') {
      return detected;
    }
  }
  if (raw === 'file' || raw === 'vimeo' || raw === 'youtube' || raw === 'embed') {
    return raw;
  }
  return detectSourceTypeFromUrl(url);
}

function sanitizeQualityBadges(raw: unknown): QualityBadgeId[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<QualityBadgeId>();
  for (const entry of raw) {
    if (
      typeof entry === 'string' &&
      (QUALITY_BADGE_IDS as readonly string[]).includes(entry)
    ) {
      valid.add(entry as QualityBadgeId);
    }
  }
  return Array.from(valid).slice(0, 5);
}

function sanitizeTitlePayload(item: MediaTitleItem) {
  const cleanEmbed = sanitizeVideoOrEmbedUrl(item.embedUrl, FIELD_LIMITS.URL_MAX);
  const cleanTrailer = sanitizeVideoOrEmbedUrl(item.trailerUrl || '', FIELD_LIMITS.URL_MAX);
  const safeTmdbId =
    typeof item.tmdbId === 'number' && Number.isFinite(item.tmdbId) && item.tmdbId > 0
      ? Math.min(999999999, Math.round(item.tmdbId))
      : 0;
  const safeVote =
    typeof item.voteAverage === 'number' && Number.isFinite(item.voteAverage)
      ? Math.min(10, Math.max(0, Number(item.voteAverage.toFixed(1))))
      : 0;

  return {
    ownerId: PUBLIC_OWNER_ID,
    visibility: 'public' as const,
    title: clampString(item.title || 'Untitled', FIELD_LIMITS.TITLE_MAX) || 'Untitled',
    mediaType: item.mediaType === 'series' ? 'series' : 'movie',
    sourceType: resolveSourceType(item.sourceType, cleanEmbed),
    heroBannerUrl: sanitizeImageOrUrl(item.heroBannerUrl, FIELD_LIMITS.HERO_DATA_MAX),
    posterUrl: sanitizeImageOrUrl(item.posterUrl, FIELD_LIMITS.POSTER_DATA_MAX),
    logoUrl: sanitizeImageOrUrl(item.logoUrl, FIELD_LIMITS.LOGO_DATA_MAX),
    embedUrl: cleanEmbed,
    trailerUrl: cleanTrailer,
    synopsis: clampString(item.synopsis, FIELD_LIMITS.SYNOPSIS_MAX),
    genre: clampString(item.genre, FIELD_LIMITS.GENRE_MAX),
    releaseYear: clampString(item.releaseYear, FIELD_LIMITS.YEAR_MAX),
    releaseDate: clampString(item.releaseDate || '', FIELD_LIMITS.RELEASE_DATE_MAX),
    durationLabel: clampString(item.durationLabel, FIELD_LIMITS.DURATION_MAX),
    maturityRating: clampString(item.maturityRating, FIELD_LIMITS.RATING_MAX),
    cast: clampString(item.cast, FIELD_LIMITS.CAST_MAX),
    director: clampString(item.director, FIELD_LIMITS.DIRECTOR_MAX),
    featuredInHero: Boolean(item.featuredInHero),
    heroOrder: Math.min(99, Math.max(0, Math.round(Number(item.heroOrder) || 0))),
    isTrending: Boolean(item.isTrending),
    isNew: Boolean(item.isNew),
    inMyList: Boolean(item.inMyList),
    tmdbId: safeTmdbId,
    isIndian: Boolean(item.isIndian),
    voteAverage: safeVote,
    qualityBadges: sanitizeQualityBadges(item.qualityBadges),
    isUserAdded: Boolean(item.isUserAdded),
    isAutoUploaded: Boolean(item.isAutoUploaded),
  };
}

function sanitizeEpisodePayload(ep: EpisodeItem, titleId: string) {
  const safeSeason = Math.min(
    FIELD_LIMITS.SEASON_MAX,
    Math.max(FIELD_LIMITS.SEASON_MIN, Math.round(Number(ep.seasonNumber) || 1))
  );
  const safeEpisodeNum = Math.min(
    FIELD_LIMITS.EPISODE_MAX,
    Math.max(FIELD_LIMITS.EPISODE_MIN, Math.round(Number(ep.episodeNumber) || 1))
  );
  const cleanEmbed = clampString(extractUrlInput(ep.embedUrl), FIELD_LIMITS.URL_MAX);

  return {
    ownerId: PUBLIC_OWNER_ID,
    visibility: 'public' as const,
    titleId: sanitizeId(titleId),
    sourceType: resolveSourceType(ep.sourceType, cleanEmbed),
    seasonNumber: safeSeason,
    episodeNumber: safeEpisodeNum,
    episodeTitle:
      clampString(ep.episodeTitle || `Episode ${safeEpisodeNum}`, FIELD_LIMITS.EPISODE_TITLE_MAX) ||
      `Episode ${safeEpisodeNum}`,
    embedUrl: cleanEmbed || 'about:blank',
    thumbnailUrl: sanitizeImageOrUrl(ep.thumbnailUrl, FIELD_LIMITS.THUMB_DATA_MAX),
    durationLabel: clampString(ep.durationLabel, FIELD_LIMITS.DURATION_MAX),
    synopsis: clampString(ep.synopsis, FIELD_LIMITS.EPISODE_SYNOPSIS_MAX),
  };
}

export function clearCatalogSyncStamp(): void {
  try {
    sessionStorage.removeItem(CATALOG_SYNC_STAMP_KEY);
  } catch {
    // Ignore storage restrictions
  }
}

export function subscribePublicCatalog(
  onTitles: (titles: MediaTitleItem[]) => void
): () => void {
  if (!db || isQuotaCooldownActive()) {
    return () => {};
  }
  const firestore = db;
  const titlesPath = 'titles';
  let cancelled = false;

  // Throttle redundant Firestore catalog reads on rapid reloads (serve from IndexedDB cache within TTL)
  try {
    const lastSyncRaw = sessionStorage.getItem(CATALOG_SYNC_STAMP_KEY);
    if (lastSyncRaw && Date.now() - Number(lastSyncRaw) < CATALOG_SYNC_TTL_MS) {
      return () => {};
    }
  } catch {
    // Ignore sessionStorage restrictions
  }

  const hydrateDoc = (docSnap: { id: string; data: () => Record<string, unknown> }): MediaTitleItem => {
    const data = docSnap.data();
    const titleId = docSnap.id;
    const isSeries = data.mediaType === 'series';
    const rawEmbed = String(data.embedUrl || '');
    const tmdbNum = Number(data.tmdbId) || 0;
    const voteNum = Number(data.voteAverage) || 0;
    const updatedAtObj = data.updatedAt as { toMillis?: () => number } | undefined;
    const createdAtObj = data.createdAt as { toMillis?: () => number } | undefined;
    const addedTs = updatedAtObj?.toMillis
      ? updatedAtObj.toMillis()
      : createdAtObj?.toMillis
      ? createdAtObj.toMillis()
      : undefined;

    return {
      id: titleId,
      ownerId: String(data.ownerId || PUBLIC_OWNER_ID),
      visibility: 'public',
      title: String(data.title || 'Untitled'),
      mediaType: isSeries ? 'series' : 'movie',
      sourceType: resolveSourceType(
        data.sourceType as MediaTitleItem['sourceType'],
        rawEmbed
      ),
      heroBannerUrl: String(data.heroBannerUrl || ''),
      posterUrl: String(data.posterUrl || ''),
      logoUrl: String(data.logoUrl || ''),
      embedUrl: rawEmbed,
      trailerUrl: String(data.trailerUrl || ''),
      synopsis: String(data.synopsis || ''),
      genre: String(data.genre || ''),
      releaseYear: String(data.releaseYear || ''),
      releaseDate: String(data.releaseDate || ''),
      durationLabel: String(data.durationLabel || ''),
      maturityRating: String(data.maturityRating || ''),
      cast: String(data.cast || ''),
      director: String(data.director || ''),
      featuredInHero: Boolean(data.featuredInHero),
      heroOrder: Number(data.heroOrder) || 0,
      isTrending: Boolean(data.isTrending),
      isNew: Boolean(data.isNew),
      inMyList: Boolean(data.inMyList),
      tmdbId: tmdbNum > 0 ? tmdbNum : undefined,
      isIndian: Boolean(data.isIndian),
      voteAverage: voteNum > 0 ? voteNum : undefined,
      qualityBadges: sanitizeQualityBadges(data.qualityBadges),
      isUserAdded: Boolean(data.isUserAdded),
      isAutoUploaded: Boolean(data.isAutoUploaded),
      seasonNumbers: undefined,
      loadedSeasons: undefined,
      // Movies with synopsis are complete; series episodes load lazily on-demand to preserve read quota
      detailsLoaded: Boolean(data.synopsis && !isSeries),
      episodes: [],
      addedAt: addedTs,
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
    };
  };

  // Use bounded one-time getDocs instead of continuous fan-out onSnapshot listeners to stay well within free-tier quota
  const loadBoundedCatalog = async () => {
    try {
      const qMovies = query(
        collection(firestore, titlesPath),
        where('visibility', '==', 'public'),
        where('mediaType', '==', 'movie'),
        limit(160)
      );
      const qSeries = query(
        collection(firestore, titlesPath),
        where('visibility', '==', 'public'),
        where('mediaType', '==', 'series'),
        limit(60)
      );

      const [moviesSnap, seriesSnap] = await Promise.all([getDocs(qMovies), getDocs(qSeries)]);
      if (cancelled) return;

      const mergedMap = new Map<string, MediaTitleItem>();
      for (const d of moviesSnap.docs) {
        const item = hydrateDoc(d);
        mergedMap.set(item.id, item);
      }
      for (const d of seriesSnap.docs) {
        const item = hydrateDoc(d);
        mergedMap.set(item.id, item);
      }

      try {
        sessionStorage.setItem(CATALOG_SYNC_STAMP_KEY, String(Date.now()));
      } catch {
        // Ignore
      }

      onTitles(Array.from(mergedMap.values()));
    } catch (error) {
      if (isFirestoreQuotaError(error)) {
        markQuotaCooldown();
        return;
      }
      try {
        handleFirestoreError(error, OperationType.LIST, titlesPath);
      } catch {
        // Logged via handleFirestoreError
      }
    }
  };

  void loadBoundedCatalog();

  return () => {
    cancelled = true;
  };
}

export async function fetchPublicEpisodesForTitle(titleId: string): Promise<EpisodeItem[]> {
  if (!db || isQuotaCooldownActive()) return [];
  const safeTitleId = sanitizeId(titleId);
  const epPath = `titles/${safeTitleId}/episodes`;

  try {
    const q = query(
      collection(db, epPath),
      where('visibility', '==', 'public'),
      limit(150)
    );
    const snap = await getDocs(q);
    const episodes = snap.docs.map((d) => {
      const data = d.data();
      const epEmbed = String(data.embedUrl || '');
      return {
        id: d.id,
        titleId: safeTitleId,
        visibility: 'public' as const,
        sourceType: resolveSourceType(data.sourceType, epEmbed),
        seasonNumber: Number(data.seasonNumber) || 1,
        episodeNumber: Number(data.episodeNumber) || 1,
        episodeTitle: String(data.episodeTitle || 'Episode'),
        embedUrl: epEmbed,
        thumbnailUrl: String(data.thumbnailUrl || ''),
        durationLabel: String(data.durationLabel || ''),
        synopsis: String(data.synopsis || ''),
      };
    });
    return episodes.sort(
      (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
    );
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markQuotaCooldown();
    }
    return [];
  }
}

export async function saveTitleWithEpisodes(
  item: MediaTitleItem,
  knownInCloud = false
): Promise<void> {
  if (!db || isQuotaCooldownActive()) return;
  const firestore = db;
  const safeTitleId = sanitizeId(item.id);
  const docPath = `titles/${safeTitleId}`;
  const titleRef = doc(firestore, 'titles', safeTitleId);

  try {
    const basePayload = sanitizeTitlePayload(item);

    const updateFields = {
      visibility: basePayload.visibility,
      title: basePayload.title,
      mediaType: basePayload.mediaType,
      sourceType: basePayload.sourceType,
      heroBannerUrl: basePayload.heroBannerUrl,
      posterUrl: basePayload.posterUrl,
      logoUrl: basePayload.logoUrl,
      embedUrl: basePayload.embedUrl,
      trailerUrl: basePayload.trailerUrl,
      synopsis: basePayload.synopsis,
      genre: basePayload.genre,
      releaseYear: basePayload.releaseYear,
      releaseDate: basePayload.releaseDate,
      durationLabel: basePayload.durationLabel,
      maturityRating: basePayload.maturityRating,
      cast: basePayload.cast,
      director: basePayload.director,
      featuredInHero: basePayload.featuredInHero,
      heroOrder: basePayload.heroOrder,
      isTrending: basePayload.isTrending,
      isNew: basePayload.isNew,
      inMyList: basePayload.inMyList,
      tmdbId: basePayload.tmdbId,
      isIndian: basePayload.isIndian,
      voteAverage: basePayload.voteAverage,
      qualityBadges: basePayload.qualityBadges,
      isUserAdded: basePayload.isUserAdded,
      isAutoUploaded: basePayload.isAutoUploaded,
      updatedAt: serverTimestamp(),
    };

    let docExisted = knownInCloud;
    if (knownInCloud) {
      try {
        await updateDoc(titleRef, updateFields);
        docExisted = true;
      } catch (updateErr) {
        const code = (updateErr as { code?: string })?.code;
        if (code === 'not-found') {
          docExisted = false;
          await setDoc(titleRef, {
            ...basePayload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          throw updateErr;
        }
      }
    } else {
      try {
        await setDoc(titleRef, {
          ...basePayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        docExisted = false;
      } catch (setErr) {
        const code = (setErr as { code?: string })?.code;
        // Doc already exists with an existing createdAt; update existing document cleanly
        if (code === 'permission-denied' || code === 'already-exists') {
          await updateDoc(titleRef, updateFields);
          docExisted = true;
        } else {
          throw setErr;
        }
      }
    }
    clearCatalogSyncStamp();

    const existingEpisodes =
      docExisted && (knownInCloud || item.mediaType === 'series' || item.episodes.length > 0)
        ? await fetchPublicEpisodesForTitle(safeTitleId)
        : ([] as EpisodeItem[]);

    const hasIncomingEpisodes = item.episodes.some((ep) => ep.embedUrl.trim().length > 0);
    if (!hasIncomingEpisodes && existingEpisodes.length === 0) {
      return;
    }

    const incomingEpIds = new Set(item.episodes.map((e) => sanitizeId(e.id)));
    const MAX_BATCH_OPS = 400;
    let batch = writeBatch(firestore);
    let ops = 0;

    const flushBatchIfNeeded = async (force = false) => {
      if ((force && ops > 0) || ops >= MAX_BATCH_OPS) {
        await batch.commit();
        batch = writeBatch(firestore);
        ops = 0;
      }
    };

    for (const oldEp of existingEpisodes) {
      if (!incomingEpIds.has(oldEp.id)) {
        batch.delete(doc(firestore, 'titles', safeTitleId, 'episodes', oldEp.id));
        ops++;
        await flushBatchIfNeeded();
      }
    }

    for (const ep of item.episodes) {
      if (!ep.embedUrl.trim()) continue;
      const safeEpId = sanitizeId(ep.id);
      const epRef = doc(firestore, 'titles', safeTitleId, 'episodes', safeEpId);
      const epPayload = sanitizeEpisodePayload(ep, safeTitleId);
      const alreadyExists = existingEpisodes.some((old) => old.id === safeEpId);

      if (!alreadyExists) {
        batch.set(epRef, {
          ...epPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(epRef, {
          visibility: epPayload.visibility,
          sourceType: epPayload.sourceType,
          seasonNumber: epPayload.seasonNumber,
          episodeNumber: epPayload.episodeNumber,
          episodeTitle: epPayload.episodeTitle,
          embedUrl: epPayload.embedUrl,
          thumbnailUrl: epPayload.thumbnailUrl,
          durationLabel: epPayload.durationLabel,
          synopsis: epPayload.synopsis,
          updatedAt: serverTimestamp(),
        });
      }
      ops++;
      await flushBatchIfNeeded();
    }

    await flushBatchIfNeeded(true);
    // Touch parent document so timestamp stays fresh
    await updateDoc(titleRef, { updatedAt: serverTimestamp() }).catch(() => {});
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markQuotaCooldown();
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function updateHeroOrderBatch(
  updates: { id: string; featuredInHero: boolean; heroOrder: number }[]
): Promise<void> {
  if (!db || isQuotaCooldownActive()) return;
  const firestore = db;
  try {
    const batch = writeBatch(firestore);
    let ops = 0;
    for (const u of updates) {
      const safeId = sanitizeId(u.id);
      batch.update(doc(firestore, 'titles', safeId), {
        featuredInHero: Boolean(u.featuredInHero),
        heroOrder: Math.min(99, Math.max(0, Math.round(u.heroOrder))),
        updatedAt: serverTimestamp(),
      });
      ops++;
    }
    if (ops > 0) {
      await batch.commit();
    }
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markQuotaCooldown();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, 'titles');
  }
}

export async function toggleTitleMyList(titleId: string, inMyList: boolean): Promise<void> {
  if (!db || isQuotaCooldownActive()) return;
  const safeTitleId = sanitizeId(titleId);
  try {
    await updateDoc(doc(db, 'titles', safeTitleId), {
      inMyList: Boolean(inMyList),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markQuotaCooldown();
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, `titles/${safeTitleId}`);
  }
}

export async function deleteTitleWithEpisodes(
  titleId: string,
  knownEpisodeIds?: string[]
): Promise<void> {
  if (!db || isQuotaCooldownActive()) return;
  const firestore = db;
  const safeTitleId = sanitizeId(titleId);
  const path = `titles/${safeTitleId}`;
  try {
    const episodes =
      knownEpisodeIds && knownEpisodeIds.length > 0
        ? knownEpisodeIds.map((id) => ({ id }))
        : await fetchPublicEpisodesForTitle(safeTitleId);

    if (episodes.length > 0) {
      const MAX_BATCH_OPS = 400;
      for (let i = 0; i < episodes.length; i += MAX_BATCH_OPS) {
        const chunk = episodes.slice(i, i + MAX_BATCH_OPS);
        const batch = writeBatch(firestore);
        for (const ep of chunk) {
          batch.delete(doc(firestore, 'titles', safeTitleId, 'episodes', sanitizeId(ep.id)));
        }
        await batch.commit();
      }
    }
    await deleteDoc(doc(firestore, 'titles', safeTitleId));
    clearCatalogSyncStamp();
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markQuotaCooldown();
      return;
    }
    const code = (error as { code?: string })?.code;
    if (code === 'not-found') {
      return;
    }
    try {
      handleFirestoreError(error, OperationType.DELETE, path);
    } catch {
      // Logged via handleFirestoreError; do not block local deletion
    }
  }
}

export async function deleteTitlesBatch(
  items: { id: string; mediaType?: string; episodeIds?: string[] }[]
): Promise<void> {
  if (!db || isQuotaCooldownActive() || items.length === 0) return;
  const firestore = db;

  try {
    // Delete known episode subcollection docs for series first in batches
    const epRefs: { titleId: string; epId: string }[] = [];
    for (const item of items) {
      if (item.mediaType === 'series' && item.episodeIds && item.episodeIds.length > 0) {
        const safeTitleId = sanitizeId(item.id);
        for (const epId of item.episodeIds) {
          epRefs.push({ titleId: safeTitleId, epId: sanitizeId(epId) });
        }
      }
    }

    const MAX_BATCH_OPS = 400;
    for (let i = 0; i < epRefs.length; i += MAX_BATCH_OPS) {
      if (isQuotaCooldownActive()) return;
      const chunk = epRefs.slice(i, i + MAX_BATCH_OPS);
      const batch = writeBatch(firestore);
      for (const ref of chunk) {
        batch.delete(doc(firestore, 'titles', ref.titleId, 'episodes', ref.epId));
      }
      await batch.commit();
    }

    for (let i = 0; i < items.length; i += MAX_BATCH_OPS) {
      if (isQuotaCooldownActive()) return;
      const chunk = items.slice(i, i + MAX_BATCH_OPS);
      const batch = writeBatch(firestore);
      for (const item of chunk) {
        batch.delete(doc(firestore, 'titles', sanitizeId(item.id)));
      }
      await batch.commit();
    }
    clearCatalogSyncStamp();
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markQuotaCooldown();
      return;
    }
    try {
      handleFirestoreError(error, OperationType.DELETE, 'titles');
    } catch {
      // Logged via handleFirestoreError; do not block local clear
    }
  }
}

/**
 * Queries Firestore `titles` directly and permanently deletes either all public docs
 * or all docs NOT explicitly protected in `keepIds` / `keepTmdbIds` (plus their episodes).
 */
export async function purgeTitlesFromFirestore(options?: {
  deleteAll?: boolean;
  deleteAllNonUserAdded?: boolean;
  targetIds?: Set<string>;
  targetTmdbIds?: Set<string>;
  keepIds?: Set<string>;
  keepTmdbIds?: Set<string>;
}): Promise<number> {
  if (!db || isQuotaCooldownActive()) return 0;
  const firestore = db;
  let totalDeleted = 0;

  try {
    let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
    const MAX_PAGES = 6;
    const PAGE_SIZE = 300;

    for (let page = 0; page < MAX_PAGES; page++) {
      if (isQuotaCooldownActive()) break;
      const q: Query<DocumentData> = cursor
        ? query(
            collection(firestore, 'titles'),
            where('visibility', '==', 'public'),
            startAfter(cursor),
            limit(PAGE_SIZE)
          )
        : query(
            collection(firestore, 'titles'),
            where('visibility', '==', 'public'),
            limit(PAGE_SIZE)
          );

      const snap: QuerySnapshot<DocumentData> = await getDocs(q);
      if (snap.empty) break;

      const toDelete: { id: string; mediaType: string }[] = [];
      for (const d of snap.docs) {
        const data = d.data();
        const docId = d.id;
        const tid = data.tmdbId ? String(Math.floor(Number(data.tmdbId))) : '';
        const mediaType = data.mediaType === 'series' ? 'series' : 'movie';

        if (options?.deleteAll) {
          toDelete.push({ id: docId, mediaType });
          continue;
        }

        const isProtectedByKeepList =
          Boolean(options?.keepIds?.has(docId)) ||
          Boolean(tid && options?.keepTmdbIds?.has(tid)) ||
          data.isUserAdded === true;

        if (isProtectedByKeepList && !data.isAutoUploaded && !docId.startsWith('starter_')) {
          continue;
        }

        const matchesTarget =
          Boolean(options?.deleteAllNonUserAdded && data.isUserAdded !== true) ||
          docId.startsWith('starter_') ||
          data.isAutoUploaded === true ||
          Boolean(options?.targetIds?.has(docId)) ||
          Boolean(tid && options?.targetTmdbIds?.has(tid));

        if (matchesTarget) {
          toDelete.push({ id: docId, mediaType });
        }
      }

      if (toDelete.length > 0) {
        const itemsWithEpisodes: { id: string; mediaType?: string; episodeIds?: string[] }[] = [];
        const CHUNK = 8;
        for (let i = 0; i < toDelete.length; i += CHUNK) {
          const slice = toDelete.slice(i, i + CHUNK);
          const resolved = await Promise.all(
            slice.map(async (t) => {
              if (t.mediaType === 'series') {
                const eps = await fetchPublicEpisodesForTitle(t.id);
                return {
                  id: t.id,
                  mediaType: t.mediaType,
                  episodeIds: eps.map((e) => e.id),
                };
              }
              return { id: t.id, mediaType: t.mediaType };
            })
          );
          itemsWithEpisodes.push(...resolved);
        }

        await deleteTitlesBatch(itemsWithEpisodes);
        totalDeleted += toDelete.length;
      }

      if (snap.docs.length < PAGE_SIZE) break;
      cursor = snap.docs[snap.docs.length - 1];
    }

    clearCatalogSyncStamp();
    return totalDeleted;
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markQuotaCooldown();
    }
    return totalDeleted;
  }
}

export function subscribeWatchProgress(
  viewerId: string,
  onProgress: (map: Record<string, WatchProgressItem>) => void
): () => void {
  if (!db || isQuotaCooldownActive()) return () => {};
  const firestore = db;
  const safeViewerId = sanitizeId(viewerId);
  const path = 'watchProgress';
  let cancelled = false;

  const loadProgressOnce = async () => {
    try {
      const q = query(collection(firestore, path), where('ownerId', '==', safeViewerId), limit(150));
      const snapshot = await getDocs(q);
      if (cancelled) return;
      const result: Record<string, WatchProgressItem> = {};
      for (const d of snapshot.docs) {
        const data = d.data();
        const titleId = String(data.titleId || '');
        if (titleId) {
          const ts = data.updatedAt?.toMillis ? data.updatedAt.toMillis() : Date.now();
          result[titleId] = {
            titleId,
            episodeId: String(data.episodeId || ''),
            positionSeconds: Number(data.positionSeconds) || 0,
            durationSeconds: Number(data.durationSeconds) || 0,
            lastWatchedAt: ts,
            updatedAt: data.updatedAt,
          };
        }
      }
      onProgress(result);
    } catch (error) {
      if (isFirestoreQuotaError(error)) {
        markQuotaCooldown();
      }
    }
  };

  void loadProgressOnce();

  return () => {
    cancelled = true;
  };
}

export async function saveWatchProgress(
  viewerId: string,
  progress: WatchProgressItem
): Promise<void> {
  if (!db || isQuotaCooldownActive()) return;
  const safeViewerId = sanitizeId(viewerId);
  const safeTitleId = sanitizeId(progress.titleId);
  const progressId = sanitizeId(`${safeViewerId}_${safeTitleId}`);
  const ref = doc(db, 'watchProgress', progressId);

  try {
    const payload = {
      ownerId: safeViewerId,
      titleId: safeTitleId,
      episodeId: clampString(progress.episodeId || '', FIELD_LIMITS.ID_MAX),
      positionSeconds: Math.max(0, Number(progress.positionSeconds) || 0),
      durationSeconds: Math.max(0, Number(progress.durationSeconds) || 0),
      updatedAt: serverTimestamp(),
    };

    await setDoc(ref, payload);
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markQuotaCooldown();
    }
  }
}

export async function deleteWatchProgress(viewerId: string, titleId: string): Promise<void> {
  if (!db || isQuotaCooldownActive()) return;
  const safeViewerId = sanitizeId(viewerId);
  const safeTitleId = sanitizeId(titleId);
  const progressId = sanitizeId(`${safeViewerId}_${safeTitleId}`);
  try {
    await deleteDoc(doc(db, 'watchProgress', progressId));
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markQuotaCooldown();
    }
  }
}

export async function deleteAllWatchProgress(viewerId: string): Promise<void> {
  if (!db || isQuotaCooldownActive()) return;
  const firestore = db;
  const safeViewerId = sanitizeId(viewerId);
  try {
    const q = query(
      collection(firestore, 'watchProgress'),
      where('ownerId', '==', safeViewerId),
      limit(100)
    );
    const snap = await getDocs(q);
    if (snap.empty) return;
    const batch = writeBatch(firestore);
    for (const d of snap.docs) {
      batch.delete(d.ref);
    }
    await batch.commit();
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markQuotaCooldown();
    }
  }
}

const STUDIO_SETTINGS_DOC_ID = 'watchedTickV5';

export async function fetchStudioTickSettings(): Promise<WatchedTickSettings | null> {
  if (!db || isQuotaCooldownActive()) return null;
  try {
    const snap = await getDoc(doc(db, 'appSettings', STUDIO_SETTINGS_DOC_ID));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      card: {
        enabled: typeof data.cardEnabled === 'boolean' ? data.cardEnabled : DEFAULT_WATCHED_TICK_SETTINGS.card.enabled,
        xPct: clampTickPct(Number(data.cardX), DEFAULT_WATCHED_TICK_SETTINGS.card.xPct),
        yPct: clampTickPct(Number(data.cardY), DEFAULT_WATCHED_TICK_SETTINGS.card.yPct),
        sizePx: clampTickSize(Number(data.cardSize), DEFAULT_WATCHED_TICK_SETTINGS.card.sizePx),
      },
      episode: {
        enabled: typeof data.episodeEnabled === 'boolean' ? data.episodeEnabled : DEFAULT_WATCHED_TICK_SETTINGS.episode.enabled,
        xPct: clampTickPct(Number(data.episodeX), DEFAULT_WATCHED_TICK_SETTINGS.episode.xPct),
        yPct: clampTickPct(Number(data.episodeY), DEFAULT_WATCHED_TICK_SETTINGS.episode.yPct),
        sizePx: clampTickSize(Number(data.episodeSize), DEFAULT_WATCHED_TICK_SETTINGS.episode.sizePx),
      },
      hero: {
        enabled: typeof data.heroEnabled === 'boolean' ? data.heroEnabled : DEFAULT_WATCHED_TICK_SETTINGS.hero.enabled,
        xPct: clampTickPct(Number(data.heroX), DEFAULT_WATCHED_TICK_SETTINGS.hero.xPct),
        yPct: clampTickPct(Number(data.heroY), DEFAULT_WATCHED_TICK_SETTINGS.hero.yPct),
        sizePx: clampTickSize(Number(data.heroSize), DEFAULT_WATCHED_TICK_SETTINGS.hero.sizePx),
      },
    };
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markQuotaCooldown();
    }
    return null;
  }
}

export async function saveStudioTickSettings(settings: WatchedTickSettings): Promise<void> {
  if (!db || isQuotaCooldownActive()) return;
  const ref = doc(db, 'appSettings', STUDIO_SETTINGS_DOC_ID);
  const fields = {
    cardEnabled: Boolean(settings.card.enabled),
    cardX: clampTickPct(settings.card.xPct, DEFAULT_WATCHED_TICK_SETTINGS.card.xPct),
    cardY: clampTickPct(settings.card.yPct, DEFAULT_WATCHED_TICK_SETTINGS.card.yPct),
    cardSize: clampTickSize(settings.card.sizePx, DEFAULT_WATCHED_TICK_SETTINGS.card.sizePx),
    episodeEnabled: Boolean(settings.episode.enabled),
    episodeX: clampTickPct(settings.episode.xPct, DEFAULT_WATCHED_TICK_SETTINGS.episode.xPct),
    episodeY: clampTickPct(settings.episode.yPct, DEFAULT_WATCHED_TICK_SETTINGS.episode.yPct),
    episodeSize: clampTickSize(settings.episode.sizePx, DEFAULT_WATCHED_TICK_SETTINGS.episode.sizePx),
    heroEnabled: Boolean(settings.hero.enabled),
    heroX: clampTickPct(settings.hero.xPct, DEFAULT_WATCHED_TICK_SETTINGS.hero.xPct),
    heroY: clampTickPct(settings.hero.yPct, DEFAULT_WATCHED_TICK_SETTINGS.hero.yPct),
    heroSize: clampTickSize(settings.hero.sizePx, DEFAULT_WATCHED_TICK_SETTINGS.hero.sizePx),
    updatedAt: serverTimestamp(),
  };

  try {
    try {
      await updateDoc(ref, fields);
    } catch (updateErr) {
      const code = (updateErr as { code?: string })?.code;
      if (code === 'not-found') {
        await setDoc(ref, {
          ownerId: PUBLIC_OWNER_ID,
          ...fields,
        });
      } else {
        throw updateErr;
      }
    }
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markQuotaCooldown();
    }
  }
}
