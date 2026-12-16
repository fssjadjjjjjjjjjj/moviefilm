import {
  MediaTitleItem,
  normalizeMediaTitleItem,
  WatchProgressItem,
} from '../types/cinema';

const DB_NAME = 'splus_cinema_idb';
const DB_VERSION = 2;
const STORE_MOVIES = 'movies';
const STORE_FILES = 'files';
const STORE_PROGRESS = 'progress';
const STORE_META = 'meta';
const OPEN_TIMEOUT_MS = 1600;

export type StoredFileSlot = 'poster' | 'backdrop' | 'logo' | 'video';

export interface TmdbSyncState {
  key: 'tmdb_sync_cursor';
  round: number;
  stageIndex: number;
  itemOffset: number;
  totalAdded: number;
  updatedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }

    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('IndexedDB open timeout'));
      }
    }, OPEN_TIMEOUT_MS);

    const finishResolve = (db: IDBDatabase) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      db.onversionchange = () => {
        try {
          db.close();
        } catch {
          // Ignore close error
        }
      };
      resolve(db);
    };

    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(err instanceof Error ? err : new Error('Failed to open IndexedDB'));
    };

    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_MOVIES)) {
            db.createObjectStore(STORE_MOVIES, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(STORE_FILES)) {
            db.createObjectStore(STORE_FILES, { keyPath: 'key' });
          }
          if (!db.objectStoreNames.contains(STORE_PROGRESS)) {
            db.createObjectStore(STORE_PROGRESS, { keyPath: 'titleId' });
          }
          if (!db.objectStoreNames.contains(STORE_META)) {
            db.createObjectStore(STORE_META, { keyPath: 'key' });
          }
        } catch {
          // Keep upgrade non-destructive
        }
      };
      req.onblocked = () => {
        // Do not hang startup if another connection blocks DB upgrade
        finishReject(new Error('IndexedDB upgrade blocked by another connection'));
      };
      req.onsuccess = () => finishResolve(req.result);
      req.onerror = () => finishReject(req.error || new Error('Failed to open IndexedDB'));
    } catch (err) {
      finishReject(err);
    }
  });
}

export async function idbGetAllMovies(): Promise<MediaTitleItem[]> {
  try {
    const db = await openDb();
    const rawList = await new Promise<unknown[]>((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_MOVIES, 'readonly');
        const store = tx.objectStore(STORE_MOVIES);
        const req = store.getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => reject(req.error);
      } catch (err) {
        reject(err);
      }
    });

    const normalized: MediaTitleItem[] = [];
    for (const entry of rawList) {
      const safe = normalizeMediaTitleItem(entry);
      if (safe) {
        normalized.push(safe);
      }
    }
    return normalized;
  } catch {
    return [];
  }
}

export async function idbSaveMovieStrict(movie: MediaTitleItem): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(STORE_MOVIES, 'readwrite');
      tx.objectStore(STORE_MOVIES).put(movie);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed.'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Failed to write movie to IndexedDB.'));
    }
  });
}

export async function idbSaveMovie(movie: MediaTitleItem): Promise<void> {
  try {
    await idbSaveMovieStrict(movie);
  } catch {
    // Graceful no-op for non-critical background updates
  }
}

export async function idbSaveMoviesBatch(movies: MediaTitleItem[]): Promise<void> {
  if (movies.length === 0) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_MOVIES, 'readwrite');
        const store = tx.objectStore(STORE_MOVIES);
        for (const movie of movies) {
          if (movie.mediaType === 'series' && (!movie.episodes || movie.episodes.length === 0)) {
            const getReq = store.get(movie.id);
            getReq.onsuccess = () => {
              const existing = getReq.result as MediaTitleItem | undefined;
              if (existing?.episodes && existing.episodes.length > 0) {
                store.put({
                  ...existing,
                  ...movie,
                  episodes: existing.episodes,
                  seasonNumbers: existing.seasonNumbers || movie.seasonNumbers,
                  loadedSeasons: existing.loadedSeasons || movie.loadedSeasons,
                  detailsLoaded: existing.detailsLoaded || movie.detailsLoaded,
                });
              } else {
                store.put(movie);
              }
            };
          } else {
            store.put(movie);
          }
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      } catch (err) {
        reject(err);
      }
    });
  } catch {
    // Graceful no-op
  }
}

export async function idbDeleteMovie(movieId: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction([STORE_MOVIES, STORE_FILES], 'readwrite');
        tx.objectStore(STORE_MOVIES).delete(movieId);
        const filesStore = tx.objectStore(STORE_FILES);
        const slots: StoredFileSlot[] = ['poster', 'backdrop', 'logo', 'video'];
        for (const slot of slots) {
          filesStore.delete(`${movieId}_${slot}`);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      } catch (err) {
        reject(err);
      }
    });
  } catch {
    // Ignore
  }
}

export async function idbSaveFileBlob(
  movieId: string,
  slot: StoredFileSlot,
  blob: Blob
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_FILES, 'readwrite');
    tx.objectStore(STORE_FILES).put({
      key: `${movieId}_${slot}`,
      blob,
      updatedAt: Date.now(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function idbGetFileBlob(
  movieId: string,
  slot: StoredFileSlot
): Promise<Blob | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_FILES, 'readonly');
        const req = tx.objectStore(STORE_FILES).get(`${movieId}_${slot}`);
        req.onsuccess = () => {
          const record = req.result as { key: string; blob: Blob } | undefined;
          resolve(record?.blob || null);
        };
        req.onerror = () => reject(req.error);
      } catch (err) {
        reject(err);
      }
    });
  } catch {
    return null;
  }
}

export async function idbSaveProgress(progress: WatchProgressItem): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_PROGRESS, 'readwrite');
        tx.objectStore(STORE_PROGRESS).put(progress);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      } catch (err) {
        reject(err);
      }
    });
  } catch {
    // Ignore
  }
}

export async function idbDeleteProgress(titleId: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_PROGRESS, 'readwrite');
        tx.objectStore(STORE_PROGRESS).delete(titleId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      } catch (err) {
        reject(err);
      }
    });
  } catch {
    // Ignore
  }
}

export async function idbClearAllProgress(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_PROGRESS, 'readwrite');
        tx.objectStore(STORE_PROGRESS).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      } catch (err) {
        reject(err);
      }
    });
  } catch {
    // Ignore
  }
}

export async function idbClearAllMovies(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_MOVIES, 'readwrite');
        tx.objectStore(STORE_MOVIES).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      } catch (err) {
        reject(err);
      }
    });
  } catch {
    // Ignore
  }
}

export async function idbGetAllProgress(): Promise<Record<string, WatchProgressItem>> {
  try {
    const db = await openDb();
    const list = await new Promise<unknown[]>((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_PROGRESS, 'readonly');
        const req = tx.objectStore(STORE_PROGRESS).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => reject(req.error);
      } catch (err) {
        reject(err);
      }
    });
    const map: Record<string, WatchProgressItem> = {};
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Partial<WatchProgressItem>;
      if (typeof item.titleId === 'string' && item.titleId) {
        map[item.titleId] = {
          titleId: item.titleId,
          episodeId: typeof item.episodeId === 'string' ? item.episodeId : '',
          positionSeconds: Number(item.positionSeconds) || 0,
          durationSeconds: Number(item.durationSeconds) || 0,
          lastWatchedAt: Number(item.lastWatchedAt) || 0,
        };
      }
    }
    return map;
  } catch {
    return {};
  }
}

export async function idbGetSyncState(): Promise<TmdbSyncState> {
  const fallback: TmdbSyncState = {
    key: 'tmdb_sync_cursor',
    round: 1,
    stageIndex: 0,
    itemOffset: 0,
    totalAdded: 0,
    updatedAt: 0,
  };
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_META, 'readonly');
        const req = tx.objectStore(STORE_META).get('tmdb_sync_cursor');
        req.onsuccess = () => resolve((req.result as TmdbSyncState | undefined) || fallback);
        req.onerror = () => resolve(fallback);
      } catch {
        resolve(fallback);
      }
    });
  } catch {
    return fallback;
  }
}

export async function idbSaveSyncState(state: Omit<TmdbSyncState, 'key'>): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_META, 'readwrite');
        tx.objectStore(STORE_META).put({ key: 'tmdb_sync_cursor', ...state });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      } catch (err) {
        reject(err);
      }
    });
  } catch {
    // Ignore
  }
}
