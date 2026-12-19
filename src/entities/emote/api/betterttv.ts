import { emoteImageDimension, isEmoteCode } from '../model/emotes';
import type { Emote, EmoteSet } from '../model/emotes';
import type { BetterTTVEmoteChange } from '../model/betterttv-channel-changes';
import { betterTTVImageUrl, isBetterTTVId } from './betterttv-format';
import { watchEmoteSocket } from './emote-socket';
import { fetchPublicJson } from './public-json';
import { isRecord } from '@/shared/lib/validation';

const API = 'https://api.betterttv.net/3/cached';
const EVENT_API = 'wss://sockets.betterttv.net/ws';

function normalizeEmote(value: unknown): Emote | undefined {
  if (!isRecord(value)) {
    return;
  }

  const { id, code, imageType, animated, modifier, width, height } = value;
  if (!isBetterTTVId(id) || !isEmoteCode(code)) {
    return;
  }
  let stillImage: string | undefined;
  if (animated === true || imageType === 'gif') {
    stillImage = betterTTVImageUrl(id, 'static');
  }

  return {
    provider: 'betterTTV',
    id,
    code,
    page: 'https://betterttv.com/emotes/' + id,
    image: betterTTVImageUrl(id),
    stillImage,
    width: emoteImageDimension(width),
    height: emoteImageDimension(height),
    listed: true,
    overlay: modifier === true,
  };
}

function normalizeSet(values: unknown[]): EmoteSet {
  const emotes = values.map(normalizeEmote).filter((emote) => emote !== undefined);
  return { emotes };
}

export async function fetchBetterTTVEmotes(channelId?: string): Promise<EmoteSet> {
  if (!channelId) {
    const result = await fetchPublicJson(API + '/emotes/global');
    if (!Array.isArray(result)) {
      throw new Error('Invalid BetterTTV emote set');
    }
    return normalizeSet(result);
  }
  const result = await fetchPublicJson(API + '/users/twitch/' + channelId, { cache: 'no-store' });
  if (result === undefined) {
    return { emotes: [] };
  }
  if (
    !isRecord(result) ||
    !Array.isArray(result.channelEmotes) ||
    !Array.isArray(result.sharedEmotes)
  ) {
    throw new Error('Invalid BetterTTV emote set');
  }

  return normalizeSet([...result.channelEmotes, ...result.sharedEmotes]);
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
      if (!isBetterTTVId(id) || !isEmoteCode(code)) {
        return;
      }
      return { kind: 'rename', id, code };
    }
    case 'emote_delete':
      if (!isBetterTTVId(data.emoteId)) {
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
      if (change) {
        onChange(change);
      }
    },
  });
}
