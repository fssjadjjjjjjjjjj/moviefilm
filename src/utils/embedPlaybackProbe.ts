import { MediaTitleItem } from '../types/cinema';

export type ProbeResultStatus = 'available' | 'unavailable' | 'uncertain';

export interface PlaybackProbeResult {
  id: string;
  title: string;
  available: boolean;
  status: ProbeResultStatus;
  reason: string;
}

export interface LiveProbeSlot {
  slotId: number;
  movie: MediaTitleItem;
  probeUrl: string;
  stage: string;
  startedAt: number;
}

const BINGE_HOST_RE = /(^|\.)bingeapi\.(st|com)$/i;
const DIRECT_VIDEO_RE = /\.(mp4|webm|mov|ogg)(\?|$)/i;

const TERMINAL_ERROR_RE =
  /no\s*stream|no\s*source|all\s*server|could\s*not\s*be\s*found|not\s*found|not\s*available|unavailable|doesn'?t\s*exist|no\s*working|no\s*servers|none\s*available|no\s*video|media\s*not|episode\s*not|failed\s*to\s*find|cannot\s*play|unable\s*to\s*play/i;

export function isBingeEmbedUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && BINGE_HOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

export function buildBingeProbeUrl(movie: MediaTitleItem): string | null {
  let raw = (movie.embedUrl || '').trim();
  if (!raw && movie.tmdbId && Number.isFinite(movie.tmdbId)) {
    raw = `https://bingeapi.st/embed/movie/${Math.floor(movie.tmdbId)}?color=f7026d&theme=dark`;
  }
  if (!raw) return null;

  try {
    const parsed = new URL(raw);
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !BINGE_HOST_RE.test(parsed.hostname)) {
      return null;
    }
    parsed.searchParams.set('autoplay', '1');
    parsed.searchParams.set('resume', '0');
    parsed.searchParams.set('title', '0');
    parsed.searchParams.set('episodes', '0');
    parsed.searchParams.set('next', '0');
    parsed.searchParams.set('autonext', '0');
    parsed.searchParams.set('pause_overlay', '0');
    parsed.searchParams.delete('welcome');
    if (!parsed.searchParams.has('color')) parsed.searchParams.set('color', 'f7026d');
    if (!parsed.searchParams.has('theme')) parsed.searchParams.set('theme', 'dark');
    return parsed.toString();
  } catch {
    return null;
  }
}

export function formatProbeDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const totalMins = Math.round(seconds / 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${Math.max(1, m)}m`;
}

export function extractBingeErrorText(info: unknown): string {
  if (typeof info === 'string') return info.trim();
  if (info && typeof info === 'object') {
    const obj = info as Record<string, unknown>;
    if (typeof obj.message === 'string') return obj.message.trim();
    if (typeof obj.error === 'string') return obj.error.trim();
    if (typeof obj.reason === 'string') return obj.reason.trim();
  }
  return info != null ? String(info).trim() : '';
}

export function isTerminalBingeError(message: string): boolean {
  return TERMINAL_ERROR_RE.test(message);
}

/**
 * Verifies a direct HTML5 video URL (.mp4/.webm/.mov) by loading metadata in an offscreen muted video element.
 */
export function probeDirectVideoUrl(movie: MediaTitleItem, signal: AbortSignal): Promise<PlaybackProbeResult> {
  const url = (movie.embedUrl || '').trim();
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve({
        id: movie.id,
        title: movie.title,
        available: true,
        status: 'uncertain',
        reason: 'Stopped',
      });
      return;
    }

    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';

    let settled = false;
    const finish = (result: PlaybackProbeResult) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      video.onloadedmetadata = null;
      video.oncanplay = null;
      video.onerror = null;
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore cleanup error
      }
      resolve(result);
    };

    const onAbort = () =>
      finish({
        id: movie.id,
        title: movie.title,
        available: true,
        status: 'uncertain',
        reason: 'Stopped',
      });

    signal.addEventListener('abort', onAbort, { once: true });

    const timer = window.setTimeout(() => {
      finish({
        id: movie.id,
        title: movie.title,
        available: true,
        status: 'uncertain',
        reason: 'Video load timeout — kept safely',
      });
    }, 12000);

    video.onloadedmetadata = () => {
      const dur = formatProbeDuration(video.duration);
      finish({
        id: movie.id,
        title: movie.title,
        available: true,
        status: 'available',
        reason: dur ? `Video ready (${dur})` : 'Video stream playable',
      });
    };

    video.oncanplay = () => {
      const dur = formatProbeDuration(video.duration);
      finish({
        id: movie.id,
        title: movie.title,
        available: true,
        status: 'available',
        reason: dur ? `Video playing (${dur})` : 'Video stream playable',
      });
    };

    video.onerror = () => {
      finish({
        id: movie.id,
        title: movie.title,
        available: false,
        status: 'unavailable',
        reason: 'Direct video stream failed to play',
      });
    };

    video.src = url;
    video.load();
  });
}

export function isDirectVideoUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && DIRECT_VIDEO_RE.test(parsed.pathname);
  } catch {
    return false;
  }
}

/**
 * Fallback server-side check for non-BingeAPI embeds (YouTube, Vimeo, generic embeds).
 */
export async function probeViaServerEndpoint(
  movie: MediaTitleItem,
  signal: AbortSignal
): Promise<PlaybackProbeResult> {
  try {
    const res = await fetch('/api/ai-check-embeds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        items: [
          {
            id: movie.id,
            title: movie.title,
            embedUrl: movie.embedUrl || '',
            tmdbId: movie.tmdbId,
            mediaType: movie.mediaType,
          },
        ],
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { results?: PlaybackProbeResult[] };
      const first = Array.isArray(data.results) ? data.results[0] : undefined;
      if (first) return first;
    }
  } catch {
    // fall through to safe keep
  }
  return {
    id: movie.id,
    title: movie.title,
    available: true,
    status: 'uncertain',
    reason: 'Could not reach verifier — kept safely',
  };
}
