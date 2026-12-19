import type { Emote, EmoteSet, SevenTVChannel } from '../model/emotes';
import { isEmoteCode } from '../model/emote-identity';
import { isRecord } from '@/shared/lib/validation';
import { fetchPublicJson } from './public-json';
import { isSevenTVId, sevenTVImageUrl } from './seventv-format';

const API = 'https://api.7tv.app/v3';

function dimensions(files: unknown): [number, number] {
  if (!Array.isArray(files)) return [28, 28];

  for (const file of files) {
    if (!isRecord(file) || typeof file.name !== 'string' || !/^1x\.(webp|avif)$/.test(file.name))
      continue;
    const { width, height } = file;
    if (
      typeof width === 'number' &&
      typeof height === 'number' &&
      width > 0 &&
      width <= 512 &&
      height > 0 &&
      height <= 512
    ) {
      return [width, height];
    }
  }
  return [28, 28];
}

function normalizeEmote(value: unknown): Emote | undefined {
  if (!isRecord(value) || !isRecord(value.data) || !isRecord(value.data.host)) return;
  const { id, name, flags, data } = value;
  const host = value.data.host;
  if (!isSevenTVId(id) || !isEmoteCode(name)) {
    return;
  }
  const hostMatch =
    typeof host.url === 'string' &&
    /^(?:https:)?\/\/cdn\.7tv\.app\/emote\/([^/]+)\/?$/.exec(host.url);
  if (!hostMatch || !isSevenTVId(hostMatch[1])) return;
  const assetId = hostMatch[1];
  const [width, height] = dimensions(host.files);

  return {
    provider: 'sevenTV',
    id,
    code: name,
    page: 'https://7tv.app/emotes/' + id,
    image: sevenTVImageUrl(assetId),
    stillImage: data.animated === true ? sevenTVImageUrl(assetId, 'static') : undefined,
    width,
    height,
    listed: data.listed !== false,
    overlay: Boolean(Number(flags) & 1 || Number(data.flags) & 256),
  };
}

function parseEmoteSet(set: unknown, expectedId?: string): Emote[] {
  if (!isRecord(set) || !Array.isArray(set.emotes)) {
    throw new Error('Invalid 7TV emote set');
  }
  if (expectedId && set.id !== undefined && set.id !== expectedId) {
    throw new Error('Unexpected 7TV emote set');
  }
  return set.emotes.map(normalizeEmote).filter((emote) => emote !== undefined);
}

export async function fetchSevenTVEmotes(channelId?: string): Promise<EmoteSet> {
  if (!channelId) {
    const set = await fetchPublicJson(API + '/emote-sets/global');
    return { emotes: parseEmoteSet(set) };
  }

  const connection = await fetchPublicJson(API + `/users/twitch/${channelId}`, {
    cache: 'no-store',
  });
  if (connection === undefined) {
    return { emotes: [] };
  }
  if (!isRecord(connection)) throw new Error('Invalid 7TV connection');

  const channel: SevenTVChannel = {};
  const embeddedSet = connection.emote_set;
  if (isRecord(connection.user) && isSevenTVId(connection.user.id)) {
    channel.userId = connection.user.id;
  }
  if (isSevenTVId(connection.emote_set_id)) {
    channel.setId = connection.emote_set_id;
  } else if (isRecord(embeddedSet) && isSevenTVId(embeddedSet.id)) {
    channel.setId = embeddedSet.id;
  }
  const sevenTVChannel = channel.userId || channel.setId ? channel : undefined;

  if (isRecord(embeddedSet) && Array.isArray(embeddedSet.emotes)) {
    return { emotes: parseEmoteSet(embeddedSet, channel.setId), sevenTVChannel };
  }
  if (!channel.setId) {
    return { emotes: [], sevenTVChannel };
  }
  const set = await fetchPublicJson(API + `/emote-sets/${channel.setId}`, { cache: 'no-store' });
  if (set === undefined) {
    return { emotes: [], sevenTVChannel };
  }
  return { emotes: parseEmoteSet(set, channel.setId), sevenTVChannel };
}
