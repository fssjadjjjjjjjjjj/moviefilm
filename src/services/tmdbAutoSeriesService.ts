import { MediaTitleItem } from '../types/cinema';
import {
  AutoUploadLogEntry,
  AutoUploadPhase,
  resolveSeriesForAiUpload,
  TMDB_API_BASE,
  TMDB_API_KEY,
  TMDB_IMAGE_BASE,
} from './tmdbAutoUploadService';

export const AUTO_SERIES_BATCH_SIZE = 100;
const AUTO_SERIES_PAGES_PER_BATCH = 5;
const SERIES_CURSOR_STORAGE_KEY = 'splus_auto_series_cursor_v1';
const AUTO_UPLOADED_SERIES_IDS_KEY = 'splus_auto_uploaded_series_ids_v1';

export interface AutoSeriesBatchSummary {
  start: number;
  end: number;
  addedSeries: number;
  addedEpisodes: number;
  skipped: number;
  foundSeries: number;
}

export interface AutoSeriesUploadSnapshot {
  serverBacked?: boolean;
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
  lastCompletedBatch: AutoSeriesBatchSummary | null;
  recentLogs: AutoUploadLogEntry[];
}

interface StoredSeriesCursor {
  batchStart: number;
  batchEnd: number;
}

type SeriesSnapshotListener = (snapshot: AutoSeriesUploadSnapshot) => void;

interface AutoSeriesCallbacks {
  getKnownIds: () => Set<string>;
  onSeriesAdded: (item: MediaTitleItem) => Promise<unknown>;
}

function readStoredSeriesCursor(): StoredSeriesCursor {
  try {
    const raw = localStorage.getItem(SERIES_CURSOR_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredSeriesCursor>;
      const batchStart =
        typeof parsed.batchStart === 'number' && parsed.batchStart >= 1
          ? Math.floor(parsed.batchStart)
          : 1;
      const batchEnd =
        typeof parsed.batchEnd === 'number' && parsed.batchEnd >= batchStart
          ? Math.floor(parsed.batchEnd)
          : batchStart + AUTO_SERIES_BATCH_SIZE - 1;
      return { batchStart, batchEnd };
    }
  } catch {
    // Ignore storage errors
  }
  return { batchStart: 1, batchEnd: AUTO_SERIES_BATCH_SIZE };
}

function writeStoredSeriesCursor(cursor: StoredSeriesCursor): void {
  try {
    localStorage.setItem(SERIES_CURSOR_STORAGE_KEY, JSON.stringify(cursor));
  } catch {
    // Ignore storage errors
  }
}

export function readAutoUploadedSeriesIds(): string[] {
  try {
    const raw = localStorage.getItem(AUTO_UPLOADED_SERIES_IDS_KEY);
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

function writeAutoUploadedSeriesIds(ids: string[]): void {
  try {
    localStorage.setItem(AUTO_UPLOADED_SERIES_IDS_KEY, JSON.stringify(Array.from(new Set(ids))));
  } catch {
    // Ignore storage errors
  }
}

class SequentialAutoSeriesController {
  private listeners = new Set<SeriesSnapshotListener>();
  private callbacks: AutoSeriesCallbacks | null = null;
  private runToken = 0;
  private pollTimer: number | null = null;
  private snapshot: AutoSeriesUploadSnapshot;

  constructor() {
    const cursor = readStoredSeriesCursor();
    const savedIds = readAutoUploadedSeriesIds();

    this.snapshot = {
      serverBacked: false,
      isRunning: false,
      phase: 'idle',
      batchStart: cursor.batchStart,
      batchEnd: cursor.batchEnd,
      currentTmdbId: 0,
      nextIndex: cursor.batchStart,
      currentSeriesTitle: '',
      currentPosterUrl: '',
      currentTotalSeasons: 0,
      currentTotalEpisodes: 0,
      currentAddedEpisodes: 0,
      currentItemPercent: 0,
      currentItemStage: `Ready to upload Hindi series #${cursor.batchStart}–#${cursor.batchEnd} with all episodes (same series poster)`,
      scanCheckedCount: 0,
      scanTotalCount: AUTO_SERIES_BATCH_SIZE,
      foundSeriesCount: 0,
      processedInBatch: 0,
      batchSize: AUTO_SERIES_BATCH_SIZE,
      addedSeriesInBatch: 0,
      addedEpisodesInBatch: 0,
      skippedInBatch: 0,
      failedInBatch: 0,
      autoUploadedSeriesIds: savedIds,
      lastCompletedBatch: null,
      recentLogs: [],
    };

    if (typeof window !== 'undefined') {
      void this.syncFromServer();
    }
  }

  configureCallbacks(callbacks: AutoSeriesCallbacks): void {
    this.callbacks = callbacks;
  }

  getSnapshot(): AutoSeriesUploadSnapshot {
    return this.snapshot;
  }

  subscribe(listener: SeriesSnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<AutoSeriesUploadSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }

  private appendLog(entry: AutoUploadLogEntry): void {
    const nextLogs = [entry, ...this.snapshot.recentLogs].slice(0, 140);
    this.emit({ recentLogs: nextLogs });
  }

  private applyServerSnapshot(serverSnap: AutoSeriesUploadSnapshot): void {
    const mergedIds = Array.from(
      new Set([...readAutoUploadedSeriesIds(), ...(serverSnap.autoUploadedSeriesIds || [])])
    );
    writeAutoUploadedSeriesIds(mergedIds);
    writeStoredSeriesCursor({
      batchStart: serverSnap.batchStart,
      batchEnd: serverSnap.batchEnd,
    });
    this.emit({
      ...serverSnap,
      serverBacked: true,
      autoUploadedSeriesIds: mergedIds,
    });

    if (serverSnap.isRunning) {
      this.startPolling();
    } else {
      this.stopPolling();
    }
  }

  private startPolling(): void {
    if (typeof window === 'undefined' || this.pollTimer !== null) return;
    this.pollTimer = window.setInterval(() => {
      void this.syncFromServer();
    }, 1200);
  }

  private stopPolling(): void {
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async syncFromServer(): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    try {
      const res = await fetch('/api/autoseries/status', { cache: 'no-store' });
      if (!res.ok) return false;
      const data = (await res.json()) as AutoSeriesUploadSnapshot;
      if (data && typeof data.batchStart === 'number') {
        this.applyServerSnapshot(data);
        return true;
      }
    } catch {
      // Server unreachable
    }
    return false;
  }

  async start(): Promise<void> {
    if (this.snapshot.isRunning) return;
    const knownIds = Array.from(this.callbacks?.getKnownIds() || []);

    if (typeof window !== 'undefined') {
      try {
        const res = await fetch('/api/autoseries/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ knownIds }),
        });
        if (res.ok) {
          const data = (await res.json()) as AutoSeriesUploadSnapshot;
          this.applyServerSnapshot(data);
          return;
        }
      } catch {
        // Fallback to browser-side runner
      }
    }

    // Browser-side fallback if server is unavailable
    const token = ++this.runToken;
    this.emit({
      serverBacked: false,
      isRunning: true,
      phase: 'scanning',
      currentItemPercent: 0,
      currentItemStage: `Scanning Hindi series #${this.snapshot.batchStart}–#${this.snapshot.batchEnd}...`,
    });
    void this.runClientFallbackLoop(token);
  }

  async stop(): Promise<void> {
    this.runToken++;
    this.stopPolling();

    if (typeof window !== 'undefined') {
      try {
        const res = await fetch('/api/autoseries/stop', { method: 'POST' });
        if (res.ok) {
          const data = (await res.json()) as AutoSeriesUploadSnapshot;
          this.applyServerSnapshot(data);
          return;
        }
      } catch {
        // Fallback local stop
      }
    }

    this.emit({
      isRunning: false,
      phase: 'idle',
      currentItemStage: `Paused Hindi series at #${this.snapshot.batchStart}–#${this.snapshot.batchEnd}`,
    });
  }

  async removeUploadedIds(ids: string[]): Promise<void> {
    const removeSet = new Set(ids);
    const nextIds = this.snapshot.autoUploadedSeriesIds.filter((id) => !removeSet.has(id));
    writeAutoUploadedSeriesIds(nextIds);
    this.emit({ autoUploadedSeriesIds: nextIds });

    if (typeof window !== 'undefined' && ids.length > 0) {
      try {
        const res = await fetch('/api/autoseries/remove-ids', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids }),
        });
        if (res.ok) {
          const data = (await res.json()) as AutoSeriesUploadSnapshot;
          this.applyServerSnapshot(data);
        }
      } catch {
        // Ignore network error
      }
    }
  }

  async resetAll(): Promise<void> {
    this.runToken++;
    this.stopPolling();
    writeAutoUploadedSeriesIds([]);
    writeStoredSeriesCursor({ batchStart: 1, batchEnd: AUTO_SERIES_BATCH_SIZE });

    if (typeof window !== 'undefined') {
      try {
        const res = await fetch('/api/autoseries/reset', { method: 'POST' });
        if (res.ok) {
          const data = (await res.json()) as AutoSeriesUploadSnapshot;
          this.applyServerSnapshot(data);
          return;
        }
      } catch {
        // Fallback local reset
      }
    }

    this.emit({
      isRunning: false,
      phase: 'idle',
      batchStart: 1,
      batchEnd: AUTO_SERIES_BATCH_SIZE,
      currentTmdbId: 0,
      nextIndex: 1,
      currentSeriesTitle: '',
      currentPosterUrl: '',
      currentTotalSeasons: 0,
      currentTotalEpisodes: 0,
      currentAddedEpisodes: 0,
      currentItemPercent: 0,
      currentItemStage: `Ready to upload Hindi series #1–#${AUTO_SERIES_BATCH_SIZE} with all episodes (same series poster)`,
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
    });
  }

  private async runClientFallbackLoop(token: number): Promise<void> {
    while (token === this.runToken && this.snapshot.isRunning) {
      const batchStart = this.snapshot.batchStart;
      const batchEnd = this.snapshot.batchEnd;
      const batchIndex = Math.floor((batchStart - 1) / AUTO_SERIES_BATCH_SIZE);
      const startPage = batchIndex * AUTO_SERIES_PAGES_PER_BATCH + 1;

      const knownIds = this.callbacks?.getKnownIds() || new Set<string>();
      const targets: { id: number; name: string; posterPath: string }[] = [];
      const seen = new Set<number>();
      let skipped = 0;

      for (let p = 0; p < AUTO_SERIES_PAGES_PER_BATCH; p++) {
        if (token !== this.runToken || !this.snapshot.isRunning) return;
        const page = startPage + p;
        try {
          const res = await fetch(
            `${TMDB_API_BASE}/discover/tv?api_key=${TMDB_API_KEY}&with_original_language=hi&with_origin_country=IN&sort_by=vote_count.desc&include_adult=false&page=${page}`
          );
          if (!res.ok) continue;
          const data = (await res.json()) as {
            results?: {
              id: number;
              name?: string;
              poster_path?: string | null;
              original_language?: string;
            }[];
          };
          for (const s of data.results || []) {
            if (!s?.id || seen.has(s.id)) continue;
            if ((s.original_language || '').toLowerCase() !== 'hi') continue;
            seen.add(s.id);
            const docId = `tv_${s.id}`;
            if (knownIds.has(docId) || knownIds.has(String(s.id))) {
              skipped++;
            } else {
              targets.push({
                id: s.id,
                name: s.name || `Series #${s.id}`,
                posterPath: s.poster_path || '',
              });
            }
          }
        } catch {
          // Ignore page fetch failure
        }
      }

      if (token !== this.runToken || !this.snapshot.isRunning) return;

      let addedSeries = 0;
      let addedEpisodes = 0;
      let failed = 0;

      for (let i = 0; i < targets.length; i++) {
        if (token !== this.runToken || !this.snapshot.isRunning) return;
        const target = targets[i];
        this.emit({
          phase: 'uploading',
          currentTmdbId: target.id,
          currentSeriesTitle: target.name,
          currentPosterUrl: target.posterPath ? `${TMDB_IMAGE_BASE}/w500${target.posterPath}` : '',
          currentItemPercent: 10,
          currentItemStage: `Checking episodes for "${target.name}" (${i + 1}/${targets.length})...`,
        });

        try {
          const resolved = await resolveSeriesForAiUpload(String(target.id), {
            featuredInHero: false,
            heroOrder: 99,
            isTrending: true,
            isNew: false,
            autoSelectQualityBadges: true,
            onProgress: (p) => {
              if (token === this.runToken) {
                this.emit({
                  currentItemPercent: p.percent,
                  currentItemStage: p.stage,
                });
              }
            },
          });

          if (token !== this.runToken || !this.snapshot.isRunning) return;

          // Ensure SAME series poster is used for all episodes
          const samePoster = resolved.item.posterUrl;
          const itemWithSamePoster: MediaTitleItem = {
            ...resolved.item,
            isAutoUploaded: true,
            episodes: resolved.item.episodes.map((ep) => ({
              ...ep,
              thumbnailUrl: samePoster || ep.thumbnailUrl,
            })),
          };

          if (this.callbacks?.onSeriesAdded) {
            await this.callbacks.onSeriesAdded(itemWithSamePoster);
          }

          addedSeries++;
          addedEpisodes += itemWithSamePoster.episodes.length;
          const nextIds = Array.from(
            new Set([...this.snapshot.autoUploadedSeriesIds, itemWithSamePoster.id])
          );
          writeAutoUploadedSeriesIds(nextIds);

          this.appendLog({
            tmdbId: target.id,
            title: itemWithSamePoster.title,
            posterUrl: itemWithSamePoster.posterUrl,
            status: 'added',
            message: `Hindi Series · ${resolved.seasonsUploaded.length}S · ${itemWithSamePoster.episodes.length} Episodes · Same Poster`,
            timestamp: Date.now(),
          });

          this.emit({
            currentSeriesTitle: itemWithSamePoster.title,
            currentPosterUrl: itemWithSamePoster.posterUrl,
            currentTotalSeasons: resolved.seasonsUploaded.length,
            currentTotalEpisodes: itemWithSamePoster.episodes.length,
            currentAddedEpisodes: itemWithSamePoster.episodes.length,
            currentItemPercent: 100,
            autoUploadedSeriesIds: nextIds,
            addedSeriesInBatch: addedSeries,
            addedEpisodesInBatch: addedEpisodes,
            processedInBatch: Math.min(AUTO_SERIES_BATCH_SIZE, i + 1 + skipped),
          });
        } catch (err) {
          failed++;
          this.appendLog({
            tmdbId: target.id,
            title: target.name,
            status: 'error',
            message: err instanceof Error ? err.message : 'Series upload failed',
            timestamp: Date.now(),
          });
          this.emit({ failedInBatch: failed });
        }
      }

      if (targets.length === 0 && skipped === 0) {
        this.emit({
          isRunning: false,
          phase: 'complete',
          currentItemStage: 'Finished all available Hindi series!',
        });
        return;
      }

      const nextStart = batchEnd + 1;
      const nextEnd = nextStart + AUTO_SERIES_BATCH_SIZE - 1;
      writeStoredSeriesCursor({ batchStart: nextStart, batchEnd: nextEnd });
      this.emit({
        batchStart: nextStart,
        batchEnd: nextEnd,
        nextIndex: nextStart,
        lastCompletedBatch: {
          start: batchStart,
          end: batchEnd,
          addedSeries,
          addedEpisodes,
          skipped,
          foundSeries: targets.length,
        },
      });
    }
  }
}

export const sequentialAutoSeriesUpload = new SequentialAutoSeriesController();
