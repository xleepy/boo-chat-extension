import type { CachedPreview } from './preview-loader';

// Keep compressed bytes only. A released row owns its key until it returns, loses
// permission or is removed. Eviction leaves the row's layout information intact.
const maxBytes = 16 * 1024 * 1024;
const maxEntries = 64;
const stored = new Map<symbol, CachedPreview>();
let bytes = 0;

export function cachePreview({ blob, size }: CachedPreview): symbol {
  const key = Symbol();
  stored.set(key, { blob, size });
  bytes += blob.size;
  for (const oldest of stored.keys()) {
    if (bytes <= maxBytes && stored.size <= maxEntries) {
      break;
    }
    takeCachedPreview(oldest);
  }
  return key;
}

export function takeCachedPreview(key: symbol): CachedPreview | undefined {
  const cached = stored.get(key);
  if (cached) {
    bytes -= cached.blob.size;
    stored.delete(key);
  }
  return cached;
}
