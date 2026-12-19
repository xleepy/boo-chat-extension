import { isRecord } from '@/shared/lib/validation';
import type { Emote, EmoteProvider, EmoteSet, SevenTVChannel } from '../model/emotes';
import { hasEmoteCodeAndId } from '../model/emote-identity';
import { isSevenTVId } from './seventv-format';

function isDimension(value: unknown): boolean {
  return typeof value === 'number' && value > 0 && value <= 512;
}

function isHttpsUrl(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith('https://') && URL.canParse(value);
}

function isEmote(value: unknown, provider: EmoteProvider): value is Emote {
  if (!isRecord(value) || value.provider !== provider) {
    return false;
  }
  if (!hasEmoteCodeAndId(value, provider)) {
    return false;
  }
  if (!isDimension(value.width) || !isDimension(value.height)) {
    return false;
  }
  if (!isHttpsUrl(value.page) || !isHttpsUrl(value.image)) {
    return false;
  }
  for (const variant of [value.stillImage, value.largeImage, value.largeStillImage]) {
    if (variant !== undefined && !isHttpsUrl(variant)) {
      return false;
    }
  }
  if (typeof value.listed !== 'boolean' || typeof value.overlay !== 'boolean') {
    return false;
  }
  return value.hidden === undefined || typeof value.hidden === 'boolean';
}

function isChannel(value: unknown): value is SevenTVChannel {
  if (!isRecord(value)) {
    return false;
  }
  const { setId, userId } = value;
  const validSet = setId === undefined || isSevenTVId(setId);
  const validUser = userId === undefined || isSevenTVId(userId);
  return validSet && validUser;
}

// Reject the whole snapshot on a malformed reply so the previous channel stays usable.
export function readEmoteReply(reply: unknown, provider: EmoteProvider): EmoteSet | undefined {
  if (!isRecord(reply) || reply.ok !== true || !isRecord(reply.value)) {
    return;
  }
  const { emotes, sevenTVChannel } = reply.value;
  if (!Array.isArray(emotes) || !emotes.every((entry) => isEmote(entry, provider))) {
    return;
  }
  if (sevenTVChannel === undefined) {
    return { emotes };
  }
  if (provider === 'sevenTV' && isChannel(sevenTVChannel)) {
    return { emotes, sevenTVChannel };
  }
}
