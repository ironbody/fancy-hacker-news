import type { EncodedThumbnail, ThumbnailVariant } from './thumbnail-image';
import { createLogger } from '@/debug';
import { fetchThumbnail } from '@/utils/thumbnails';
import { loadEncodedThumbnail } from './thumbnail-image';

const logger = createLogger('thumbnails');

export const THUMBNAIL_CACHE_STORAGE_KEY = 'fancy-hn-thumbnail-cache';
const MAX_CACHE_ENTRIES = 1500;
const FOUND_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MISSING_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CONCURRENT_FETCHES = 6;
const PERSIST_DELAY_MS = 1000;

interface CacheEntry {
  /** Resolved thumbnail URL, or null when the page has none. */
  t: string | null;
  /** Time the entry was stored, in ms since the epoch. */
  at: number;
}

type CacheRecord = Record<string, CacheEntry>;

let cache: Map<string, CacheEntry> | null = null;
let cacheLoad: Promise<Map<string, CacheEntry>> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
const inFlight = new Map<string, Promise<string | null>>();
const imagesInFlight = new Map<string, Promise<EncodedThumbnail | null>>();
const queue: (() => void)[] = [];
let activeFetches = 0;

function isFresh(entry: CacheEntry, now: number): boolean {
  return now - entry.at < (entry.t === null ? MISSING_TTL_MS : FOUND_TTL_MS);
}

function loadCache(): Promise<Map<string, CacheEntry>> {
  cacheLoad ??= new Promise<Map<string, CacheEntry>>((resolve) => {
    chrome.storage.local.get(THUMBNAIL_CACHE_STORAGE_KEY, (result) => {
      const stored = chrome.runtime.lastError ? undefined : result?.[THUMBNAIL_CACHE_STORAGE_KEY] as CacheRecord | undefined;
      const now = Date.now();
      cache = new Map(Object.entries(stored ?? {}).filter(([, entry]) => (
        entry && typeof entry.at === 'number' && isFresh(entry, now)
      )));
      resolve(cache);
    });
  });
  return cacheLoad;
}

function schedulePersist() {
  if (persistTimer !== null) {
    return;
  }

  persistTimer = setTimeout(() => {
    persistTimer = null;
    if (!cache) {
      return;
    }

    // Map iteration follows insertion order, so the oldest entries are dropped first.
    const entries = [...cache.entries()].slice(-MAX_CACHE_ENTRIES);
    cache = new Map(entries);
    chrome.storage.local.set({ [THUMBNAIL_CACHE_STORAGE_KEY]: Object.fromEntries(entries) }, () => {
      if (chrome.runtime.lastError) {
        logger.warn('Failed to persist thumbnail cache', chrome.runtime.lastError.message);
      }
    });
  }, PERSIST_DELAY_MS);
}

function withFetchSlot<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      activeFetches += 1;
      task().then(resolve, reject).finally(() => {
        activeFetches -= 1;
        queue.shift()?.();
      });
    };

    if (activeFetches < MAX_CONCURRENT_FETCHES) {
      run();
    } else {
      queue.push(run);
    }
  });
}

/** Returns the cached or freshly fetched thumbnail for a story URL. */
export async function resolveThumbnail(url: string): Promise<string | null> {
  const entries = await loadCache();
  const cached = entries.get(url);
  if (cached && isFresh(cached, Date.now())) {
    return cached.t;
  }

  let pending = inFlight.get(url);
  if (!pending) {
    pending = withFetchSlot(() => fetchThumbnail(url))
      .then((thumbnail) => {
        entries.delete(url);
        entries.set(url, { t: thumbnail, at: Date.now() });
        schedulePersist();
        return thumbnail;
      })
      // Unreachable sites and timeouts are routine; skip caching so a later visit retries.
      .catch(() => null)
      .finally(() => inFlight.delete(url));
    inFlight.set(url, pending);
  }

  return pending;
}

function rememberMissing(url: string) {
  if (!cache) {
    return;
  }
  cache.delete(url);
  cache.set(url, { t: null, at: Date.now() });
  schedulePersist();
}

function isTransientError(error: unknown): boolean {
  // Timeouts and network failures may pass; undecodable or missing images will not.
  return error instanceof TypeError || (error instanceof DOMException && error.name === 'AbortError');
}

/** Resolves a story's preview image and returns it encoded at display size, or null. */
export async function loadThumbnail(url: string, variant: ThumbnailVariant): Promise<EncodedThumbnail | null> {
  const imageUrl = await resolveThumbnail(url);
  if (!imageUrl) {
    return null;
  }

  const key = `${variant} ${url}`;
  let pending = imagesInFlight.get(key);
  if (!pending) {
    pending = withFetchSlot(() => loadEncodedThumbnail(url, imageUrl, variant))
      .catch((error: unknown) => {
        if (!isTransientError(error)) {
          rememberMissing(url);
        }
        return null;
      })
      .finally(() => imagesInFlight.delete(key));
    imagesInFlight.set(key, pending);
  }
  return pending;
}
