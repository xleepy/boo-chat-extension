import type { Emote } from '../model/emotes';
import { fetchPublicJson } from './public-json';
import { isRecord } from '@/shared/lib/validation';

const API = 'https://api.betterttv.net/3/cached';

function imageDimension(value: unknown): number {
  const valid = typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 512;
  return valid ? value : 28;
}

function normalizeEmote(value: unknown): Emote | undefined {
  if (!isRecord(value)) return;

  const { id, code, imageType, animated, modifier, width, height } = value;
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
    width: imageDimension(width),
    height: imageDimension(height),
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
  if (
    !channelId ||
    !isRecord(result) ||
    !Array.isArray(result.channelEmotes) ||
    !Array.isArray(result.sharedEmotes)
  ) {
    throw new Error('Invalid BetterTTV emote set');
  }

  return [...result.channelEmotes, ...result.sharedEmotes]
    .map(normalizeEmote)
    .filter((emote): emote is Emote => emote !== undefined);
}
