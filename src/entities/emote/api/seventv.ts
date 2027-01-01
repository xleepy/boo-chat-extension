import type { Emote, EmoteSet, SevenTVChannel } from '../model/emotes';
import { isEmoteCode, isEmoteDimension } from '../model/emotes';
import { isRecord } from '@/shared/lib/validation';
import { fetchPublicJson } from './public-json';
import { isSevenTVId, sevenTVImageUrl } from './seventv-format';

const API = 'https://api.7tv.app/v3';

function dimensions(files: unknown): [number, number] {
  if (!Array.isArray(files)) {
    return [28, 28];
  }

  for (const file of files) {
    if (!isRecord(file)) {
      continue;
    }
    if (typeof file.name !== 'string' || !/^1x\.(webp|avif)$/.test(file.name)) {
      continue;
    }
    const { width, height } = file;
    if (isEmoteDimension(width) && isEmoteDimension(height)) {
      return [width, height];
    }
  }
  return [28, 28];
}

// 7TV v3 uses a signed mask for the active emote and an unsigned one for its defaults.
function isFlagMask(value: unknown, type: 'i32' | 'u32'): value is number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    return false;
  }
  if (type === 'i32') {
    return value >= -0x8000_0000 && value <= 0x7fff_ffff;
  }
  return value >= 0 && value <= 0xffff_ffff;
}

function normalizeEmote(value: unknown): Emote | undefined {
  if (!isRecord(value) || !isRecord(value.data) || !isRecord(value.data.host)) {
    return;
  }
  const { id, name, flags, data } = value;
  const host = value.data.host;
  if (!isSevenTVId(id) || !isEmoteCode(name)) {
    return;
  }
  if (typeof host.url !== 'string') {
    return;
  }
  const hostMatch = /^(?:https:)?\/\/cdn\.7tv\.app\/emote\/([^/]+)\/?$/.exec(host.url);
  if (!hostMatch || !isSevenTVId(hostMatch[1])) {
    return;
  }
  const assetId = hostMatch[1];
  const [width, height] = dimensions(host.files);
  const image = sevenTVImageUrl(assetId);
  let stillImage: string | undefined;
  if (data.animated === true) {
    stillImage = sevenTVImageUrl(assetId, 'static');
  }
  const listed = data.listed !== false;
  const overlay =
    (isFlagMask(flags, 'i32') && (flags & 1) !== 0) ||
    (isFlagMask(data.flags, 'u32') && (data.flags & 256) !== 0);

  return {
    provider: 'sevenTV',
    id,
    code: name,
    page: 'https://7tv.app/emotes/' + id,
    image,
    stillImage,
    width,
    height,
    listed,
    overlay,
  };
}

function readSetId(value: unknown, expectedId?: string): string | undefined {
  if (value === undefined) {
    return expectedId;
  }
  if (!isSevenTVId(value)) {
    throw new Error('Invalid 7TV emote set ID');
  }
  if (expectedId && value !== expectedId) {
    throw new Error('Unexpected 7TV emote set');
  }
  return value;
}

function parseEmoteSet(set: unknown, expectedId?: string): Emote[] {
  if (!isRecord(set) || !Array.isArray(set.emotes)) {
    throw new Error('Invalid 7TV emote set');
  }
  if (expectedId) {
    readSetId(set.id, expectedId);
  }
  return set.emotes.map(normalizeEmote).filter((emote) => emote !== undefined);
}

function readChannel(connection: Record<string, unknown>): SevenTVChannel | undefined {
  const embeddedSet = connection.emote_set;
  const channel: SevenTVChannel = {};
  if (isRecord(connection.user) && isSevenTVId(connection.user.id)) {
    channel.userId = connection.user.id;
  }
  // A connection can have no active set. Validate both IDs before using either one.
  let setId = readSetId(connection.emote_set_id ?? undefined);
  if (isRecord(embeddedSet)) {
    setId = readSetId(embeddedSet.id, setId);
  }
  if (setId) {
    channel.setId = setId;
  }
  if (channel.userId || channel.setId) {
    return channel;
  }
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
  if (!isRecord(connection)) {
    throw new Error('Invalid 7TV connection');
  }

  if (connection.id !== undefined && connection.id !== channelId) {
    throw new Error('Unexpected 7TV channel');
  }
  if (connection.platform !== undefined && connection.platform !== 'TWITCH') {
    throw new Error('Unexpected 7TV platform');
  }

  const sevenTVChannel = readChannel(connection);
  const setId = sevenTVChannel?.setId;
  const embeddedSet = connection.emote_set ?? undefined;
  const hasEmbeddedEmotes = isRecord(embeddedSet) && Array.isArray(embeddedSet.emotes);
  if (!setId || hasEmbeddedEmotes) {
    const emotes = embeddedSet === undefined ? [] : parseEmoteSet(embeddedSet);
    return { emotes, sevenTVChannel };
  }
  const set = await fetchPublicJson(API + `/emote-sets/${setId}`, { cache: 'no-store' });
  if (set === undefined) {
    return { emotes: [], sevenTVChannel };
  }
  return { emotes: parseEmoteSet(set, setId), sevenTVChannel };
}
