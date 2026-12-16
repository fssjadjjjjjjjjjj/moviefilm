import {
  buildCanonicalTmdbDocId,
  EpisodeItem,
  MediaTitleItem,
  MediaType,
  sanitizeId,
} from '../types/cinema';
import { idbGetSyncState, idbSaveSyncState } from './indexedDbService';
import { pickRandomQualityBadges } from './tmdbAutoUploadService';

export const TMDB_API_KEYS = [
  '4e44d9029b1270a757cddc766a1bcb63',
];
export let activeTmdbKeyIndex = 0;
export const TMDB_API_KEY = TMDB_API_KEYS[0];
const TMDB_BASE_URL = 'https://api.themoviedb.org/3';

export const TMDB_IMG = {
  poster: (path: string) => `https://image.tmdb.org/t/p/w342${path}`,
  backdrop: (path: string) => `https://image.tmdb.org/t/p/w1280${path}`,
  logo: (path: string) => `https://image.tmdb.org/t/p/w500${path}`,
  still: (path: string) => `https://image.tmdb.org/t/p/w342${path}`,
};

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SYNC_ROUNDS = 500;

export const TMDB_GENRE_MAP: Record<number, string> = {
  28: 'Action',
  12: 'Adventure',
  16: 'Animation',
  35: 'Comedy',
  80: 'Crime',
  99: 'Documentary',
  18: 'Drama',
  10751: 'Family',
  14: 'Fantasy',
  36: 'History',
  27: 'Horror',
  10402: 'Music',
  9648: 'Mystery',
  10749: 'Romance',
  878: 'Sci-Fi',
  10770: 'TV Movie',
  53: 'Thriller',
  10752: 'War',
  37: 'Western',
  10759: 'Action & Adventure',
  10762: 'Kids',
  10763: 'News',
  10764: 'Reality',
  10765: 'Sci-Fi & Fantasy',
  10766: 'Soap',
  10767: 'Talk',
  10768: 'War & Politics',
};

interface TmdbImageAsset {
  file_path: string;
  iso_639_1: string | null;
  width?: number;
  height?: number;
  aspect_ratio?: number;
  vote_average?: number;
  vote_count?: number;
}

interface TmdbVideoAsset {
  key: string;
  site: string;
  type: string;
  official?: boolean;
  iso_639_1?: string | null;
  name?: string;
}

interface TmdbRawDetail {
  id: number;
  title?: string;
  name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  original_language?: string;
  origin_country?: string[];
  production_countries?: { iso_3166_1: string }[];
  release_date?: string;
  first_air_date?: string;
  runtime?: number | null;
  episode_run_time?: number[];
  number_of_seasons?: number;
  seasons?: { season_number: number; episode_count: number; name?: string }[];
  vote_average?: number;
  popularity?: number;
  genres?: { id: number; name: string }[];
  adult?: boolean;
  created_by?: { name: string }[];
}

interface TmdbCreditsResponse {
  cast?: { name: string; order?: number }[];
  crew?: { name: string; job?: string }[];
}

interface TmdbImagesResponse {
  posters?: TmdbImageAsset[];
  backdrops?: TmdbImageAsset[];
  logos?: TmdbImageAsset[];
}

interface TmdbVideosResponse {
  results?: TmdbVideoAsset[];
}

interface TmdbListEntry {
  id: number;
  media_type?: string;
  title?: string;
  name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  original_language?: string;
  origin_country?: string[];
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  popularity?: number;
  genre_ids?: number[];
  adult?: boolean;
}

export interface TmdbSearchHit {
  tmdbId: number;
  mediaType: MediaType;
  title: string;
  releaseYear: string;
  posterUrl: string;
  overview: string;
  voteAverage: number;
}

export class TmdbHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'TmdbHttpError';
    this.status = status;
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function tmdbFetchJson<T>(
  endpoint: string,
  params: Record<string, string | number> = {},
  signal?: AbortSignal,
  rawQueryString?: string
): Promise<T> {
  let attempt = 0;
  const maxAttempts = Math.max(3, TMDB_API_KEYS.length);

  while (attempt < maxAttempts) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    attempt++;
    const currentKey = TMDB_API_KEYS[activeTmdbKeyIndex] || TMDB_API_KEYS[0];
    const url = new URL(`${TMDB_BASE_URL}${endpoint}`);
    url.searchParams.set('api_key', currentKey);
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, String(v));
    }
    const finalUrl = rawQueryString
      ? `${TMDB_BASE_URL}${endpoint}?api_key=${currentKey}&${rawQueryString}`
      : url.toString();

    try {
      const res = await fetch(finalUrl, { signal });

      if (res.status === 401 || res.status === 403) {
        // Try next key in the pool
        activeTmdbKeyIndex = (activeTmdbKeyIndex + 1) % TMDB_API_KEYS.length;
        continue;
      }

      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('Retry-After') || '2');
        const waitMs = Math.max(1000, retryAfter * 1000) + attempt * 350;
        await sleep(waitMs, signal);
        continue;
      }

      if (res.status >= 500 && attempt < maxAttempts) {
        await sleep(650 * Math.pow(2, attempt - 1), signal);
        continue;
      }

      if (!res.ok) {
        let serverMessage = `TMDB HTTP ${res.status}`;
        try {
          const errBody = (await res.json()) as { status_message?: string };
          if (errBody?.status_message) {
            serverMessage = `TMDB ${res.status}: ${errBody.status_message}`;
          }
        } catch {
          // Keep status fallback
        }
        throw new TmdbHttpError(res.status, serverMessage);
      }

      return (await res.json()) as T;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      if (
        err instanceof TmdbHttpError &&
        err.status >= 400 &&
        err.status < 500 &&
        err.status !== 401 &&
        err.status !== 403 &&
        err.status !== 429
      ) {
        throw err;
      }
      if (attempt >= maxAttempts) {
        throw err;
      }
      await sleep(600 * Math.pow(2, attempt - 1), signal);
    }
  }

  throw new Error(`TMDB request exhausted retries on ${endpoint}`);
}

function getLanguageRank(lang: string | null | undefined): number {
  if (lang === 'en') return 0;
  if (lang === 'hi') return 1;
  if (lang === null || lang === '' || lang === undefined) return 2;
  return 99;
}

function isPortraitImageAsset(img: TmdbImageAsset): boolean {
  if (typeof img.width === 'number' && typeof img.height === 'number' && img.width > 0 && img.height > 0) {
    return img.height > img.width;
  }
  if (typeof img.aspect_ratio === 'number' && img.aspect_ratio > 0) {
    return img.aspect_ratio < 1;
  }
  return true;
}

function pickBestAllowedImage(assets?: TmdbImageAsset[], portraitOnly = false): string | null {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  const allowed = assets.filter(
    (img) =>
      Boolean(img.file_path) &&
      getLanguageRank(img.iso_639_1) < 99 &&
      (!portraitOnly || isPortraitImageAsset(img))
  );
  if (allowed.length === 0) return null;

  allowed.sort((a, b) => {
    const langDiff = getLanguageRank(a.iso_639_1) - getLanguageRank(b.iso_639_1);
    if (langDiff !== 0) return langDiff;
    const voteDiff = (b.vote_average || 0) - (a.vote_average || 0);
    if (voteDiff !== 0) return voteDiff;
    return (b.vote_count || 0) - (a.vote_count || 0);
  });

  return allowed[0].file_path;
}

function getCleanBackdropLanguageRank(lang: string | null | undefined): number {
  if (lang === null || lang === '' || lang === undefined) return 0;
  if (lang === 'en') return 1;
  if (lang === 'hi') return 2;
  return 99;
}

function isWideLandscapeBackdrop(img: TmdbImageAsset): boolean {
  if (typeof img.width === 'number' && typeof img.height === 'number' && img.width > 0 && img.height > 0) {
    return img.width > img.height;
  }
  if (typeof img.aspect_ratio === 'number' && img.aspect_ratio > 0) {
    return img.aspect_ratio >= 1.4;
  }
  return true;
}

/**
 * Picks clean, text-free cinematic backdrops (iso_639_1 === null) first so hero banners
 * have no burned-in title typography and frame scenes/objects/subjects cleanly.
 */
function pickBestCleanBackdrop(assets?: TmdbImageAsset[]): string | null {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  const allowed = assets.filter(
    (img) =>
      Boolean(img.file_path) &&
      getCleanBackdropLanguageRank(img.iso_639_1) < 99 &&
      isWideLandscapeBackdrop(img)
  );
  if (allowed.length === 0) return null;

  allowed.sort((a, b) => {
    const langDiff = getCleanBackdropLanguageRank(a.iso_639_1) - getCleanBackdropLanguageRank(b.iso_639_1);
    if (langDiff !== 0) return langDiff;
    const hdA = (a.width || 0) >= 1280 ? 1 : 0;
    const hdB = (b.width || 0) >= 1280 ? 1 : 0;
    if (hdB !== hdA) return hdB - hdA;
    const voteDiff = (b.vote_average || 0) - (a.vote_average || 0);
    if (voteDiff !== 0) return voteDiff;
    return (b.vote_count || 0) - (a.vote_count || 0);
  });

  return allowed[0].file_path;
}

const cleanHeroBackdropCache = new Map<string, string | null>();

export async function fetchCleanTextlessHeroBanner(
  tmdbId: number,
  mediaType: MediaType,
  signal?: AbortSignal
): Promise<string | null> {
  if (!tmdbId || !Number.isFinite(tmdbId)) return null;
  const cacheKey = `${mediaType}:${tmdbId}`;
  if (cleanHeroBackdropCache.has(cacheKey)) {
    return cleanHeroBackdropCache.get(cacheKey) ?? null;
  }
  try {
    const endpoint = mediaType === 'series' ? `/tv/${tmdbId}/images` : `/movie/${tmdbId}/images`;
    const images = await tmdbFetchJson<TmdbImagesResponse>(
      endpoint,
      { include_image_language: 'null,en,hi' },
      signal
    );
    const textlessOnly = (images?.backdrops || []).filter(
      (img) =>
        Boolean(img.file_path) &&
        (img.iso_639_1 === null || img.iso_639_1 === '' || img.iso_639_1 === undefined) &&
        isWideLandscapeBackdrop(img)
    );
    const picked = pickBestCleanBackdrop(textlessOnly);
    const url = picked ? TMDB_IMG.backdrop(picked) : null;
    cleanHeroBackdropCache.set(cacheKey, url);
    return url;
  } catch {
    return null;
  }
}

/**
 * Logo priority: English first, then Hindi. If neither exists, return null so UI displays title text.
 */
function pickBestLogo(assets?: TmdbImageAsset[]): string | null {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  const allowed = assets.filter(
    (img) => Boolean(img.file_path) && (img.iso_639_1 === 'en' || img.iso_639_1 === 'hi')
  );
  if (allowed.length === 0) return null;

  allowed.sort((a, b) => {
    const langDiff = getLanguageRank(a.iso_639_1) - getLanguageRank(b.iso_639_1);
    if (langDiff !== 0) return langDiff;
    const voteDiff = (b.vote_average || 0) - (a.vote_average || 0);
    if (voteDiff !== 0) return voteDiff;
    return (b.vote_count || 0) - (a.vote_count || 0);
  });

  return allowed[0].file_path;
}

function pickBestYoutubeTrailerUrl(videos?: TmdbVideoAsset[]): string {
  if (!Array.isArray(videos) || videos.length === 0) return '';
  const youtubeClips = videos.filter(
    (v) => v.site?.toLowerCase() === 'youtube' && Boolean(v.key)
  );
  if (youtubeClips.length === 0) return '';

  const scoreClip = (v: TmdbVideoAsset) => {
    let typeScore = 40;
    if (v.type === 'Trailer' && v.official) typeScore = 0;
    else if (v.type === 'Trailer') typeScore = 10;
    else if (v.type === 'Teaser' && v.official) typeScore = 20;
    else if (v.type === 'Teaser') typeScore = 30;

    const langRank = getLanguageRank(v.iso_639_1);
    return typeScore + Math.min(langRank, 5);
  };

  youtubeClips.sort((a, b) => scoreClip(a) - scoreClip(b));
  return `https://www.youtube.com/watch?v=${youtubeClips[0].key}`;
}

export function isDateWithinLast90Days(dateStr?: string): boolean {
  if (!dateStr) return false;
  const ts = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(ts)) return false;
  const now = Date.now();
  return ts >= now - NINETY_DAYS_MS && ts <= now + SEVEN_DAYS_MS;
}

function formatRuntime(minutes?: number | null): string {
  if (!minutes || minutes <= 0) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

function isIndianOrigin(
  originCountries: string[],
  originalLanguage?: string,
  hintIndian = false
): boolean {
  return (
    hintIndian ||
    originCountries.includes('IN') ||
    originalLanguage === 'hi' ||
    originalLanguage === 'ta' ||
    originalLanguage === 'te' ||
    originalLanguage === 'ml' ||
    originalLanguage === 'bn' ||
    originalLanguage === 'mr' ||
    originalLanguage === 'pa' ||
    originalLanguage === 'kn'
  );
}

/**
 * Fast list-entry mapper used by Home discovery rows.
 * Avoids eager per-movie /credits and /images requests so rows appear rapidly;
 * full cast, runtime, logo & en/hi/null image refinement are fetched on popup open or add.
 */
function mapListEntryToMediaTitle(
  entry: TmdbListEntry,
  mediaType: MediaType,
  hintIndian: boolean,
  addedAt: number
): MediaTitleItem | null {
  if (!entry || !entry.id || !entry.poster_path) {
    return null;
  }

  // Never use Kannada default poster artwork from list results; wait for /images?include_image_language=en,hi,null if needed
  if (entry.original_language === 'kn') {
    return null;
  }

  const rawTitle = (mediaType === 'series' ? entry.name : entry.title) || 'Untitled';
  const releaseDate =
    (mediaType === 'series' ? entry.first_air_date : entry.release_date) || '';
  const releaseYear = releaseDate ? releaseDate.slice(0, 4) : '';
  const originCountries = Array.isArray(entry.origin_country)
    ? entry.origin_country.filter(Boolean)
    : hintIndian
    ? ['IN']
    : [];
  const isIndian = isIndianOrigin(originCountries, entry.original_language, hintIndian);

  const genres = (entry.genre_ids || [])
    .slice(0, 2)
    .map((gid) => TMDB_GENRE_MAP[gid])
    .filter(Boolean)
    .join(' · ');

  const voteAvg =
    typeof entry.vote_average === 'number' && Number.isFinite(entry.vote_average)
      ? Number(entry.vote_average.toFixed(1))
      : 0;

  const isNewRelease = isDateWithinLast90Days(releaseDate);

  return {
    id:
      mediaType === 'movie'
        ? sanitizeId(String(Math.floor(entry.id)))
        : buildCanonicalTmdbDocId(entry.id, mediaType),
    ownerId: 'owner_2611',
    visibility: 'public',
    title: rawTitle.slice(0, 160),
    mediaType,
    sourceType: mediaType === 'movie' ? 'embed' : 'youtube',
    heroBannerUrl: entry.backdrop_path ? TMDB_IMG.backdrop(entry.backdrop_path) : '',
    posterUrl: TMDB_IMG.poster(entry.poster_path),
    logoUrl: '',
    embedUrl:
      mediaType === 'movie'
        ? `https://bingeapi.st/embed/movie/${Math.floor(entry.id)}?bg=000000&title=0`
        : '',
    trailerUrl: '',
    synopsis: (entry.overview || '').slice(0, 1200),
    genre: genres || 'Cinema',
    releaseYear: releaseYear.slice(0, 16),
    releaseDate: releaseDate.slice(0, 32),
    durationLabel: '',
    maturityRating: entry.adult ? 'A' : mediaType === 'series' ? 'TV-14' : 'U/A',
    cast: '',
    director: '',
    featuredInHero: isIndian && isNewRelease,
    heroOrder: 99,
    isTrending: Boolean((entry.popularity || 0) > 25),
    isNew: isNewRelease,
    inMyList: false,
    tmdbId: entry.id,
    originCountries,
    isIndian,
    voteAverage: voteAvg > 0 ? voteAvg : undefined,
    popularity: entry.popularity || 0,
    qualityBadges: pickRandomQualityBadges(),
    seasonNumbers: undefined,
    loadedSeasons: [],
    episodes: [],
    addedAt,
    detailsLoaded: false,
  };
}

function buildEnrichedTitle(
  detail: TmdbRawDetail,
  credits: TmdbCreditsResponse | null,
  images: TmdbImagesResponse | null,
  videos: TmdbVideosResponse | null,
  mediaType: MediaType,
  hintIndian = false,
  existing?: MediaTitleItem
): MediaTitleItem | null {
  // Enforce portrait-only poster (en -> hi -> null) and reject missing/non-portrait posters
  let posterPath = pickBestAllowedImage(images?.posters, true);
  const hadExplicitImagesPosters = Boolean(images?.posters && images.posters.length > 0);
  if (!posterPath && detail.poster_path && !hadExplicitImagesPosters) {
    if (
      detail.original_language === 'en' ||
      detail.original_language === 'hi' ||
      detail.original_language !== 'kn'
    ) {
      posterPath = detail.poster_path;
    }
  }
  if (!posterPath && !existing?.posterUrl) {
    return null;
  }

  let backdropPath = pickBestCleanBackdrop(images?.backdrops);
  if (!backdropPath && detail.backdrop_path) {
    if (
      detail.original_language === 'en' ||
      detail.original_language === 'hi' ||
      !images?.backdrops?.length
    ) {
      backdropPath = detail.backdrop_path;
    }
  }

  const logoPath = pickBestLogo(images?.logos);

  const originCountries = Array.from(
    new Set([
      ...(detail.origin_country || []),
      ...(detail.production_countries || []).map((c) => c.iso_3166_1),
      ...(existing?.originCountries || []),
    ])
  ).filter(Boolean);

  const isIndian =
    isIndianOrigin(originCountries, detail.original_language, hintIndian) ||
    Boolean(existing?.isIndian);

  const rawTitle = (mediaType === 'series' ? detail.name : detail.title) || existing?.title || 'Untitled';
  const releaseDate =
    (mediaType === 'series' ? detail.first_air_date : detail.release_date) ||
    existing?.releaseDate ||
    '';
  const releaseYear = releaseDate ? releaseDate.slice(0, 4) : existing?.releaseYear || '';

  const castList = (credits?.cast || [])
    .slice(0, 8)
    .map((c) => c.name)
    .filter(Boolean)
    .join(', ');

  let director = '';
  if (mediaType === 'movie') {
    const dir = (credits?.crew || []).find((c) => c.job === 'Director');
    director = dir?.name || '';
  } else {
    director = (detail.created_by || [])
      .map((c) => c.name)
      .filter(Boolean)
      .slice(0, 2)
      .join(', ');
  }

  const genres = (detail.genres || [])
    .slice(0, 2)
    .map((g) => g.name)
    .join(' · ');

  const seasonNumbers =
    mediaType === 'series'
      ? (detail.seasons || [])
          .map((s) => s.season_number)
          .filter((n) => n >= 1 && n <= 99)
          .sort((a, b) => a - b)
      : existing?.seasonNumbers;

  const durationLabel =
    mediaType === 'movie'
      ? formatRuntime(detail.runtime)
      : detail.number_of_seasons
      ? `${detail.number_of_seasons} ${detail.number_of_seasons === 1 ? 'Season' : 'Seasons'}`
      : formatRuntime(detail.episode_run_time?.[0]);

  const voteAvg =
    typeof detail.vote_average === 'number' && Number.isFinite(detail.vote_average)
      ? Number(detail.vote_average.toFixed(1))
      : existing?.voteAverage || 0;

  const trailerUrl = pickBestYoutubeTrailerUrl(videos?.results) || existing?.trailerUrl || '';
  const isNewRelease = isDateWithinLast90Days(releaseDate);

  const canonicalKey =
    existing?.id ||
    (mediaType === 'movie'
      ? sanitizeId(String(Math.floor(detail.id)))
      : buildCanonicalTmdbDocId(detail.id, mediaType));

  return {
    ...(existing || {}),
    id: canonicalKey,
    ownerId: existing?.ownerId || 'owner_2611',
    visibility: 'public',
    title: rawTitle.slice(0, 160),
    mediaType,
    sourceType: existing?.embedUrl
      ? existing.sourceType
      : trailerUrl
      ? 'youtube'
      : existing?.sourceType || 'file',
    heroBannerUrl: existing?.heroBannerUrl?.startsWith('data:image/')
      ? existing.heroBannerUrl
      : backdropPath
      ? TMDB_IMG.backdrop(backdropPath)
      : existing?.heroBannerUrl || '',
    posterUrl: existing?.posterUrl?.startsWith('data:image/')
      ? existing.posterUrl
      : posterPath
      ? TMDB_IMG.poster(posterPath)
      : existing?.posterUrl || '',
    logoUrl: existing?.logoUrl?.startsWith('data:image/')
      ? existing.logoUrl
      : logoPath
      ? TMDB_IMG.logo(logoPath)
      : existing?.logoUrl || '',
    embedUrl: existing?.embedUrl || '',
    trailerUrl,
    synopsis: (detail.overview || existing?.synopsis || '').slice(0, 1200),
    genre: genres.slice(0, 80) || existing?.genre || 'Cinema',
    releaseYear: releaseYear.slice(0, 16),
    releaseDate: releaseDate.slice(0, 32),
    durationLabel: durationLabel.slice(0, 40) || existing?.durationLabel || '',
    maturityRating: detail.adult
      ? 'A'
      : existing?.maturityRating || (mediaType === 'series' ? 'TV-14' : 'U/A'),
    cast: (castList || existing?.cast || '').slice(0, 300),
    director: (director || existing?.director || '').slice(0, 160),
    featuredInHero: existing?.featuredInHero ?? (isIndian && isNewRelease),
    heroOrder: existing?.heroOrder ?? 99,
    isTrending: existing?.isTrending ?? Boolean((detail.popularity || 0) > 25),
    isNew: isNewRelease,
    inMyList: existing?.inMyList ?? false,
    tmdbId: detail.id,
    originCountries,
    isIndian,
    voteAverage: voteAvg > 0 ? voteAvg : undefined,
    popularity: detail.popularity || existing?.popularity || 0,
    qualityBadges:
      existing?.qualityBadges && existing.qualityBadges.length > 0
        ? existing.qualityBadges
        : pickRandomQualityBadges(),
    seasonNumbers,
    loadedSeasons: existing?.loadedSeasons || [],
    episodes: existing?.episodes || [],
    addedAt: existing?.addedAt || Date.now(),
    detailsLoaded: true,
  };
}

/**
 * Fetches full details (/movie/{id}), cast (/movie/{id}/credits),
 * images & logos (/movie/{id}/images?include_image_language=en,hi,null), and trailer (/movie/{id}/videos).
 * Called ONLY when a detail popup opens or when a title is explicitly added in Studio.
 */
export async function fetchTmdbTitleDetails(
  tmdbId: number,
  mediaType: MediaType,
  hintIndian = false,
  signal?: AbortSignal,
  existing?: MediaTitleItem
): Promise<MediaTitleItem | null> {
  const prefix = mediaType === 'series' ? `/tv/${tmdbId}` : `/movie/${tmdbId}`;

  const [detailRes, creditsRes, imagesRes, videosRes] = await Promise.allSettled([
    tmdbFetchJson<TmdbRawDetail>(prefix, {}, signal),
    tmdbFetchJson<TmdbCreditsResponse>(`${prefix}/credits`, {}, signal),
    tmdbFetchJson<TmdbImagesResponse>(
      `${prefix}/images`,
      { include_image_language: 'en,hi,null' },
      signal
    ),
    tmdbFetchJson<TmdbVideosResponse>(`${prefix}/videos`, {}, signal),
  ]);

  if (detailRes.status === 'rejected') {
    throw detailRes.reason;
  }

  return buildEnrichedTitle(
    detailRes.value,
    creditsRes.status === 'fulfilled' ? creditsRes.value : null,
    imagesRes.status === 'fulfilled' ? imagesRes.value : null,
    videosRes.status === 'fulfilled' ? videosRes.value : null,
    mediaType,
    hintIndian,
    existing
  );
}

/**
 * Explicit Movie Upload fetcher:
 * - Uses /movie/{id}, /movie/{id}/credits, /movie/{id}/images?include_image_language=en,hi,null
 * - Saves even if cast (/credits) or logo (/images) fails
 * - Enforces portrait poster; throws exact explanation if none exists
 * - Sets IndexedDB primary key `id` cleanly to String(tmdbId)
 */
export async function fetchTmdbMovieForUpload(
  tmdbId: number,
  options?: {
    embedUrl?: string;
    signal?: AbortSignal;
  }
): Promise<MediaTitleItem> {
  const [detailRes, creditsRes, imagesRes, videosRes] = await Promise.allSettled([
    tmdbFetchJson<TmdbRawDetail>(`/movie/${tmdbId}`, {}, options?.signal),
    tmdbFetchJson<TmdbCreditsResponse>(`/movie/${tmdbId}/credits`, {}, options?.signal),
    tmdbFetchJson<TmdbImagesResponse>(
      `/movie/${tmdbId}/images`,
      { include_image_language: 'en,hi,null' },
      options?.signal
    ),
    tmdbFetchJson<TmdbVideosResponse>(`/movie/${tmdbId}/videos`, {}, options?.signal),
  ]);

  if (detailRes.status === 'rejected') {
    const err = detailRes.reason;
    if (err instanceof TmdbHttpError && (err.status === 401 || err.status === 403)) {
      const serverRes = await fetch(`/api/tmdb-resolve/${Math.floor(tmdbId)}`, {
        signal: options?.signal,
      }).catch(() => null);
      if (serverRes?.ok) {
        const data = (await serverRes.json()) as {
          found?: boolean;
          title?: string;
          overview?: string;
          genre?: string;
          releaseYear?: string;
          durationLabel?: string;
          cast?: string;
          director?: string;
          posters?: string[];
          backgrounds?: string[];
          logos?: string[];
        };
        if (data?.found && data.title && data.posters?.[0]) {
          const optionalVideo = (options?.embedUrl || '').trim();
          return {
            id: sanitizeId(String(Math.floor(tmdbId))),
            ownerId: 'owner_2611',
            visibility: 'public',
            title: data.title.slice(0, 160),
            mediaType: 'movie',
            sourceType: optionalVideo ? 'embed' : 'file',
            heroBannerUrl: data.backgrounds?.[0] || data.posters[0],
            posterUrl: data.posters[0],
            logoUrl: data.logos?.[0] || '',
            embedUrl: optionalVideo,
            trailerUrl: '',
            synopsis: (data.overview || '').slice(0, 1200),
            genre: (data.genre || 'Cinema').slice(0, 80),
            releaseYear: (data.releaseYear || '2026').slice(0, 16),
            durationLabel: (data.durationLabel || '').slice(0, 40),
            maturityRating: 'PG-13',
            cast: (data.cast || '').slice(0, 300),
            director: (data.director || '').slice(0, 160),
            featuredInHero: false,
            heroOrder: 99,
            isTrending: true,
            isNew: true,
            inMyList: false,
            tmdbId: Math.floor(tmdbId),
            episodes: [],
            addedAt: Date.now(),
            detailsLoaded: true,
          };
        }
      }
    }
    throw err;
  }

  const detail = detailRes.value;
  const movieTitle = detail.title || detail.name || `TMDB #${tmdbId}`;
  const images = imagesRes.status === 'fulfilled' ? imagesRes.value : null;

  // Validate portrait poster explicitly so we can tell the owner the exact reason
  const posterFromImages = pickBestAllowedImage(images?.posters, true);
  const hasNonPortraitOnly =
    Boolean(images?.posters && images.posters.length > 0) && !posterFromImages;

  if (!posterFromImages && (!detail.poster_path || hasNonPortraitOnly)) {
    throw new Error(
      hasNonPortraitOnly
        ? `Cannot add "${movieTitle}": only non-portrait posters were returned by TMDB.`
        : `Cannot add "${movieTitle}": no portrait poster found on TMDB.`
    );
  }

  const built = buildEnrichedTitle(
    detail,
    creditsRes.status === 'fulfilled' ? creditsRes.value : null,
    images,
    videosRes.status === 'fulfilled' ? videosRes.value : null,
    'movie',
    false
  );

  if (!built || !built.posterUrl) {
    throw new Error(`Cannot add "${movieTitle}": no eligible portrait poster found on TMDB.`);
  }

  const optionalVideo = (options?.embedUrl || '').trim();
  return {
    ...built,
    id: sanitizeId(String(Math.floor(detail.id))),
    embedUrl: optionalVideo,
    sourceType: optionalVideo ? built.sourceType : built.trailerUrl ? 'youtube' : 'file',
    addedAt: Date.now(),
    detailsLoaded: true,
  };
}

interface TmdbSeasonResponse {
  season_number: number;
  episodes?: {
    id: number;
    episode_number: number;
    season_number: number;
    name?: string;
    overview?: string;
    still_path?: string | null;
    runtime?: number | null;
  }[];
}

export async function fetchTmdbSeasonEpisodes(
  tmdbId: number,
  titleDocId: string,
  seasonNumber: number,
  fallbackStillUrl = '',
  existingEpisodes: EpisodeItem[] = [],
  signal?: AbortSignal
): Promise<EpisodeItem[]> {
  const res = await tmdbFetchJson<TmdbSeasonResponse>(
    `/tv/${tmdbId}/season/${seasonNumber}`,
    {},
    signal
  );

  const safeTitleId = sanitizeId(titleDocId);
  const existingByNum = new Map<string, EpisodeItem>();
  for (const ep of existingEpisodes) {
    existingByNum.set(`${ep.seasonNumber}_${ep.episodeNumber}`, ep);
  }

  const fetched: EpisodeItem[] = (res.episodes || []).map((raw) => {
    const sNum = raw.season_number || seasonNumber;
    const epNum = raw.episode_number;
    const key = `${sNum}_${epNum}`;
    const existing = existingByNum.get(key);
    const id = existing?.id || sanitizeId(`s${sNum}_e${epNum}`);
    const defaultBingeUrl = `https://bingeapi.st/embed/tv/${tmdbId}/${sNum}/${epNum}?color=f7026d&theme=dark`;
    return {
      id,
      titleId: safeTitleId,
      sourceType: existing?.sourceType || 'embed',
      seasonNumber: sNum,
      episodeNumber: epNum,
      episodeTitle: (raw.name || `Episode ${epNum}`).slice(0, 180),
      embedUrl: existing?.embedUrl || defaultBingeUrl,
      thumbnailUrl: raw.still_path ? TMDB_IMG.still(raw.still_path) : fallbackStillUrl,
      durationLabel: formatRuntime(raw.runtime) || existing?.durationLabel || '',
      synopsis: (raw.overview || existing?.synopsis || '').slice(0, 800),
      visibility: 'public',
    };
  });

  const fetchedNumSet = new Set(fetched.map((e) => `${e.seasonNumber}_${e.episodeNumber}`));
  const preservedSameSeason = existingEpisodes.filter(
    (e) => e.seasonNumber === seasonNumber && !fetchedNumSet.has(`${e.seasonNumber}_${e.episodeNumber}`)
  );
  const otherSeasons = existingEpisodes.filter((e) => e.seasonNumber !== seasonNumber);
  return [...otherSeasons, ...fetched, ...preservedSameSeason].sort(
    (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
  );
}

/**
 * Uses /search/movie?api_key=KEY&query=NAME (encoded with encodeURIComponent).
 */
export async function searchTmdbTitles(
  queryText: string,
  signal?: AbortSignal
): Promise<TmdbSearchHit[]> {
  const clean = queryText.trim();
  if (!clean) return [];

  const encodedName = encodeURIComponent(clean);
  try {
    const movieData = await tmdbFetchJson<{ results?: TmdbListEntry[] }>(
      '/search/movie',
      {},
      signal,
      `query=${encodedName}&include_adult=false&page=1`
    );

    const hits: TmdbSearchHit[] = [];
    for (const r of movieData.results || []) {
      const dateStr = r.release_date || '';
      hits.push({
        tmdbId: r.id,
        mediaType: 'movie',
        title: r.title || 'Untitled',
        releaseYear: dateStr ? dateStr.slice(0, 4) : '',
        posterUrl: r.poster_path ? TMDB_IMG.poster(r.poster_path) : '',
        overview: r.overview || '',
        voteAverage: Number(r.vote_average) || 0,
      });
    }

    return hits.slice(0, 12);
  } catch (err) {
    if (err instanceof TmdbHttpError && (err.status === 401 || err.status === 403)) {
      const res = await fetch(
        `https://v3-cinemeta.strem.io/catalog/movie/top/search=${encodedName}.json`,
        { signal }
      ).catch(() => null);
      if (res?.ok) {
        const data = (await res.json()) as {
          metas?: {
            moviedb_id?: number;
            name?: string;
            releaseInfo?: string;
            year?: string | number;
            poster?: string;
            description?: string;
            imdbRating?: string;
          }[];
        };
        return (data.metas || [])
          .filter((m) => Number(m.moviedb_id) > 0 && m.poster)
          .slice(0, 12)
          .map((m) => ({
            tmdbId: Number(m.moviedb_id),
            mediaType: 'movie' as const,
            title: m.name || 'Untitled',
            releaseYear: String(m.year || m.releaseInfo || '').slice(0, 4),
            posterUrl: m.poster || '',
            overview: m.description || '',
            voteAverage: Number(m.imdbRating) || 0,
          }));
      }
    }
    throw err;
  }
}

function formatIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

interface SyncStageConfig {
  name: string;
  endpoint: string;
  mediaType: MediaType;
  hintIndian: boolean;
  buildParams: (page: number) => Record<string, string | number>;
}

function getSyncStages(): SyncStageConfig[] {
  const today = new Date();
  const ninetyDaysAgo = new Date(today.getTime() - NINETY_DAYS_MS);
  const todayIso = formatIsoDate(today);
  const pastIso = formatIsoDate(ninetyDaysAgo);

  return [
    {
      name: 'indian_latest_launched_movies',
      endpoint: '/discover/movie',
      mediaType: 'movie',
      hintIndian: true,
      buildParams: (page) => ({
        with_origin_country: 'IN',
        region: 'IN',
        sort_by: 'primary_release_date.desc',
        'primary_release_date.gte': pastIso,
        'primary_release_date.lte': todayIso,
        page,
      }),
    },
    {
      name: 'indian_recent_movies',
      endpoint: '/discover/movie',
      mediaType: 'movie',
      hintIndian: true,
      buildParams: (page) => ({
        with_origin_country: 'IN',
        region: 'IN',
        sort_by: 'popularity.desc',
        'primary_release_date.gte': pastIso,
        'primary_release_date.lte': todayIso,
        page,
      }),
    },
    {
      name: 'indian_popular_movies',
      endpoint: '/discover/movie',
      mediaType: 'movie',
      hintIndian: true,
      buildParams: (page) => ({
        with_origin_country: 'IN',
        region: 'IN',
        sort_by: 'popularity.desc',
        page,
      }),
    },
    {
      name: 'popular_movies',
      endpoint: '/movie/popular',
      mediaType: 'movie',
      hintIndian: false,
      buildParams: (page) => ({
        region: 'IN',
        page,
      }),
    },
    {
      name: 'indian_recent_tv',
      endpoint: '/discover/tv',
      mediaType: 'series',
      hintIndian: true,
      buildParams: (page) => ({
        with_origin_country: 'IN',
        sort_by: 'popularity.desc',
        'first_air_date.gte': pastIso,
        'first_air_date.lte': todayIso,
        page,
      }),
    },
    {
      name: 'indian_popular_tv',
      endpoint: '/discover/tv',
      mediaType: 'series',
      hintIndian: true,
      buildParams: (page) => ({
        with_origin_country: 'IN',
        sort_by: 'popularity.desc',
        page,
      }),
    },
    {
      name: 'popular_tv',
      endpoint: '/tv/popular',
      mediaType: 'series',
      hintIndian: false,
      buildParams: (page) => ({
        page,
      }),
    },
  ];
}

export interface BackgroundSyncHandle {
  stop: () => void;
}

interface CinemetaCatalogMeta {
  id?: string;
  imdb_id?: string;
  moviedb_id?: number;
  name?: string;
  type?: string;
  poster?: string;
  background?: string;
  logo?: string;
  description?: string;
  genre?: string[];
  genres?: string[];
  releaseInfo?: string;
  year?: string | number;
  released?: string;
  runtime?: string;
  cast?: string[];
  director?: string[];
  country?: string;
  imdbRating?: string;
  popularities?: { moviedb?: number; trakt?: number };
}

function mapCinemetaCatalogEntry(
  entry: CinemetaCatalogMeta,
  mediaType: MediaType,
  hintIndian: boolean,
  addedAt: number
): MediaTitleItem | null {
  const title = (entry.name || '').trim();
  const imdbId = (entry.imdb_id || entry.id || '').trim();
  const posterUrl =
    entry.poster || (imdbId ? `https://images.metahub.space/poster/medium/${imdbId}/img` : '');
  if (!title || !posterUrl) return null;

  const tmdbNum =
    typeof entry.moviedb_id === 'number' && entry.moviedb_id > 0 ? Math.floor(entry.moviedb_id) : 0;
  const docId = tmdbNum
    ? mediaType === 'movie'
      ? sanitizeId(String(tmdbNum))
      : buildCanonicalTmdbDocId(tmdbNum, mediaType)
    : sanitizeId(imdbId || `cm_${title}`);

  const releaseDate = entry.released ? entry.released.slice(0, 10) : '';
  const releaseYear = String(
    entry.year || entry.releaseInfo || (releaseDate ? releaseDate.slice(0, 4) : '')
  ).slice(0, 4);
  const countryLower = (entry.country || '').toLowerCase();
  const isIndian = hintIndian || countryLower.includes('india');
  const genres = (entry.genre || entry.genres || []).slice(0, 2).join(' · ') || 'Cinema';
  const voteNum = Number(entry.imdbRating) || 0;
  const pop = entry.popularities?.moviedb || entry.popularities?.trakt || 20;

  return {
    id: docId,
    ownerId: 'owner_2611',
    visibility: 'public',
    title: title.slice(0, 160),
    mediaType,
    sourceType: 'embed',
    heroBannerUrl:
      entry.background ||
      (imdbId ? `https://images.metahub.space/background/large/${imdbId}/img` : posterUrl),
    posterUrl,
    logoUrl:
      entry.logo || (imdbId ? `https://images.metahub.space/logo/medium/${imdbId}/img` : ''),
    embedUrl: tmdbNum ? `https://bingeapi.st/embed/${mediaType === 'series' ? 'tv' : 'movie'}/${tmdbNum}?bg=000000&title=0` : '',
    trailerUrl: '',
    synopsis: (entry.description || '').slice(0, 1200),
    genre: genres.slice(0, 80),
    releaseYear: releaseYear.slice(0, 16),
    releaseDate: releaseDate.slice(0, 32),
    durationLabel: (entry.runtime || '').slice(0, 40),
    maturityRating: mediaType === 'series' ? 'TV-14' : 'U/A',
    cast: Array.isArray(entry.cast) ? entry.cast.slice(0, 6).join(', ').slice(0, 300) : '',
    director: Array.isArray(entry.director) ? entry.director.slice(0, 2).join(', ').slice(0, 160) : '',
    featuredInHero: isIndian,
    heroOrder: 99,
    isTrending: pop > 20,
    isNew: isDateWithinLast90Days(releaseDate) || releaseYear === String(new Date().getFullYear()),
    inMyList: false,
    tmdbId: tmdbNum || undefined,
    originCountries: isIndian ? ['IN'] : [],
    isIndian,
    voteAverage: voteNum > 0 ? Number(voteNum.toFixed(1)) : undefined,
    popularity: pop,
    qualityBadges: pickRandomQualityBadges(),
    episodes: [],
    addedAt,
    detailsLoaded: true,
  };
}

async function runFallbackCatalogDiscovery(
  getExistingIds: () => Set<string>,
  enqueueItems: (items: MediaTitleItem[]) => void,
  signal: AbortSignal
): Promise<boolean> {
  const sources: { url: string; mediaType: MediaType; hintIndian: boolean }[] = [
    { url: 'https://v3-cinemeta.strem.io/catalog/movie/top/search=RRR.json', mediaType: 'movie', hintIndian: true },
    { url: 'https://v3-cinemeta.strem.io/catalog/movie/top/search=Kalki%202898.json', mediaType: 'movie', hintIndian: true },
    { url: 'https://v3-cinemeta.strem.io/catalog/movie/top/search=Jawan.json', mediaType: 'movie', hintIndian: true },
    { url: 'https://v3-cinemeta.strem.io/catalog/movie/top/search=Pushpa.json', mediaType: 'movie', hintIndian: true },
    { url: 'https://cinemeta-catalogs.strem.io/top/catalog/movie/top.json', mediaType: 'movie', hintIndian: false },
    { url: 'https://cinemeta-catalogs.strem.io/top/catalog/series/top.json', mediaType: 'series', hintIndian: false },
  ];

  let anySucceeded = false;
  for (const src of sources) {
    if (signal.aborted) return false;
    try {
      const res = await fetch(src.url, { signal });
      if (!res.ok) continue;
      const data = (await res.json()) as { metas?: CinemetaCatalogMeta[] };
      const metas = Array.isArray(data.metas) ? data.metas.slice(0, 24) : [];
      const existing = getExistingIds();
      const now = Date.now();
      const candidates: MediaTitleItem[] = [];

      for (let i = 0; i < metas.length; i++) {
        const mapped = mapCinemetaCatalogEntry(metas[i], src.mediaType, src.hintIndian, now + i);
        if (!mapped) continue;
        const tmdbKey = mapped.tmdbId ? sanitizeId(String(mapped.tmdbId)) : '';
        if (existing.has(mapped.id) || (tmdbKey && existing.has(tmdbKey))) continue;
        candidates.push(mapped);
        if (src.hintIndian && candidates.length >= 4) break;
      }

      if (candidates.length > 0 && !signal.aborted) {
        enqueueItems(candidates);
      }
      anySucceeded = true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return false;
    }
  }
  return anySucceeded;
}

export function startTmdbBackgroundSync(params: {
  getExistingIds: () => Set<string>;
  enqueueItems: (items: MediaTitleItem[]) => void;
  onSyncSettled?: (reason: 'complete' | 'error' | 'aborted', errorMessage?: string) => void;
}): BackgroundSyncHandle {
  const controller = new AbortController();
  const { signal } = controller;
  const stages = getSyncStages();

  const fetchFreshIndianLaunches = async () => {
    const today = new Date();
    const sixtyDaysAgo = new Date(today.getTime() - 60 * 24 * 60 * 60 * 1000);
    const todayIso = formatIsoDate(today);
    const pastIso = formatIsoDate(sixtyDaysAgo);

    const freshQueries: { endpoint: string; params: Record<string, string | number> }[] = [
      {
        endpoint: '/discover/movie',
        params: {
          with_origin_country: 'IN',
          region: 'IN',
          sort_by: 'primary_release_date.desc',
          'primary_release_date.gte': pastIso,
          'primary_release_date.lte': todayIso,
          'vote_count.gte': 1,
          page: 1,
        },
      },
      {
        endpoint: '/discover/movie',
        params: {
          with_original_language: 'hi',
          with_origin_country: 'IN',
          region: 'IN',
          sort_by: 'primary_release_date.desc',
          'primary_release_date.gte': pastIso,
          'primary_release_date.lte': todayIso,
          page: 1,
        },
      },
      {
        endpoint: '/movie/now_playing',
        params: {
          region: 'IN',
          page: 1,
        },
      },
    ];

    const existing = params.getExistingIds();
    const seen = new Set<number>();
    const latestCandidates: MediaTitleItem[] = [];
    const now = Date.now();

    const settled = await Promise.allSettled(
      freshQueries.map((q) =>
        tmdbFetchJson<{ results?: TmdbListEntry[] }>(q.endpoint, q.params, signal)
      )
    );

    let idxOffset = 0;
    for (const res of settled) {
      if (res.status !== 'fulfilled') continue;
      for (const entry of res.value.results || []) {
        if (!entry?.id || seen.has(entry.id) || !entry.poster_path) continue;
        seen.add(entry.id);
        const tmdbKey = sanitizeId(String(Math.floor(entry.id)));
        const canonicalId = buildCanonicalTmdbDocId(entry.id, 'movie');
        if (existing.has(tmdbKey) || existing.has(canonicalId)) continue;

        const mapped = mapListEntryToMediaTitle(entry, 'movie', true, now + idxOffset++);
        if (mapped && !existing.has(mapped.id)) {
          latestCandidates.push(mapped);
        }
      }
    }

    if (latestCandidates.length > 0 && !signal.aborted) {
      latestCandidates.sort((a, b) =>
        (b.releaseDate || '').localeCompare(a.releaseDate || '')
      );
      params.enqueueItems(latestCandidates.slice(0, 18));
    }
  };

  const run = async () => {
    try {
      await fetchFreshIndianLaunches();
    } catch {
      // Continue cleanly to persisted sync loop
    }

    const cursor = await idbGetSyncState();
    let round = Math.max(1, cursor.round || 1);
    let stageIndex = Math.max(0, Math.min(stages.length - 1, cursor.stageIndex || 0));
    let totalAdded = cursor.totalAdded || 0;
    let consecutiveErrors = 0;

    while (!signal.aborted && round <= MAX_SYNC_ROUNDS) {
      const stage = stages[stageIndex];
      try {
        const listRes = await tmdbFetchJson<{ results?: TmdbListEntry[] }>(
          stage.endpoint,
          stage.buildParams(round),
          signal
        );
        consecutiveErrors = 0;

        const entries = listRes.results || [];
        const existing = params.getExistingIds();
        const now = Date.now();
        const candidates: MediaTitleItem[] = [];

        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          const tmdbKey = sanitizeId(String(Math.floor(entry.id)));
          const canonicalId = buildCanonicalTmdbDocId(entry.id, stage.mediaType);
          if (existing.has(tmdbKey) || existing.has(canonicalId)) continue;

          const item = mapListEntryToMediaTitle(
            entry,
            stage.mediaType,
            stage.hintIndian,
            now + i
          );
          if (item && !existing.has(item.id)) {
            candidates.push(item);
          }
        }

        if (candidates.length > 0 && !signal.aborted) {
          params.enqueueItems(candidates);
          totalAdded += candidates.length;
        }

        stageIndex++;
        if (stageIndex >= stages.length) {
          stageIndex = 0;
          round++;
        }

        await idbSaveSyncState({
          round,
          stageIndex,
          itemOffset: 0,
          totalAdded,
          updatedAt: Date.now(),
        });

        await sleep(320, signal);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          params.onSyncSettled?.('aborted');
          return;
        }
        const message = err instanceof Error ? err.message : 'Unable to reach TMDB.';
        if (err instanceof TmdbHttpError && (err.status === 401 || err.status === 403)) {
          // TMDB key rejected -> seamlessly populate from Cinemeta & Indian catalog fallback with zero error banner
          const fallbackOk = await runFallbackCatalogDiscovery(
            params.getExistingIds,
            params.enqueueItems,
            signal
          );
          if (signal.aborted) {
            params.onSyncSettled?.('aborted');
            return;
          }
          params.onSyncSettled?.(fallbackOk ? 'complete' : 'error', fallbackOk ? undefined : message);
          return;
        }
        consecutiveErrors++;
        if (consecutiveErrors >= 3) {
          params.onSyncSettled?.('error', message);
          return;
        }
        await sleep(1600 * consecutiveErrors, signal).catch(() => {});
      }
    }

    if (!signal.aborted) {
      params.onSyncSettled?.('complete');
    }
  };

  void run();

  return {
    stop: () => controller.abort(),
  };
}
