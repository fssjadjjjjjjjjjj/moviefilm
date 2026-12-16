import { buildCanonicalTmdbDocId, MediaTitleItem } from '../types/cinema';

export interface UploadQueueTask {
  id: string;
  title: string;
  tmdbId?: number;
  mediaType?: 'movie' | 'series';
  run: () => Promise<MediaTitleItem | null>;
}

export interface UploadQueueSnapshot {
  total: number;
  completed: number;
  active: number;
  pending: number;
  failed: number;
  isRunning: boolean;
  lastError: string;
}

type SnapshotListener = (snapshot: UploadQueueSnapshot) => void;

const CONCURRENCY = 3;
const MAX_RETRIES_PER_TASK = 2;

interface InternalTask {
  task: UploadQueueTask;
  attempts: number;
  nextAttemptAt: number;
}

class BackgroundUploadQueue {
  private pending: InternalTask[] = [];
  private activeCount = 0;
  private totalCount = 0;
  private completedCount = 0;
  private failedCount = 0;
  private lastError = '';
  private knownIds = new Set<string>();
  private inFlightIds = new Set<string>();
  private listeners = new Set<SnapshotListener>();
  private retryTimer: number | null = null;

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): UploadQueueSnapshot {
    return {
      total: this.totalCount,
      completed: this.completedCount,
      active: this.activeCount,
      pending: this.pending.length,
      failed: this.failedCount,
      isRunning: this.activeCount > 0 || this.pending.length > 0,
      lastError: this.lastError,
    };
  }

  syncKnownIds(ids: Set<string>) {
    this.knownIds = ids;
  }

  private emit() {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // Never allow subscriber failure to interrupt queue
      }
    }
  }

  enqueue(tasks: UploadQueueTask[]): number {
    let addedCount = 0;
    for (const task of tasks) {
      const tmdbKey = task.tmdbId ? String(Math.floor(task.tmdbId)) : task.id;
      const canonicalId =
        task.tmdbId && task.mediaType
          ? buildCanonicalTmdbDocId(task.tmdbId, task.mediaType)
          : task.id;

      // Skip duplicates already saved, queued, or running
      if (
        this.knownIds.has(task.id) ||
        this.knownIds.has(tmdbKey) ||
        this.knownIds.has(canonicalId) ||
        this.inFlightIds.has(task.id) ||
        this.inFlightIds.has(tmdbKey) ||
        this.inFlightIds.has(canonicalId) ||
        this.pending.some((p) => p.task.id === task.id || p.task.id === tmdbKey)
      ) {
        continue;
      }

      if (this.activeCount === 0 && this.pending.length === 0) {
        // Fresh queue wave: reset counters cleanly
        this.totalCount = 0;
        this.completedCount = 0;
        this.failedCount = 0;
        this.lastError = '';
      }

      this.pending.push({
        task,
        attempts: 0,
        nextAttemptAt: Date.now(),
      });
      this.totalCount++;
      addedCount++;
    }

    if (addedCount > 0) {
      this.emit();
      this.pump();
    }
    return addedCount;
  }

  clearIdle() {
    if (this.activeCount === 0 && this.pending.length === 0) {
      this.totalCount = 0;
      this.completedCount = 0;
      this.failedCount = 0;
      this.lastError = '';
      this.emit();
    }
  }

  private scheduleRetryCheck(delayMs: number) {
    if (this.retryTimer !== null) return;
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      this.pump();
    }, delayMs);
  }

  private pump() {
    while (this.activeCount < CONCURRENCY && this.pending.length > 0) {
      const now = Date.now();
      const readyIdx = this.pending.findIndex((item) => item.nextAttemptAt <= now);

      if (readyIdx === -1) {
        const soonest = Math.min(...this.pending.map((p) => p.nextAttemptAt));
        this.scheduleRetryCheck(Math.max(150, soonest - now));
        break;
      }

      const [entry] = this.pending.splice(readyIdx, 1);
      const tmdbKey = entry.task.tmdbId ? String(Math.floor(entry.task.tmdbId)) : entry.task.id;
      const canonicalId =
        entry.task.tmdbId && entry.task.mediaType
          ? buildCanonicalTmdbDocId(entry.task.tmdbId, entry.task.mediaType)
          : entry.task.id;

      // Re-check duplicates right before running
      if (
        this.knownIds.has(entry.task.id) ||
        this.knownIds.has(tmdbKey) ||
        this.knownIds.has(canonicalId)
      ) {
        this.completedCount++;
        this.emit();
        continue;
      }

      this.activeCount++;
      this.inFlightIds.add(entry.task.id);
      this.inFlightIds.add(tmdbKey);
      this.inFlightIds.add(canonicalId);
      this.emit();

      void entry.task
        .run()
        .then((saved) => {
          this.inFlightIds.delete(entry.task.id);
          this.inFlightIds.delete(tmdbKey);
          this.inFlightIds.delete(canonicalId);
          if (saved) {
            this.knownIds.add(saved.id);
            if (saved.tmdbId) this.knownIds.add(String(Math.floor(saved.tmdbId)));
          }
          this.completedCount++;
        })
        .catch((err) => {
          this.inFlightIds.delete(entry.task.id);
          this.inFlightIds.delete(tmdbKey);
          this.inFlightIds.delete(canonicalId);
          entry.attempts += 1;
          const msg = err instanceof Error ? err.message : 'Background save failed';
          this.lastError = msg;

          if (entry.attempts <= MAX_RETRIES_PER_TASK) {
            // Re-queue failed item for automatic later retry
            entry.nextAttemptAt = Date.now() + 1800 * entry.attempts;
            this.pending.push(entry);
            this.scheduleRetryCheck(1850 * entry.attempts);
          } else {
            this.failedCount++;
          }
        })
        .finally(() => {
          this.activeCount = Math.max(0, this.activeCount - 1);
          this.emit();
          this.pump();
        });
    }
  }
}

export const backgroundUploadQueue = new BackgroundUploadQueue();
