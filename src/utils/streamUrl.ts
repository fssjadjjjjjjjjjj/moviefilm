import { VideoSourceType } from '../types/cinema';

export type ResolvedPlayerKind = 'html5' | 'hls' | 'vimeo' | 'youtube' | 'embed' | 'none';

/**
 * Extracts a clean URL from raw text or pasted <iframe src="..."> HTML snippets.
 */
export function extractUrlInput(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';

  const iframeSrcMatch = trimmed.match(/<iframe[^>]+src\s*=\s*["']([^"']+)["']/i);
  if (iframeSrcMatch?.[1]) {
    return normalizeStreamUrl(iframeSrcMatch[1].trim());
  }

  return normalizeStreamUrl(trimmed);
}

export function normalizeStreamUrl(url: string): string {
  if (!url) return '';
  let normalized = url.trim();

  if (
    !normalized.startsWith('http://') &&
    !normalized.startsWith('https://') &&
    !normalized.startsWith('/') &&
    !normalized.startsWith('blob:') &&
    normalized.includes('.')
  ) {
    normalized = `https://${normalized}`;
  }

  return normalized;
}

export function extractYouTubeId(raw: string): string | null {
  const clean = extractUrlInput(raw);
  if (!clean) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(clean)) return clean;

  try {
    const u = new URL(clean);
    const host = u.hostname.toLowerCase();
    if (host.includes('youtu.be')) {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      return id || null;
    }
    if (host.includes('youtube.com') || host.includes('youtube-nocookie.com')) {
      const v = u.searchParams.get('v');
      if (v) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      const embedIdx = parts.findIndex((p) => p === 'embed' || p === 'shorts' || p === 'live');
      if (embedIdx >= 0 && parts[embedIdx + 1]) {
        return parts[embedIdx + 1];
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function extractVimeoId(raw: string): string | null {
  const clean = extractUrlInput(raw);
  if (!clean) return null;
  if (/^\d{5,12}$/.test(clean)) return clean;

  try {
    const u = new URL(clean);
    const host = u.hostname.toLowerCase();
    if (host.includes('vimeo.com')) {
      const parts = u.pathname.split('/').filter(Boolean);
      for (let i = parts.length - 1; i >= 0; i--) {
        if (/^\d+$/.test(parts[i])) {
          return parts[i];
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function isHlsUrl(url: string): boolean {
  const lower = url.toLowerCase().split('?')[0];
  return lower.endsWith('.m3u8');
}

export function detectSourceTypeFromUrl(rawUrl: string): VideoSourceType {
  if (extractYouTubeId(rawUrl)) return 'youtube';
  if (extractVimeoId(rawUrl)) return 'vimeo';
  const clean = extractUrlInput(rawUrl).toLowerCase().split('?')[0];
  if (
    clean.startsWith('blob:') ||
    clean.endsWith('.m3u8') ||
    clean.endsWith('.mp4') ||
    clean.endsWith('.webm') ||
    clean.endsWith('.mov') ||
    clean.endsWith('.m4v') ||
    clean.endsWith('.ogg')
  ) {
    return 'file';
  }
  return clean ? 'embed' : 'file';
}

export function classifyStreamSource(
  rawUrl: string,
  preferredSourceType?: VideoSourceType
): ResolvedPlayerKind {
  const clean = extractUrlInput(rawUrl);
  if (!clean) return 'none';

  if (preferredSourceType === 'youtube' || extractYouTubeId(clean)) {
    return extractYouTubeId(clean) ? 'youtube' : 'embed';
  }
  if (preferredSourceType === 'vimeo' || extractVimeoId(clean)) {
    return extractVimeoId(clean) ? 'vimeo' : 'embed';
  }
  if (isHlsUrl(clean)) {
    return 'hls';
  }
  if (preferredSourceType === 'embed') {
    return 'embed';
  }
  if (
    clean.startsWith('blob:') ||
    clean.startsWith('data:video/') ||
    /\.(mp4|webm|mov|m4v|ogg|mkv)(\?|#|$)/i.test(clean)
  ) {
    return 'html5';
  }
  return 'embed';
}

export function formatTimecode(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const rounded = Math.floor(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    const mm = String(minutes).padStart(2, '0');
    return `${hours}:${mm}:${ss}`;
  }
  return `${minutes}:${ss}`;
}

export function buildTimestampEmbedUrl(rawUrl: string, seconds: number): string {
  const clean = extractUrlInput(rawUrl);
  if (!clean) return '';
  try {
    const u = new URL(clean);
    u.searchParams.set('t', String(Math.max(0, Math.floor(seconds))));
    return u.toString();
  } catch {
    return clean;
  }
}
