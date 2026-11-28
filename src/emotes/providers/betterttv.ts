import type { Emote } from '../emotes';
import { fetchPublicJson } from './public-json';
import { isRecord } from '../../shared/validation';

const API = 'https://api.betterttv.net/3/cached';

function normalizeEmote(value: unknown): Emote | undefined {
  if (!isRecord(value)) return;

  const { id, code, imageType, animated, modifier } = value;
  if (typeof id !== 'string' || !/^[\da-f]{24}$/i.test(id)) return;
  if (typeof code !== 'string' || !/^[^\s]{1,100}$/u.test(code)) return;
  const image = 'https://cdn.betterttv.net/emote/' + id + '/2x';

  return {
    provider: 'betterTTV',
    id,
    code,
    page: 'https://betterttv.com/emotes/' + id,
    image,
    stillImage: animated === true || imageType === 'gif' ? image + '.png' : undefined,
    width: 28,
    height: 28,
    listed: true,
    overlay: modifier === true,
  };
}

export async function fetchBetterTTVEmotes(channelId?: string): Promise<Emote[]> {
  const url = channelId ? API + '/users/twitch/' + channelId : API + '/emotes/global';
  const result = await fetchPublicJson(url);
  if (result === null && channelId) return [];

  if (Array.isArray(result) && !channelId) {
    return result.map(normalizeEmote).filter((emote): emote is Emote => emote !== undefined);
  }
  if (!channelId || !isRecord(result) || !Array.isArray(result.channelEmotes) || !Array.isArray(result.sharedEmotes)) {
    throw new Error('Invalid BetterTTV emote set');
  }

  return [...result.channelEmotes, ...result.sharedEmotes]
    .map(normalizeEmote).filter((emote): emote is Emote => emote !== undefined);
}
