import { fetchBetterTTVEmotes } from './betterttv';
import { SET_REFRESH_MS } from '../model/emotes';
import type { EmoteProvider, EmoteSet } from '../model/emotes';
import { fetchSevenTVEmotes } from './seventv';

const sources = {
  sevenTV: fetchSevenTVEmotes,
  betterTTV: async (channelId?: string) => ({ emotes: await fetchBetterTTVEmotes(channelId) }),
};
const cache = new Map<string, { expiresAt: number; result: Promise<EmoteSet> }>();

export function loadEmotes(
  provider: EmoteProvider,
  { channelId, refresh = false }: { channelId?: string; refresh?: boolean },
): Promise<EmoteSet> {
  const key = provider + ':' + (channelId ?? 'global');
  const cached = cache.get(key);
  if (!refresh && cached && cached.expiresAt > Date.now()) return cached.result;

  const result = sources[provider](channelId).catch((error) => {
    if (cache.get(key)?.result === result) cache.delete(key);
    throw error;
  });
  cache.delete(key);
  cache.set(key, { expiresAt: Date.now() + SET_REFRESH_MS, result });
  if (cache.size > 24) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return result;
}
