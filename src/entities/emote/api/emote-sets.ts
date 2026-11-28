import { fetchBetterTTVEmotes } from './betterttv';
import { SET_REFRESH_MS } from '../model/emotes';
import type { Emote, EmoteProvider } from '../model/emotes';
import { fetchSevenTVEmotes } from './seventv';

const sources = { sevenTV: fetchSevenTVEmotes, betterTTV: fetchBetterTTVEmotes };
const cache = new Map<string, { expiresAt: number; result: Promise<Emote[]> }>();

export function loadEmotes(provider: EmoteProvider, channelId?: string): Promise<Emote[]> {
  const key = provider + ':' + (channelId ?? 'global');
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.result;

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
