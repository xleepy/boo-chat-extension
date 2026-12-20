import { fetchBetterTTVEmotes } from './betterttv';
import { fetchFrankerFaceZEmotes } from './frankerfacez';
import { SET_REFRESH_MS } from '../model/emotes';
import type { CachedEmoteSet, EmoteProvider, EmoteSet } from '../model/emotes';
import { fetchSevenTVEmotes } from './seventv';

const sources = {
  sevenTV: fetchSevenTVEmotes,
  betterTTV: fetchBetterTTVEmotes,
  ffz: fetchFrankerFaceZEmotes,
} satisfies Record<EmoteProvider, (channelId?: string) => Promise<EmoteSet>>;

const cache = new Map<string, { startedAt?: number; value: CachedEmoteSet }>();
const inFlight = new Map<
  string,
  { startedAt: number; result: Promise<CachedEmoteSet>; followUp?: Promise<CachedEmoteSet> }
>();

function coversRefresh(startedAt: number | undefined, refreshAfter: number | undefined): boolean {
  if (refreshAfter === undefined) {
    return true;
  }
  return startedAt !== undefined && startedAt > refreshAfter;
}

function cacheEmoteSet(key: string, startedAt: number, emoteSet: EmoteSet): CachedEmoteSet {
  // After a rollback the reply is reusable, but its start can't prove it covers a live event.
  const finishedAt = Date.now();
  const reliableStart = startedAt <= finishedAt ? startedAt : undefined;
  const expiresAt = (reliableStart ?? finishedAt) + SET_REFRESH_MS;
  const value = { ...emoteSet, expiresAt };
  cache.set(key, { startedAt: reliableStart, value });
  if (cache.size > 24) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
  return value;
}

export function loadEmotes(
  provider: EmoteProvider,
  { channelId, refreshAfter }: { channelId?: string; refreshAfter?: number },
): Promise<CachedEmoteSet> {
  const key = provider + ':' + (channelId ?? 'global');
  const startedAt = Date.now();
  const pending = inFlight.get(key);
  if (pending) {
    const pendingStart = pending.startedAt <= startedAt ? pending.startedAt : undefined;
    if (coversRefresh(pendingStart, refreshAfter)) {
      return pending.result;
    }
    // All notifications received while this read is pending can share the next read.
    if (!pending.followUp) {
      const readAgain = () => {
        cache.delete(key);
        return loadEmotes(provider, { channelId });
      };
      pending.followUp = pending.result.then(readAgain, readAgain);
    }
    return pending.followUp;
  }

  const cached = cache.get(key);
  if (
    cached &&
    cached.value.expiresAt > startedAt &&
    cached.value.expiresAt <= startedAt + SET_REFRESH_MS &&
    coversRefresh(cached.startedAt, refreshAfter)
  ) {
    return Promise.resolve(cached.value);
  }
  cache.delete(key);

  async function fetchAndCache(): Promise<CachedEmoteSet> {
    try {
      const emoteSet = await sources[provider](channelId);
      return cacheEmoteSet(key, startedAt, emoteSet);
    } finally {
      inFlight.delete(key);
    }
  }

  const result = fetchAndCache();
  inFlight.set(key, { startedAt, result });
  return result;
}
