import {
  buildCanonicalTmdbDocId,
  EpisodeItem,
  MediaTitleItem,
  QualityBadgeId,
} from '../types/cinema';
import { TMDB_API_KEYS } from './tmdbService';

export const TMDB_API_KEY = TMDB_API_KEYS[0];
export const TMDB_API_BASE = 'https://api.themoviedb.org/3';
export const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';

let autoUploadKeyIndex = 0;

export const DEFAULT_AI_QUALITY_BADGES: QualityBadgeId[] = ['4k', 'dolby_vision', 'dolby_atmos'];

export interface AiUploadProgressState {
  percent: number;
  stage: string;
  detail?: string;
  posterUrl?: string;
  bannerUrl?: string;
}

export interface AiAutoUploadResult {
  item: MediaTitleItem;
  tmdbId: string;
  embedUrl: string;
  logoFound: boolean;
  missingPoster: boolean;
  missingBackdrop: boolean;
  missingLogo: boolean;
  sourceUsed: 'tmdb' | 'thetvdb+web';
}

interface TmdbMovieDetails {
  id?: number;
  imdb_id?: string;
  title?: string;
  original_title?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  runtime?: number;
  genres?: { id: number; name: string }[];
  adult?: boolean;
  origin_country?: string[];
  production_countries?: { iso_3166_1?: string; name?: string }[];
  original_language?: string;
  vote_average?: number;
  popularity?: number;
}

const HINDI_LANGUAGE_CODE = 'hi';

export function isHindiMovieDetails(details: {
  origin_country?: string[];
  production_countries?: { iso_3166_1?: string }[];
  original_language?: string;
}): boolean {
  return (details.original_language || '').trim().toLowerCase() === HINDI_LANGUAGE_CODE;
}

export function isIndianMovieDetails(details: {
  origin_country?: string[];
  production_countries?: { iso_3166_1?: string }[];
  original_language?: string;
}): boolean {
  return isHindiMovieDetails(details);
}

interface TmdbCreditsResponse {
  cast?: { name?: string; order?: number }[];
  crew?: { name?: string; job?: string }[];
}

interface TmdbImageAsset {
  file_path?: string;
  iso_639_1?: string | null;
  vote_average?: number;
  vote_count?: number;
  aspect_ratio?: number;
  width?: number;
  height?: number;
}

interface TmdbImagesResponse {
  posters?: TmdbImageAsset[];
  backdrops?: TmdbImageAsset[];
  logos?: TmdbImageAsset[];
}

interface CinemetaMovieMeta {
  id?: string;
  imdb_id?: string;
  moviedb_id?: number | string;
  name?: string;
  description?: string;
  poster?: string;
  background?: string;
  logo?: string;
  genre?: string[];
  genres?: string[];
  year?: string | number;
  releaseInfo?: string;
  runtime?: string;
  cast?: string[];
  director?: string[];
  country?: string;
}

interface ITunesMovieResult {
  trackName?: string;
  longDescription?: string;
  shortDescription?: string;
  primaryGenreName?: string;
  releaseDate?: string;
  trackTimeMillis?: number;
  contentAdvisoryRating?: string;
  artistName?: string;
  artworkUrl100?: string;
}

interface TheTvdbLookupResponse {
  found?: boolean;
  thetvdbUrl?: string;
  title?: string;
  overview?: string;
  posters?: string[];
  backgrounds?: string[];
  logos?: string[];
}

interface ResolvedMovieMetadata {
  title: string;
  synopsis: string;
  genre: string;
  releaseYear: string;
  releaseDate?: string;
  durationLabel: string;
  maturityRating: string;
  cast: string;
  director: string;
  voteAverage?: number;
  popularity?: number;
  isIndian?: boolean;
  originCountries?: string[];
  posterCandidates: string[];
  backdropCandidates: string[];
  logoCandidates: string[];
}

/**
 * Extracts a numeric TMDB movie ID from raw digits, TMDB URL, or bingeapi.st URL.
 */
export function extractTmdbMovieId(rawInput: string): string | null {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return null;

  if (/^\d{1,10}$/.test(trimmed)) {
    return String(Number(trimmed));
  }

  const embedMatch = trimmed.match(/\/movie\/(\d{1,10})/i);
  if (embedMatch?.[1]) {
    return String(Number(embedMatch[1]));
  }

  const digitsMatch = trimmed.match(/\b(\d{1,10})\b/);
  if (digitsMatch?.[1]) {
    return String(Number(digitsMatch[1]));
  }

  return null;
}

export function buildBingeEmbedUrl(tmdbId: string): string {
  return `https://bingeapi.st/embed/movie/${tmdbId}?bg=000000&title=0`;
}

export function buildBingeTvEmbedUrl(
  tmdbId: string | number,
  seasonNumber: number,
  episodeNumber: number
): string {
  const safeId = String(tmdbId).replace(/\D/g, '');
  const safeSeason = Math.max(1, Math.floor(seasonNumber || 1));
  const safeEpisode = Math.max(1, Math.floor(episodeNumber || 1));
  return `https://bingeapi.st/embed/tv/${safeId}/${safeSeason}/${safeEpisode}?color=f7026d&theme=dark`;
}

export function extractTmdbSeriesId(rawInput: string): string | null {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return null;

  if (/^\d{1,10}$/.test(trimmed)) {
    return String(Number(trimmed));
  }

  const tvMatch = trimmed.match(/\/tv\/(\d{1,10})/i);
  if (tvMatch?.[1]) {
    return String(Number(tvMatch[1]));
  }

  const digitsMatch = trimmed.match(/\b(\d{1,10})\b/);
  if (digitsMatch?.[1]) {
    return String(Number(digitsMatch[1]));
  }

  return null;
}

export function parseSeriesInputHints(rawInput: string): {
  tmdbId: string | null;
  seasonHint: number | null;
  episodeHint: number | null;
} {
  const trimmed = (rawInput || '').trim();
  const bingeMatch = trimmed.match(/\/tv\/(\d{1,10})(?:\/(\d{1,3}))?(?:\/(\d{1,4}))?/i);
  if (bingeMatch) {
    return {
      tmdbId: String(Number(bingeMatch[1])),
      seasonHint: bingeMatch[2] ? Math.max(1, Number(bingeMatch[2])) : null,
      episodeHint: bingeMatch[3] ? Math.max(1, Number(bingeMatch[3])) : null,
    };
  }
  return {
    tmdbId: extractTmdbSeriesId(trimmed),
    seasonHint: null,
    episodeHint: null,
  };
}

const ALL_QUALITY_BADGE_POOL: readonly QualityBadgeId[] = [
  '4k',
  'bose',
  'dolby',
  'dolby_atmos',
  'dolby_vision',
] as const;

/**
 * Picks random cinema sound/quality logos (4K, Bose, Dolby, Dolby Atmos, Dolby Vision).
 * ~55% of movies receive ONLY 1 random logo; ~30% receive 2 distinct logos; ~15% receive 3 logos.
 */
export function pickRandomQualityBadges(): QualityBadgeId[] {
  const roll = Math.random();
  const targetCount = roll < 0.55 ? 1 : roll < 0.85 ? 2 : 3;

  const shuffled = [...ALL_QUALITY_BADGE_POOL];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const chosen: QualityBadgeId[] = [];
  for (const badge of shuffled) {
    if (chosen.length >= targetCount) break;
    const hasSpecificDolby = chosen.some((b) => b === 'dolby_atmos' || b === 'dolby_vision');
    if (badge === 'dolby' && hasSpecificDolby) continue;
    if ((badge === 'dolby_atmos' || badge === 'dolby_vision') && chosen.includes('dolby')) continue;
    chosen.push(badge);
  }

  if (chosen.length === 0) {
    chosen.push(ALL_QUALITY_BADGE_POOL[Math.floor(Math.random() * ALL_QUALITY_BADGE_POOL.length)]);
  }
  return chosen;
}

/**
 * Automatically selects random cinema quality badges (many titles get just 1 random badge: 4K, Bose, or Dolby).
 */
export function detectAutoQualityBadges(_meta?: {
  releaseYear?: string;
  genre?: string;
}): QualityBadgeId[] {
  return pickRandomQualityBadges();
}

function formatRuntimeLabel(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const hrs = Math.floor(raw / 60);
    const mins = Math.round(raw % 60);
    return hrs > 0 ? (mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`) : `${mins}m`;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const minMatch = raw.match(/(\d+)\s*min/i);
    if (minMatch?.[1]) {
      return formatRuntimeLabel(Number(minMatch[1]));
    }
    return raw.trim();
  }
  return '';
}

function pickPreferredTmdbLogo(logos: TmdbImageAsset[] = []): string[] {
  const urls: string[] = [];
  const langOrder = ['en', 'hi', null, ''];
  for (const lang of langOrder) {
    const candidates = logos
      .filter((img) => {
        if (!img.file_path) return false;
        if (lang === null || lang === '') return !img.iso_639_1;
        return img.iso_639_1 === lang;
      })
      .sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0));

    for (const c of candidates) {
      if (c.file_path) {
        urls.push(`${TMDB_IMAGE_BASE}/w500${c.file_path}`);
      }
    }
  }
  // Fallback: include any remaining language logos sorted by rating (e.g. ja, ko, es, ta, te)
  const remaining = [...logos]
    .filter((img) => Boolean(img.file_path))
    .sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0));
  for (const c of remaining) {
    if (c.file_path) {
      urls.push(`${TMDB_IMAGE_BASE}/w500${c.file_path}`);
    }
  }
  return Array.from(new Set(urls));
}

function pickPreferredTmdbPosters(
  detailsPoster: string | null | undefined,
  posters: TmdbImageAsset[] = []
): string[] {
  const urls: string[] = [];
  const langOrder = ['en', 'hi', null, ''];
  for (const lang of langOrder) {
    const candidates = posters
      .filter((img) => {
        if (!img.file_path) return false;
        if (lang === null || lang === '') return !img.iso_639_1;
        return img.iso_639_1 === lang;
      })
      .sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0));
    for (const c of candidates) {
      if (c.file_path) {
        urls.push(`${TMDB_IMAGE_BASE}/w500${c.file_path}`);
      }
    }
  }
  if (detailsPoster) {
    urls.push(`${TMDB_IMAGE_BASE}/w500${detailsPoster}`);
  }
  // Fallback: include any remaining language posters sorted by rating (Anime, K-Drama, regional)
  const remaining = [...posters]
    .filter((img) => Boolean(img.file_path))
    .sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0));
  for (const c of remaining) {
    if (c.file_path) {
      urls.push(`${TMDB_IMAGE_BASE}/w500${c.file_path}`);
    }
  }
  return Array.from(new Set(urls));
}

function pickPreferredTextlessTmdbBackdrops(
  detailsBackdrop: string | null | undefined,
  backdrops: TmdbImageAsset[] = []
): string[] {
  const isWide = (img: TmdbImageAsset) => {
    if (typeof img.width === 'number' && typeof img.height === 'number' && img.width > 0 && img.height > 0) {
      return img.width > img.height;
    }
    if (typeof img.aspect_ratio === 'number' && img.aspect_ratio > 0) {
      return img.aspect_ratio >= 1.4;
    }
    return true;
  };

  const sortPool = (pool: TmdbImageAsset[]) =>
    [...pool].sort((a, b) => {
      const hdA = (a.width || 0) >= 1280 ? 1 : 0;
      const hdB = (b.width || 0) >= 1280 ? 1 : 0;
      if (hdB !== hdA) return hdB - hdA;
      const voteDiff = (b.vote_average || 0) - (a.vote_average || 0);
      if (voteDiff !== 0) return voteDiff;
      return (b.vote_count || 0) - (a.vote_count || 0);
    });

  const urls: string[] = [];
  // 1. Clean textless (no-text) backdrops first
  const textless = sortPool(
    backdrops.filter((img) => Boolean(img.file_path) && !img.iso_639_1 && isWide(img))
  );
  for (const b of textless) {
    if (b.file_path) urls.push(`${TMDB_IMAGE_BASE}/w1280${b.file_path}`);
  }

  // 2. Fallback to default backdrop if no textless candidates exist
  if (detailsBackdrop) {
    urls.push(`${TMDB_IMAGE_BASE}/w1280${detailsBackdrop}`);
  }

  // 3. Remaining language fallbacks
  for (const lang of ['en', 'hi']) {
    const pool = sortPool(
      backdrops.filter((img) => Boolean(img.file_path) && img.iso_639_1 === lang && isWide(img))
    );
    for (const b of pool) {
      if (b.file_path) urls.push(`${TMDB_IMAGE_BASE}/w1280${b.file_path}`);
    }
  }

  return Array.from(new Set(urls));
}

async function fetchJsonWithTimeout<T>(url: string, init?: RequestInit, timeoutMs = 6000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTmdbEndpointWithRotation<T>(
  endpoint: string,
  extraQuery = '',
  timeoutMs = 12000
): Promise<{ status: number; data: T | null }> {
  let lastStatus = 0;
  const maxAttempts = Math.max(3, TMDB_API_KEYS.length * 2);

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const key = TMDB_API_KEYS[autoUploadKeyIndex % TMDB_API_KEYS.length] || TMDB_API_KEYS[0];
    const sep = extraQuery ? `&${extraQuery}` : '';
    const url = `${TMDB_API_BASE}${endpoint}?api_key=${key}${sep}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, { signal: controller.signal });
      lastStatus = res.status;

      if (res.status === 401 || res.status === 403) {
        autoUploadKeyIndex = (autoUploadKeyIndex + 1) % TMDB_API_KEYS.length;
        continue;
      }
      if (res.status === 404) {
        return { status: 404, data: null };
      }
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('Retry-After') || '1');
        await new Promise((r) => setTimeout(r, Math.max(800, retryAfter * 1000)));
        continue;
      }
      if (!res.ok) {
        return { status: res.status, data: null };
      }
      const data = (await res.json()) as T;
      return { status: 200, data };
    } catch {
      lastStatus = 0;
      // Wait briefly before retrying next attempt
      await new Promise((r) => setTimeout(r, 500));
    } finally {
      clearTimeout(timer);
    }
  }

  return { status: lastStatus || 500, data: null };
}

/**
 * Verifies an external image URL actually loads (works in both browser DOM & Node test environments).
 */
export async function probeImageLoads(url: string, timeoutMs = 4500): Promise<boolean> {
  const clean = (url || '').trim();
  if (!clean) return false;
  if (clean.startsWith('data:image/')) return true;

  if (typeof Image !== 'undefined') {
    return await new Promise<boolean>((resolve) => {
      let settled = false;
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      }, timeoutMs);
      img.onload = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(img.naturalWidth > 0 && img.naturalHeight > 0);
        }
      };
      img.onerror = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(false);
        }
      };
      img.src = clean;
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(clean, { method: 'HEAD', signal: controller.signal });
    const ct = res.headers.get('content-type') || '';
    return res.ok && ct.startsWith('image/');
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function pickFirstWorkingImage(candidates: string[]): Promise<string> {
  const unique = Array.from(new Set(candidates.map((u) => u.trim()).filter(Boolean)));
  if (unique.length === 0) return '';
  // TMDB official image URLs are always valid - return immediately without slow Image probes
  const tmdbUrl = unique.find((u) => u.includes('image.tmdb.org/'));
  if (tmdbUrl) return tmdbUrl;

  for (const url of unique.slice(0, 6)) {
    const ok = await probeImageLoads(url, 2200);
    if (ok) return url;
  }
  return unique[0] || '';
}

async function lookupViaTheTvdbServer(params: {
  tvdbId?: string;
  title?: string;
  year?: string;
  mediaType?: 'movie' | 'series';
}): Promise<TheTvdbLookupResponse | null> {
  if (typeof window === 'undefined') return null;
  const qs = new URLSearchParams();
  if (params.tvdbId) qs.set('tvdbId', params.tvdbId);
  if (params.title) qs.set('title', params.title);
  if (params.year) qs.set('year', params.year);
  if (params.mediaType) qs.set('mediaType', params.mediaType);
  if (!qs.toString()) return null;

  return await fetchJsonWithTimeout<TheTvdbLookupResponse>(
    `/api/thetvdb/lookup?${qs.toString()}`,
    undefined,
    6000
  );
}

async function lookupViaTmdbApi(
  tmdbId: string,
  options?: { skipTvdbWhenImagesPresent?: boolean }
): Promise<{ data: ResolvedMovieMetadata | null; notFound: boolean }> {
  const detailsRes = await fetchTmdbEndpointWithRotation<TmdbMovieDetails>(`/movie/${tmdbId}`);
  if (detailsRes.status === 404) {
    return { data: null, notFound: true };
  }
  const details = detailsRes.data;
  if (!details || !details.title) {
    return { data: null, notFound: false };
  }

  const [creditsRes, imagesRes] = await Promise.all([
    fetchTmdbEndpointWithRotation<TmdbCreditsResponse>(`/movie/${tmdbId}/credits`),
    fetchTmdbEndpointWithRotation<TmdbImagesResponse>(
      `/movie/${tmdbId}/images`,
      'include_image_language=en,hi,null'
    ),
  ]);

  const credits = creditsRes.data;
  const images = imagesRes.data;

  const posterCandidates = pickPreferredTmdbPosters(details.poster_path, images?.posters);
  const backdropCandidates = pickPreferredTextlessTmdbBackdrops(
    details.backdrop_path,
    images?.backdrops
  ).slice(0, 6);

  const logoCandidates = pickPreferredTmdbLogo(images?.logos);
  const releaseYear = (details.release_date || '').slice(0, 4) || '2026';

  let tvdbExtra: TheTvdbLookupResponse | null = null;
  const shouldFetchTvdb =
    !options?.skipTvdbWhenImagesPresent ||
    posterCandidates.length === 0 ||
    logoCandidates.length === 0;

  if (shouldFetchTvdb) {
    tvdbExtra = await lookupViaTheTvdbServer({ title: details.title, year: releaseYear });
  }

  const mergedPosters = Array.from(
    new Set([...posterCandidates, ...(tvdbExtra?.posters || [])])
  );
  const mergedBackdrops = Array.from(
    new Set([...backdropCandidates, ...(tvdbExtra?.backgrounds || [])])
  );
  const mergedLogos = Array.from(
    new Set([...logoCandidates, ...(tvdbExtra?.logos || [])])
  );

  const castList = (credits?.cast || [])
    .slice(0, 6)
    .map((c) => c.name?.trim())
    .filter(Boolean)
    .join(', ');

  const directorName =
    credits?.crew?.find((c) => c.job === 'Director')?.name?.trim() || '';

  const originCountries = Array.from(
    new Set([
      ...(Array.isArray(details.origin_country) ? details.origin_country : []),
      ...(Array.isArray(details.production_countries)
        ? details.production_countries.map((c) => c.iso_3166_1 || '').filter(Boolean)
        : []),
    ])
  );
  const isIndian = isIndianMovieDetails(details);

  return {
    notFound: false,
    data: {
      title: details.title.trim(),
      synopsis: (details.overview || tvdbExtra?.overview || '').trim(),
      genre:
        (details.genres || [])
          .slice(0, 2)
          .map((g) => g.name)
          .filter(Boolean)
          .join(' · ') || 'Cinema',
      releaseYear,
      releaseDate: details.release_date || '',
      durationLabel: formatRuntimeLabel(details.runtime),
      maturityRating: details.adult ? 'R' : 'PG-13',
      cast: castList,
      director: directorName,
      voteAverage:
        typeof details.vote_average === 'number' && details.vote_average > 0
          ? Number(details.vote_average.toFixed(1))
          : undefined,
      popularity: typeof details.popularity === 'number' ? details.popularity : 0,
      isIndian,
      originCountries,
      posterCandidates: mergedPosters,
      backdropCandidates: mergedBackdrops,
      logoCandidates: mergedLogos,
    },
  };
}

interface WikidataBinding {
  itemLabel?: { value?: string };
  imdb?: { value?: string };
  tvdb?: { value?: string };
  pubDate?: { value?: string };
}

interface ServerTmdbResolveResponse {
  found?: boolean;
  tmdbId?: string;
  imdbId?: string;
  tvdbId?: string;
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
}

interface ServerOnlineEpisodesResponse {
  found?: boolean;
  tmdbId?: string;
  imdbId?: string;
  seasons?: number[];
  episodes?: {
    seasonNumber: number;
    episodeNumber: number;
    episodeTitle?: string;
    thumbnailUrl?: string;
    durationLabel?: string;
    synopsis?: string;
  }[];
  sources?: string[];
}

async function lookupViaWebAndTheTvdb(
  tmdbId: string,
  onProgress: (p: AiUploadProgressState) => void
): Promise<ResolvedMovieMetadata | null> {
  onProgress({
    percent: 32,
    stage: 'Searching TMDB web, Cinemeta & TheTVDB registry...',
    detail: `Resolving TMDB #${tmdbId}`,
  });

  if (typeof window !== 'undefined') {
    const serverRes = await fetchJsonWithTimeout<ServerTmdbResolveResponse>(
      `/api/tmdb-resolve/${encodeURIComponent(tmdbId)}`,
      undefined,
      8000
    );

    if (serverRes?.found && serverRes.title) {
      onProgress({
        percent: 54,
        stage: `Found "${serverRes.title}" — verifying portrait poster & movie icon...`,
        detail: 'Checking TMDB, TheTVDB & API artwork',
      });

      return {
        title: serverRes.title.trim(),
        synopsis: (serverRes.overview || '').trim(),
        genre: (serverRes.genre || 'Cinema').trim(),
        releaseYear: (serverRes.releaseYear || '2026').slice(0, 4),
        durationLabel: formatRuntimeLabel(serverRes.durationLabel),
        maturityRating: 'PG-13',
        cast: (serverRes.cast || '').trim(),
        director: (serverRes.director || '').trim(),
        posterCandidates: Array.isArray(serverRes.posters) ? serverRes.posters : [],
        backdropCandidates: Array.isArray(serverRes.backgrounds) ? serverRes.backgrounds : [],
        logoCandidates: Array.isArray(serverRes.logos) ? serverRes.logos : [],
      };
    }
  }

  // Fallback client lookup via Wikidata + Cinemeta + iTunes
  const sparql = `SELECT ?item ?itemLabel ?imdb ?tvdb ?pubDate WHERE {
    ?item wdt:P4947 "${tmdbId}".
    OPTIONAL { ?item wdt:P345 ?imdb. }
    OPTIONAL { ?item wdt:P12196 ?tvdb. }
    OPTIONAL { ?item wdt:P577 ?pubDate. }
    SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
  } LIMIT 1`;

  const wdData = await fetchJsonWithTimeout<{ results?: { bindings?: WikidataBinding[] } }>(
    `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`,
    { headers: { Accept: 'application/sparql-results+json' } },
    7000
  );

  const binding = wdData?.results?.bindings?.[0];
  const rawLabel = binding?.itemLabel?.value?.trim() || '';
  const cleanLabel = rawLabel && !/^Q\d+$/.test(rawLabel) ? rawLabel : '';
  const imdbId = binding?.imdb?.value?.trim() || '';
  const tvdbId = binding?.tvdb?.value?.trim() || '';
  const pubYear = binding?.pubDate?.value?.slice(0, 4) || '';

  const [cinemetaDirect, tvdbDirect] = await Promise.all([
    imdbId
      ? fetchJsonWithTimeout<{ meta?: CinemetaMovieMeta }>(
          `https://v3-cinemeta.strem.io/meta/movie/${encodeURIComponent(imdbId)}.json`,
          undefined,
          6000
        )
      : Promise.resolve(null),
    lookupViaTheTvdbServer({
      tvdbId,
      title: cleanLabel,
      year: pubYear,
    }),
  ]);

  const meta: CinemetaMovieMeta | null = cinemetaDirect?.meta || null;
  if (meta || (tvdbDirect && tvdbDirect.found)) {
    const finalTitle = (meta?.name || tvdbDirect?.title || cleanLabel || '').trim();
    if (!finalTitle) return null;

    const genres = Array.isArray(meta?.genre)
      ? meta.genre
      : Array.isArray(meta?.genres)
      ? meta.genres
      : [];

    return {
      title: finalTitle,
      synopsis: (meta?.description || tvdbDirect?.overview || '').trim(),
      genre: genres.slice(0, 2).join(' · ') || 'Cinema',
      releaseYear: String(meta?.year || meta?.releaseInfo || pubYear || '2026').slice(0, 4),
      durationLabel: formatRuntimeLabel(meta?.runtime),
      maturityRating: 'PG-13',
      cast: Array.isArray(meta?.cast) ? meta.cast.slice(0, 6).join(', ') : '',
      director: Array.isArray(meta?.director) ? meta.director.slice(0, 2).join(', ') : '',
      posterCandidates: [
        ...(tvdbDirect?.posters || []),
        meta?.poster || '',
        imdbId ? `https://images.metahub.space/poster/medium/${imdbId}/img` : '',
      ].filter(Boolean),
      backdropCandidates: [
        ...(tvdbDirect?.backgrounds || []),
        meta?.background || '',
        imdbId ? `https://images.metahub.space/background/large/${imdbId}/img` : '',
      ].filter(Boolean),
      logoCandidates: [
        ...(tvdbDirect?.logos || []),
        meta?.logo || '',
        imdbId ? `https://images.metahub.space/logo/medium/${imdbId}/img` : '',
      ].filter(Boolean),
    };
  }

  if (cleanLabel) {
    const itunes = await fetchJsonWithTimeout<{ results?: ITunesMovieResult[] }>(
      `https://itunes.apple.com/search?term=${encodeURIComponent(cleanLabel)}&media=movie&limit=5`,
      undefined,
      6000
    );
    const hit =
      itunes?.results?.find((r) => r.trackName?.toLowerCase() === cleanLabel.toLowerCase()) ||
      itunes?.results?.[0];

    if (hit?.artworkUrl100) {
      const highResPoster = hit.artworkUrl100.replace(/100x100bb\.(jpg|png)/i, '600x900bb.jpg');
      return {
        title: (hit.trackName || cleanLabel).trim(),
        synopsis: (hit.longDescription || hit.shortDescription || '').trim(),
        genre: hit.primaryGenreName || 'Cinema',
        releaseYear: (hit.releaseDate || pubYear || '2026').slice(0, 4),
        durationLabel: hit.trackTimeMillis
          ? formatRuntimeLabel(Math.round(hit.trackTimeMillis / 60000))
          : '',
        maturityRating: hit.contentAdvisoryRating || 'PG-13',
        cast: '',
        director: hit.artistName || '',
        posterCandidates: [highResPoster],
        backdropCandidates: [highResPoster],
        logoCandidates: [],
      };
    }
  }

  return null;
}

/**
 * High-speed AI Auto-Upload resolver for Owner Portal:
 * 1. Connects TMDB API v3 with automatic key rotation
 * 2. Combines online APIs (Wikidata + Cinemeta) and https://www.thetvdb.com artworks
 * 3. Attaches auto embed URL `https://bingeapi.st/embed/movie/{tmdbId}?bg=000000&title=0`
 * 4. Auto-selects quality icons (4K, Dolby Vision, Dolby Atmos) unless manually overridden
 * 5. Fails explicitly with "Not possible" if movie/poster cannot be found
 */
export async function resolveMovieForAiUpload(
  rawTmdbInput: string,
  options: {
    featuredInHero: boolean;
    heroOrder: number;
    isTrending: boolean;
    isNew: boolean;
    autoSelectQualityBadges?: boolean;
    qualityBadges?: QualityBadgeId[];
    fastSkip404?: boolean;
    isAutoUploaded?: boolean;
    allowMissingPoster?: boolean;
    onProgress: (state: AiUploadProgressState) => void;
  }
): Promise<AiAutoUploadResult> {
  const { onProgress } = options;

  const tmdbId = extractTmdbMovieId(rawTmdbInput);
  if (!tmdbId) {
    throw new Error('Not possible: Please enter a valid numeric TMDB movie ID (e.g. 27205).');
  }

  onProgress({
    percent: 14,
    stage: `Connecting TMDB API for #${tmdbId}...`,
    detail: 'Fetching movie title, portrait poster, backdrop & icon',
  });

  let sourceUsed: 'tmdb' | 'thetvdb+web' = 'tmdb';
  const tmdbResult = await lookupViaTmdbApi(tmdbId, {
    skipTvdbWhenImagesPresent: Boolean(options.fastSkip404),
  });
  let resolved = tmdbResult.data;

  if (!resolved && tmdbResult.notFound && options.fastSkip404) {
    throw new Error(`TMDB #${tmdbId} does not exist on TMDB (404).`);
  }

  if (!resolved) {
    sourceUsed = 'thetvdb+web';
    resolved = await lookupViaWebAndTheTvdb(tmdbId, onProgress);
  }

  if (!resolved || !resolved.title) {
    throw new Error(
      `Not possible: Movie details could not be found online or on TheTVDB for TMDB #${tmdbId}.`
    );
  }

  onProgress({
    percent: 58,
    stage: `Found "${resolved.title}" — verifying portrait poster & movie icon...`,
    detail: 'Checking TMDB, TheTVDB & API artwork',
  });

  const [finalPosterUrl, finalLogoUrl, finalBackdropUrl] = await Promise.all([
    pickFirstWorkingImage(resolved.posterCandidates),
    pickFirstWorkingImage(resolved.logoCandidates),
    pickFirstWorkingImage(resolved.backdropCandidates),
  ]);

  if (!finalPosterUrl && !options.allowMissingPoster) {
    throw new Error(
      `Not possible: Poster image not found for "${resolved.title}" (TMDB #${tmdbId}). Cannot upload without a poster.`
    );
  }

  const embedUrl = buildBingeEmbedUrl(tmdbId);
  const resolvedBadges =
    options.autoSelectQualityBadges !== false
      ? Array.from(
          new Set([
            ...(options.qualityBadges || []),
            ...detectAutoQualityBadges({
              releaseYear: resolved.releaseYear,
              genre: resolved.genre,
            }),
          ])
        )
      : options.qualityBadges && options.qualityBadges.length > 0
      ? options.qualityBadges
      : ['4k'];

  onProgress({
    percent: 84,
    stage: finalLogoUrl
      ? `Poster, icon & 4K embed ready for "${resolved.title}"...`
      : `Poster & 4K embed ready for "${resolved.title}"...`,
    detail: embedUrl,
  });

  const item: MediaTitleItem = {
    id: tmdbId,
    ownerId: 'owner_2611',
    visibility: 'public',
    title: resolved.title,
    mediaType: 'movie',
    sourceType: 'embed',
    heroBannerUrl: finalBackdropUrl || finalPosterUrl,
    posterUrl: finalPosterUrl,
    logoUrl: finalLogoUrl,
    embedUrl,
    synopsis: resolved.synopsis,
    genre: resolved.genre || 'Cinema',
    releaseYear: resolved.releaseYear || '2026',
    releaseDate: resolved.releaseDate || '',
    durationLabel: resolved.durationLabel,
    maturityRating: resolved.maturityRating || 'PG-13',
    cast: resolved.cast,
    director: resolved.director,
    featuredInHero: options.featuredInHero,
    heroOrder: options.featuredInHero ? options.heroOrder : 99,
    isTrending: options.isTrending,
    isNew: options.isNew,
    inMyList: false,
    tmdbId: Number(tmdbId),
    voteAverage: resolved.voteAverage,
    popularity: resolved.popularity,
    isIndian: resolved.isIndian,
    originCountries: resolved.originCountries,
    addedAt: Date.now(),
    detailsLoaded: true,
    isAutoUploaded: Boolean(options.isAutoUploaded),
    qualityBadges: resolvedBadges.slice(0, 5) as QualityBadgeId[],
    episodes: [],
    hasLocalVideoBlob: false,
  };

  return {
    item,
    tmdbId,
    embedUrl,
    logoFound: Boolean(finalLogoUrl),
    missingPoster: !finalPosterUrl,
    missingBackdrop: !finalBackdropUrl,
    missingLogo: !finalLogoUrl,
    sourceUsed,
  };
}

interface TmdbSeriesDetails {
  id?: number;
  name?: string;
  original_name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  first_air_date?: string;
  episode_run_time?: number[];
  genres?: { id: number; name: string }[];
  adult?: boolean;
  origin_country?: string[];
  original_language?: string;
  vote_average?: number;
  popularity?: number;
  created_by?: { name?: string }[];
  number_of_seasons?: number;
  seasons?: {
    season_number: number;
    episode_count?: number;
    name?: string;
    poster_path?: string | null;
  }[];
}

interface TmdbSeriesExternalIds {
  imdb_id?: string | null;
  tvdb_id?: number | null;
}

interface TmdbSeasonApiResponse {
  season_number?: number;
  poster_path?: string | null;
  episodes?: {
    id?: number;
    episode_number?: number;
    season_number?: number;
    name?: string;
    overview?: string;
    still_path?: string | null;
    runtime?: number | null;
  }[];
}

export interface AiSeriesUploadResult {
  item: MediaTitleItem;
  tmdbId: string;
  seasonsUploaded: number[];
  totalEpisodes: number;
  logoFound: boolean;
  missingPoster: boolean;
  missingBackdrop: boolean;
  missingLogo: boolean;
}

/**
 * Resolves a TV series in two phases:
 *   Phase 1: Check TMDB + all online sources (TMDB Web, Wikidata, TheTVDB, Cinemeta, MetaHub, TVmaze, iTunes)
 *            for Banner, Poster, Logo & metadata, and immediately emit `onBannerReady(bannerItem)` to add it first.
 *   Phase 2: Deep-scan ALL seasons & episodes from TMDB + online fallbacks (/api/series-online-episodes)
 *            and return the complete series item with all bingeapi.st embed URLs.
 */
export async function resolveSeriesForAiUpload(
  rawTmdbInput: string,
  options: {
    seasonNumber?: number | null;
    lastEpisodeNumber?: number | null;
    existingEpisodes?: EpisodeItem[];
    featuredInHero: boolean;
    heroOrder: number;
    isTrending: boolean;
    isNew: boolean;
    autoSelectQualityBadges?: boolean;
    qualityBadges?: QualityBadgeId[];
    allowMissingPoster?: boolean;
    onBannerReady?: (bannerItem: MediaTitleItem) => Promise<void> | void;
    onProgress: (state: AiUploadProgressState) => void;
  }
): Promise<AiSeriesUploadResult> {
  const { onProgress } = options;
  const parsed = parseSeriesInputHints(rawTmdbInput);
  const tmdbId = parsed.tmdbId;

  if (!tmdbId) {
    throw new Error('Not possible: Please enter a valid numeric TMDB Series ID (e.g. 84105).');
  }

  onProgress({
    percent: 10,
    stage: `Phase 1: Checking Banner & Poster for Series #${tmdbId}...`,
    detail: 'Checking TMDB, TheTVDB, Cinemeta, TVmaze & Web',
  });

  const detailsRes = await fetchTmdbEndpointWithRotation<TmdbSeriesDetails>(`/tv/${tmdbId}`);

  // Always check server online resolver if TMDB details failed OR if banner/poster might need web enrichment
  let details = detailsRes.data;
  let webFallbackMeta: ServerTmdbResolveResponse | null = null;
  if ((!details || !details.name || !details.backdrop_path || !details.poster_path) && typeof window !== 'undefined') {
    webFallbackMeta = await fetchJsonWithTimeout<ServerTmdbResolveResponse>(
      `/api/tmdb-resolve/${encodeURIComponent(tmdbId)}?type=series`,
      undefined,
      8500
    );
  }

  if ((!details || !details.name) && !webFallbackMeta?.found) {
    throw new Error(`Not possible: Series TMDB #${tmdbId} was not found on TMDB or online sources.`);
  }

  if (!details && webFallbackMeta?.found) {
    details = {
      id: Number(tmdbId),
      name: webFallbackMeta.title || `Series #${tmdbId}`,
      overview: webFallbackMeta.overview || '',
      first_air_date: webFallbackMeta.releaseYear ? `${webFallbackMeta.releaseYear}-01-01` : '',
      seasons: [{ season_number: 1, episode_count: 1 }],
    };
  }

  const seriesTitle = (
    details!.name ||
    details!.original_name ||
    webFallbackMeta?.title ||
    `Series #${tmdbId}`
  ).trim();
  const seriesReleaseYear = (
    details!.first_air_date ||
    webFallbackMeta?.releaseYear ||
    ''
  ).slice(0, 4);

  const [creditsRes, imagesRes, externalIdsRes] = await Promise.all([
    fetchTmdbEndpointWithRotation<TmdbCreditsResponse>(`/tv/${tmdbId}/credits`),
    // Fetch ALL image languages so Anime, K-Dramas, Indian regional & international shows always find banners/posters/logos
    fetchTmdbEndpointWithRotation<TmdbImagesResponse>(`/tv/${tmdbId}/images`),
    fetchTmdbEndpointWithRotation<TmdbSeriesExternalIds>(`/tv/${tmdbId}/external_ids`),
  ]);

  onProgress({
    percent: 24,
    stage: `Found "${seriesTitle}" — verifying online Banner, Poster & Logo...`,
    detail: 'Checking TMDB, Season Posters, TheTVDB, Cinemeta, MetaHub & TVmaze',
  });

  const seasonPosterCandidates = (details!.seasons || [])
    .filter((s) => s.poster_path)
    .map((s) => `${TMDB_IMAGE_BASE}/w500${s.poster_path}`);

  const posterCandidates: string[] = [
    ...pickPreferredTmdbPosters(details!.poster_path, imagesRes.data?.posters),
    ...seasonPosterCandidates,
    ...(webFallbackMeta?.posters || []),
  ];
  const backdropCandidates: string[] = [
    ...pickPreferredTextlessTmdbBackdrops(details!.backdrop_path, imagesRes.data?.backdrops).slice(0, 6),
    ...(webFallbackMeta?.backgrounds || []),
  ].filter(Boolean);
  const logoCandidates: string[] = [
    ...pickPreferredTmdbLogo(imagesRes.data?.logos),
    ...(webFallbackMeta?.logos || []),
  ];

  const imdbId = externalIdsRes.data?.imdb_id?.trim() || webFallbackMeta?.imdbId || '';
  const tvdbId =
    (externalIdsRes.data?.tvdb_id ? String(externalIdsRes.data.tvdb_id) : '') ||
    webFallbackMeta?.tvdbId ||
    '';

  // If poster, backdrop/banner, or logo is missing, check online sources anywhere
  if (posterCandidates.length === 0 || logoCandidates.length === 0 || backdropCandidates.length === 0) {
    const tvmazeUrl = imdbId
      ? `https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(imdbId)}`
      : tvdbId
      ? `https://api.tvmaze.com/lookup/shows?thetvdb=${encodeURIComponent(tvdbId)}`
      : `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(seriesTitle)}`;

    const [tvdbExtra, cinemetaExtra, tvmazeExtra, itunesExtra] = await Promise.all([
      lookupViaTheTvdbServer({
        tvdbId,
        title: seriesTitle,
        year: seriesReleaseYear,
        mediaType: 'series',
      }),
      imdbId
        ? fetchJsonWithTimeout<{ meta?: CinemetaMovieMeta }>(
            `https://v3-cinemeta.strem.io/meta/series/${encodeURIComponent(imdbId)}.json`,
            undefined,
            5500
          )
        : Promise.resolve(null),
      fetchJsonWithTimeout<{ image?: { original?: string; medium?: string } }>(
        tvmazeUrl,
        undefined,
        5500
      ),
      posterCandidates.length === 0
        ? fetchJsonWithTimeout<{ results?: ITunesMovieResult[] }>(
            `https://itunes.apple.com/search?term=${encodeURIComponent(seriesTitle)}&media=tvShow&limit=5`,
            undefined,
            5500
          )
        : Promise.resolve(null),
    ]);

    if (tvdbExtra) {
      posterCandidates.push(...(tvdbExtra.posters || []));
      backdropCandidates.push(...(tvdbExtra.backgrounds || []));
      logoCandidates.push(...(tvdbExtra.logos || []));
    }

    const cm = cinemetaExtra?.meta;
    if (cm) {
      if (cm.poster) posterCandidates.push(cm.poster);
      if (cm.background) backdropCandidates.push(cm.background);
      if (cm.logo) logoCandidates.push(cm.logo);
    }

    if (imdbId) {
      posterCandidates.push(`https://images.metahub.space/poster/medium/${imdbId}/img`);
      backdropCandidates.push(`https://images.metahub.space/background/large/${imdbId}/img`);
      logoCandidates.push(`https://images.metahub.space/logo/medium/${imdbId}/img`);
    }

    if (tvmazeExtra?.image?.original) {
      posterCandidates.push(tvmazeExtra.image.original);
      backdropCandidates.push(tvmazeExtra.image.original);
    } else if (tvmazeExtra?.image?.medium) {
      posterCandidates.push(tvmazeExtra.image.medium);
    }

    const itunesHit =
      itunesExtra?.results?.find(
        (r) => r.trackName?.toLowerCase() === seriesTitle.toLowerCase()
      ) || itunesExtra?.results?.[0];
    if (itunesHit?.artworkUrl100) {
      posterCandidates.push(
        itunesHit.artworkUrl100.replace(/100x100bb\.(jpg|png)/i, '600x900bb.jpg')
      );
    }
  }

  const [finalPosterUrl, finalLogoUrl, finalBackdropUrl] = await Promise.all([
    pickFirstWorkingImage(posterCandidates),
    pickFirstWorkingImage(logoCandidates),
    pickFirstWorkingImage(backdropCandidates),
  ]);

  if (!finalPosterUrl && !options.allowMissingPoster) {
    throw new Error(
      `Not possible: Portrait poster not found for series "${seriesTitle}" (TMDB #${tmdbId}).`
    );
  }

  let availableSeasons = (details!.seasons || [])
    .map((s) => s.season_number)
    .filter((n) => typeof n === 'number' && n >= 1)
    .sort((a, b) => a - b);

  if (availableSeasons.length === 0 && details!.number_of_seasons && details!.number_of_seasons >= 1) {
    availableSeasons = Array.from({ length: details!.number_of_seasons }, (_, idx) => idx + 1);
  }

  const seasonCountMap = new Map<number, number>();
  for (const s of details!.seasons || []) {
    if (typeof s.season_number === 'number' && s.season_number >= 1) {
      seasonCountMap.set(s.season_number, Math.max(0, s.episode_count || 0));
    }
  }

  const requestedSeason =
    typeof options.seasonNumber === 'number' && options.seasonNumber >= 1
      ? Math.floor(options.seasonNumber)
      : null;
  const requestedLastEp =
    typeof options.lastEpisodeNumber === 'number' && options.lastEpisodeNumber >= 1
      ? Math.min(250, Math.floor(options.lastEpisodeNumber))
      : null;

  const effectiveSeason = requestedSeason ?? (requestedLastEp ? availableSeasons[0] || 1 : null);
  const docId = buildCanonicalTmdbDocId(Number(tmdbId), 'series');

  const castList =
    (creditsRes.data?.cast || [])
      .slice(0, 6)
      .map((c) => c.name?.trim())
      .filter(Boolean)
      .join(', ') ||
    webFallbackMeta?.cast ||
    '';
  const creatorName =
    (details!.created_by || [])
      .slice(0, 2)
      .map((c) => c.name?.trim())
      .filter(Boolean)
      .join(', ') ||
    webFallbackMeta?.director ||
    '';

  const releaseYear = seriesReleaseYear || '2026';
  const genreStr =
    (details!.genres || [])
      .slice(0, 2)
      .map((g) => g.name)
      .filter(Boolean)
      .join(' · ') ||
    webFallbackMeta?.genre ||
    'Series';

  const resolvedBadges =
    options.autoSelectQualityBadges !== false
      ? Array.from(new Set([...(options.qualityBadges || []), ...pickRandomQualityBadges()]))
      : options.qualityBadges && options.qualityBadges.length > 0
      ? options.qualityBadges
      : ['4k'];

  const preservedOtherSeasonEps =
    effectiveSeason && Array.isArray(options.existingEpisodes)
      ? options.existingEpisodes.filter((ep) => ep.seasonNumber !== effectiveSeason)
      : [];

  // Phase 1 Complete: Add the series immediately with its Banner, Poster & Logo BEFORE scanning seasons & episodes
  const initialBannerItem: MediaTitleItem = {
    id: docId,
    ownerId: 'owner_2611',
    visibility: 'public',
    title: seriesTitle,
    mediaType: 'series',
    sourceType: 'embed',
    heroBannerUrl: finalBackdropUrl || finalPosterUrl,
    posterUrl: finalPosterUrl,
    logoUrl: finalLogoUrl,
    embedUrl: buildBingeTvEmbedUrl(tmdbId, effectiveSeason || availableSeasons[0] || 1, 1),
    synopsis: (details!.overview || webFallbackMeta?.overview || '').trim(),
    genre: genreStr,
    releaseYear,
    releaseDate: details!.first_air_date || '',
    durationLabel:
      availableSeasons.length > 1
        ? `${availableSeasons.length} Seasons`
        : details!.number_of_seasons
        ? `${details!.number_of_seasons} Season`
        : 'Series',
    maturityRating: details!.adult ? 'TV-MA' : 'TV-14',
    cast: castList,
    director: creatorName,
    featuredInHero: options.featuredInHero,
    heroOrder: options.featuredInHero ? options.heroOrder : 99,
    isTrending: options.isTrending,
    isNew: options.isNew,
    inMyList: false,
    tmdbId: Number(tmdbId),
    voteAverage:
      typeof details!.vote_average === 'number' && details!.vote_average > 0
        ? Number(details!.vote_average.toFixed(1))
        : undefined,
    popularity: typeof details!.popularity === 'number' ? details!.popularity : 0,
    isIndian: isHindiMovieDetails({
      origin_country: details!.origin_country,
      original_language: details!.original_language,
    }),
    originCountries: Array.isArray(details!.origin_country) ? details!.origin_country : [],
    addedAt: Date.now(),
    detailsLoaded: true,
    qualityBadges: resolvedBadges.slice(0, 5) as QualityBadgeId[],
    seasonNumbers: availableSeasons.length > 0 ? availableSeasons : [1],
    loadedSeasons: [],
    episodes: preservedOtherSeasonEps,
    hasLocalVideoBlob: false,
  };

  onProgress({
    percent: 36,
    stage: `Banner added for "${seriesTitle}" — now checking all seasons & episodes...`,
    detail: `Found ${availableSeasons.length || 1} season(s) • Checking TMDB & online sources`,
    posterUrl: initialBannerItem.posterUrl,
    bannerUrl: initialBannerItem.heroBannerUrl,
  });

  if (options.onBannerReady && (finalPosterUrl || finalBackdropUrl)) {
    try {
      await options.onBannerReady(initialBannerItem);
    } catch {
      // Non-fatal: continue scanning episodes
    }
  }

  // Phase 2: Query online episodes endpoint in parallel if TMDB API is missing details or as cross-check
  const onlineEpisodesPromise =
    typeof window !== 'undefined'
      ? fetchJsonWithTimeout<ServerOnlineEpisodesResponse>(
          `/api/series-online-episodes/${encodeURIComponent(tmdbId)}?imdbId=${encodeURIComponent(
            imdbId
          )}&tvdbId=${encodeURIComponent(tvdbId)}&title=${encodeURIComponent(seriesTitle)}`,
          undefined,
          9000
        )
      : Promise.resolve(null);

  // If TMDB had no seasons list, wait briefly for online seasons discovery first
  let onlineEpisodesCache: ServerOnlineEpisodesResponse | null = null;
  if (availableSeasons.length === 0 || !detailsRes.data?.name) {
    onlineEpisodesCache = await onlineEpisodesPromise;
    if (onlineEpisodesCache?.seasons && onlineEpisodesCache.seasons.length > 0) {
      availableSeasons = onlineEpisodesCache.seasons.filter((n) => n >= 1).sort((a, b) => a - b);
    }
  }

  const targetSeasons: number[] = effectiveSeason
    ? [effectiveSeason]
    : availableSeasons.length > 0
    ? availableSeasons
    : [1];

  const fallbackStill = finalBackdropUrl || finalPosterUrl;
  const builtMap = new Map<string, EpisodeItem>();

  // Scan all target seasons on TMDB in parallel batches of 5
  const SEASON_BATCH_SIZE = 5;
  for (let start = 0; start < targetSeasons.length; start += SEASON_BATCH_SIZE) {
    const batchSeasons = targetSeasons.slice(start, start + SEASON_BATCH_SIZE);
    const pct = Math.min(82, 42 + Math.round(((start + batchSeasons.length) / targetSeasons.length) * 38));
    onProgress({
      percent: pct,
      stage: `Scanning Season${batchSeasons.length > 1 ? 's' : ''} ${batchSeasons[0]}${batchSeasons.length > 1 ? `–${batchSeasons[batchSeasons.length - 1]}` : ''} for "${seriesTitle}"...`,
      detail: `Building bingeapi.st/embed/tv/${tmdbId}/...`,
      posterUrl: initialBannerItem.posterUrl,
      bannerUrl: initialBannerItem.heroBannerUrl,
    });

    const seasonResponses = await Promise.all(
      batchSeasons.map((sNum) =>
        fetchTmdbEndpointWithRotation<TmdbSeasonApiResponse>(
          `/tv/${tmdbId}/season/${sNum}`,
          '',
          9000
        ).then((res) => ({ sNum, res }))
      )
    );

    for (const { sNum, res: seasonRes } of seasonResponses) {
      const tmdbEps = seasonRes.data?.episodes || [];
      const byNum = new Map<number, (typeof tmdbEps)[number]>();
      for (const raw of tmdbEps) {
        if (raw.episode_number && raw.episode_number >= 1) {
          byNum.set(raw.episode_number, raw);
        }
      }

      const seasonIdx = targetSeasons.indexOf(sNum);
      const isLastTargetSeason = seasonIdx === targetSeasons.length - 1;
      const tmdbMaxEp = tmdbEps.reduce((acc, ep) => Math.max(acc, ep.episode_number || 0), 0);
      const metaCount = seasonCountMap.get(sNum) || 0;
      const detectedEpCount = tmdbMaxEp > 0 ? tmdbMaxEp : metaCount;
      const episodeCount =
        requestedLastEp && (effectiveSeason !== null || isLastTargetSeason)
          ? requestedLastEp
          : detectedEpCount;

      for (let epNum = 1; epNum <= episodeCount; epNum++) {
        const raw = byNum.get(epNum);
        builtMap.set(`${sNum}_${epNum}`, {
          id: `s${sNum}_e${epNum}`,
          titleId: docId,
          visibility: 'public',
          sourceType: 'embed',
          seasonNumber: sNum,
          episodeNumber: epNum,
          episodeTitle: (raw?.name || `Episode ${epNum}`).trim().slice(0, 180),
          embedUrl: buildBingeTvEmbedUrl(tmdbId, sNum, epNum),
          thumbnailUrl: raw?.still_path ? `${TMDB_IMAGE_BASE}/w500${raw.still_path}` : fallbackStill,
          durationLabel:
            formatRuntimeLabel(raw?.runtime) ||
            formatRuntimeLabel(details!.episode_run_time?.[0]) ||
            '',
          synopsis: (raw?.overview || '').trim().slice(0, 800),
        });
      }
    }
  }

  // Merge online episodes (TMDB Web, Cinemeta, TVmaze) for any missing seasons/episodes or enrich empty titles/stills
  if (!onlineEpisodesCache) {
    onlineEpisodesCache = await onlineEpisodesPromise;
  }

  if (onlineEpisodesCache?.episodes && onlineEpisodesCache.episodes.length > 0) {
    onProgress({
      percent: 87,
      stage: `Merging online season & episode details for "${seriesTitle}"...`,
      detail: `Sources: ${onlineEpisodesCache.sources?.join(', ') || 'TMDB + Online'}`,
      posterUrl: initialBannerItem.posterUrl,
      bannerUrl: initialBannerItem.heroBannerUrl,
    });

    for (const onlineEp of onlineEpisodesCache.episodes) {
      if (effectiveSeason && onlineEp.seasonNumber !== effectiveSeason) continue;
      if (
        requestedLastEp &&
        effectiveSeason === onlineEp.seasonNumber &&
        onlineEp.episodeNumber > requestedLastEp
      ) {
        continue;
      }
      const key = `${onlineEp.seasonNumber}_${onlineEp.episodeNumber}`;
      const existing = builtMap.get(key);
      if (!existing) {
        builtMap.set(key, {
          id: `s${onlineEp.seasonNumber}_e${onlineEp.episodeNumber}`,
          titleId: docId,
          visibility: 'public',
          sourceType: 'embed',
          seasonNumber: onlineEp.seasonNumber,
          episodeNumber: onlineEp.episodeNumber,
          episodeTitle:
            (onlineEp.episodeTitle || `Episode ${onlineEp.episodeNumber}`).trim().slice(0, 180),
          embedUrl: buildBingeTvEmbedUrl(tmdbId, onlineEp.seasonNumber, onlineEp.episodeNumber),
          thumbnailUrl: onlineEp.thumbnailUrl || fallbackStill,
          durationLabel:
            onlineEp.durationLabel || formatRuntimeLabel(details!.episode_run_time?.[0]) || '',
          synopsis: (onlineEp.synopsis || '').trim().slice(0, 800),
        });
      } else {
        // Enrich generic "Episode N" titles or missing stills/synopsis from online sources
        const isGenericTitle = /^Episode \d+$/i.test(existing.episodeTitle);
        builtMap.set(key, {
          ...existing,
          episodeTitle:
            isGenericTitle && onlineEp.episodeTitle
              ? onlineEp.episodeTitle.trim().slice(0, 180)
              : existing.episodeTitle,
          thumbnailUrl:
            existing.thumbnailUrl && existing.thumbnailUrl !== fallbackStill
              ? existing.thumbnailUrl
              : onlineEp.thumbnailUrl || existing.thumbnailUrl,
          durationLabel: existing.durationLabel || onlineEp.durationLabel || '',
          synopsis: existing.synopsis || (onlineEp.synopsis || '').trim().slice(0, 800),
        });
      }
    }
  }

  // Ensure at least Episode 1 exists if all external sources returned 0 episodes
  if (builtMap.size === 0) {
    const sFallback = targetSeasons[0] || 1;
    builtMap.set(`${sFallback}_1`, {
      id: `s${sFallback}_e1`,
      titleId: docId,
      visibility: 'public',
      sourceType: 'embed',
      seasonNumber: sFallback,
      episodeNumber: 1,
      episodeTitle: 'Episode 1',
      embedUrl: buildBingeTvEmbedUrl(tmdbId, sFallback, 1),
      thumbnailUrl: fallbackStill,
      durationLabel: formatRuntimeLabel(details!.episode_run_time?.[0]) || '',
      synopsis: '',
    });
  }

  const builtEpisodes = Array.from(builtMap.values());
  const mergedEpisodes = [...preservedOtherSeasonEps, ...builtEpisodes].sort(
    (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
  );

  const allSeasonNums = Array.from(
    new Set([
      ...availableSeasons,
      ...(onlineEpisodesCache?.seasons || []),
      ...mergedEpisodes.map((e) => e.seasonNumber),
    ])
  )
    .filter((n) => n >= 1)
    .sort((a, b) => a - b);

  const loadedSeasonNums = Array.from(new Set(mergedEpisodes.map((e) => e.seasonNumber))).sort(
    (a, b) => a - b
  );

  const firstEpUrl =
    mergedEpisodes[0]?.embedUrl || buildBingeTvEmbedUrl(tmdbId, targetSeasons[0] || 1, 1);

  const item: MediaTitleItem = {
    ...initialBannerItem,
    posterUrl: finalPosterUrl,
    embedUrl: firstEpUrl,
    durationLabel:
      allSeasonNums.length > 1
        ? `${allSeasonNums.length} Seasons`
        : `${mergedEpisodes.length} ${mergedEpisodes.length === 1 ? 'Episode' : 'Episodes'}`,
    seasonNumbers: allSeasonNums,
    loadedSeasons: loadedSeasonNums,
    episodes: mergedEpisodes,
  };

  onProgress({
    percent: 92,
    stage: `Prepared "${seriesTitle}" (${mergedEpisodes.length} episodes across ${loadedSeasonNums.length} season(s))`,
    detail: firstEpUrl,
    posterUrl: initialBannerItem.posterUrl,
    bannerUrl: initialBannerItem.heroBannerUrl,
  });

  return {
    item,
    tmdbId,
    seasonsUploaded: loadedSeasonNums,
    totalEpisodes: builtEpisodes.length,
    logoFound: Boolean(finalLogoUrl),
    missingPoster: !finalPosterUrl,
    missingBackdrop: !finalBackdropUrl,
    missingLogo: !finalLogoUrl,
  };
}

export type SmartTmdbUploadResult =
  | { mode: 'movie'; result: AiAutoUploadResult }
  | { mode: 'series'; result: AiSeriesUploadResult };

/**
 * Automatically inspects TMDB by ID. If TMDB TV API returns a valid series with seasons,
 * it deep-scans all seasons and episodes. If it is a movie, it resolves movie artwork and stream.
 */
export async function resolveSmartTmdbUpload(
  rawInput: string,
  options: {
    preferredType?: 'movie' | 'series';
    featuredInHero?: boolean;
    heroOrder?: number;
    isTrending?: boolean;
    isNew?: boolean;
    autoSelectQualityBadges?: boolean;
    allowMissingPoster?: boolean;
    onBannerReady?: (bannerItem: MediaTitleItem) => Promise<void> | void;
    onProgress: (state: AiUploadProgressState) => void;
  }
): Promise<SmartTmdbUploadResult> {
  const cleanHints = parseSeriesInputHints(rawInput);
  const cleanId = cleanHints.tmdbId || extractTmdbMovieId(rawInput);
  if (!cleanId) {
    throw new Error('Please enter a valid numeric TMDB ID (e.g. 27205 or 84105).');
  }

  const { onProgress } = options;
  const preferred = options.preferredType;

  // 1. If preferred is series, resolve strictly as TV Series (never silently fall back to movie)
  if (preferred === 'series') {
    const seriesRes = await resolveSeriesForAiUpload(rawInput, {
      featuredInHero: Boolean(options.featuredInHero),
      heroOrder: options.heroOrder ?? 999,
      isTrending: options.isTrending ?? true,
      isNew: options.isNew ?? true,
      autoSelectQualityBadges: options.autoSelectQualityBadges ?? true,
      allowMissingPoster: options.allowMissingPoster ?? true,
      onBannerReady: options.onBannerReady,
      onProgress,
    });
    return { mode: 'series', result: seriesRes };
  }

  // 2. If preferred is movie, resolve strictly as Movie (never silently fall back to series)
  if (preferred === 'movie') {
    const movieRes = await resolveMovieForAiUpload(rawInput, {
      featuredInHero: Boolean(options.featuredInHero),
      heroOrder: options.heroOrder ?? 999,
      isTrending: options.isTrending ?? true,
      isNew: options.isNew ?? true,
      autoSelectQualityBadges: options.autoSelectQualityBadges ?? true,
      allowMissingPoster: options.allowMissingPoster ?? true,
      onProgress,
    });
    return { mode: 'movie', result: movieRes };
  }

  // 3. No preference specified: Check TMDB TV endpoint first to detect if it's a TV show
  onProgress({
    percent: 15,
    stage: `Checking TMDB #${cleanId}...`,
    detail: 'Inspecting TV Series and Movie catalog',
  });

  try {
    const seriesRes = await resolveSeriesForAiUpload(rawInput, {
      featuredInHero: Boolean(options.featuredInHero),
      heroOrder: options.heroOrder ?? 999,
      isTrending: options.isTrending ?? true,
      isNew: options.isNew ?? true,
      autoSelectQualityBadges: options.autoSelectQualityBadges ?? true,
      allowMissingPoster: options.allowMissingPoster ?? true,
      onBannerReady: options.onBannerReady,
      onProgress,
    });
    return { mode: 'series', result: seriesRes };
  } catch {
    const movieRes = await resolveMovieForAiUpload(rawInput, {
      featuredInHero: Boolean(options.featuredInHero),
      heroOrder: options.heroOrder ?? 999,
      isTrending: options.isTrending ?? true,
      isNew: options.isNew ?? true,
      autoSelectQualityBadges: options.autoSelectQualityBadges ?? true,
      allowMissingPoster: options.allowMissingPoster ?? true,
      onProgress,
    });
    return { mode: 'movie', result: movieRes };
  }
}

// ============================================================================
// Persistent Background Fast Indian-Only Auto-Upload Engine (#12000+, 1000/cycle)
// ============================================================================

const SEQ_CURSOR_STORAGE_KEY = 'splus_seq_auto_upload_cursor_v2';
const INDIAN_CURSOR_STORAGE_KEY = 'splus_indian_catalog_cursor_v2';
const AUTO_UPLOAD_MODE_STORAGE_KEY = 'splus_auto_upload_mode_v1';
const AUTO_UPLOADED_IDS_STORAGE_KEY = 'splus_auto_uploaded_ids_v1';
export const DEFAULT_START_TMDB_ID = 12000;
export const AUTO_UPLOAD_BATCH_SIZE = 1000;

export type AutoUploadMode = 'tmdb_id_range' | 'indian_catalog';
export type AutoUploadPhase = 'idle' | 'scanning' | 'uploading' | 'complete';
export type AutoUploadLogStatus = 'added' | 'already_exists' | 'skipped' | 'error';

export interface AutoUploadLogEntry {
  tmdbId: number;
  title: string;
  posterUrl?: string;
  status: AutoUploadLogStatus;
  message: string;
  timestamp: number;
}

export interface MissingPosterItem {
  tmdbId: number;
  title: string;
  releaseYear: string;
  genre: string;
  synopsis: string;
  backdropUrl: string;
  logoUrl: string;
  cast: string;
  director: string;
  durationLabel: string;
  maturityRating: string;
  releaseDate: string;
  voteAverage?: number;
  timestamp: number;
}

export interface SequentialAutoUploadSnapshot {
  serverBacked?: boolean;
  isRunning: boolean;
  mode: AutoUploadMode;
  phase: AutoUploadPhase;
  batchStart: number;
  batchEnd: number;
  currentTmdbId: number;
  nextTmdbId: number;
  currentMovieTitle: string;
  currentPosterUrl: string;
  currentItemPercent: number;
  currentItemStage: string;
  scanCheckedCount: number;
  scanTotalCount: number;
  foundIndianCount: number;
  processedInBatch: number;
  batchSize: number;
  addedInBatch: number;
  skippedInBatch: number;
  failedInBatch: number;
  autoUploadedIds: string[];
  lastCompletedBatch: {
    mode: AutoUploadMode;
    start: number;
    end: number;
    added: number;
    skipped: number;
    foundIndian: number;
  } | null;
  recentLogs: AutoUploadLogEntry[];
  missingPosterItems?: MissingPosterItem[];
}

interface StoredCursorState {
  nextTmdbId: number;
  batchStart: number;
  batchEnd: number;
}

function defaultStartForMode(mode: AutoUploadMode): number {
  return mode === 'indian_catalog' ? 1 : DEFAULT_START_TMDB_ID;
}

function makeReadyMessage(mode: AutoUploadMode, batchStart: number, batchEnd: number): string {
  return mode === 'indian_catalog'
    ? `Ready to fetch 1,000 Hindi movies (#${batchStart}–#${batchEnd}) in background`
    : `Ready to scan TMDB #${batchStart}–#${batchEnd} (1,000/cycle, Hindi movies only)`;
}

function readStoredMode(): AutoUploadMode {
  try {
    const raw = localStorage.getItem(AUTO_UPLOAD_MODE_STORAGE_KEY);
    if (raw === 'indian_catalog' || raw === 'tmdb_id_range') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 'tmdb_id_range';
}

function writeStoredMode(mode: AutoUploadMode): void {
  try {
    localStorage.setItem(AUTO_UPLOAD_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

function readStoredCursor(
  storageKey = SEQ_CURSOR_STORAGE_KEY,
  defaultStart = DEFAULT_START_TMDB_ID
): StoredCursorState {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredCursorState>;
      const nextTmdbId =
        typeof parsed.nextTmdbId === 'number' && parsed.nextTmdbId >= defaultStart
          ? Math.floor(parsed.nextTmdbId)
          : defaultStart;
      const batchStart =
        typeof parsed.batchStart === 'number' && parsed.batchStart >= defaultStart
          ? Math.floor(parsed.batchStart)
          : defaultStart +
            Math.floor((nextTmdbId - defaultStart) / AUTO_UPLOAD_BATCH_SIZE) *
              AUTO_UPLOAD_BATCH_SIZE;
      const batchEnd =
        typeof parsed.batchEnd === 'number' && parsed.batchEnd >= batchStart
          ? Math.floor(parsed.batchEnd)
          : batchStart + AUTO_UPLOAD_BATCH_SIZE - 1;
      return { nextTmdbId, batchStart, batchEnd };
    }
  } catch {
    // Ignore storage errors
  }
  return {
    nextTmdbId: defaultStart,
    batchStart: defaultStart,
    batchEnd: defaultStart + AUTO_UPLOAD_BATCH_SIZE - 1,
  };
}

function writeStoredCursor(cursor: StoredCursorState, storageKey = SEQ_CURSOR_STORAGE_KEY): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(cursor));
  } catch {
    // Ignore storage errors
  }
}

export function readAutoUploadedIdRegistry(): string[] {
  try {
    const raw = localStorage.getItem(AUTO_UPLOADED_IDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(parsed.filter((v): v is string => typeof v === 'string' && v.length > 0))
    );
  } catch {
    return [];
  }
}

function writeAutoUploadedIdRegistry(ids: string[]): void {
  try {
    localStorage.setItem(AUTO_UPLOADED_IDS_STORAGE_KEY, JSON.stringify(Array.from(new Set(ids))));
  } catch {
    // Ignore storage errors
  }
}

type SnapshotListener = (snapshot: SequentialAutoUploadSnapshot) => void;

interface SequentialCallbacks {
  getKnownIds: () => Set<string>;
  onMovieAdded: (item: MediaTitleItem) => Promise<unknown>;
}

interface TmdbDiscoverMovieEntry {
  id: number;
  title?: string;
  poster_path?: string | null;
  release_date?: string;
  original_language?: string;
}

class SequentialAutoUploadController {
  private listeners = new Set<SnapshotListener>();
  private callbacks: SequentialCallbacks | null = null;
  private runToken = 0;
  private pollTimer: number | null = null;
  private snapshot: SequentialAutoUploadSnapshot;

  constructor() {
    const mode = readStoredMode();
    const storageKey =
      mode === 'indian_catalog' ? INDIAN_CURSOR_STORAGE_KEY : SEQ_CURSOR_STORAGE_KEY;
    const cursor = readStoredCursor(storageKey, defaultStartForMode(mode));
    const savedIds = readAutoUploadedIdRegistry();

    this.snapshot = {
      serverBacked: false,
      isRunning: false,
      mode,
      phase: 'idle',
      batchStart: cursor.batchStart,
      batchEnd: cursor.batchEnd,
      currentTmdbId: cursor.nextTmdbId,
      nextTmdbId: cursor.nextTmdbId,
      currentMovieTitle: '',
      currentPosterUrl: '',
      currentItemPercent: 0,
      currentItemStage: makeReadyMessage(mode, cursor.batchStart, cursor.batchEnd),
      scanCheckedCount: 0,
      scanTotalCount: AUTO_UPLOAD_BATCH_SIZE,
      foundIndianCount: 0,
      processedInBatch: 0,
      batchSize: AUTO_UPLOAD_BATCH_SIZE,
      addedInBatch: 0,
      skippedInBatch: 0,
      failedInBatch: 0,
      autoUploadedIds: savedIds,
      lastCompletedBatch: null,
      recentLogs: [],
      missingPosterItems: [],
    };

    if (typeof window !== 'undefined') {
      void this.syncFromServer();
    }
  }

  configureCallbacks(callbacks: SequentialCallbacks): void {
    this.callbacks = callbacks;
  }

  getSnapshot(): SequentialAutoUploadSnapshot {
    return this.snapshot;
  }

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<SequentialAutoUploadSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }

  private appendLog(entry: AutoUploadLogEntry): void {
    const nextLogs = [entry, ...this.snapshot.recentLogs].slice(0, 140);
    this.emit({ recentLogs: nextLogs });
  }

  private applyServerSnapshot(serverSnap: SequentialAutoUploadSnapshot): void {
    const mergedIds = Array.from(
      new Set([...readAutoUploadedIdRegistry(), ...(serverSnap.autoUploadedIds || [])])
    );
    writeAutoUploadedIdRegistry(mergedIds);
    writeStoredMode(serverSnap.mode);

    const storageKey =
      serverSnap.mode === 'indian_catalog' ? INDIAN_CURSOR_STORAGE_KEY : SEQ_CURSOR_STORAGE_KEY;
    writeStoredCursor(
      {
        nextTmdbId: serverSnap.nextTmdbId,
        batchStart: serverSnap.batchStart,
        batchEnd: serverSnap.batchEnd,
      },
      storageKey
    );

    this.emit({
      ...serverSnap,
      serverBacked: true,
      autoUploadedIds: mergedIds,
    });

    if (serverSnap.isRunning) {
      this.ensurePolling();
    } else {
      this.stopPolling();
    }
  }

  private ensurePolling(): void {
    if (typeof window === 'undefined' || this.pollTimer !== null) return;
    this.pollTimer = window.setInterval(() => {
      void this.syncFromServer();
    }, 1100);
  }

  private stopPolling(): void {
    if (typeof window === 'undefined' || this.pollTimer === null) return;
    window.clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  async syncFromServer(): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      const res = await fetch('/api/autoupload/status');
      if (!res.ok) return;
      const data = (await res.json()) as SequentialAutoUploadSnapshot;
      if (data && typeof data.batchStart === 'number') {
        this.applyServerSnapshot(data);
      }
    } catch {
      // Server polling unavailable; local fallback remains active
    }
  }

  setMode(mode: AutoUploadMode): void {
    if (this.snapshot.isRunning) {
      this.stop();
    }
    writeStoredMode(mode);
    const storageKey =
      mode === 'indian_catalog' ? INDIAN_CURSOR_STORAGE_KEY : SEQ_CURSOR_STORAGE_KEY;
    const cursor = readStoredCursor(storageKey, defaultStartForMode(mode));

    this.emit({
      mode,
      phase: 'idle',
      batchStart: cursor.batchStart,
      batchEnd: cursor.batchEnd,
      currentTmdbId: cursor.nextTmdbId,
      nextTmdbId: cursor.nextTmdbId,
      currentMovieTitle: '',
      currentPosterUrl: '',
      currentItemPercent: 0,
      currentItemStage: makeReadyMessage(mode, cursor.batchStart, cursor.batchEnd),
      scanCheckedCount: 0,
      scanTotalCount: AUTO_UPLOAD_BATCH_SIZE,
      foundIndianCount: 0,
      processedInBatch: 0,
      addedInBatch: 0,
      skippedInBatch: 0,
      failedInBatch: 0,
      lastCompletedBatch: null,
    });

    if (typeof window !== 'undefined') {
      void fetch('/api/autoupload/mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      })
        .then((r) => (r.ok ? (r.json() as Promise<SequentialAutoUploadSnapshot>) : null))
        .then((data) => {
          if (data) this.applyServerSnapshot(data);
        })
        .catch(() => {});
    }
  }

  recordAutoUploadedId(id: string): void {
    if (!id) return;
    const merged = Array.from(new Set([...this.snapshot.autoUploadedIds, id]));
    writeAutoUploadedIdRegistry(merged);
    this.emit({ autoUploadedIds: merged });
  }

  removeAutoUploadedIds(idsToRemove: Iterable<string>): void {
    const removeArr = Array.from(idsToRemove);
    const removeSet = new Set(removeArr);
    const remaining = this.snapshot.autoUploadedIds.filter((id) => !removeSet.has(id));
    writeAutoUploadedIdRegistry(remaining);
    this.emit({ autoUploadedIds: remaining });

    if (typeof window !== 'undefined' && removeArr.length > 0) {
      void fetch('/api/autoupload/remove-ids', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: removeArr }),
      }).catch(() => {});
    }
  }

  dismissMissingPoster(tmdbId: number, markUploaded = false): void {
    const cleanId = Math.floor(tmdbId);
    const nextMissing = (this.snapshot.missingPosterItems || []).filter(
      (m) => m.tmdbId !== cleanId
    );
    const nextIds = markUploaded
      ? Array.from(new Set([...this.snapshot.autoUploadedIds, String(cleanId)]))
      : this.snapshot.autoUploadedIds;
    if (markUploaded) {
      writeAutoUploadedIdRegistry(nextIds);
    }
    this.emit({ missingPosterItems: nextMissing, autoUploadedIds: nextIds });

    if (typeof window !== 'undefined') {
      void fetch('/api/autoupload/dismiss-missing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tmdbId: cleanId, markUploaded }),
      })
        .then((r) => (r.ok ? (r.json() as Promise<SequentialAutoUploadSnapshot>) : null))
        .then((data) => {
          if (data) this.applyServerSnapshot(data);
        })
        .catch(() => {});
    }
  }

  clearAutoUploadedRegistryAndReset(): void {
    this.stop();
    writeAutoUploadedIdRegistry([]);
    const tmdbReset: StoredCursorState = {
      nextTmdbId: DEFAULT_START_TMDB_ID,
      batchStart: DEFAULT_START_TMDB_ID,
      batchEnd: DEFAULT_START_TMDB_ID + AUTO_UPLOAD_BATCH_SIZE - 1,
    };
    const indianReset: StoredCursorState = {
      nextTmdbId: 1,
      batchStart: 1,
      batchEnd: AUTO_UPLOAD_BATCH_SIZE,
    };
    writeStoredCursor(tmdbReset, SEQ_CURSOR_STORAGE_KEY);
    writeStoredCursor(indianReset, INDIAN_CURSOR_STORAGE_KEY);

    const activeReset = this.snapshot.mode === 'indian_catalog' ? indianReset : tmdbReset;
    this.emit({
      isRunning: false,
      phase: 'idle',
      batchStart: activeReset.batchStart,
      batchEnd: activeReset.batchEnd,
      currentTmdbId: activeReset.nextTmdbId,
      nextTmdbId: activeReset.nextTmdbId,
      currentMovieTitle: '',
      currentPosterUrl: '',
      currentItemPercent: 0,
      currentItemStage: makeReadyMessage(
        this.snapshot.mode,
        activeReset.batchStart,
        activeReset.batchEnd
      ),
      scanCheckedCount: 0,
      scanTotalCount: AUTO_UPLOAD_BATCH_SIZE,
      foundIndianCount: 0,
      processedInBatch: 0,
      addedInBatch: 0,
      skippedInBatch: 0,
      failedInBatch: 0,
      autoUploadedIds: [],
      lastCompletedBatch: null,
      recentLogs: [],
      missingPosterItems: [],
    });

    if (typeof window !== 'undefined') {
      void fetch('/api/autoupload/reset', { method: 'POST' })
        .then((r) => (r.ok ? (r.json() as Promise<SequentialAutoUploadSnapshot>) : null))
        .then((data) => {
          if (data) this.applyServerSnapshot(data);
        })
        .catch(() => {});
    }
  }

  stop(): void {
    this.runToken++;
    this.stopPolling();
    if (this.snapshot.isRunning) {
      this.emit({
        isRunning: false,
        phase: 'idle',
        currentItemStage: `Paused at #${this.snapshot.nextTmdbId} (${this.snapshot.batchStart}–${this.snapshot.batchEnd})`,
      });
    }

    if (typeof window !== 'undefined') {
      void fetch('/api/autoupload/stop', { method: 'POST' })
        .then((r) => (r.ok ? (r.json() as Promise<SequentialAutoUploadSnapshot>) : null))
        .then((data) => {
          if (data) this.applyServerSnapshot(data);
        })
        .catch(() => {});
    }
  }

  start(): void {
    if (this.snapshot.isRunning) return;
    const knownIds = this.callbacks ? Array.from(this.callbacks.getKnownIds()) : [];
    const mode = this.snapshot.mode;

    if (typeof window !== 'undefined') {
      this.emit({
        isRunning: true,
        phase: 'scanning',
        currentItemPercent: 0,
        currentItemStage: `Starting continuous server background upload (#${this.snapshot.batchStart}–#${this.snapshot.batchEnd})...`,
      });

      void fetch('/api/autoupload/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ knownIds, mode }),
      })
        .then(async (res) => {
          if (!res.ok) throw new Error('Server auto upload route unavailable');
          const data = (await res.json()) as SequentialAutoUploadSnapshot;
          this.applyServerSnapshot(data);
        })
        .catch(() => {
          this.startBrowserFallbackLoop();
        });
      return;
    }

    this.startBrowserFallbackLoop();
  }

  private startBrowserFallbackLoop(): void {
    if (!this.callbacks) return;
    const myToken = ++this.runToken;
    const mode = this.snapshot.mode;
    const storageKey =
      mode === 'indian_catalog' ? INDIAN_CURSOR_STORAGE_KEY : SEQ_CURSOR_STORAGE_KEY;
    const defaultStart = defaultStartForMode(mode);

    let { nextTmdbId, batchStart, batchEnd } = readStoredCursor(storageKey, defaultStart);
    if (nextTmdbId > batchEnd || nextTmdbId < batchStart) {
      batchStart = Math.max(defaultStart, nextTmdbId);
      batchEnd = batchStart + AUTO_UPLOAD_BATCH_SIZE - 1;
      writeStoredCursor({ nextTmdbId: batchStart, batchStart, batchEnd }, storageKey);
    }

    void this.runContinuousBrowserLoop(myToken, mode, storageKey, batchStart, batchEnd);
  }

  private async runContinuousBrowserLoop(
    token: number,
    mode: AutoUploadMode,
    storageKey: string,
    initialBatchStart: number,
    initialBatchEnd: number
  ): Promise<void> {
    let batchStart = initialBatchStart;
    let batchEnd = initialBatchEnd;

    while (this.runToken === token) {
      this.emit({
        serverBacked: false,
        isRunning: true,
        phase: 'scanning',
        batchStart,
        batchEnd,
        currentTmdbId: batchStart,
        nextTmdbId: batchStart,
        currentMovieTitle: '',
        currentPosterUrl: '',
        currentItemPercent: 0,
        currentItemStage:
          mode === 'indian_catalog'
            ? `Fast-fetching 1,000 Hindi movies (#${batchStart}–#${batchEnd})...`
            : `Fast-checking TMDB #${batchStart}–#${batchEnd} (1,000 IDs) for Hindi movies...`,
        scanCheckedCount: 0,
        scanTotalCount: AUTO_UPLOAD_BATCH_SIZE,
        foundIndianCount: 0,
        processedInBatch: 0,
        addedInBatch: 0,
        skippedInBatch: 0,
        failedInBatch: 0,
      });

      if (mode === 'indian_catalog') {
        await this.runIndianCatalogBatch(token, batchStart, batchEnd);
      } else {
        await this.runTmdbIdIndianScanBatch(token, batchStart, batchEnd);
      }

      if (this.runToken !== token) return;

      batchStart = batchEnd + 1;
      batchEnd = batchStart + AUTO_UPLOAD_BATCH_SIZE - 1;
      writeStoredCursor(
        { nextTmdbId: batchStart, batchStart, batchEnd },
        storageKey
      );
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  private async runTmdbIdIndianScanBatch(
    token: number,
    batchStart: number,
    batchEnd: number
  ): Promise<void> {
    const callbacks = this.callbacks;
    if (!callbacks) return;

    const knownIds = callbacks.getKnownIds();
    const allIds = Array.from({ length: batchEnd - batchStart + 1 }, (_, i) => batchStart + i);
    const indianTargets: { id: number; title: string; posterPath: string }[] = [];

    let checked = 0;
    let skipped = 0;
    const CONCURRENCY = 20;

    for (let i = 0; i < allIds.length; i += CONCURRENCY) {
      if (this.runToken !== token) return;
      const chunk = allIds.slice(i, i + CONCURRENCY);

      const results = await Promise.all(
        chunk.map(async (id) => {
          const strId = String(id);
          if (
            knownIds.has(strId) ||
            knownIds.has(`tmdb_${strId}`) ||
            knownIds.has(`tmdb_movie_${strId}`) ||
            knownIds.has(`movie_${strId}`)
          ) {
            return { id, status: 'exists' as const };
          }
          const res = await fetchTmdbEndpointWithRotation<TmdbMovieDetails>(`/movie/${id}`, '', 4500);
          if (res.status === 404 || !res.data || !res.data.title) {
            return { id, status: 'not_found' as const };
          }
          if (!isIndianMovieDetails(res.data)) {
            return { id, status: 'non_indian' as const, title: res.data.title };
          }
          return {
            id,
            status: 'indian' as const,
            title: res.data.title,
            posterPath: res.data.poster_path || '',
          };
        })
      );

      if (this.runToken !== token) return;

      for (const r of results) {
        checked++;
        if (r.status === 'indian') {
          indianTargets.push({
            id: r.id,
            title: r.title,
            posterPath: r.posterPath,
          });
        } else {
          skipped++;
        }
      }

      const scanPct = Math.round((checked / allIds.length) * 100);
      this.emit({
        phase: 'scanning',
        currentTmdbId: chunk[chunk.length - 1],
        currentItemPercent: scanPct,
        currentItemStage: `Fast-checking TMDB #${batchStart}–#${batchEnd} (${checked}/${allIds.length}) · Found ${indianTargets.length} Hindi`,
        scanCheckedCount: checked,
        scanTotalCount: allIds.length,
        foundIndianCount: indianTargets.length,
        skippedInBatch: skipped,
      });
    }

    if (this.runToken !== token) return;

    await this.uploadMatchedIndianTargets(
      token,
      'tmdb_id_range',
      SEQ_CURSOR_STORAGE_KEY,
      batchStart,
      batchEnd,
      indianTargets,
      skipped
    );
  }

  private async runIndianCatalogBatch(
    token: number,
    batchStart: number,
    batchEnd: number
  ): Promise<void> {
    const callbacks = this.callbacks;
    if (!callbacks) return;

    const knownIds = callbacks.getKnownIds();
    // 20 movies per TMDB /discover page -> 50 pages = 1,000 Indian movies per batch
    const batchNumber = Math.floor((batchStart - 1) / AUTO_UPLOAD_BATCH_SIZE);
    const startPage = batchNumber * 50 + 1;
    const totalPages = 50;

    const discovered: { id: number; title: string; posterPath: string }[] = [];
    const seenIds = new Set<number>();
    let pagesFetched = 0;

    for (let offset = 0; offset < totalPages; offset += 5) {
      if (this.runToken !== token) return;
      const chunkPages = Array.from(
        { length: Math.min(5, totalPages - offset) },
        (_, k) => startPage + offset + k
      );
      const responses = await Promise.all(
        chunkPages.map((page) =>
          fetchTmdbEndpointWithRotation<{ results?: TmdbDiscoverMovieEntry[] }>(
            '/discover/movie',
            `with_original_language=hi&with_origin_country=IN&sort_by=popularity.desc&include_adult=false&page=${page}`,
            5500
          )
        )
      );
      if (this.runToken !== token) return;

      pagesFetched += chunkPages.length;
      for (const res of responses) {
        for (const m of res.data?.results || []) {
          if (!m?.id || seenIds.has(m.id)) continue;
          if ((m.original_language || '').toLowerCase() !== HINDI_LANGUAGE_CODE) continue;
          seenIds.add(m.id);
          discovered.push({
            id: m.id,
            title: m.title || `TMDB #${m.id}`,
            posterPath: m.poster_path || '',
          });
        }
      }

      const scanPct = Math.round((pagesFetched / totalPages) * 100);
      this.emit({
        phase: 'scanning',
        currentItemPercent: scanPct,
        currentItemStage: `Fast-fetching Hindi movies #${batchStart}–#${batchEnd} · Found ${discovered.length} Hindi`,
        scanCheckedCount: discovered.length,
        scanTotalCount: AUTO_UPLOAD_BATCH_SIZE,
        foundIndianCount: discovered.length,
      });
    }

    if (this.runToken !== token) return;

    const targets: { id: number; title: string; posterPath: string }[] = [];
    let skipped = 0;

    for (const entry of discovered.slice(0, AUTO_UPLOAD_BATCH_SIZE)) {
      const strId = String(entry.id);
      if (
        knownIds.has(strId) ||
        knownIds.has(`tmdb_${strId}`) ||
        knownIds.has(`tmdb_movie_${strId}`) ||
        knownIds.has(`movie_${strId}`)
      ) {
        skipped++;
      } else {
        targets.push(entry);
      }
    }

    await this.uploadMatchedIndianTargets(
      token,
      'indian_catalog',
      INDIAN_CURSOR_STORAGE_KEY,
      batchStart,
      batchEnd,
      targets,
      skipped
    );
  }

  private async uploadMatchedIndianTargets(
    token: number,
    mode: AutoUploadMode,
    cursorStorageKey: string,
    batchStart: number,
    batchEnd: number,
    targets: { id: number; title: string; posterPath: string }[],
    initialSkipped: number
  ): Promise<void> {
    let added = 0;
    let skipped = initialSkipped;
    let failed = 0;
    const totalToUpload = targets.length;

    if (totalToUpload === 0) {
      const nextBatchStart = batchEnd + 1;
      const nextBatchEnd = nextBatchStart + AUTO_UPLOAD_BATCH_SIZE - 1;
      writeStoredCursor(
        { nextTmdbId: nextBatchStart, batchStart: nextBatchStart, batchEnd: nextBatchEnd },
        cursorStorageKey
      );

      this.appendLog({
        tmdbId: batchStart,
        title: `Batch #${batchStart}–#${batchEnd}`,
        status: 'skipped',
        message: `Checked 1,000 IDs: 0 new Hindi movies found — auto-starting #${nextBatchStart}–#${nextBatchEnd}`,
        timestamp: Date.now(),
      });

      this.emit({
        isRunning: true,
        phase: 'scanning',
        batchStart: nextBatchStart,
        batchEnd: nextBatchEnd,
        currentTmdbId: nextBatchStart,
        nextTmdbId: nextBatchStart,
        currentMovieTitle: '',
        currentPosterUrl: '',
        currentItemPercent: 100,
        currentItemStage: `Checked #${batchStart}–#${batchEnd}: 0 Hindi found. Auto-starting #${nextBatchStart}–#${nextBatchEnd}...`,
        processedInBatch: AUTO_UPLOAD_BATCH_SIZE,
        addedInBatch: 0,
        skippedInBatch: skipped,
        failedInBatch: 0,
        lastCompletedBatch: {
          mode,
          start: batchStart,
          end: batchEnd,
          added: 0,
          skipped,
          foundIndian: 0,
        },
      });
      return;
    }

    this.emit({
      phase: 'uploading',
      foundIndianCount: totalToUpload,
      currentItemPercent: 0,
      currentItemStage: `Found ${totalToUpload} Hindi ${
        totalToUpload === 1 ? 'movie' : 'movies'
      } — uploading...`,
    });

    for (let idx = 0; idx < totalToUpload; idx++) {
      if (this.runToken !== token) return;
      const callbacks = this.callbacks;
      if (!callbacks) break;

      const target = targets[idx];
      const strId = String(target.id);

      this.emit({
        phase: 'uploading',
        currentTmdbId: target.id,
        currentMovieTitle: target.title,
        currentPosterUrl: target.posterPath ? `${TMDB_IMAGE_BASE}/w500${target.posterPath}` : '',
        currentItemPercent: 8,
        currentItemStage: `Uploading Hindi movie ${idx + 1}/${totalToUpload}: ${target.title} (TMDB #${target.id})`,
      });

      try {
        const resolved = await resolveMovieForAiUpload(strId, {
          featuredInHero: false,
          heroOrder: 99,
          isTrending: true,
          isNew: false,
          autoSelectQualityBadges: true,
          fastSkip404: true,
          isAutoUploaded: true,
          allowMissingPoster: true,
          onProgress: (p) => {
            if (this.runToken !== token) return;
            this.emit({
              currentTmdbId: target.id,
              currentItemPercent: Math.max(10, Math.min(92, p.percent)),
              currentItemStage: `TMDB #${target.id} · ${p.stage}`,
            });
          },
        });

        if (this.runToken !== token) return;

        if (!resolved.item.isIndian) {
          skipped++;
          this.appendLog({
            tmdbId: target.id,
            title: resolved.item.title || target.title,
            status: 'skipped',
            message: 'Non-Hindi movie — skipped',
            timestamp: Date.now(),
          });
          this.emit({
            processedInBatch: idx + 1,
            skippedInBatch: skipped,
          });
          continue;
        }

        if (resolved.missingPoster) {
          skipped++;
          const missingItem: MissingPosterItem = {
            tmdbId: target.id,
            title: resolved.item.title || target.title,
            releaseYear: resolved.item.releaseYear || '2026',
            genre: resolved.item.genre || 'Cinema',
            synopsis: resolved.item.synopsis || '',
            backdropUrl: resolved.item.heroBannerUrl || '',
            logoUrl: resolved.item.logoUrl || '',
            cast: resolved.item.cast || '',
            director: resolved.item.director || '',
            durationLabel: resolved.item.durationLabel || '',
            maturityRating: resolved.item.maturityRating || 'PG-13',
            releaseDate: resolved.item.releaseDate || '',
            voteAverage: resolved.item.voteAverage,
            timestamp: Date.now(),
          };
          const prevMissing = this.snapshot.missingPosterItems || [];
          const nextMissing = [
            missingItem,
            ...prevMissing.filter((m) => m.tmdbId !== target.id),
          ].slice(0, 40);
          this.appendLog({
            tmdbId: target.id,
            title: missingItem.title,
            status: 'skipped',
            message: 'Poster not found — added to Needs Poster list for URL/file upload',
            timestamp: Date.now(),
          });
          this.emit({
            processedInBatch: idx + 1,
            skippedInBatch: skipped,
            missingPosterItems: nextMissing,
          });
          continue;
        }

        const stampedItem: MediaTitleItem = {
          ...resolved.item,
          id: strId,
          isIndian: true,
          isAutoUploaded: true,
          addedAt: Date.now(),
        };

        this.emit({
          currentMovieTitle: stampedItem.title,
          currentPosterUrl: stampedItem.posterUrl,
          currentItemPercent: 95,
          currentItemStage: `Saving "${stampedItem.title}" to Local & Cloud...`,
        });

        await callbacks.onMovieAdded(stampedItem);

        if (this.runToken !== token) return;

        this.recordAutoUploadedId(stampedItem.id);
        added++;

        const pctProcessed =
          mode === 'tmdb_id_range'
            ? AUTO_UPLOAD_BATCH_SIZE
            : Math.min(AUTO_UPLOAD_BATCH_SIZE, idx + 1 + initialSkipped);

        this.emit({
          currentMovieTitle: stampedItem.title,
          currentPosterUrl: stampedItem.posterUrl,
          currentItemPercent: 100,
          currentItemStage: `Uploaded Hindi Movie · ${stampedItem.title} (${idx + 1}/${totalToUpload})`,
          processedInBatch: pctProcessed,
          addedInBatch: added,
        });

        this.appendLog({
          tmdbId: target.id,
          title: stampedItem.title,
          posterUrl: stampedItem.posterUrl,
          status: 'added',
          message: `Hindi · ${(stampedItem.qualityBadges || []).join(', ').toUpperCase() || 'HD'} · Embed saved`,
          timestamp: Date.now(),
        });

        await new Promise((r) => setTimeout(r, 150));
      } catch (err) {
        if (this.runToken !== token) return;
        const msg = err instanceof Error ? err.message : 'Skipped';
        const isNotFound = msg.includes('404') || msg.includes('Not possible') || msg.includes('Poster');
        if (isNotFound) {
          skipped++;
        } else {
          failed++;
        }

        this.emit({
          currentItemPercent: 100,
          currentItemStage: `TMDB #${target.id} unavailable — advancing`,
          skippedInBatch: skipped,
          failedInBatch: failed,
        });

        this.appendLog({
          tmdbId: target.id,
          title: target.title || `TMDB #${target.id}`,
          status: isNotFound ? 'skipped' : 'error',
          message: msg,
          timestamp: Date.now(),
        });
      }
    }

    if (this.runToken !== token) return;

    const nextBatchStart = batchEnd + 1;
    const nextBatchEnd = nextBatchStart + AUTO_UPLOAD_BATCH_SIZE - 1;
    writeStoredCursor(
      { nextTmdbId: nextBatchStart, batchStart: nextBatchStart, batchEnd: nextBatchEnd },
      cursorStorageKey
    );

    this.emit({
      isRunning: true,
      phase: 'scanning',
      batchStart: nextBatchStart,
      batchEnd: nextBatchEnd,
      currentTmdbId: nextBatchStart,
      nextTmdbId: nextBatchStart,
      currentItemPercent: 100,
      currentItemStage: `Batch #${batchStart}–#${batchEnd} complete (${added} added). Auto-starting #${nextBatchStart}–#${nextBatchEnd}...`,
      processedInBatch: AUTO_UPLOAD_BATCH_SIZE,
      addedInBatch: added,
      skippedInBatch: skipped,
      failedInBatch: failed,
      lastCompletedBatch: {
        mode,
        start: batchStart,
        end: batchEnd,
        added,
        skipped,
        foundIndian: totalToUpload,
      },
    });
  }
}

export const sequentialAutoUpload = new SequentialAutoUploadController();

export interface AutoUploadStatus {
  isActive: boolean;
  currentPage: number;
  totalAddedThisSession: number;
  lastMovieTitle?: string;
  error?: string;
}

/**
 * Searches TMDB for a movie not currently in the catalog, resolves it online within seconds,
 * attaches portrait poster, movie icon, 4K badges, bingeapi.st embed, and saves it.
 */
export async function searchAndAutoUploadOnlineMovie(
  query: string,
  getKnownIds: () => Set<string>,
  onMovieAdded: (item: MediaTitleItem) => Promise<void> | void
): Promise<MediaTitleItem | null> {
  const trimmed = query.trim();
  if (!trimmed || trimmed.length < 2) return null;

  // Numeric TMDB ID direct lookup
  if (/^\d+$/.test(trimmed)) {
    const known = getKnownIds();
    if (known.has(trimmed) || known.has(`tmdb_${trimmed}`) || known.has(`movie_${trimmed}`)) {
      return null;
    }
    const resolved = await resolveMovieForAiUpload(trimmed, {
      featuredInHero: false,
      heroOrder: 99,
      isTrending: true,
      isNew: true,
      autoSelectQualityBadges: true,
      onProgress: () => {},
    });
    if (resolved?.item) {
      await onMovieAdded(resolved.item);
      return resolved.item;
    }
    return null;
  }

  // Name search via TMDB API (with key rotation)
  const searchRes = await fetchTmdbEndpointWithRotation<{
    results?: { id: number; title: string; poster_path?: string | null }[];
  }>('/search/movie', `query=${encodeURIComponent(trimmed)}&include_adult=false`);

  const results = searchRes.data?.results || [];
  const known = getKnownIds();

  // Find first match with poster that is not yet saved
  const candidate = results.find(
    (r) =>
      r.id &&
      r.poster_path &&
      !known.has(String(r.id)) &&
      !known.has(`tmdb_${r.id}`) &&
      !known.has(`movie_${r.id}`)
  );

  if (!candidate) return null;

  const resolved = await resolveMovieForAiUpload(String(candidate.id), {
    featuredInHero: false,
    heroOrder: 99,
    isTrending: true,
    isNew: true,
    autoSelectQualityBadges: true,
    onProgress: () => {},
  });

  if (resolved?.item) {
    await onMovieAdded(resolved.item);
    return resolved.item;
  }

  return null;
}


