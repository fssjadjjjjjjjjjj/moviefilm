import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { initializeApp } from 'firebase/app';
import {
  doc,
  Firestore,
  getDoc,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const TVDB_ORIGIN = 'https://www.thetvdb.com';
const TVDB_USER_AGENT = 'Mozilla/5.0 (compatible; KinoPlusBot/1.0)';

const TMDB_API_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';
const TMDB_API_KEYS = [
  '4e44d9029b1270a757cddc766a1bcb63',
];
let serverTmdbKeyIndex = 0;

const DEFAULT_START_TMDB_ID = 12000;
const AUTO_UPLOAD_BATCH_SIZE = 1000;
const HINDI_LANGUAGE_CODE = 'hi';
const QUALITY_BADGE_POOL = ['4k', 'bose', 'dolby', 'dolby_atmos', 'dolby_vision'] as const;
const SERVER_STATE_PATH = path.join(os.tmpdir(), 'splus_autoupload_state.json');

type AutoUploadMode = 'tmdb_id_range' | 'indian_catalog';
type AutoUploadPhase = 'idle' | 'scanning' | 'uploading' | 'complete';
type AutoUploadLogStatus = 'added' | 'already_exists' | 'skipped' | 'error';

interface ServerAutoUploadLogEntry {
  tmdbId: number;
  title: string;
  posterUrl?: string;
  status: AutoUploadLogStatus;
  message: string;
  timestamp: number;
}

interface ServerBatchSummary {
  mode: AutoUploadMode;
  start: number;
  end: number;
  added: number;
  skipped: number;
  foundIndian: number;
}

interface ServerMissingPosterItem {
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

interface ServerAutoUploadSnapshot {
  serverBacked: boolean;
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
  lastCompletedBatch: ServerBatchSummary | null;
  recentLogs: ServerAutoUploadLogEntry[];
  missingPosterItems: ServerMissingPosterItem[];
}

interface PersistedServerCursors {
  tmdbCursor: { nextTmdbId: number; batchStart: number; batchEnd: number };
  indianCursor: { nextTmdbId: number; batchStart: number; batchEnd: number };
}

function initServerFirestore(): Firestore | null {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = fs.readFileSync(configPath, 'utf-8');
    const cfg = JSON.parse(raw) as {
      apiKey?: string;
      authDomain?: string;
      projectId?: string;
      storageBucket?: string;
      messagingSenderId?: string;
      appId?: string;
      firestoreDatabaseId?: string;
    };
    const app = initializeApp(cfg, 'server_autoupload');
    return cfg.firestoreDatabaseId
      ? getFirestore(app, cfg.firestoreDatabaseId)
      : getFirestore(app);
  } catch (err) {
    console.warn('Server Firestore init warning:', err);
    return null;
  }
}

const serverDb = initServerFirestore();

function defaultRangeCursor(startId = DEFAULT_START_TMDB_ID) {
  return {
    nextTmdbId: startId,
    batchStart: startId,
    batchEnd: startId + AUTO_UPLOAD_BATCH_SIZE - 1,
  };
}

function defaultIndianCursor() {
  return {
    nextTmdbId: 1,
    batchStart: 1,
    batchEnd: AUTO_UPLOAD_BATCH_SIZE,
  };
}

function makeReadyStage(mode: AutoUploadMode, batchStart: number, batchEnd: number): string {
  return mode === 'indian_catalog'
    ? `Ready to fetch 1,000 Hindi movies (#${batchStart}–#${batchEnd}) in background`
    : `Ready to scan TMDB #${batchStart}–#${batchEnd} (1,000/cycle, Hindi movies only)`;
}

function createInitialServerSnapshot(): ServerAutoUploadSnapshot {
  const c = defaultRangeCursor();
  return {
    serverBacked: true,
    isRunning: false,
    mode: 'tmdb_id_range',
    phase: 'idle',
    batchStart: c.batchStart,
    batchEnd: c.batchEnd,
    currentTmdbId: c.nextTmdbId,
    nextTmdbId: c.nextTmdbId,
    currentMovieTitle: '',
    currentPosterUrl: '',
    currentItemPercent: 0,
    currentItemStage: makeReadyStage('tmdb_id_range', c.batchStart, c.batchEnd),
    scanCheckedCount: 0,
    scanTotalCount: AUTO_UPLOAD_BATCH_SIZE,
    foundIndianCount: 0,
    processedInBatch: 0,
    batchSize: AUTO_UPLOAD_BATCH_SIZE,
    addedInBatch: 0,
    skippedInBatch: 0,
    failedInBatch: 0,
    autoUploadedIds: [],
    lastCompletedBatch: null,
    recentLogs: [],
    missingPosterItems: [],
  };
}

function loadPersistedServerState(): {
  snapshot: ServerAutoUploadSnapshot;
  cursors: PersistedServerCursors;
} {
  const fallback: {
    snapshot: ServerAutoUploadSnapshot;
    cursors: PersistedServerCursors;
  } = {
    snapshot: createInitialServerSnapshot(),
    cursors: {
      tmdbCursor: defaultRangeCursor(),
      indianCursor: defaultIndianCursor(),
    },
  };

  try {
    if (!fs.existsSync(SERVER_STATE_PATH)) return fallback;
    const parsed = JSON.parse(fs.readFileSync(SERVER_STATE_PATH, 'utf-8')) as {
      snapshot?: Partial<ServerAutoUploadSnapshot>;
      cursors?: Partial<PersistedServerCursors>;
    };
    const mode: AutoUploadMode =
      parsed.snapshot?.mode === 'indian_catalog' ? 'indian_catalog' : 'tmdb_id_range';
    const tmdbCursor = parsed.cursors?.tmdbCursor?.batchStart
      ? parsed.cursors.tmdbCursor
      : defaultRangeCursor();
    const indianCursor = parsed.cursors?.indianCursor?.batchStart
      ? parsed.cursors.indianCursor
      : defaultIndianCursor();
    const activeCursor = mode === 'indian_catalog' ? indianCursor : tmdbCursor;

    return {
      cursors: { tmdbCursor, indianCursor },
      snapshot: {
        ...createInitialServerSnapshot(),
        ...(parsed.snapshot || {}),
        serverBacked: true,
        mode,
        batchSize: AUTO_UPLOAD_BATCH_SIZE,
        batchStart: parsed.snapshot?.batchStart ?? activeCursor.batchStart,
        batchEnd: parsed.snapshot?.batchEnd ?? activeCursor.batchEnd,
        currentTmdbId: parsed.snapshot?.currentTmdbId ?? activeCursor.nextTmdbId,
        nextTmdbId: parsed.snapshot?.nextTmdbId ?? activeCursor.nextTmdbId,
        autoUploadedIds: Array.isArray(parsed.snapshot?.autoUploadedIds)
          ? Array.from(new Set(parsed.snapshot.autoUploadedIds.filter((v) => typeof v === 'string')))
          : [],
        recentLogs: Array.isArray(parsed.snapshot?.recentLogs)
          ? parsed.snapshot.recentLogs.slice(0, 140)
          : [],
        missingPosterItems: Array.isArray(parsed.snapshot?.missingPosterItems)
          ? parsed.snapshot.missingPosterItems.slice(0, 40)
          : [],
      },
    };
  } catch {
    return fallback;
  }
}

const loadedServerState = loadPersistedServerState();
let serverSnapshot: ServerAutoUploadSnapshot = loadedServerState.snapshot;
const serverCursors: PersistedServerCursors = loadedServerState.cursors;
const serverKnownIds = new Set<string>(serverSnapshot.autoUploadedIds);
let serverRunToken = 0;
let lastStatePersistMs = 0;

function persistServerState(force = false): void {
  const now = Date.now();
  if (!force && now - lastStatePersistMs < 750) return;
  lastStatePersistMs = now;
  try {
    const tmpPath = `${SERVER_STATE_PATH}.tmp`;
    fs.writeFileSync(
      tmpPath,
      JSON.stringify({
        snapshot: {
          ...serverSnapshot,
          recentLogs: serverSnapshot.recentLogs.slice(0, 120),
        },
        cursors: serverCursors,
      }),
      'utf-8'
    );
    fs.renameSync(tmpPath, SERVER_STATE_PATH);
  } catch {
    // Non-fatal persistence error
  }
}

function updateServerSnapshot(
  patch: Partial<ServerAutoUploadSnapshot>,
  forcePersist = false
): void {
  serverSnapshot = { ...serverSnapshot, ...patch, serverBacked: true };
  persistServerState(forcePersist);
}

function appendServerLog(entry: ServerAutoUploadLogEntry): void {
  const nextLogs = [entry, ...serverSnapshot.recentLogs].slice(0, 140);
  updateServerSnapshot({ recentLogs: nextLogs });
}

interface TheTvdbLookupPayload {
  found: boolean;
  thetvdbUrl: string;
  title: string;
  overview: string;
  posters: string[];
  backgrounds: string[];
  logos: string[];
}

function decodeHtmlEntities(input: string): string {
  return (input || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function toTvdbSlug(rawTitle: string): string {
  return (rawTitle || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function extractUrlsInTabPanel(html: string, panelId: string): string[] {
  const marker = `id="${panelId}"`;
  const startIdx = html.indexOf(marker);
  if (startIdx < 0) return [];
  const nextTabIdx = html.indexOf('role="tabpanel"', startIdx + marker.length);
  const chunk = nextTabIdx > startIdx ? html.slice(startIdx, nextTabIdx) : html.slice(startIdx, startIdx + 25000);
  const matches = chunk.match(/https:\/\/artworks\.thetvdb\.com\/banners\/[^"'\s<>)]+/g) || [];
  return Array.from(new Set(matches));
}

function parseTheTvdbMovieHtml(html: string, finalUrl: string): TheTvdbLookupPayload {
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const title = h1Match ? decodeHtmlEntities(h1Match[1].replace(/<[^>]+>/g, '')) : '';

  const overviewMatch =
    html.match(/<div[^>]+class="[^"]*change_translation_text[^"]*"[^>]+data-language="eng"[^>]*>\s*<p>([\s\S]*?)<\/p>/i) ||
    html.match(/<meta\s+name="description"\s+content="([^"]+)"/i);
  const overview = overviewMatch ? decodeHtmlEntities(overviewMatch[1].replace(/<[^>]+>/g, '')) : '';

  const panelPosters = extractUrlsInTabPanel(html, 'artwork-posters');
  const panelBackgrounds = extractUrlsInTabPanel(html, 'artwork-backgrounds');
  const panelClearLogos = extractUrlsInTabPanel(html, 'artwork-clearlogo');
  const panelIcons = extractUrlsInTabPanel(html, 'artwork-icons');

  const allBanners = Array.from(
    new Set(
      html.match(/https:\/\/artworks\.thetvdb\.com\/banners\/(?:movies|v4\/movie|series|v4\/series|posters|fanart|graphical)\/[^"'\s<>)]+/g) ||
        []
    )
  );

  const posters =
    panelPosters.length > 0
      ? panelPosters
      : allBanners.filter((u) => u.includes('/posters/'));
  const backgrounds =
    panelBackgrounds.length > 0
      ? panelBackgrounds
      : allBanners.filter((u) => u.includes('/backgrounds/') || u.includes('/fanart/'));
  const logos =
    panelClearLogos.length > 0 || panelIcons.length > 0
      ? Array.from(new Set([...panelClearLogos, ...panelIcons]))
      : allBanners.filter((u) => u.includes('/clearlogo/') || u.includes('/icons/') || u.includes('/graphical/'));

  return {
    found: Boolean(title || posters.length > 0 || backgrounds.length > 0),
    thetvdbUrl: finalUrl,
    title,
    overview,
    posters,
    backgrounds,
    logos,
  };
}

async function fetchTvdbPage(url: string): Promise<{ html: string; finalUrl: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: {
        'User-Agent': TVDB_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const html = await res.text();
    if (!html || !html.includes('artworks.thetvdb.com')) {
      return null;
    }
    return { html, finalUrl: res.url || url };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function lookupTvdbData(params: {
  tvdbId?: string;
  title?: string;
  year?: string;
  mediaType?: 'movie' | 'series';
}): Promise<TheTvdbLookupPayload> {
  const empty: TheTvdbLookupPayload = {
    found: false,
    thetvdbUrl: '',
    title: '',
    overview: '',
    posters: [],
    backgrounds: [],
    logos: [],
  };
  const candidateUrls: string[] = [];
  const isSeries = params.mediaType === 'series';

  if (params.tvdbId && /^\d{1,10}$/.test(params.tvdbId)) {
    candidateUrls.push(
      isSeries
        ? `${TVDB_ORIGIN}/dereferrer/series/${params.tvdbId}`
        : `${TVDB_ORIGIN}/dereferrer/movie/${params.tvdbId}`
    );
  }

  const slug = toTvdbSlug(params.title || '');
  if (slug) {
    if (isSeries) {
      candidateUrls.push(`${TVDB_ORIGIN}/series/${slug}`);
      if (params.year && /^\d{4}$/.test(params.year)) {
        candidateUrls.push(`${TVDB_ORIGIN}/series/${slug}-${params.year}`);
      }
    } else {
      candidateUrls.push(`${TVDB_ORIGIN}/movies/${slug}`);
      if (params.year && /^\d{4}$/.test(params.year)) {
        candidateUrls.push(`${TVDB_ORIGIN}/movies/${slug}-${params.year}`);
      }
    }
  }

  for (const candidate of Array.from(new Set(candidateUrls))) {
    const fetched = await fetchTvdbPage(candidate);
    if (fetched) {
      const parsed = parseTheTvdbMovieHtml(fetched.html, fetched.finalUrl);
      if (parsed.found) return parsed;
    }
  }
  return empty;
}

async function fetchTextWithTimeout(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 7000
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        ...headers,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTmdbWebPage(tmdbId: string, mediaType: 'movie' | 'series' = 'movie') {
  const pathKind = mediaType === 'series' ? 'tv' : 'movie';
  const html = await fetchTextWithTimeout(`https://www.themoviedb.org/${pathKind}/${tmdbId}`, {
    Accept: 'text/html,application/xhtml+xml',
    'Accept-Language': 'en-US,en;q=0.9',
  });
  if (!html || !html.includes('og:title')) return null;

  const titleMatch = html.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i);
  const titleTagMatch = html.match(/<title>([^<]+)<\/title>/i);
  const yearMatch = titleTagMatch?.[1]?.match(/\((\d{4})/);
  const descMatch = html.match(/<meta\s+property="og:description"\s+content="([^"]+)"/i);
  const ogImages = Array.from(
    html.matchAll(/<meta\s+property="og:image"\s+content="([^"]+)"/gi),
    (m) => m[1]
  );
  const imdbMatch = html.match(/https:\/\/www\.imdb\.com\/title\/(tt\d+)/i);
  const genres = Array.from(
    html.matchAll(/<a\s+href="\/genre\/\d+-[^"]+">([^<]+)<\/a>/gi),
    (m) => decodeHtmlEntities(m[1])
  );
  const runtimeMatch = html.match(/<span\s+class="runtime">\s*([^<]+?)\s*<\/span>/i);

  const posters = ogImages
    .filter((u) => /\/w500\/|\/w342\//.test(u))
    .map((u) => u.replace('media.themoviedb.org', 'image.tmdb.org'));
  const backgrounds = ogImages
    .filter((u) => /\/w780\/|\/w1280\//.test(u))
    .map((u) => u.replace('media.themoviedb.org', 'image.tmdb.org'));

  return {
    title: decodeHtmlEntities(titleMatch?.[1] || ''),
    releaseYear: yearMatch?.[1] || '',
    overview: decodeHtmlEntities(descMatch?.[1] || ''),
    imdbId: imdbMatch?.[1] || '',
    genres: Array.from(new Set(genres)).slice(0, 3),
    durationLabel: runtimeMatch?.[1]?.trim() || '',
    posters: Array.from(new Set([...posters, ...ogImages.slice(0, 1)])),
    backgrounds: Array.from(new Set([...backgrounds, ...ogImages.slice(1, 2)])),
  };
}

// ============================================================================
// Server-Side Continuous Indian Auto-Upload Helpers
// ============================================================================

interface ServerTmdbDetails {
  id?: number;
  title?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  runtime?: number;
  genres?: { id: number; name: string }[];
  adult?: boolean;
  origin_country?: string[];
  production_countries?: { iso_3166_1?: string }[];
  original_language?: string;
  vote_average?: number;
}

interface ServerTmdbAsset {
  file_path?: string;
  iso_639_1?: string | null;
  vote_average?: number;
}

function isServerHindiMovie(details: {
  origin_country?: string[];
  production_countries?: { iso_3166_1?: string }[];
  original_language?: string;
}): boolean {
  return (details.original_language || '').trim().toLowerCase() === HINDI_LANGUAGE_CODE;
}

function pickServerRandomQualityBadges(): string[] {
  const roll = Math.random();
  const targetCount = roll < 0.55 ? 1 : roll < 0.85 ? 2 : 3;
  const shuffled = [...QUALITY_BADGE_POOL];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const chosen: string[] = [];
  for (const badge of shuffled) {
    if (chosen.length >= targetCount) break;
    const hasSpecificDolby = chosen.some((b) => b === 'dolby_atmos' || b === 'dolby_vision');
    if (badge === 'dolby' && hasSpecificDolby) continue;
    if ((badge === 'dolby_atmos' || badge === 'dolby_vision') && chosen.includes('dolby')) continue;
    chosen.push(badge);
  }
  return chosen.length > 0 ? chosen : ['4k'];
}

function clampServerStr(val: string, max: number): string {
  return (val || '').trim().slice(0, max);
}

function formatServerRuntime(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const hrs = Math.floor(raw / 60);
    const mins = Math.round(raw % 60);
    return hrs > 0 ? (mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`) : `${mins}m`;
  }
  return '';
}

function pickPreferredAssets(
  assets: ServerTmdbAsset[] = [],
  size: 'w500' | 'w1280',
  fallbackPath?: string | null
): string[] {
  const urls: string[] = [];
  const langOrder = ['en', 'hi', null, ''];
  for (const lang of langOrder) {
    const sorted = assets
      .filter((img) => {
        if (!img.file_path) return false;
        if (lang === null || lang === '') return !img.iso_639_1;
        return img.iso_639_1 === lang;
      })
      .sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0));
    for (const c of sorted) {
      if (c.file_path) urls.push(`${TMDB_IMAGE_BASE}/${size}${c.file_path}`);
    }
  }
  if (fallbackPath) urls.push(`${TMDB_IMAGE_BASE}/${size}${fallbackPath}`);
  return Array.from(new Set(urls));
}

async function fetchServerTmdbWithRotation<T>(
  endpoint: string,
  extraQuery = '',
  timeoutMs = 5000
): Promise<{ status: number; data: T | null }> {
  let lastStatus = 0;
  for (let i = 0; i < TMDB_API_KEYS.length; i++) {
    const key = TMDB_API_KEYS[serverTmdbKeyIndex] || TMDB_API_KEYS[0];
    const sep = extraQuery ? `&${extraQuery}` : '';
    const url = `${TMDB_API_BASE}${endpoint}?api_key=${key}${sep}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      lastStatus = res.status;
      if (res.status === 401 || res.status === 403) {
        serverTmdbKeyIndex = (serverTmdbKeyIndex + 1) % TMDB_API_KEYS.length;
        continue;
      }
      if (res.status === 404) return { status: 404, data: null };
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('Retry-After') || '1');
        await new Promise((r) => setTimeout(r, Math.max(800, retryAfter * 1000)));
        continue;
      }
      if (!res.ok) return { status: res.status, data: null };
      return { status: 200, data: (await res.json()) as T };
    } catch {
      lastStatus = 0;
    } finally {
      clearTimeout(timer);
    }
  }
  return { status: lastStatus, data: null };
}

async function probeServerImageUrl(url: string): Promise<boolean> {
  const clean = (url || '').trim();
  if (!clean) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(clean, { method: 'HEAD', signal: controller.signal });
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.startsWith('image/')) return true;
    if (res.status === 405) {
      const getRes = await fetch(clean, {
        method: 'GET',
        headers: { Range: 'bytes=0-128' },
        signal: controller.signal,
      });
      const getCt = getRes.headers.get('content-type') || '';
      return getRes.ok && getCt.startsWith('image/');
    }
    return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function pickFirstWorkingServerImage(candidates: string[]): Promise<string> {
  for (const url of Array.from(new Set(candidates)).slice(0, 4)) {
    if (await probeServerImageUrl(url)) return url;
  }
  return '';
}

function isServerQuotaError(error: unknown): boolean {
  if (!error) return false;
  const msg = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: unknown })?.code;
  return (
    code === 'resource-exhausted' ||
    msg.includes('resource-exhausted') ||
    msg.toLowerCase().includes('quota limit exceeded') ||
    msg.toLowerCase().includes('quota exceeded')
  );
}

function isServerIdKnown(strId: string): boolean {
  return (
    serverKnownIds.has(strId) ||
    serverKnownIds.has(`tmdb_${strId}`) ||
    serverKnownIds.has(`tmdb_movie_${strId}`) ||
    serverKnownIds.has(`movie_${strId}`)
  );
}

async function resolveAndSaveIndianMovieToFirestore(
  tmdbId: number,
  token: number
): Promise<{ status: 'added' | 'already_exists' | 'skipped' | 'error'; title: string; posterUrl?: string; message: string }> {
  const strId = String(tmdbId);
  if (isServerIdKnown(strId)) {
    return { status: 'already_exists', title: `TMDB #${tmdbId}`, message: 'Already in catalog — skipped' };
  }
  if (!serverDb) {
    return { status: 'error', title: `TMDB #${tmdbId}`, message: 'Cloud Firestore unavailable on server' };
  }

  const docRef = doc(serverDb, 'titles', strId);
  try {
    const existingDoc = await getDoc(docRef);
    if (existingDoc.exists()) {
      serverKnownIds.add(strId);
      if (!serverSnapshot.autoUploadedIds.includes(strId)) {
        updateServerSnapshot({ autoUploadedIds: [...serverSnapshot.autoUploadedIds, strId] });
      }
      return {
        status: 'already_exists',
        title: String(existingDoc.data()?.title || `TMDB #${tmdbId}`),
        message: 'Already in Cloud Firestore — skipped',
      };
    }
  } catch (checkErr) {
    if (isServerQuotaError(checkErr)) {
      return {
        status: 'error',
        title: `TMDB #${tmdbId}`,
        message: 'Cloud Firestore quota reached — will resume after daily reset',
      };
    }
  }

  const detailsRes = await fetchServerTmdbWithRotation<ServerTmdbDetails>(`/movie/${strId}`);
  if (token !== serverRunToken) {
    return { status: 'skipped', title: `TMDB #${tmdbId}`, message: 'Stopped' };
  }
  if (detailsRes.status === 404 || !detailsRes.data?.title) {
    return { status: 'skipped', title: `TMDB #${tmdbId}`, message: `TMDB #${tmdbId} not found` };
  }

  const details = detailsRes.data;
  const movieTitle = (details.title || `TMDB #${tmdbId}`).trim();
  if (!isServerHindiMovie(details)) {
    return { status: 'skipped', title: movieTitle, message: 'Non-Hindi movie — skipped' };
  }

  updateServerSnapshot({
    currentMovieTitle: movieTitle,
    currentPosterUrl: details.poster_path ? `${TMDB_IMAGE_BASE}/w500${details.poster_path}` : '',
    currentItemPercent: 35,
    currentItemStage: `TMDB #${tmdbId} · Fetching artwork, cast & TheTVDB icons...`,
  });

  const [creditsRes, imagesRes] = await Promise.all([
    fetchServerTmdbWithRotation<{
      cast?: { name?: string }[];
      crew?: { name?: string; job?: string }[];
    }>(`/movie/${strId}/credits`),
    fetchServerTmdbWithRotation<{
      posters?: ServerTmdbAsset[];
      backdrops?: ServerTmdbAsset[];
      logos?: ServerTmdbAsset[];
    }>(`/movie/${strId}/images`, 'include_image_language=en,hi,null'),
  ]);

  if (token !== serverRunToken) {
    return { status: 'skipped', title: movieTitle, message: 'Stopped' };
  }

  const posterCandidates = pickPreferredAssets(imagesRes.data?.posters, 'w500', details.poster_path);
  const backdropCandidates = [
    details.backdrop_path ? `${TMDB_IMAGE_BASE}/w1280${details.backdrop_path}` : '',
    ...(imagesRes.data?.backdrops || []).slice(0, 2).map((b) =>
      b.file_path ? `${TMDB_IMAGE_BASE}/w1280${b.file_path}` : ''
    ),
  ].filter(Boolean);
  const logoCandidates = pickPreferredAssets(imagesRes.data?.logos, 'w500');
  const releaseYear = (details.release_date || '').slice(0, 4) || '2026';

  let tvdbExtra: TheTvdbLookupPayload | null = null;
  if (posterCandidates.length === 0 || logoCandidates.length === 0) {
    tvdbExtra = await lookupTvdbData({ title: movieTitle, year: releaseYear });
  }

  updateServerSnapshot({
    currentItemPercent: 68,
    currentItemStage: `TMDB #${tmdbId} · Verifying portrait poster & title logo...`,
  });

  const [finalPoster, finalLogo, finalBackdrop] = await Promise.all([
    pickFirstWorkingServerImage([...posterCandidates, ...(tvdbExtra?.posters || [])]),
    pickFirstWorkingServerImage([...logoCandidates, ...(tvdbExtra?.logos || [])]),
    pickFirstWorkingServerImage([...backdropCandidates, ...(tvdbExtra?.backgrounds || [])]),
  ]);

  const castList = (creditsRes.data?.cast || [])
    .slice(0, 6)
    .map((c) => c.name?.trim())
    .filter(Boolean)
    .join(', ');
  const directorName =
    creditsRes.data?.crew?.find((c) => c.job === 'Director')?.name?.trim() || '';
  const genreStr =
    (details.genres || [])
      .slice(0, 2)
      .map((g) => g.name)
      .filter(Boolean)
      .join(' · ') || 'Cinema';
  const qualityBadges = pickServerRandomQualityBadges();
  const safeVote =
    typeof details.vote_average === 'number' && Number.isFinite(details.vote_average)
      ? Math.min(10, Math.max(0, Number(details.vote_average.toFixed(1))))
      : 0;

  if (!finalPoster) {
    const missingItem: ServerMissingPosterItem = {
      tmdbId,
      title: clampServerStr(movieTitle, 160) || `TMDB #${tmdbId}`,
      releaseYear: clampServerStr(releaseYear, 16),
      genre: clampServerStr(genreStr, 80),
      synopsis: clampServerStr(details.overview || tvdbExtra?.overview || '', 1200),
      backdropUrl: clampServerStr(finalBackdrop, 450000),
      logoUrl: clampServerStr(finalLogo, 250000),
      cast: clampServerStr(castList, 300),
      director: clampServerStr(directorName, 160),
      durationLabel: clampServerStr(formatServerRuntime(details.runtime), 40),
      maturityRating: details.adult ? 'R' : 'PG-13',
      releaseDate: clampServerStr(details.release_date || '', 32),
      voteAverage: safeVote > 0 ? safeVote : undefined,
      timestamp: Date.now(),
    };
    const nextMissing = [
      missingItem,
      ...serverSnapshot.missingPosterItems.filter((m) => m.tmdbId !== tmdbId),
    ].slice(0, 40);
    updateServerSnapshot({ missingPosterItems: nextMissing }, true);
    return {
      status: 'skipped',
      title: movieTitle,
      message: `Poster not found for "${movieTitle}" — added to Needs Poster list for URL/file upload`,
    };
  }

  updateServerSnapshot({
    currentMovieTitle: movieTitle,
    currentPosterUrl: finalPoster,
    currentItemPercent: 90,
    currentItemStage: `Saving "${movieTitle}" (TMDB #${tmdbId}) to Cloud Firestore...`,
  });

  await setDoc(docRef, {
    ownerId: 'owner_2611',
    visibility: 'public',
    title: clampServerStr(movieTitle, 160) || `TMDB #${tmdbId}`,
    mediaType: 'movie',
    sourceType: 'embed',
    heroBannerUrl: clampServerStr(finalBackdrop || finalPoster, 450000),
    posterUrl: clampServerStr(finalPoster, 450000),
    logoUrl: clampServerStr(finalLogo, 250000),
    embedUrl: `https://bingeapi.st/embed/movie/${strId}?bg=000000&title=0`,
    trailerUrl: '',
    synopsis: clampServerStr(details.overview || tvdbExtra?.overview || '', 1200),
    genre: clampServerStr(genreStr, 80),
    releaseYear: clampServerStr(releaseYear, 16),
    releaseDate: clampServerStr(details.release_date || '', 32),
    durationLabel: clampServerStr(formatServerRuntime(details.runtime), 40),
    maturityRating: details.adult ? 'R' : 'PG-13',
    cast: clampServerStr(castList, 300),
    director: clampServerStr(directorName, 160),
    featuredInHero: false,
    heroOrder: 99,
    isTrending: true,
    isNew: false,
    inMyList: false,
    tmdbId,
    isIndian: true,
    voteAverage: safeVote,
    qualityBadges,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  serverKnownIds.add(strId);
  const nextIds = Array.from(new Set([...serverSnapshot.autoUploadedIds, strId]));
  updateServerSnapshot({ autoUploadedIds: nextIds }, true);

  return {
    status: 'added',
    title: movieTitle,
    posterUrl: finalPoster,
    message: `Hindi · ${qualityBadges.join(', ').toUpperCase()} · Saved to Cloud`,
  };
}

async function runServerAutoUploadLoop(token: number): Promise<void> {
  while (token === serverRunToken && serverSnapshot.isRunning) {
    const mode = serverSnapshot.mode;
    const cursor = mode === 'indian_catalog' ? serverCursors.indianCursor : serverCursors.tmdbCursor;
    const batchStart = cursor.batchStart;
    const batchEnd = cursor.batchEnd;

    updateServerSnapshot(
      {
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
            ? `Fetching 1,000 Hindi catalog movies (#${batchStart}–#${batchEnd})...`
            : `Fast-checking TMDB #${batchStart}–#${batchEnd} (1,000 IDs) for Hindi movies...`,
        scanCheckedCount: 0,
        scanTotalCount: AUTO_UPLOAD_BATCH_SIZE,
        foundIndianCount: 0,
        processedInBatch: 0,
        addedInBatch: 0,
        skippedInBatch: 0,
        failedInBatch: 0,
      },
      true
    );

    const targets: { id: number; title: string; posterPath: string }[] = [];
    let skipped = 0;

    if (mode === 'tmdb_id_range') {
      const totalIds = batchEnd - batchStart + 1;
      const CONCURRENCY = 25;
      let checked = 0;

      for (let offset = 0; offset < totalIds; offset += CONCURRENCY) {
        if (token !== serverRunToken || !serverSnapshot.isRunning) return;
        const count = Math.min(CONCURRENCY, totalIds - offset);
        const chunk = Array.from({ length: count }, (_, idx) => batchStart + offset + idx);

        const results = await Promise.all(
          chunk.map(async (id) => {
            const strId = String(id);
            if (isServerIdKnown(strId)) {
              return { id, status: 'exists' as const };
            }
            const res = await fetchServerTmdbWithRotation<ServerTmdbDetails>(`/movie/${strId}`, '', 4500);
            if (res.status === 404 || !res.data?.title) {
              return { id, status: 'not_found' as const };
            }
            if (!isServerHindiMovie(res.data)) {
              return { id, status: 'non_hindi' as const };
            }
            return {
              id,
              status: 'hindi' as const,
              title: res.data.title,
              posterPath: res.data.poster_path || '',
            };
          })
        );

        if (token !== serverRunToken || !serverSnapshot.isRunning) return;

        for (const r of results) {
          checked++;
          if (r.status === 'hindi') {
            targets.push({ id: r.id, title: r.title, posterPath: r.posterPath });
          } else {
            skipped++;
          }
        }

        const scanPct = Math.round((checked / totalIds) * 100);
        updateServerSnapshot({
          phase: 'scanning',
          currentTmdbId: chunk[chunk.length - 1],
          currentItemPercent: scanPct,
          currentItemStage: `Checking TMDB #${batchStart}–#${batchEnd} (${checked}/${totalIds}) · Found ${targets.length} Hindi`,
          scanCheckedCount: checked,
          scanTotalCount: totalIds,
          foundIndianCount: targets.length,
          skippedInBatch: skipped,
        });
      }
    } else {
      // indian_catalog: 50 pages * 20 movies = 1,000 Indian movies per cycle
      const batchIndex = Math.floor((batchStart - 1) / AUTO_UPLOAD_BATCH_SIZE);
      const startPage = batchIndex * 50 + 1;
      const totalPages = 50;
      const seen = new Set<number>();
      let pagesFetched = 0;

      for (let pOffset = 0; pOffset < totalPages; pOffset += 5) {
        if (token !== serverRunToken || !serverSnapshot.isRunning) return;
        const pageChunk = Array.from(
          { length: Math.min(5, totalPages - pOffset) },
          (_, k) => startPage + pOffset + k
        );
        const pageResults = await Promise.all(
          pageChunk.map((page) =>
            fetchServerTmdbWithRotation<{
              results?: { id: number; title?: string; poster_path?: string | null; original_language?: string }[];
            }>(
              '/discover/movie',
              `with_original_language=hi&with_origin_country=IN&sort_by=popularity.desc&include_adult=false&page=${page}`,
              5500
            )
          )
        );
        if (token !== serverRunToken || !serverSnapshot.isRunning) return;

        pagesFetched += pageChunk.length;
        for (const res of pageResults) {
          for (const m of res.data?.results || []) {
            if (!m?.id || seen.has(m.id)) continue;
            if ((m.original_language || '').toLowerCase() !== HINDI_LANGUAGE_CODE) continue;
            seen.add(m.id);
            const strId = String(m.id);
            if (isServerIdKnown(strId)) {
              skipped++;
            } else {
              targets.push({
                id: m.id,
                title: m.title || `TMDB #${m.id}`,
                posterPath: m.poster_path || '',
              });
            }
          }
        }

        const scanPct = Math.round((pagesFetched / totalPages) * 100);
        updateServerSnapshot({
          phase: 'scanning',
          currentItemPercent: scanPct,
          currentItemStage: `Fetching Hindi catalog #${batchStart}–#${batchEnd} · Found ${targets.length} new`,
          scanCheckedCount: Math.min(AUTO_UPLOAD_BATCH_SIZE, targets.length + skipped),
          scanTotalCount: AUTO_UPLOAD_BATCH_SIZE,
          foundIndianCount: targets.length,
          skippedInBatch: skipped,
        });
      }
    }

    if (token !== serverRunToken || !serverSnapshot.isRunning) return;

    let added = 0;
    let failed = 0;
    const totalToUpload = targets.length;

    if (totalToUpload > 0) {
      updateServerSnapshot({
        phase: 'uploading',
        foundIndianCount: totalToUpload,
        currentItemPercent: 0,
        currentItemStage: `Found ${totalToUpload} Hindi ${totalToUpload === 1 ? 'movie' : 'movies'} — uploading...`,
      });

      for (let idx = 0; idx < totalToUpload; idx++) {
        if (token !== serverRunToken || !serverSnapshot.isRunning) return;
        const target = targets[idx];
        updateServerSnapshot({
          phase: 'uploading',
          currentTmdbId: target.id,
          currentMovieTitle: target.title,
          currentPosterUrl: target.posterPath ? `${TMDB_IMAGE_BASE}/w500${target.posterPath}` : '',
          currentItemPercent: 12,
          currentItemStage: `Uploading Hindi movie ${idx + 1}/${totalToUpload}: ${target.title} (TMDB #${target.id})`,
        });

        try {
          const outcome = await resolveAndSaveIndianMovieToFirestore(target.id, token);
          if (token !== serverRunToken || !serverSnapshot.isRunning) return;

          if (outcome.status === 'added') {
            added++;
          } else if (outcome.status === 'error') {
            failed++;
          } else {
            skipped++;
          }

          appendServerLog({
            tmdbId: target.id,
            title: outcome.title,
            posterUrl: outcome.posterUrl,
            status: outcome.status,
            message: outcome.message,
            timestamp: Date.now(),
          });

          const processed =
            mode === 'tmdb_id_range'
              ? AUTO_UPLOAD_BATCH_SIZE
              : Math.min(AUTO_UPLOAD_BATCH_SIZE, idx + 1 + skipped);

          updateServerSnapshot({
            currentMovieTitle: outcome.title,
            currentPosterUrl: outcome.posterUrl || '',
            currentItemPercent: 100,
            currentItemStage:
              outcome.status === 'added'
                ? `Uploaded Hindi Movie · ${outcome.title} (${idx + 1}/${totalToUpload})`
                : `${outcome.title} · ${outcome.message}`,
            processedInBatch: processed,
            addedInBatch: added,
            skippedInBatch: skipped,
            failedInBatch: failed,
          });
        } catch (err) {
          if (token !== serverRunToken || !serverSnapshot.isRunning) return;
          failed++;
          const msg = err instanceof Error ? err.message : 'Upload failed';
          appendServerLog({
            tmdbId: target.id,
            title: target.title,
            status: 'error',
            message: msg,
            timestamp: Date.now(),
          });
          updateServerSnapshot({
            currentItemPercent: 100,
            currentItemStage: `TMDB #${target.id} error — continuing`,
            failedInBatch: failed,
          });
        }

        await new Promise((r) => setTimeout(r, 140));
      }
    } else {
      appendServerLog({
        tmdbId: batchStart,
        title: `Batch #${batchStart}–#${batchEnd}`,
        status: 'skipped',
        message: `Checked 1,000 IDs: 0 new Hindi movies found — auto-starting #${batchEnd + 1}–#${batchEnd + AUTO_UPLOAD_BATCH_SIZE}`,
        timestamp: Date.now(),
      });
    }

    if (token !== serverRunToken || !serverSnapshot.isRunning) return;

    const nextBatchStart = batchEnd + 1;
    const nextBatchEnd = nextBatchStart + AUTO_UPLOAD_BATCH_SIZE - 1;
    const nextCursor = {
      nextTmdbId: nextBatchStart,
      batchStart: nextBatchStart,
      batchEnd: nextBatchEnd,
    };
    if (mode === 'indian_catalog') {
      serverCursors.indianCursor = nextCursor;
    } else {
      serverCursors.tmdbCursor = nextCursor;
    }

    updateServerSnapshot(
      {
        isRunning: true,
        phase: 'scanning',
        batchStart: nextBatchStart,
        batchEnd: nextBatchEnd,
        currentTmdbId: nextBatchStart,
        nextTmdbId: nextBatchStart,
        currentMovieTitle: '',
        currentPosterUrl: '',
        currentItemPercent: 100,
        currentItemStage: `Completed #${batchStart}–#${batchEnd} (${added} added). Auto-starting #${nextBatchStart}–#${nextBatchEnd}...`,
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
      },
      true
    );

    await new Promise((r) => setTimeout(r, 500));
  }
}

function startServerAutoUpload(options?: {
  knownIds?: string[];
  mode?: AutoUploadMode;
}): ServerAutoUploadSnapshot {
  if (Array.isArray(options?.knownIds)) {
    for (const id of options.knownIds) {
      if (typeof id === 'string' && id) serverKnownIds.add(id);
    }
  }
  if (
    (options?.mode === 'tmdb_id_range' || options?.mode === 'indian_catalog') &&
    options.mode !== serverSnapshot.mode &&
    !serverSnapshot.isRunning
  ) {
    const c = options.mode === 'indian_catalog' ? serverCursors.indianCursor : serverCursors.tmdbCursor;
    updateServerSnapshot({
      mode: options.mode,
      batchStart: c.batchStart,
      batchEnd: c.batchEnd,
      currentTmdbId: c.nextTmdbId,
      nextTmdbId: c.nextTmdbId,
    });
  }

  if (serverSnapshot.isRunning) {
    return serverSnapshot;
  }

  const token = ++serverRunToken;
  const cursor =
    serverSnapshot.mode === 'indian_catalog'
      ? serverCursors.indianCursor
      : serverCursors.tmdbCursor;

  updateServerSnapshot(
    {
      isRunning: true,
      phase: 'scanning',
      batchStart: cursor.batchStart,
      batchEnd: cursor.batchEnd,
      currentTmdbId: cursor.nextTmdbId,
      nextTmdbId: cursor.nextTmdbId,
      currentItemPercent: 0,
      currentItemStage: `Starting continuous background scan #${cursor.batchStart}–#${cursor.batchEnd}...`,
    },
    true
  );

  void runServerAutoUploadLoop(token);
  return serverSnapshot;
}

function stopServerAutoUpload(): ServerAutoUploadSnapshot {
  serverRunToken++;
  updateServerSnapshot(
    {
      isRunning: false,
      phase: 'idle',
      currentItemStage: `Paused at #${serverSnapshot.nextTmdbId} (${serverSnapshot.batchStart}–${serverSnapshot.batchEnd})`,
    },
    true
  );
  return serverSnapshot;
}

// ============================================================================
// Persistent Server Background Hindi Series Auto-Upload Engine
// ============================================================================

const AUTO_SERIES_BATCH_SIZE = 100;
const AUTO_SERIES_PAGES_PER_BATCH = 5;
const MAX_EPISODES_PER_AUTO_SERIES = 250;
const SERVER_SERIES_STATE_PATH = path.join(os.tmpdir(), 'splus_autoseries_state.json');

interface ServerAutoSeriesBatchSummary {
  start: number;
  end: number;
  addedSeries: number;
  addedEpisodes: number;
  skipped: number;
  foundSeries: number;
}

interface ServerAutoSeriesSnapshot {
  serverBacked: boolean;
  isRunning: boolean;
  phase: AutoUploadPhase;
  batchStart: number;
  batchEnd: number;
  currentTmdbId: number;
  nextIndex: number;
  currentSeriesTitle: string;
  currentPosterUrl: string;
  currentTotalSeasons: number;
  currentTotalEpisodes: number;
  currentAddedEpisodes: number;
  currentItemPercent: number;
  currentItemStage: string;
  scanCheckedCount: number;
  scanTotalCount: number;
  foundSeriesCount: number;
  processedInBatch: number;
  batchSize: number;
  addedSeriesInBatch: number;
  addedEpisodesInBatch: number;
  skippedInBatch: number;
  failedInBatch: number;
  autoUploadedSeriesIds: string[];
  lastCompletedBatch: ServerAutoSeriesBatchSummary | null;
  recentLogs: ServerAutoUploadLogEntry[];
}

interface StoredCursor {
  nextTmdbId: number;
  batchStart: number;
  batchEnd: number;
}

interface PersistedServerSeriesState {
  isRunning: boolean;
  cursor: StoredCursor;
  autoUploadedSeriesIds: string[];
  recentLogs: ServerAutoUploadLogEntry[];
  lastCompletedBatch: ServerAutoSeriesBatchSummary | null;
}

interface ServerTmdbTvDetails {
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
  created_by?: { name?: string }[];
  number_of_seasons?: number;
  number_of_episodes?: number;
  seasons?: {
    season_number: number;
    episode_count?: number;
    name?: string;
  }[];
}

interface ServerTmdbSeasonResponse {
  season_number?: number;
  episodes?: {
    episode_number?: number;
    season_number?: number;
    name?: string;
    overview?: string;
    runtime?: number | null;
  }[];
}

function defaultSeriesCursor(): StoredCursor {
  return {
    nextTmdbId: 1,
    batchStart: 1,
    batchEnd: AUTO_SERIES_BATCH_SIZE,
  };
}

function makeSeriesReadyStage(batchStart: number, batchEnd: number): string {
  return `Ready to upload Hindi series #${batchStart}–#${batchEnd} with all episodes (same series poster)`;
}

function loadPersistedServerSeriesState(): PersistedServerSeriesState {
  try {
    if (fs.existsSync(SERVER_SERIES_STATE_PATH)) {
      const raw = JSON.parse(
        fs.readFileSync(SERVER_SERIES_STATE_PATH, 'utf-8')
      ) as Partial<PersistedServerSeriesState>;
      const batchStart =
        typeof raw.cursor?.batchStart === 'number' && raw.cursor.batchStart >= 1
          ? Math.floor(raw.cursor.batchStart)
          : 1;
      const batchEnd =
        typeof raw.cursor?.batchEnd === 'number' && raw.cursor.batchEnd >= batchStart
          ? Math.floor(raw.cursor.batchEnd)
          : batchStart + AUTO_SERIES_BATCH_SIZE - 1;
      const nextTmdbId =
        typeof raw.cursor?.nextTmdbId === 'number' && raw.cursor.nextTmdbId >= 1
          ? Math.floor(raw.cursor.nextTmdbId)
          : batchStart;
      return {
        isRunning: Boolean(raw.isRunning),
        cursor: { nextTmdbId, batchStart, batchEnd },
        autoUploadedSeriesIds: Array.isArray(raw.autoUploadedSeriesIds)
          ? raw.autoUploadedSeriesIds.filter((v): v is string => typeof v === 'string')
          : [],
        recentLogs: Array.isArray(raw.recentLogs) ? raw.recentLogs.slice(0, 140) : [],
        lastCompletedBatch: raw.lastCompletedBatch || null,
      };
    }
  } catch {
    // Ignore corrupt state file
  }
  return {
    isRunning: false,
    cursor: defaultSeriesCursor(),
    autoUploadedSeriesIds: [],
    recentLogs: [],
    lastCompletedBatch: null,
  };
}

const persistedSeries = loadPersistedServerSeriesState();
let serverSeriesCursor: StoredCursor = persistedSeries.cursor;
const serverKnownSeriesIds = new Set<string>(persistedSeries.autoUploadedSeriesIds);
let serverSeriesRunToken = 0;

let serverSeriesSnapshot: ServerAutoSeriesSnapshot = {
  serverBacked: true,
  isRunning: persistedSeries.isRunning,
  phase: persistedSeries.isRunning ? 'scanning' : 'idle',
  batchStart: serverSeriesCursor.batchStart,
  batchEnd: serverSeriesCursor.batchEnd,
  currentTmdbId: 0,
  nextIndex: serverSeriesCursor.nextTmdbId,
  currentSeriesTitle: '',
  currentPosterUrl: '',
  currentTotalSeasons: 0,
  currentTotalEpisodes: 0,
  currentAddedEpisodes: 0,
  currentItemPercent: 0,
  currentItemStage: makeSeriesReadyStage(serverSeriesCursor.batchStart, serverSeriesCursor.batchEnd),
  scanCheckedCount: 0,
  scanTotalCount: AUTO_SERIES_BATCH_SIZE,
  foundSeriesCount: 0,
  processedInBatch: 0,
  batchSize: AUTO_SERIES_BATCH_SIZE,
  addedSeriesInBatch: 0,
  addedEpisodesInBatch: 0,
  skippedInBatch: 0,
  failedInBatch: 0,
  autoUploadedSeriesIds: persistedSeries.autoUploadedSeriesIds,
  lastCompletedBatch: persistedSeries.lastCompletedBatch,
  recentLogs: persistedSeries.recentLogs,
};

function persistServerSeriesState(): void {
  try {
    const payload: PersistedServerSeriesState = {
      isRunning: serverSeriesSnapshot.isRunning,
      cursor: serverSeriesCursor,
      autoUploadedSeriesIds: serverSeriesSnapshot.autoUploadedSeriesIds,
      recentLogs: serverSeriesSnapshot.recentLogs.slice(0, 140),
      lastCompletedBatch: serverSeriesSnapshot.lastCompletedBatch,
    };
    fs.writeFileSync(SERVER_SERIES_STATE_PATH, JSON.stringify(payload), 'utf-8');
  } catch {
    // Ignore disk write issues
  }
}

function updateServerSeriesSnapshot(
  patch: Partial<ServerAutoSeriesSnapshot>,
  saveToDisk = false
): void {
  serverSeriesSnapshot = { ...serverSeriesSnapshot, ...patch };
  if (saveToDisk) {
    persistServerSeriesState();
  }
}

function appendServerSeriesLog(entry: ServerAutoUploadLogEntry): void {
  const nextLogs = [entry, ...serverSeriesSnapshot.recentLogs].slice(0, 140);
  updateServerSeriesSnapshot({ recentLogs: nextLogs }, true);
}

function isServerSeriesKnown(docId: string, tmdbId: number): boolean {
  return (
    serverKnownSeriesIds.has(docId) ||
    serverKnownSeriesIds.has(String(tmdbId)) ||
    serverSeriesSnapshot.autoUploadedSeriesIds.includes(docId)
  );
}

async function resolveAndSaveHindiSeriesToFirestore(
  tmdbId: number,
  token: number
): Promise<{
  status: AutoUploadLogStatus;
  title: string;
  posterUrl?: string;
  episodesAdded: number;
  message: string;
}> {
  const strId = String(tmdbId);
  const docId = `tv_${strId}`;

  if (!serverDb) {
    return {
      status: 'error',
      title: `Series #${tmdbId}`,
      episodesAdded: 0,
      message: 'Cloud Firestore unavailable on server',
    };
  }

  const docRef = doc(serverDb, 'titles', docId);
  try {
    const existingDoc = await getDoc(docRef);
    if (existingDoc.exists()) {
      serverKnownSeriesIds.add(docId);
      if (!serverSeriesSnapshot.autoUploadedSeriesIds.includes(docId)) {
        updateServerSeriesSnapshot({
          autoUploadedSeriesIds: [...serverSeriesSnapshot.autoUploadedSeriesIds, docId],
        });
      }
      return {
        status: 'already_exists',
        title: String(existingDoc.data()?.title || `Series #${tmdbId}`),
        episodesAdded: 0,
        message: 'Already in Cloud Firestore — skipped',
      };
    }
  } catch (checkErr) {
    if (isServerQuotaError(checkErr)) {
      return {
        status: 'error',
        title: `Series #${tmdbId}`,
        episodesAdded: 0,
        message: 'Cloud Firestore quota reached — will resume after daily reset',
      };
    }
  }

  const detailsRes = await fetchServerTmdbWithRotation<ServerTmdbTvDetails>(`/tv/${strId}`);
  if (token !== serverSeriesRunToken) {
    return { status: 'skipped', title: `Series #${tmdbId}`, episodesAdded: 0, message: 'Stopped' };
  }
  if (detailsRes.status === 404 || !detailsRes.data?.name) {
    return {
      status: 'skipped',
      title: `Series #${tmdbId}`,
      episodesAdded: 0,
      message: `Series TMDB #${tmdbId} not found`,
    };
  }

  const details = detailsRes.data;
  const seriesTitle = (details.name || details.original_name || `Series #${tmdbId}`).trim();
  if ((details.original_language || '').trim().toLowerCase() !== HINDI_LANGUAGE_CODE) {
    return {
      status: 'skipped',
      title: seriesTitle,
      episodesAdded: 0,
      message: 'Non-Hindi series — skipped',
    };
  }

  const validSeasons = (details.seasons || [])
    .filter(
      (s) =>
        typeof s.season_number === 'number' &&
        s.season_number >= 1 &&
        s.season_number <= 99 &&
        (typeof s.episode_count !== 'number' || s.episode_count > 0)
    )
    .sort((a, b) => a.season_number - b.season_number);

  if (validSeasons.length === 0) {
    return {
      status: 'skipped',
      title: seriesTitle,
      episodesAdded: 0,
      message: 'No released seasons/episodes found — skipped',
    };
  }

  const estimatedEpisodes = validSeasons.reduce((sum, s) => sum + Math.max(0, s.episode_count || 0), 0);

  updateServerSeriesSnapshot({
    currentSeriesTitle: seriesTitle,
    currentPosterUrl: details.poster_path ? `${TMDB_IMAGE_BASE}/w500${details.poster_path}` : '',
    currentTotalSeasons: validSeasons.length,
    currentTotalEpisodes: Math.min(MAX_EPISODES_PER_AUTO_SERIES, Math.max(1, estimatedEpisodes)),
    currentAddedEpisodes: 0,
    currentItemPercent: 18,
    currentItemStage: `Checking "${seriesTitle}" (${validSeasons.length}S · ${estimatedEpisodes} eps) artwork...`,
  });

  const [creditsRes, imagesRes] = await Promise.all([
    fetchServerTmdbWithRotation<{
      cast?: { name?: string }[];
    }>(`/tv/${strId}/credits`),
    fetchServerTmdbWithRotation<{
      posters?: ServerTmdbAsset[];
      backdrops?: ServerTmdbAsset[];
      logos?: ServerTmdbAsset[];
    }>(`/tv/${strId}/images`, 'include_image_language=en,hi,null'),
  ]);

  if (token !== serverSeriesRunToken) {
    return { status: 'skipped', title: seriesTitle, episodesAdded: 0, message: 'Stopped' };
  }

  const posterCandidates = pickPreferredAssets(imagesRes.data?.posters, 'w500', details.poster_path);
  const backdropCandidates = [
    details.backdrop_path ? `${TMDB_IMAGE_BASE}/w1280${details.backdrop_path}` : '',
    ...(imagesRes.data?.backdrops || []).slice(0, 2).map((b) =>
      b.file_path ? `${TMDB_IMAGE_BASE}/w1280${b.file_path}` : ''
    ),
  ].filter(Boolean);
  const logoCandidates = pickPreferredAssets(imagesRes.data?.logos, 'w500');
  const releaseYear = (details.first_air_date || '').slice(0, 4) || '2026';

  let tvdbExtra: TheTvdbLookupPayload | null = null;
  if (posterCandidates.length === 0 || logoCandidates.length === 0) {
    tvdbExtra = await lookupTvdbData({ title: seriesTitle, year: releaseYear });
  }

  const [finalPoster, finalLogo, finalBackdrop] = await Promise.all([
    pickFirstWorkingServerImage([...posterCandidates, ...(tvdbExtra?.posters || [])]),
    pickFirstWorkingServerImage([...logoCandidates, ...(tvdbExtra?.logos || [])]),
    pickFirstWorkingServerImage([...backdropCandidates, ...(tvdbExtra?.backgrounds || [])]),
  ]);

  if (!finalPoster) {
    return {
      status: 'skipped',
      title: seriesTitle,
      episodesAdded: 0,
      message: 'No poster image found — skipped',
    };
  }

  // Fetch every season's episode list & build episodes (using SAME series poster for all episodes)
  const episodesToWrite: {
    id: string;
    seasonNumber: number;
    episodeNumber: number;
    episodeTitle: string;
    embedUrl: string;
    thumbnailUrl: string;
    durationLabel: string;
    synopsis: string;
  }[] = [];

  const defaultEpRuntime = formatServerRuntime(details.episode_run_time?.[0]);

  for (let sIdx = 0; sIdx < validSeasons.length; sIdx++) {
    if (token !== serverSeriesRunToken) {
      return { status: 'skipped', title: seriesTitle, episodesAdded: 0, message: 'Stopped' };
    }
    if (episodesToWrite.length >= MAX_EPISODES_PER_AUTO_SERIES) break;

    const seasonMeta = validSeasons[sIdx];
    const sNum = seasonMeta.season_number;

    updateServerSeriesSnapshot({
      currentPosterUrl: finalPoster,
      currentItemPercent: 25 + Math.round(((sIdx + 1) / validSeasons.length) * 20),
      currentItemStage: `Checking Season ${sNum}/${validSeasons.length} episodes for "${seriesTitle}"...`,
    });

    const seasonRes = await fetchServerTmdbWithRotation<ServerTmdbSeasonResponse>(
      `/tv/${strId}/season/${sNum}`,
      '',
      5500
    );
    const tmdbEps = Array.isArray(seasonRes.data?.episodes) ? seasonRes.data.episodes : [];
    const byNum = new Map<number, (typeof tmdbEps)[number]>();
    let maxEpInList = 0;
    for (const raw of tmdbEps) {
      if (typeof raw.episode_number === 'number' && raw.episode_number >= 1) {
        byNum.set(raw.episode_number, raw);
        if (raw.episode_number > maxEpInList) maxEpInList = raw.episode_number;
      }
    }

    const totalInSeason = Math.max(maxEpInList, seasonMeta.episode_count || 0);
    if (totalInSeason <= 0) continue;

    for (let epNum = 1; epNum <= totalInSeason; epNum++) {
      if (episodesToWrite.length >= MAX_EPISODES_PER_AUTO_SERIES) break;
      const raw = byNum.get(epNum);
      episodesToWrite.push({
        id: `s${sNum}_e${epNum}`,
        seasonNumber: sNum,
        episodeNumber: epNum,
        episodeTitle:
          clampServerStr((raw?.name || `Episode ${epNum}`).trim(), 180) || `Episode ${epNum}`,
        embedUrl: `https://bingeapi.st/embed/tv/${strId}/${sNum}/${epNum}?color=f7026d&theme=dark`,
        // Always use the SAME series poster for all episodes
        thumbnailUrl: clampServerStr(finalPoster, 250000),
        durationLabel: clampServerStr(
          formatServerRuntime(raw?.runtime) || defaultEpRuntime || '',
          40
        ),
        synopsis: clampServerStr((raw?.overview || '').trim(), 800),
      });
    }
  }

  if (episodesToWrite.length === 0) {
    return {
      status: 'skipped',
      title: seriesTitle,
      posterUrl: finalPoster,
      episodesAdded: 0,
      message: '0 episodes available — skipped',
    };
  }

  const castList = (creditsRes.data?.cast || [])
    .slice(0, 6)
    .map((c) => c.name?.trim())
    .filter(Boolean)
    .join(', ');
  const creatorName = (details.created_by || [])
    .slice(0, 2)
    .map((c) => c.name?.trim())
    .filter(Boolean)
    .join(', ');
  const genreStr =
    (details.genres || [])
      .slice(0, 2)
      .map((g) => g.name)
      .filter(Boolean)
      .join(' · ') || 'Hindi Series';
  const qualityBadges = pickServerRandomQualityBadges();
  const safeVote =
    typeof details.vote_average === 'number' && Number.isFinite(details.vote_average)
      ? Math.min(10, Math.max(0, Number(details.vote_average.toFixed(1))))
      : 0;

  const uniqueSeasonsCount = new Set(episodesToWrite.map((e) => e.seasonNumber)).size;
  const durationSummary =
    uniqueSeasonsCount > 1
      ? `${uniqueSeasonsCount} Seasons · ${episodesToWrite.length} Eps`
      : `${episodesToWrite.length} ${episodesToWrite.length === 1 ? 'Episode' : 'Episodes'}`;

  updateServerSeriesSnapshot({
    currentTotalSeasons: uniqueSeasonsCount,
    currentTotalEpisodes: episodesToWrite.length,
    currentAddedEpisodes: 0,
    currentItemPercent: 50,
    currentItemStage: `Saving "${seriesTitle}" (${uniqueSeasonsCount}S · ${episodesToWrite.length} eps) to Cloud...`,
  });

  // 1. Write parent series document first (required by firestore.rules before writing episodes subcollection)
  await setDoc(docRef, {
    ownerId: 'owner_2611',
    visibility: 'public',
    title: clampServerStr(seriesTitle, 160) || `Series #${tmdbId}`,
    mediaType: 'series',
    sourceType: 'embed',
    heroBannerUrl: clampServerStr(finalBackdrop || finalPoster, 450000),
    posterUrl: clampServerStr(finalPoster, 450000),
    logoUrl: clampServerStr(finalLogo, 250000),
    embedUrl: episodesToWrite[0].embedUrl,
    trailerUrl: '',
    synopsis: clampServerStr(details.overview || tvdbExtra?.overview || '', 1200),
    genre: clampServerStr(genreStr, 80),
    releaseYear: clampServerStr(releaseYear, 16),
    releaseDate: clampServerStr(details.first_air_date || '', 32),
    durationLabel: clampServerStr(durationSummary, 40),
    maturityRating: details.adult ? 'TV-MA' : 'TV-14',
    cast: clampServerStr(castList, 300),
    director: clampServerStr(creatorName, 160),
    featuredInHero: false,
    heroOrder: 99,
    isTrending: true,
    isNew: false,
    inMyList: false,
    tmdbId,
    isIndian: true,
    voteAverage: safeVote,
    qualityBadges,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 2. Write every episode in fast batches of 12 with the same series poster
  let writtenEpisodes = 0;
  const EP_WRITE_BATCH = 12;
  for (let i = 0; i < episodesToWrite.length; i += EP_WRITE_BATCH) {
    if (token !== serverSeriesRunToken) break;
    const chunk = episodesToWrite.slice(i, i + EP_WRITE_BATCH);
    await Promise.all(
      chunk.map((ep) => {
        const epRef = doc(serverDb!, 'titles', docId, 'episodes', ep.id);
        return setDoc(epRef, {
          ownerId: 'owner_2611',
          visibility: 'public',
          titleId: docId,
          sourceType: 'embed',
          seasonNumber: ep.seasonNumber,
          episodeNumber: ep.episodeNumber,
          episodeTitle: ep.episodeTitle,
          embedUrl: ep.embedUrl,
          thumbnailUrl: ep.thumbnailUrl,
          durationLabel: ep.durationLabel,
          synopsis: ep.synopsis,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      })
    );
    writtenEpisodes += chunk.length;
    const pct = 52 + Math.round((writtenEpisodes / episodesToWrite.length) * 44);
    updateServerSeriesSnapshot({
      currentAddedEpisodes: writtenEpisodes,
      currentItemPercent: Math.min(96, pct),
      currentItemStage: `Adding episodes for "${seriesTitle}" (${writtenEpisodes}/${episodesToWrite.length})...`,
    });
  }

  // 3. Touch parent updatedAt so live Firestore clients immediately refresh with all episodes hydrated
  try {
    await updateDoc(docRef, { updatedAt: serverTimestamp() });
  } catch {
    // Non-fatal if timestamp touch fails
  }

  serverKnownSeriesIds.add(docId);
  const nextIds = Array.from(new Set([...serverSeriesSnapshot.autoUploadedSeriesIds, docId]));
  updateServerSeriesSnapshot({ autoUploadedSeriesIds: nextIds }, true);

  return {
    status: 'added',
    title: seriesTitle,
    posterUrl: finalPoster,
    episodesAdded: writtenEpisodes,
    message: `Hindi Series · ${uniqueSeasonsCount}S · ${writtenEpisodes} Episodes · Same Poster`,
  };
}

async function runServerAutoSeriesLoop(token: number): Promise<void> {
  while (token === serverSeriesRunToken && serverSeriesSnapshot.isRunning) {
    const batchStart = serverSeriesCursor.batchStart;
    const batchEnd = serverSeriesCursor.batchEnd;
    const batchIndex = Math.floor((batchStart - 1) / AUTO_SERIES_BATCH_SIZE);
    const startPage = batchIndex * AUTO_SERIES_PAGES_PER_BATCH + 1;

    updateServerSeriesSnapshot(
      {
        phase: 'scanning',
        batchStart,
        batchEnd,
        currentTmdbId: 0,
        nextIndex: batchStart,
        currentSeriesTitle: '',
        currentPosterUrl: '',
        currentTotalSeasons: 0,
        currentTotalEpisodes: 0,
        currentAddedEpisodes: 0,
        currentItemPercent: 0,
        currentItemStage: `Scanning Hindi series catalog #${batchStart}–#${batchEnd}...`,
        scanCheckedCount: 0,
        scanTotalCount: AUTO_SERIES_BATCH_SIZE,
        foundSeriesCount: 0,
        processedInBatch: 0,
        addedSeriesInBatch: 0,
        addedEpisodesInBatch: 0,
        skippedInBatch: 0,
        failedInBatch: 0,
      },
      true
    );

    const targets: { id: number; name: string; posterPath: string }[] = [];
    const seen = new Set<number>();
    let skipped = 0;
    let totalDiscoveredRaw = 0;

    const pageNumbers = Array.from(
      { length: AUTO_SERIES_PAGES_PER_BATCH },
      (_, idx) => startPage + idx
    );

    const pageResults = await Promise.all(
      pageNumbers.map((page) =>
        fetchServerTmdbWithRotation<{
          results?: {
            id: number;
            name?: string;
            poster_path?: string | null;
            original_language?: string;
          }[];
        }>(
          '/discover/tv',
          `with_original_language=hi&with_origin_country=IN&sort_by=vote_count.desc&include_adult=false&page=${page}`,
          6000
        )
      )
    );

    if (token !== serverSeriesRunToken || !serverSeriesSnapshot.isRunning) return;

    for (const res of pageResults) {
      for (const s of res.data?.results || []) {
        if (!s?.id || seen.has(s.id)) continue;
        totalDiscoveredRaw++;
        if ((s.original_language || '').toLowerCase() !== HINDI_LANGUAGE_CODE) {
          skipped++;
          continue;
        }
        seen.add(s.id);
        const docId = `tv_${s.id}`;
        if (isServerSeriesKnown(docId, s.id)) {
          skipped++;
        } else {
          targets.push({
            id: s.id,
            name: s.name || `Series #${s.id}`,
            posterPath: s.poster_path || '',
          });
        }
      }
    }

    updateServerSeriesSnapshot({
      phase: 'scanning',
      currentItemPercent: 100,
      currentItemStage: `Found ${targets.length} new Hindi series in #${batchStart}–#${batchEnd}`,
      scanCheckedCount: Math.min(AUTO_SERIES_BATCH_SIZE, targets.length + skipped),
      scanTotalCount: AUTO_SERIES_BATCH_SIZE,
      foundSeriesCount: targets.length,
      skippedInBatch: skipped,
    });

    if (totalDiscoveredRaw === 0) {
      updateServerSeriesSnapshot(
        {
          isRunning: false,
          phase: 'complete',
          currentItemStage: `Finished all available Hindi series on TMDB!`,
        },
        true
      );
      return;
    }

    let addedSeries = 0;
    let addedEpisodes = 0;
    let failed = 0;
    const totalToUpload = targets.length;

    if (totalToUpload > 0) {
      updateServerSeriesSnapshot({
        phase: 'uploading',
        foundSeriesCount: totalToUpload,
        currentItemPercent: 0,
        currentItemStage: `Found ${totalToUpload} Hindi series — checking episodes & uploading...`,
      });

      for (let idx = 0; idx < totalToUpload; idx++) {
        if (token !== serverSeriesRunToken || !serverSeriesSnapshot.isRunning) return;
        const target = targets[idx];
        updateServerSeriesSnapshot({
          phase: 'uploading',
          currentTmdbId: target.id,
          currentSeriesTitle: target.name,
          currentPosterUrl: target.posterPath ? `${TMDB_IMAGE_BASE}/w500${target.posterPath}` : '',
          currentTotalSeasons: 0,
          currentTotalEpisodes: 0,
          currentAddedEpisodes: 0,
          currentItemPercent: 8,
          currentItemStage: `Checking episodes for ${target.name} (${idx + 1}/${totalToUpload})...`,
        });

        try {
          const outcome = await resolveAndSaveHindiSeriesToFirestore(target.id, token);
          if (token !== serverSeriesRunToken || !serverSeriesSnapshot.isRunning) return;

          if (outcome.status === 'added') {
            addedSeries++;
            addedEpisodes += outcome.episodesAdded;
          } else if (outcome.status === 'error') {
            failed++;
          } else {
            skipped++;
          }

          appendServerSeriesLog({
            tmdbId: target.id,
            title: outcome.title,
            posterUrl: outcome.posterUrl,
            status: outcome.status,
            message: outcome.message,
            timestamp: Date.now(),
          });

          updateServerSeriesSnapshot({
            currentSeriesTitle: outcome.title,
            currentPosterUrl: outcome.posterUrl || '',
            currentItemPercent: 100,
            currentItemStage:
              outcome.status === 'added'
                ? `Uploaded "${outcome.title}" · ${outcome.episodesAdded} episodes (${idx + 1}/${totalToUpload})`
                : `${outcome.title} · ${outcome.message}`,
            processedInBatch: Math.min(AUTO_SERIES_BATCH_SIZE, idx + 1 + skipped),
            addedSeriesInBatch: addedSeries,
            addedEpisodesInBatch: addedEpisodes,
            skippedInBatch: skipped,
            failedInBatch: failed,
          });
        } catch (err) {
          if (token !== serverSeriesRunToken || !serverSeriesSnapshot.isRunning) return;
          failed++;
          const msg = err instanceof Error ? err.message : 'Series upload failed';
          appendServerSeriesLog({
            tmdbId: target.id,
            title: target.name,
            status: 'error',
            message: msg,
            timestamp: Date.now(),
          });
          updateServerSeriesSnapshot({
            failedInBatch: failed,
            currentItemStage: `Error on ${target.name}: ${msg}`,
          });
        }

        await new Promise((r) => setTimeout(r, 150));
      }
    }

    if (token !== serverSeriesRunToken || !serverSeriesSnapshot.isRunning) return;

    const nextBatchStart = batchEnd + 1;
    const nextBatchEnd = nextBatchStart + AUTO_SERIES_BATCH_SIZE - 1;
    serverSeriesCursor = {
      nextTmdbId: nextBatchStart,
      batchStart: nextBatchStart,
      batchEnd: nextBatchEnd,
    };

    updateServerSeriesSnapshot(
      {
        phase: 'scanning',
        batchStart: nextBatchStart,
        batchEnd: nextBatchEnd,
        nextIndex: nextBatchStart,
        currentItemPercent: 100,
        currentItemStage: `Completed series #${batchStart}–#${batchEnd} (${addedSeries} series, ${addedEpisodes} eps). Auto-starting #${nextBatchStart}–#${nextBatchEnd}...`,
        processedInBatch: AUTO_SERIES_BATCH_SIZE,
        addedSeriesInBatch: addedSeries,
        addedEpisodesInBatch: addedEpisodes,
        skippedInBatch: skipped,
        failedInBatch: failed,
        lastCompletedBatch: {
          start: batchStart,
          end: batchEnd,
          addedSeries,
          addedEpisodes,
          skipped,
          foundSeries: totalToUpload,
        },
      },
      true
    );

    await new Promise((r) => setTimeout(r, 500));
  }
}

function startServerAutoSeries(options?: { knownIds?: string[] }): ServerAutoSeriesSnapshot {
  if (Array.isArray(options?.knownIds)) {
    for (const id of options.knownIds) {
      if (typeof id === 'string' && id) serverKnownSeriesIds.add(id);
    }
  }
  if (serverSeriesSnapshot.isRunning) {
    return serverSeriesSnapshot;
  }

  const token = ++serverSeriesRunToken;
  updateServerSeriesSnapshot(
    {
      isRunning: true,
      phase: 'scanning',
      batchStart: serverSeriesCursor.batchStart,
      batchEnd: serverSeriesCursor.batchEnd,
      nextIndex: serverSeriesCursor.nextTmdbId,
      currentItemPercent: 0,
      currentItemStage: `Starting Hindi series upload #${serverSeriesCursor.batchStart}–#${serverSeriesCursor.batchEnd}...`,
    },
    true
  );

  void runServerAutoSeriesLoop(token);
  return serverSeriesSnapshot;
}

function stopServerAutoSeries(): ServerAutoSeriesSnapshot {
  serverSeriesRunToken++;
  updateServerSeriesSnapshot(
    {
      isRunning: false,
      phase: 'idle',
      currentItemStage: `Paused Hindi series at #${serverSeriesCursor.batchStart}–#${serverSeriesCursor.batchEnd}`,
    },
    true
  );
  return serverSeriesSnapshot;
}

async function createAppServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Safe external URL validation (blocks private/loopback/metadata hosts)
  const isSafeExternalHttpUrl = (rawUrl: string): URL | null => {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      const host = parsed.hostname.toLowerCase();
      if (
        !host ||
        host === 'localhost' ||
        host === '::1' ||
        host === '0.0.0.0' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host === 'metadata.google.internal' ||
        /^127\./.test(host) ||
        /^10\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^169\.254\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
        /^fc00:|^fd|^fe80:/i.test(host)
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  };

  const safeFetchExternal = async (
    initialUrl: string,
    init: { method?: string; headers?: Record<string, string>; signal?: AbortSignal }
  ): Promise<Response> => {
    let currentUrl = initialUrl;
    for (let hops = 0; hops < 4; hops++) {
      const valid = isSafeExternalHttpUrl(currentUrl);
      if (!valid) {
        throw new Error('Blocked unsafe redirect target');
      }
      const res = await fetch(valid.toString(), {
        ...init,
        redirect: 'manual',
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) return res;
        currentUrl = new URL(loc, valid).toString();
        continue;
      }
      return res;
    }
    throw new Error('Too many redirects');
  };

  const checkSingleEmbedAvailability = async (entry: {
    id: string;
    title: string;
    embedUrl: string;
    tmdbId?: number;
    mediaType?: string;
  }): Promise<{
    id: string;
    title: string;
    available: boolean;
    status: 'available' | 'unavailable' | 'uncertain';
    reason: string;
  }> => {
    const cleanUrl = (entry.embedUrl || '').trim();
    if (!cleanUrl) {
      return {
        id: entry.id,
        title: entry.title,
        available: false,
        status: 'unavailable',
        reason: 'Missing embed link',
      };
    }

    const parsed = isSafeExternalHttpUrl(cleanUrl);
    if (!parsed) {
      return {
        id: entry.id,
        title: entry.title,
        available: false,
        status: 'unavailable',
        reason: 'Invalid embed URL',
      };
    }

    const host = parsed.hostname.toLowerCase();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);

    try {
      // 1. BingeAPI embed check: real available titles return "<Title> · BingeAPI" and/or data-bg-src
      if (host === 'bingeapi.st' || host.endsWith('.bingeapi.st') || host === 'bingeapi.com' || host.endsWith('.bingeapi.com')) {
        const res = await safeFetchExternal(parsed.toString(), {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            Accept: 'text/html,application/xhtml+xml',
          },
          signal: controller.signal,
        });
        if (res.status === 404 || res.status === 410) {
          return {
            id: entry.id,
            title: entry.title,
            available: false,
            status: 'unavailable',
            reason: `Embed returned HTTP ${res.status}`,
          };
        }
        if (res.status === 429 || res.status >= 500) {
          return {
            id: entry.id,
            title: entry.title,
            available: true,
            status: 'uncertain',
            reason: `Temporary HTTP ${res.status} — kept safely`,
          };
        }

        const html = await res.text();
        const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
        const pageTitle = (titleMatch?.[1] || '').trim();
        const hasBgSrc = /data-bg-src="https?:\/\/[^"]+"/i.test(html);
        const isGenericBingeTitle =
          !pageTitle ||
          /^BingeAPI Player\s*·\s*BingeAPI$/i.test(pageTitle) ||
          /Not Found\s*·\s*BingeAPI/i.test(pageTitle);
        const hasExplicitUnavailableText =
          /this page doesn't exist|no sources for this title|title not found|media not available|episode not found/i.test(
            html
          );

        if ((isGenericBingeTitle && !hasBgSrc) || hasExplicitUnavailableText) {
          return {
            id: entry.id,
            title: entry.title,
            available: false,
            status: 'unavailable',
            reason: 'Movie not available on BingeAPI embed',
          };
        }

        return {
          id: entry.id,
          title: entry.title,
          available: true,
          status: 'available',
          reason: pageTitle ? `Verified: ${decodeHtmlEntities(pageTitle)}` : 'Available on BingeAPI',
        };
      }

      // 2. YouTube oEmbed check
      if (host.includes('youtube.com') || host === 'youtu.be') {
        const ytRes = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.toString())}&format=json`,
          { signal: controller.signal }
        );
        if (ytRes.status === 404 || ytRes.status === 401 || ytRes.status === 403 || ytRes.status === 400) {
          return {
            id: entry.id,
            title: entry.title,
            available: false,
            status: 'unavailable',
            reason: 'YouTube video unavailable',
          };
        }
        return {
          id: entry.id,
          title: entry.title,
          available: true,
          status: ytRes.ok ? 'available' : 'uncertain',
          reason: ytRes.ok ? 'Verified on YouTube' : 'Temporary check error — kept safely',
        };
      }

      // 3. Vimeo oEmbed check
      if (host.includes('vimeo.com')) {
        const vmRes = await fetch(
          `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(parsed.toString())}`,
          { signal: controller.signal }
        );
        if (vmRes.status === 404 || vmRes.status === 403) {
          return {
            id: entry.id,
            title: entry.title,
            available: false,
            status: 'unavailable',
            reason: 'Vimeo video unavailable',
          };
        }
        return {
          id: entry.id,
          title: entry.title,
          available: true,
          status: vmRes.ok ? 'available' : 'uncertain',
          reason: vmRes.ok ? 'Verified on Vimeo' : 'Temporary check error — kept safely',
        };
      }

      // 4. Direct video files (.mp4, .m3u8, .webm)
      if (/\.(mp4|m3u8|webm|mov)(\?|$)/i.test(parsed.pathname)) {
        const headRes = await safeFetchExternal(parsed.toString(), {
          method: 'HEAD',
          signal: controller.signal,
        });
        if (headRes.status === 404 || headRes.status === 410) {
          return {
            id: entry.id,
            title: entry.title,
            available: false,
            status: 'unavailable',
            reason: `Video stream returned HTTP ${headRes.status}`,
          };
        }
        return {
          id: entry.id,
          title: entry.title,
          available: true,
          status: headRes.ok ? 'available' : 'uncertain',
          reason: headRes.ok ? 'Stream reachable' : `HTTP ${headRes.status} — kept safely`,
        };
      }

      // 5. Generic external embed page check
      const res = await safeFetchExternal(parsed.toString(), {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Accept: 'text/html,application/xhtml+xml,*/*',
        },
        signal: controller.signal,
      });
      if (res.status === 404 || res.status === 410 || res.status === 451) {
        return {
          id: entry.id,
          title: entry.title,
          available: false,
          status: 'unavailable',
          reason: `Embed returned HTTP ${res.status}`,
        };
      }
      if (!res.ok) {
        return {
          id: entry.id,
          title: entry.title,
          available: true,
          status: 'uncertain',
          reason: `Temporary HTTP ${res.status} — kept safely`,
        };
      }
      const body = (await res.text()).slice(0, 25000);
      if (
        /video not found|movie not found|file was deleted|404 not found|media unavailable|no sources found|this video has been removed/i.test(
          body
        )
      ) {
        return {
          id: entry.id,
          title: entry.title,
          available: false,
          status: 'unavailable',
          reason: 'Embed page reports media unavailable',
        };
      }
      return {
        id: entry.id,
        title: entry.title,
        available: true,
        status: 'available',
        reason: 'Embed link reachable',
      };
    } catch {
      return {
        id: entry.id,
        title: entry.title,
        available: true,
        status: 'uncertain',
        reason: 'Network timeout — kept safely',
      };
    } finally {
      clearTimeout(timer);
    }
  };

  app.post('/api/ai-check-embeds', async (req, res) => {
    try {
      const rawItems: unknown[] = Array.isArray(req.body?.items) ? req.body.items : [];
      const items: Array<{ id: string; title: string; embedUrl: string; tmdbId?: number; mediaType?: string }> = rawItems
        .slice(0, 15)
        .filter((it: unknown): it is { id: string; title?: string; embedUrl?: string; tmdbId?: number; mediaType?: string } =>
          Boolean(it && typeof it === 'object' && typeof (it as { id?: unknown }).id === 'string')
        )
        .map((it) => ({
          id: it.id.slice(0, 120),
          title: String(it.title || it.id).slice(0, 160),
          embedUrl: String(it.embedUrl || '').slice(0, 1000),
          tmdbId: typeof it.tmdbId === 'number' ? it.tmdbId : undefined,
          mediaType: typeof it.mediaType === 'string' ? it.mediaType : 'movie',
        }));

      const results = await Promise.all(items.map((item) => checkSingleEmbedAvailability(item)));
      res.json({ results });
    } catch {
      res.status(500).json({ results: [], error: 'AI Check failed on server' });
    }
  });

  app.get('/api/autoupload/status', (_req, res) => {
    res.json(serverSnapshot);
  });

  app.post('/api/autoupload/start', (req, res) => {
    const body = (req.body || {}) as { knownIds?: string[]; mode?: AutoUploadMode };
    const snap = startServerAutoUpload({ knownIds: body.knownIds, mode: body.mode });
    res.json(snap);
  });

  app.post('/api/autoupload/stop', (_req, res) => {
    res.json(stopServerAutoUpload());
  });

  app.post('/api/autoupload/mode', (req, res) => {
    const nextMode = req.body?.mode === 'indian_catalog' ? 'indian_catalog' : 'tmdb_id_range';
    if (serverSnapshot.isRunning) {
      stopServerAutoUpload();
    }
    const cursor = nextMode === 'indian_catalog' ? serverCursors.indianCursor : serverCursors.tmdbCursor;
    updateServerSnapshot(
      {
        mode: nextMode,
        phase: 'idle',
        batchStart: cursor.batchStart,
        batchEnd: cursor.batchEnd,
        currentTmdbId: cursor.nextTmdbId,
        nextTmdbId: cursor.nextTmdbId,
        currentMovieTitle: '',
        currentPosterUrl: '',
        currentItemPercent: 0,
        currentItemStage: makeReadyStage(nextMode, cursor.batchStart, cursor.batchEnd),
        scanCheckedCount: 0,
        scanTotalCount: AUTO_UPLOAD_BATCH_SIZE,
        foundIndianCount: 0,
        processedInBatch: 0,
        addedInBatch: 0,
        skippedInBatch: 0,
        failedInBatch: 0,
        lastCompletedBatch: null,
      },
      true
    );
    res.json(serverSnapshot);
  });

  app.post('/api/autoupload/remove-ids', (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? (req.body.ids as string[]) : [];
    const removeSet = new Set(ids.filter((v) => typeof v === 'string'));
    for (const id of removeSet) {
      serverKnownIds.delete(id);
    }
    updateServerSnapshot(
      {
        autoUploadedIds: serverSnapshot.autoUploadedIds.filter((id) => !removeSet.has(id)),
      },
      true
    );
    res.json(serverSnapshot);
  });

  app.post('/api/autoupload/dismiss-missing', (req, res) => {
    const tmdbId = Number(req.body?.tmdbId);
    const markUploaded = Boolean(req.body?.markUploaded);
    if (Number.isFinite(tmdbId) && tmdbId > 0) {
      const strId = String(Math.floor(tmdbId));
      if (markUploaded) {
        serverKnownIds.add(strId);
      }
      updateServerSnapshot(
        {
          missingPosterItems: serverSnapshot.missingPosterItems.filter(
            (m) => m.tmdbId !== Math.floor(tmdbId)
          ),
          autoUploadedIds: markUploaded
            ? Array.from(new Set([...serverSnapshot.autoUploadedIds, strId]))
            : serverSnapshot.autoUploadedIds,
        },
        true
      );
    }
    res.json(serverSnapshot);
  });

  app.post('/api/autoupload/reset', (_req, res) => {
    stopServerAutoUpload();
    for (const id of serverSnapshot.autoUploadedIds) {
      serverKnownIds.delete(id);
    }
    serverCursors.tmdbCursor = defaultRangeCursor();
    serverCursors.indianCursor = defaultIndianCursor();
    const cursor =
      serverSnapshot.mode === 'indian_catalog'
        ? serverCursors.indianCursor
        : serverCursors.tmdbCursor;
    updateServerSnapshot(
      {
        isRunning: false,
        phase: 'idle',
        batchStart: cursor.batchStart,
        batchEnd: cursor.batchEnd,
        currentTmdbId: cursor.nextTmdbId,
        nextTmdbId: cursor.nextTmdbId,
        currentMovieTitle: '',
        currentPosterUrl: '',
        currentItemPercent: 0,
        currentItemStage: makeReadyStage(serverSnapshot.mode, cursor.batchStart, cursor.batchEnd),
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
      },
      true
    );
    res.json(serverSnapshot);
  });

  if (serverSnapshot.isRunning) {
    const resumeToken = ++serverRunToken;
    void runServerAutoUploadLoop(resumeToken);
  }

  // Hindi Series Auto-Upload endpoints
  app.get('/api/autoseries/status', (_req, res) => {
    res.json(serverSeriesSnapshot);
  });

  app.post('/api/autoseries/start', (req, res) => {
    const body = (req.body || {}) as { knownIds?: unknown };
    const safeKnownIds = Array.isArray(body.knownIds)
      ? body.knownIds
          .filter((v): v is string => typeof v === 'string' && v.length <= 128)
          .slice(0, 5000)
      : undefined;
    const snap = startServerAutoSeries({ knownIds: safeKnownIds });
    res.json(snap);
  });

  app.post('/api/autoseries/stop', (_req, res) => {
    res.json(stopServerAutoSeries());
  });

  app.post('/api/autoseries/remove-ids', (req, res) => {
    const rawIds: unknown[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const removeSet = new Set<string>(
      rawIds.filter((v): v is string => typeof v === 'string' && v.length <= 128)
    );
    for (const id of removeSet) {
      serverKnownSeriesIds.delete(id);
    }
    updateServerSeriesSnapshot(
      {
        autoUploadedSeriesIds: serverSeriesSnapshot.autoUploadedSeriesIds.filter(
          (id) => !removeSet.has(id)
        ),
      },
      true
    );
    res.json(serverSeriesSnapshot);
  });

  app.post('/api/autoseries/reset', (_req, res) => {
    stopServerAutoSeries();
    for (const id of serverSeriesSnapshot.autoUploadedSeriesIds) {
      serverKnownSeriesIds.delete(id);
    }
    serverSeriesCursor = defaultSeriesCursor();
    updateServerSeriesSnapshot(
      {
        isRunning: false,
        phase: 'idle',
        batchStart: serverSeriesCursor.batchStart,
        batchEnd: serverSeriesCursor.batchEnd,
        currentTmdbId: 0,
        nextIndex: serverSeriesCursor.nextTmdbId,
        currentSeriesTitle: '',
        currentPosterUrl: '',
        currentTotalSeasons: 0,
        currentTotalEpisodes: 0,
        currentAddedEpisodes: 0,
        currentItemPercent: 0,
        currentItemStage: makeSeriesReadyStage(
          serverSeriesCursor.batchStart,
          serverSeriesCursor.batchEnd
        ),
        scanCheckedCount: 0,
        scanTotalCount: AUTO_SERIES_BATCH_SIZE,
        foundSeriesCount: 0,
        processedInBatch: 0,
        addedSeriesInBatch: 0,
        addedEpisodesInBatch: 0,
        skippedInBatch: 0,
        failedInBatch: 0,
        autoUploadedSeriesIds: [],
        lastCompletedBatch: null,
        recentLogs: [],
      },
      true
    );
    res.json(serverSeriesSnapshot);
  });

  if (serverSeriesSnapshot.isRunning) {
    const resumeSeriesToken = ++serverSeriesRunToken;
    void runServerAutoSeriesLoop(resumeSeriesToken);
  }

  app.get('/api/thetvdb/lookup', async (req, res) => {
    try {
      const rawTvdbId = typeof req.query.tvdbId === 'string' ? req.query.tvdbId.trim() : '';
      const rawTitle = typeof req.query.title === 'string' ? req.query.title.trim() : '';
      const rawYear = typeof req.query.year === 'string' ? req.query.year.trim() : '';
      const mediaType = req.query.mediaType === 'series' ? 'series' : 'movie';

      if (!rawTvdbId && !rawTitle) {
        res.status(400).json({ found: false, error: 'Missing tvdbId or title' });
        return;
      }

      const payload = await lookupTvdbData({
        tvdbId: rawTvdbId,
        title: rawTitle,
        year: rawYear,
        mediaType,
      });
      res.json(payload);
    } catch {
      res.status(500).json({ found: false, posters: [], backgrounds: [], logos: [] });
    }
  });

  app.get('/api/tmdb-resolve/:tmdbId', async (req, res) => {
    try {
      const tmdbId = String(req.params.tmdbId || '').replace(/\D/g, '');
      const mediaType: 'movie' | 'series' = req.query.type === 'series' ? 'series' : 'movie';
      if (!tmdbId) {
        res.status(400).json({ found: false, error: 'Invalid TMDB ID' });
        return;
      }

      const wdProp = mediaType === 'series' ? 'P4983' : 'P4947';
      const tvdbProp = mediaType === 'series' ? 'P4835' : 'P12196';
      const cinemetaType = mediaType === 'series' ? 'series' : 'movie';
      const sparql = `SELECT ?item ?itemLabel ?imdb ?tvdb ?pubDate WHERE { ?item wdt:${wdProp} "${tmdbId}". OPTIONAL { ?item wdt:P345 ?imdb. } OPTIONAL { ?item wdt:${tvdbProp} ?tvdb. } OPTIONAL { ?item wdt:P577 ?pubDate. } SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } } LIMIT 1`;

      const [webTmdb, wdText] = await Promise.all([
        fetchTmdbWebPage(tmdbId, mediaType),
        fetchTextWithTimeout(
          `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`,
          {
            Accept: 'application/sparql-results+json',
            'User-Agent': TVDB_USER_AGENT,
          }
        ),
      ]);

      let wdBinding: {
        itemLabel?: { value?: string };
        imdb?: { value?: string };
        tvdb?: { value?: string };
        pubDate?: { value?: string };
      } | null = null;

      if (wdText) {
        try {
          const parsed = JSON.parse(wdText);
          wdBinding = parsed?.results?.bindings?.[0] || null;
        } catch {
          wdBinding = null;
        }
      }

      const rawLabel = wdBinding?.itemLabel?.value?.trim() || '';
      const cleanWdTitle = rawLabel && !/^Q\d+$/.test(rawLabel) ? rawLabel : '';
      const titleHint = webTmdb?.title || cleanWdTitle;
      const yearHint = webTmdb?.releaseYear || wdBinding?.pubDate?.value?.slice(0, 4) || '';
      let imdbId = webTmdb?.imdbId || wdBinding?.imdb?.value?.trim() || '';
      const tvdbId = wdBinding?.tvdb?.value?.trim() || '';

      const tvmazeLookupUrl =
        mediaType === 'series'
          ? imdbId
            ? `https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(imdbId)}`
            : tvdbId
            ? `https://api.tvmaze.com/lookup/shows?thetvdb=${encodeURIComponent(tvdbId)}`
            : titleHint
            ? `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(titleHint)}`
            : ''
          : '';

      const [cinemetaText, tvdbPayload, tvmazeText, itunesText] = await Promise.all([
        imdbId
          ? fetchTextWithTimeout(
              `https://v3-cinemeta.strem.io/meta/${cinemetaType}/${encodeURIComponent(imdbId)}.json`,
              { Accept: 'application/json' }
            )
          : Promise.resolve(null),
        lookupTvdbData({ tvdbId, title: titleHint, year: yearHint, mediaType }),
        tvmazeLookupUrl
          ? fetchTextWithTimeout(tvmazeLookupUrl, { Accept: 'application/json' }, 5500)
          : Promise.resolve(null),
        titleHint
          ? fetchTextWithTimeout(
              `https://itunes.apple.com/search?term=${encodeURIComponent(titleHint)}&media=${
                mediaType === 'series' ? 'tvShow' : 'movie'
              }&limit=3`,
              { Accept: 'application/json' },
              5000
            )
          : Promise.resolve(null),
      ]);

      let meta: Record<string, unknown> | null = null;
      if (cinemetaText) {
        try {
          meta = JSON.parse(cinemetaText)?.meta || null;
        } catch {
          meta = null;
        }
      }

      let tvmazeShow: {
        id?: number;
        name?: string;
        summary?: string;
        genres?: string[];
        premiered?: string;
        averageRuntime?: number;
        runtime?: number;
        externals?: { imdb?: string; thetvdb?: number };
        image?: { original?: string; medium?: string };
      } | null = null;
      if (tvmazeText) {
        try {
          tvmazeShow = JSON.parse(tvmazeText);
          if (!imdbId && tvmazeShow?.externals?.imdb) {
            imdbId = tvmazeShow.externals.imdb;
          }
        } catch {
          tvmazeShow = null;
        }
      }

      if (!meta && (titleHint || tvmazeShow?.name)) {
        const qTitle = titleHint || tvmazeShow?.name || '';
        const searchText = await fetchTextWithTimeout(
          `https://v3-cinemeta.strem.io/catalog/${cinemetaType}/top/search=${encodeURIComponent(qTitle)}.json`,
          { Accept: 'application/json' }
        );
        if (searchText) {
          try {
            const metas = (JSON.parse(searchText)?.metas || []) as Record<string, unknown>[];
            const hit =
              metas.find((m) => String(m.moviedb_id) === tmdbId) ||
              metas.find((m) => String(m.name || '').toLowerCase() === qTitle.toLowerCase()) ||
              metas[0];
            if (hit) {
              imdbId = imdbId || String(hit.imdb_id || hit.id || '');
              meta = hit;
            }
          } catch {
            // Ignore search parse error
          }
        }
      }

      let itunesPoster = '';
      if (itunesText) {
        try {
          const results = (JSON.parse(itunesText)?.results || []) as {
            trackName?: string;
            collectionName?: string;
            artworkUrl100?: string;
          }[];
          const hit =
            results.find(
              (r) =>
                (r.trackName || r.collectionName || '').toLowerCase() ===
                (titleHint || '').toLowerCase()
            ) || results[0];
          if (hit?.artworkUrl100) {
            itunesPoster = hit.artworkUrl100.replace(/100x100bb\.(jpg|png)/i, '600x900bb.jpg');
          }
        } catch {
          itunesPoster = '';
        }
      }

      const finalTitle =
        (typeof meta?.name === 'string' && meta.name.trim()) ||
        webTmdb?.title ||
        tvdbPayload.title ||
        tvmazeShow?.name ||
        cleanWdTitle;

      if (!finalTitle) {
        res.status(404).json({ found: false, tmdbId });
        return;
      }

      const metaGenres = Array.isArray(meta?.genre)
        ? (meta.genre as string[])
        : Array.isArray(meta?.genres)
        ? (meta.genres as string[])
        : Array.isArray(tvmazeShow?.genres)
        ? tvmazeShow.genres
        : [];

      const posters = Array.from(
        new Set(
          [
            ...(webTmdb?.posters || []),
            ...tvdbPayload.posters,
            typeof meta?.poster === 'string' ? meta.poster : '',
            imdbId ? `https://images.metahub.space/poster/medium/${imdbId}/img` : '',
            tvmazeShow?.image?.original || '',
            tvmazeShow?.image?.medium || '',
            itunesPoster,
          ].filter(Boolean)
        )
      );

      const backgrounds = Array.from(
        new Set(
          [
            ...(webTmdb?.backgrounds || []),
            ...tvdbPayload.backgrounds,
            typeof meta?.background === 'string' ? meta.background : '',
            imdbId ? `https://images.metahub.space/background/large/${imdbId}/img` : '',
          ].filter(Boolean)
        )
      );

      const logos = Array.from(
        new Set(
          [
            ...tvdbPayload.logos,
            typeof meta?.logo === 'string' ? meta.logo : '',
            imdbId ? `https://images.metahub.space/logo/medium/${imdbId}/img` : '',
          ].filter(Boolean)
        )
      );

      const cleanTvMazeSummary = (tvmazeShow?.summary || '').replace(/<[^>]+>/g, '').trim();

      res.json({
        found: true,
        tmdbId,
        imdbId,
        tvdbId: tvdbId || (tvmazeShow?.externals?.thetvdb ? String(tvmazeShow.externals.thetvdb) : ''),
        title: finalTitle,
        overview:
          webTmdb?.overview ||
          (typeof meta?.description === 'string' ? meta.description.trim() : '') ||
          tvdbPayload.overview ||
          cleanTvMazeSummary ||
          '',
        genre:
          (webTmdb?.genres.slice(0, 2).join(' · ') || metaGenres.slice(0, 2).join(' · ')) ||
          (mediaType === 'series' ? 'Series' : 'Cinema'),
        releaseYear:
          yearHint ||
          (tvmazeShow?.premiered || '').slice(0, 4) ||
          String(meta?.year || meta?.releaseInfo || '2026').slice(0, 4),
        durationLabel:
          webTmdb?.durationLabel ||
          (typeof meta?.runtime === 'string' ? meta.runtime : '') ||
          formatServerRuntime(tvmazeShow?.averageRuntime || tvmazeShow?.runtime),
        cast: Array.isArray(meta?.cast) ? (meta.cast as string[]).slice(0, 6).join(', ') : '',
        director: Array.isArray(meta?.director)
          ? (meta.director as string[]).slice(0, 2).join(', ')
          : '',
        posters,
        backgrounds,
        logos,
      });
    } catch {
      res.status(500).json({ found: false });
    }
  });

  app.get('/api/series-online-episodes/:tmdbId', async (req, res) => {
    try {
      const tmdbId = String(req.params.tmdbId || '').replace(/\D/g, '');
      const rawImdbId = typeof req.query.imdbId === 'string' ? req.query.imdbId.trim() : '';
      const rawTvdbId = typeof req.query.tvdbId === 'string' ? req.query.tvdbId.replace(/\D/g, '') : '';
      const rawTitle = typeof req.query.title === 'string' ? req.query.title.trim() : '';

      if (!tmdbId) {
        res.status(400).json({ found: false, seasons: [], episodes: [] });
        return;
      }

      let imdbId = /^tt\d+$/.test(rawImdbId) ? rawImdbId : '';
      if (!imdbId && rawTitle) {
        const searchText = await fetchTextWithTimeout(
          `https://v3-cinemeta.strem.io/catalog/series/top/search=${encodeURIComponent(rawTitle)}.json`,
          { Accept: 'application/json' },
          5000
        );
        if (searchText) {
          try {
            const metas = (JSON.parse(searchText)?.metas || []) as Record<string, unknown>[];
            const hit =
              metas.find((m) => String(m.moviedb_id) === tmdbId) ||
              metas.find((m) => String(m.name || '').toLowerCase() === rawTitle.toLowerCase()) ||
              metas[0];
            const foundId = String(hit?.imdb_id || hit?.id || '');
            if (/^tt\d+$/.test(foundId)) imdbId = foundId;
          } catch {
            // Ignore search parse error
          }
        }
      }

      const tvmazeUrl = imdbId
        ? `https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(imdbId)}`
        : rawTvdbId
        ? `https://api.tvmaze.com/lookup/shows?thetvdb=${encodeURIComponent(rawTvdbId)}`
        : rawTitle
        ? `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(rawTitle)}`
        : '';

      const [tmdbSeasonsHtml, cinemetaText, tvmazeShowText] = await Promise.all([
        fetchTextWithTimeout(
          `https://www.themoviedb.org/tv/${tmdbId}/seasons`,
          { Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' },
          6500
        ),
        imdbId
          ? fetchTextWithTimeout(
              `https://v3-cinemeta.strem.io/meta/series/${encodeURIComponent(imdbId)}.json`,
              { Accept: 'application/json' },
              6500
            )
          : Promise.resolve(null),
        tvmazeUrl
          ? fetchTextWithTimeout(tvmazeUrl, { Accept: 'application/json' }, 6000)
          : Promise.resolve(null),
      ]);

      const episodeMap = new Map<
        string,
        {
          seasonNumber: number;
          episodeNumber: number;
          episodeTitle: string;
          thumbnailUrl: string;
          durationLabel: string;
          synopsis: string;
        }
      >();
      const seasonSet = new Set<number>();
      const sourcesUsed: string[] = [];

      // 1. Parse TMDB web /tv/:id/seasons page for season numbers & episode counts
      if (tmdbSeasonsHtml) {
        const seasonCounts = new Map<number, number>();
        const blockMatches = tmdbSeasonsHtml.matchAll(
          new RegExp(`/tv/${tmdbId}/season/(\\d+)[^>]*>[\\s\\S]{0,600}?(\\d+)\\s+Episodes?`, 'gi')
        );
        for (const m of blockMatches) {
          const sNum = Number(m[1]);
          const epCnt = Number(m[2]);
          if (sNum >= 1 && epCnt >= 1) {
            seasonSet.add(sNum);
            seasonCounts.set(sNum, Math.max(seasonCounts.get(sNum) || 0, Math.min(250, epCnt)));
          }
        }
        const hrefMatches = tmdbSeasonsHtml.matchAll(
          new RegExp(`/tv/${tmdbId}/season/(\\d+)`, 'gi')
        );
        for (const m of hrefMatches) {
          const sNum = Number(m[1]);
          if (sNum >= 1 && sNum <= 60) seasonSet.add(sNum);
        }
        for (const [sNum, cnt] of seasonCounts.entries()) {
          for (let eNum = 1; eNum <= cnt; eNum++) {
            const key = `${sNum}_${eNum}`;
            if (!episodeMap.has(key)) {
              episodeMap.set(key, {
                seasonNumber: sNum,
                episodeNumber: eNum,
                episodeTitle: `Episode ${eNum}`,
                thumbnailUrl: '',
                durationLabel: '',
                synopsis: '',
              });
            }
          }
        }
        if (seasonSet.size > 0) sourcesUsed.push('tmdb_web');
      }

      // 2. Parse Cinemeta meta.videos[]
      if (cinemetaText) {
        try {
          const meta = JSON.parse(cinemetaText)?.meta as {
            videos?: {
              season?: number;
              episode?: number;
              number?: number;
              name?: string;
              title?: string;
              thumbnail?: string;
              overview?: string;
            }[];
          } | null;
          const videos = meta?.videos || [];
          let addedFromCinemeta = 0;
          for (const v of videos) {
            const sNum = Number(v.season);
            const eNum = Number(v.episode ?? v.number);
            if (!Number.isFinite(sNum) || !Number.isFinite(eNum) || sNum < 1 || eNum < 1) continue;
            seasonSet.add(sNum);
            const key = `${sNum}_${eNum}`;
            const prev = episodeMap.get(key);
            const epTitle = (v.name || v.title || '').trim();
            episodeMap.set(key, {
              seasonNumber: sNum,
              episodeNumber: eNum,
              episodeTitle:
                epTitle || prev?.episodeTitle || `Episode ${eNum}`,
              thumbnailUrl: (v.thumbnail || '').trim() || prev?.thumbnailUrl || '',
              durationLabel: prev?.durationLabel || '',
              synopsis: (v.overview || '').trim() || prev?.synopsis || '',
            });
            addedFromCinemeta++;
          }
          if (addedFromCinemeta > 0) sourcesUsed.push('cinemeta');
        } catch {
          // Ignore parse error
        }
      }

      // 3. Parse TVmaze show -> /shows/:id/episodes
      if (tvmazeShowText) {
        try {
          const show = JSON.parse(tvmazeShowText) as { id?: number };
          if (show?.id) {
            const epsText = await fetchTextWithTimeout(
              `https://api.tvmaze.com/shows/${show.id}/episodes`,
              { Accept: 'application/json' },
              6500
            );
            if (epsText) {
              const tvEps = JSON.parse(epsText) as {
                season?: number;
                number?: number;
                name?: string;
                runtime?: number;
                summary?: string;
                image?: { original?: string; medium?: string };
              }[];
              let addedFromTvmaze = 0;
              for (const ep of tvEps || []) {
                const sNum = Number(ep.season);
                const eNum = Number(ep.number);
                if (!Number.isFinite(sNum) || !Number.isFinite(eNum) || sNum < 1 || eNum < 1) {
                  continue;
                }
                seasonSet.add(sNum);
                const key = `${sNum}_${eNum}`;
                const prev = episodeMap.get(key);
                const cleanTitle = (ep.name || '').trim();
                const cleanSummary = (ep.summary || '').replace(/<[^>]+>/g, '').trim();
                const img = (ep.image?.original || ep.image?.medium || '').trim();
                episodeMap.set(key, {
                  seasonNumber: sNum,
                  episodeNumber: eNum,
                  episodeTitle:
                    cleanTitle || prev?.episodeTitle || `Episode ${eNum}`,
                  thumbnailUrl: img || prev?.thumbnailUrl || '',
                  durationLabel: formatServerRuntime(ep.runtime) || prev?.durationLabel || '',
                  synopsis: cleanSummary || prev?.synopsis || '',
                });
                addedFromTvmaze++;
              }
              if (addedFromTvmaze > 0) sourcesUsed.push('tvmaze');
            }
          }
        } catch {
          // Ignore parse error
        }
      }

      const episodes = Array.from(episodeMap.values()).sort(
        (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
      );
      const seasons = Array.from(seasonSet).sort((a, b) => a - b);

      res.json({
        found: episodes.length > 0 || seasons.length > 0,
        tmdbId,
        imdbId,
        seasons,
        episodes,
        sources: sourcesUsed,
      });
    } catch {
      res.status(500).json({ found: false, seasons: [], episodes: [] });
    }
  });

  app.get('/api/download-apk', (_req, res) => {
    try {
      const publicApk = path.resolve(__dirname, 'public', 'SPlus-Cinema.apk');
      const distApk = path.resolve(__dirname, 'dist', 'SPlus-Cinema.apk');
      const apkPath = fs.existsSync(publicApk)
        ? publicApk
        : fs.existsSync(distApk)
        ? distApk
        : null;

      if (!apkPath) {
        res.status(404).json({ error: 'APK package not found' });
        return;
      }

      const stat = fs.statSync(apkPath);
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', 'attachment; filename="SPlus-Cinema.apk"');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Cache-Control', 'no-store');
      fs.createReadStream(apkPath).pipe(res);
    } catch {
      res.status(500).json({ error: 'Failed to serve APK package' });
    }
  });

  app.get('/manifest.webmanifest', (_req, res, next) => {
    const distManifest = path.resolve(__dirname, 'dist', 'manifest.webmanifest');
    if (fs.existsSync(distManifest)) {
      res.setHeader('Content-Type', 'application/manifest+json');
      res.sendFile(distManifest);
      return;
    }
    if (process.env.NODE_ENV !== 'production') {
      res.setHeader('Content-Type', 'application/manifest+json');
      res.json({
        name: 'S+ Cinema',
        short_name: 'S+',
        description: 'S+ private streaming cinema experience.',
        theme_color: '#000000',
        background_color: '#000000',
        display: 'standalone',
        orientation: 'any',
        scope: '/',
        start_url: '/',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      });
      return;
    }
    next();
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

createAppServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
