export type MediaType = 'movie' | 'series';

export type VideoSourceType = 'file' | 'vimeo' | 'youtube' | 'embed';

export type QualityBadgeId = 'bose' | '4k' | 'dolby' | 'dolby_atmos' | 'dolby_vision';

export const QUALITY_BADGE_IDS: readonly QualityBadgeId[] = [
  'bose',
  '4k',
  'dolby',
  'dolby_atmos',
  'dolby_vision',
] as const;

export interface EpisodeItem {
  id: string;
  titleId: string;
  sourceType?: VideoSourceType;
  seasonNumber: number;
  episodeNumber: number;
  episodeTitle: string;
  embedUrl: string;
  thumbnailUrl: string;
  durationLabel: string;
  synopsis: string;
  visibility?: 'public' | 'private';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MediaTitleItem {
  id: string;
  ownerId: string;
  visibility?: 'public' | 'private';
  title: string;
  mediaType: MediaType;
  sourceType?: VideoSourceType;
  heroBannerUrl: string;
  posterUrl: string;
  logoUrl: string;
  embedUrl: string;
  trailerUrl?: string;
  synopsis: string;
  genre: string;
  releaseYear: string;
  releaseDate?: string;
  durationLabel: string;
  maturityRating: string;
  cast: string;
  director: string;
  featuredInHero: boolean;
  heroOrder: number;
  isTrending: boolean;
  isNew: boolean;
  inMyList: boolean;
  tmdbId?: number;
  originCountries?: string[];
  isIndian?: boolean;
  voteAverage?: number;
  popularity?: number;
  seasonNumbers?: number[];
  loadedSeasons?: number[];
  qualityBadges?: QualityBadgeId[];
  episodes: EpisodeItem[];
  hasLocalVideoBlob?: boolean;
  isStarter?: boolean;
  isAutoUploaded?: boolean;
  isUserAdded?: boolean;
  addedAt?: number;
  detailsLoaded?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WatchProgressItem {
  titleId: string;
  episodeId: string;
  positionSeconds: number;
  durationSeconds: number;
  lastWatchedAt?: number;
  updatedAt?: unknown;
}

/**
 * Validation limits synchronized verbatim with firebase-blueprint.json and firestore.rules
 */
export const FIELD_LIMITS = {
  ID_MAX: 128,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  TITLE_MAX: 160,
  EPISODE_TITLE_MAX: 180,
  URL_MAX: 2048,
  HERO_DATA_MAX: 450000,
  POSTER_DATA_MAX: 450000,
  LOGO_DATA_MAX: 250000,
  THUMB_DATA_MAX: 250000,
  SYNOPSIS_MAX: 1200,
  EPISODE_SYNOPSIS_MAX: 800,
  GENRE_MAX: 80,
  YEAR_MAX: 16,
  RELEASE_DATE_MAX: 32,
  DURATION_MAX: 40,
  RATING_MAX: 24,
  CAST_MAX: 300,
  DIRECTOR_MAX: 160,
  SEASON_MIN: 1,
  SEASON_MAX: 99,
  EPISODE_MIN: 1,
  EPISODE_MAX: 9999,
} as const;

export function sanitizeId(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, FIELD_LIMITS.ID_MAX);
  return cleaned || `item-${Date.now()}`;
}

export function buildCanonicalTmdbDocId(tmdbId: number, mediaType: MediaType): string {
  const prefix = mediaType === 'series' ? 'tmdb_tv' : 'tmdb_movie';
  return sanitizeId(`${prefix}_${Math.floor(tmdbId)}`);
}

export function generateSafeId(prefix = 'title'): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 12);
  return sanitizeId(`${prefix}_${Date.now().toString(36)}_${randomPart}`);
}

/**
 * Defensive sanitizer for any saved entry loaded from IndexedDB or Firestore.
 * Guarantees malformed or legacy fields never break React rendering while preserving all user-saved movies.
 */
export function normalizeMediaTitleItem(raw: unknown): MediaTitleItem | null {
  try {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    const rawId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
    if (!rawId) return null;

    const mediaType: MediaType = obj.mediaType === 'series' ? 'series' : 'movie';
    const rawEpisodes = Array.isArray(obj.episodes) ? obj.episodes : [];
    const safeEpisodes: EpisodeItem[] = [];
    for (const ep of rawEpisodes) {
      if (!ep || typeof ep !== 'object') continue;
      const e = ep as Record<string, unknown>;
      safeEpisodes.push({
        id: typeof e.id === 'string' && e.id ? e.id : generateSafeId('ep'),
        titleId: typeof e.titleId === 'string' && e.titleId ? e.titleId : rawId,
        sourceType:
          e.sourceType === 'file' ||
          e.sourceType === 'vimeo' ||
          e.sourceType === 'youtube' ||
          e.sourceType === 'embed'
            ? e.sourceType
            : undefined,
        seasonNumber: Math.max(1, Number(e.seasonNumber) || 1),
        episodeNumber: Math.max(1, Number(e.episodeNumber) || 1),
        episodeTitle: typeof e.episodeTitle === 'string' && e.episodeTitle ? e.episodeTitle : 'Episode',
        embedUrl: typeof e.embedUrl === 'string' ? e.embedUrl : '',
        thumbnailUrl: typeof e.thumbnailUrl === 'string' ? e.thumbnailUrl : '',
        durationLabel: typeof e.durationLabel === 'string' ? e.durationLabel : '',
        synopsis: typeof e.synopsis === 'string' ? e.synopsis : '',
        visibility: e.visibility === 'private' ? 'private' : 'public',
      });
    }

    const tmdbNum = Number(obj.tmdbId);
    const voteNum = Number(obj.voteAverage);
    const popNum = Number(obj.popularity);
    const addedAtNum = Number(obj.addedAt);

    return {
      id: rawId,
      ownerId: typeof obj.ownerId === 'string' && obj.ownerId ? obj.ownerId : 'owner_2611',
      visibility: obj.visibility === 'private' ? 'private' : 'public',
      title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : 'Untitled',
      mediaType,
      sourceType:
        obj.sourceType === 'file' ||
        obj.sourceType === 'vimeo' ||
        obj.sourceType === 'youtube' ||
        obj.sourceType === 'embed'
          ? obj.sourceType
          : undefined,
      heroBannerUrl: typeof obj.heroBannerUrl === 'string' ? obj.heroBannerUrl : '',
      posterUrl: typeof obj.posterUrl === 'string' ? obj.posterUrl : '',
      logoUrl: typeof obj.logoUrl === 'string' ? obj.logoUrl : '',
      embedUrl: typeof obj.embedUrl === 'string' ? obj.embedUrl : '',
      trailerUrl: typeof obj.trailerUrl === 'string' ? obj.trailerUrl : '',
      synopsis: typeof obj.synopsis === 'string' ? obj.synopsis : '',
      genre: typeof obj.genre === 'string' ? obj.genre : 'Cinema',
      releaseYear: typeof obj.releaseYear === 'string' ? obj.releaseYear : '',
      releaseDate: typeof obj.releaseDate === 'string' ? obj.releaseDate : '',
      durationLabel: typeof obj.durationLabel === 'string' ? obj.durationLabel : '',
      maturityRating: typeof obj.maturityRating === 'string' ? obj.maturityRating : '',
      cast: typeof obj.cast === 'string' ? obj.cast : '',
      director: typeof obj.director === 'string' ? obj.director : '',
      featuredInHero: Boolean(obj.featuredInHero),
      heroOrder: Number.isFinite(Number(obj.heroOrder)) ? Number(obj.heroOrder) : 99,
      isTrending: Boolean(obj.isTrending),
      isNew: Boolean(obj.isNew),
      inMyList: Boolean(obj.inMyList),
      tmdbId: Number.isFinite(tmdbNum) && tmdbNum > 0 ? tmdbNum : undefined,
      originCountries: Array.isArray(obj.originCountries)
        ? obj.originCountries.filter((c): c is string => typeof c === 'string')
        : undefined,
      isIndian: Boolean(obj.isIndian),
      voteAverage: Number.isFinite(voteNum) && voteNum > 0 ? voteNum : undefined,
      popularity: Number.isFinite(popNum) ? popNum : 0,
      seasonNumbers: Array.isArray(obj.seasonNumbers)
        ? obj.seasonNumbers.map(Number).filter((n) => Number.isFinite(n) && n >= 1)
        : undefined,
      loadedSeasons: Array.isArray(obj.loadedSeasons)
        ? obj.loadedSeasons.map(Number).filter((n) => Number.isFinite(n) && n >= 1)
        : undefined,
      qualityBadges: Array.isArray(obj.qualityBadges)
        ? obj.qualityBadges.filter(
            (b): b is QualityBadgeId =>
              typeof b === 'string' && (QUALITY_BADGE_IDS as readonly string[]).includes(b)
          )
        : [],
      episodes: safeEpisodes,
      hasLocalVideoBlob: Boolean(obj.hasLocalVideoBlob),
      isStarter: Boolean(obj.isStarter),
      isAutoUploaded: Boolean(obj.isAutoUploaded),
      isUserAdded: Boolean(obj.isUserAdded),
      addedAt: Number.isFinite(addedAtNum) && addedAtNum > 0 ? addedAtNum : undefined,
      detailsLoaded: Boolean(obj.detailsLoaded),
      createdAt: obj.createdAt,
      updatedAt: obj.updatedAt,
    };
  } catch {
    return null;
  }
}
