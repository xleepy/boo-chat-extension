import { fetchBetterTTVEmotes } from './betterttv';
import { fetchFrankerFaceZEmotes } from './frankerfacez';
import { SET_REFRESH_MS } from '../model/emotes';
import type { EmoteProvider, EmoteSet } from '../model/emotes';
import { fetchSevenTVEmotes } from './seventv';

const sources = {
  sevenTV: fetchSevenTVEmotes,
  betterTTV: async (channelId?: string) => ({ emotes: await fetchBetterTTVEmotes(channelId) }),
  ffz: async (channelId?: string) => ({ emotes: await fetchFrankerFaceZEmotes(channelId) }),
};
const cache = new Map<string, { startedAt: number; emoteSet: EmoteSet }>();
const inFlight = new Map<
  string,
  { startedAt: number; result: Promise<EmoteSet>; followUp?: Promise<EmoteSet> }
>();

function coversRefresh(startedAt: number, refreshAfter: number | undefined): boolean {
  return refreshAfter === undefined || startedAt > refreshAfter;
}

export function loadEmotes(
  provider: EmoteProvider,
  { channelId, refreshAfter }: { channelId?: string; refreshAfter?: number },
): Promise<EmoteSet> {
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
    cached.startedAt + SET_REFRESH_MS > startedAt &&
    coversRefresh(cached.startedAt, refreshAfter)
  ) {
    return Promise.resolve(cached.emoteSet);
  }
  cache.delete(key);

  const result = sources[provider](channelId)
    .then((emoteSet) => {
      cache.set(key, { startedAt, emoteSet });
      if (cache.size > 24) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) {
          cache.delete(oldest);
        }
      }
      return emoteSet;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, { startedAt, result });
  return result;
}
