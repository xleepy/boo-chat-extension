import { isRecord } from '@/shared/lib/validation';
import type { Emote, EmoteSet } from '../model/emotes';
import { normalizeFrankerFaceZEmote, readFrankerFaceZId } from './frankerfacez-format';
import { fetchPublicJson } from './public-json';

const API = 'https://api.frankerfacez.com/v1';

function readEmoteSet(sets: unknown, setId: unknown): Emote[] {
  const key = readFrankerFaceZId(setId);
  if (!key || !isRecord(sets)) {
    throw new Error('Invalid FrankerFaceZ emote set reference');
  }
  const set = sets[key];
  if (!isRecord(set) || set.id !== setId || !Array.isArray(set.emoticons)) {
    throw new Error('Invalid FrankerFaceZ emote set');
  }
  return set.emoticons.map(normalizeFrankerFaceZEmote).filter((emote) => emote !== undefined);
}

export async function fetchFrankerFaceZEmotes(channelId?: string): Promise<EmoteSet> {
  if (channelId === undefined) {
    const result = await fetchPublicJson(API + '/set/global');
    if (!isRecord(result) || !Array.isArray(result.default_sets)) {
      throw new Error('Invalid FrankerFaceZ global sets');
    }
    // Other sets in this response are only available to specific users.
    const emotes = result.default_sets.flatMap((id) => readEmoteSet(result.sets, id));
    return { emotes };
  }

  const result = await fetchPublicJson(API + '/room/id/' + channelId, { cache: 'no-store' });
  if (result === undefined) {
    return { emotes: [] };
  }
  if (!isRecord(result) || !isRecord(result.room)) {
    throw new Error('Invalid FrankerFaceZ room');
  }
  if (readFrankerFaceZId(result.room.twitch_id) !== channelId) {
    throw new Error('Unexpected FrankerFaceZ channel');
  }
  return { emotes: readEmoteSet(result.sets, result.room.set) };
}
