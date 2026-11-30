import type { Emote } from '../model/emotes';
import type { BetterTTVEmoteChange } from '../model/betterttv-channel-changes';
import { watchEmoteSocket } from './emote-socket';
import { fetchPublicJson } from './public-json';
import { isRecord } from '@/shared/lib/validation';

const API = 'https://api.betterttv.net/3/cached';
const EVENT_API = 'wss://sockets.betterttv.net/ws';

function isEmoteId(value: unknown): value is string {
  return typeof value === 'string' && /^[\da-f]{24}$/i.test(value);
}

function isEmoteCode(value: unknown): value is string {
  return typeof value === 'string' && /^[^\s]{1,100}$/u.test(value);
}

function imageDimension(value: unknown): number {
  const valid = typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 512;
  return valid ? value : 28;
}

function normalizeEmote(value: unknown): Emote | undefined {
  if (!isRecord(value)) return;

  const { id, code, imageType, animated, modifier, width, height } = value;
  if (!isEmoteId(id) || !isEmoteCode(code)) return;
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
  if (!channelId) {
    const result = await fetchPublicJson(API + '/emotes/global');
    if (!Array.isArray(result)) throw new Error('Invalid BetterTTV emote set');
    return result.map(normalizeEmote).filter((emote): emote is Emote => emote !== undefined);
  }
  const result = await fetchPublicJson(API + '/users/twitch/' + channelId, { cache: 'no-store' });
  if (result === null) return [];
  if (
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

function readEmoteChange(
  { name, data }: Record<string, unknown>,
  channel: string,
): BetterTTVEmoteChange | undefined {
  if (!isRecord(data) || data.channel !== channel) {
    return;
  }
  switch (name) {
    case 'emote_create': {
      const emote = normalizeEmote(data.emote);
      if (!emote) {
        return;
      }
      return { kind: 'add', id: emote.id, emote };
    }
    case 'emote_update': {
      if (!isRecord(data.emote)) {
        return;
      }
      const { id, code } = data.emote;
      if (!isEmoteId(id) || !isEmoteCode(code)) {
        return;
      }
      return { kind: 'rename', id, code };
    }
    case 'emote_delete':
      if (!isEmoteId(data.emoteId)) {
        return;
      }
      return { kind: 'remove', id: data.emoteId };
  }
}

export function watchBetterTTVChannel(
  channelId: string,
  {
    onChange,
    onJoin,
  }: {
    onChange: (change: BetterTTVEmoteChange) => void;
    onJoin: () => void;
  },
): () => void {
  const channel = 'twitch:' + channelId;
  return watchEmoteSocket(EVENT_API, {
    onOpen(socket) {
      socket.send(JSON.stringify({ name: 'join_channel', data: { name: channel } }));
      onJoin();
    },
    onMessage(message) {
      const change = readEmoteChange(message, channel);
      if (change) onChange(change);
    },
  });
}
