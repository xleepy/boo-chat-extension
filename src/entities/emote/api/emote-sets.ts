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

const cache = new Map<string, { startedAt: number; value: CachedEmoteSet }>();
const inFlight = new Map<
  string,
  { startedAt: number; result: Promise<CachedEmoteSet>; followUp?: Promise<CachedEmoteSet> }
>();

function coversRefresh(startedAt: number, refreshAfter: number | undefined): boolean {
  return refreshAfter === undefined || startedAt > refreshAfter;
}

export function loadEmotes(
  provider: EmoteProvider,
  { channelId, refreshAfter }: { channelId?: string; refreshAfter?: number },
): Promise<CachedEmoteSet> {
  const key = provider + ':' + (channelId ?? 'global');
  const pending = inFlight.get(key);
  if (pending) {
    if (coversRefresh(pending.startedAt, refreshAfter)) {
      return pending.result;
    }
    // All notifications received while this read is pending can share the next read.
    if (!pending.followUp) {
      const readAgain = () => loadEmotes(provider, { channelId, refreshAfter });
      pending.followUp = pending.result.then(readAgain, readAgain);
    }
    return pending.followUp;
  }

  const startedAt = Date.now();
  const cached = cache.get(key);
  if (
    cached &&
    cached.startedAt <= startedAt &&
    cached.value.expiresAt > startedAt &&
    coversRefresh(cached.startedAt, refreshAfter)
  ) {
    return Promise.resolve(cached.value);
  }
  cache.delete(key);

  const result = sources[provider](channelId)
    .then((emoteSet) => {
      // A clock adjustment during the fetch must not give other tabs a future start time.
      const cacheStart = Math.min(startedAt, Date.now());
      const value = { ...emoteSet, expiresAt: cacheStart + SET_REFRESH_MS };
      cache.set(key, { startedAt: cacheStart, value });
      if (cache.size > 24) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) {
          cache.delete(oldest);
        }
      }
      return value;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, { startedAt, result });
  return result;
}
