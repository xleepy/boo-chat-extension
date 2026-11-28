import type { Emote } from '../model/emotes';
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
  if (!isSevenTVId(id) || typeof name !== 'string' || !/^[^\s]{1,100}$/u.test(name)) return;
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

export async function fetchSevenTVEmotes(channelId?: string): Promise<Emote[]> {
  let set: unknown;
  if (channelId) {
    const connection = await fetchPublicJson(API + `/users/twitch/${channelId}`);
    if (connection === null) return [];
    if (!isRecord(connection)) throw new Error('Invalid 7TV connection');
    set = connection.emote_set;
    if (!isRecord(set) || !Array.isArray(set.emotes)) {
      if (!isSevenTVId(connection.emote_set_id)) return [];
      set = await fetchPublicJson(API + `/emote-sets/${connection.emote_set_id}`);
    }
  } else {
    set = await fetchPublicJson(API + '/emote-sets/global');
  }
  if (set === null && channelId) return [];
  if (!isRecord(set) || !Array.isArray(set.emotes)) throw new Error('Invalid 7TV emote set');
  return set.emotes.map(normalizeEmote).filter((emote): emote is Emote => emote !== undefined);
}
