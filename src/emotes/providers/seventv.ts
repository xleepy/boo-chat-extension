import type { Emote } from '../emotes';
import { fetchPublicJson } from './public-json';
import { isRecord } from '../../settings/settings';

const API = 'https://api.7tv.app/v3';
const idPattern = /^(?:[\da-f]{24}|[0-9a-hjkmnp-tv-z]{26})$/i;

export function isSetId(value: unknown): value is string {
  return typeof value === 'string' && idPattern.test(value);
}

function dimensions(files: unknown): [number, number] {
  if (!Array.isArray(files)) return [28, 28];

  for (const file of files) {
    if (!isRecord(file) || typeof file.name !== 'string' || !/^1x\.(webp|avif)$/.test(file.name)) continue;
    const { width, height } = file;
    if (typeof width === 'number' && typeof height === 'number' && width > 0 && width <= 512 && height > 0 && height <= 512) {
      return [width, height];
    }
  }
  return [28, 28];
}

function normalizeEmote(value: unknown): Emote | undefined {
  if (!isRecord(value) || !isRecord(value.data) || !isRecord(value.data.host)) return;
  const { id, name, flags, data } = value;
  const host = value.data.host;
  if (!isSetId(id) || typeof name !== 'string' || !/^[^\s]{1,100}$/u.test(name)) return;
  const hostMatch = typeof host.url === 'string' && /^(?:https:)?\/\/cdn\.7tv\.app\/emote\/([^/]+)\/?$/.exec(host.url);
  if (!hostMatch || !isSetId(hostMatch[1])) return;
  const [width, height] = dimensions(host.files);
  const imageBase = 'https://cdn.7tv.app/emote/' + hostMatch[1];

  return {
    provider: 'sevenTV',
    id,
    code: name,
    page: 'https://7tv.app/emotes/' + id,
    image: imageBase + '/2x.webp',
    stillImage: data.animated === true ? imageBase + '/2x_static.webp' : undefined,
    width,
    height,
    listed: data.listed !== false,
    overlay: Boolean((Number(flags) & 1) || (Number(data.flags) & 256)),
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
      if (!isSetId(connection.emote_set_id)) return [];
      set = await fetchPublicJson(API + `/emote-sets/${connection.emote_set_id}`);
    }
  } else {
    set = await fetchPublicJson(API + '/emote-sets/global');
  }
  if (set === null && channelId) return [];
  if (!isRecord(set) || !Array.isArray(set.emotes)) throw new Error('Invalid 7TV emote set');
  return set.emotes.map(normalizeEmote).filter((emote): emote is Emote => emote !== undefined);
}
