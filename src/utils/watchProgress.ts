import { MediaTitleItem, WatchProgressItem } from '../types/cinema';

/**
 * Parses labels like "2h 18m", "45m", "1h" into total seconds.
 */
export function parseDurationLabelToSeconds(label?: string): number {
  if (!label) return 0;
  let total = 0;
  const hrMatch = label.match(/(\d+)\s*h/i);
  const minMatch = label.match(/(\d+)\s*m/i);
  if (hrMatch?.[1]) total += Number(hrMatch[1]) * 3600;
  if (minMatch?.[1]) total += Number(minMatch[1]) * 60;
  return total;
}

/**
 * Categorizes playback as watched once >= 95% complete OR when inside the last 2–3 minutes of end credits.
 */
export function isProgressWatched(positionSeconds: number, durationSeconds: number): boolean {
  if (
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0 ||
    !Number.isFinite(positionSeconds) ||
    positionSeconds <= 0
  ) {
    return false;
  }

  const ratio = positionSeconds / durationSeconds;
  if (ratio >= 0.95) return true;

  const remainingSeconds = Math.max(0, durationSeconds - positionSeconds);

  // Movies & standard episodes (15m+): reaching the final 3 minutes of end credits counts as watched
  if (durationSeconds >= 900 && ratio >= 0.88 && remainingSeconds <= 180) {
    return true;
  }

  // Shorter videos / anime shorts (6m–15m): reaching the final 2.5 minutes of credits counts as watched
  if (durationSeconds >= 360 && durationSeconds < 900 && ratio >= 0.85 && remainingSeconds <= 150) {
    return true;
  }

  return false;
}

export function isWatchRecordCompleted(progress?: WatchProgressItem | null): boolean {
  if (!progress) return false;
  return isProgressWatched(progress.positionSeconds, progress.durationSeconds);
}

export function isTitleFullyWatched(
  item: MediaTitleItem,
  progress?: WatchProgressItem | null
): boolean {
  if (!isWatchRecordCompleted(progress)) return false;
  if (item.mediaType !== 'series') return true;
  const eps = [...(item.episodes || [])].sort(
    (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
  );
  if (eps.length === 0 || !progress?.episodeId) return true;
  return eps[eps.length - 1]?.id === progress.episodeId;
}
