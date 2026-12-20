import { isRecord } from '@/shared/lib/validation';
import type { CachedEmoteSet, Emote, EmoteProvider, SevenTVChannel } from '../model/emotes';
import { isEmoteDimension, SET_REFRESH_MS } from '../model/emotes';
import { hasEmoteCodeAndId } from '../model/emote-identity';
import { isSevenTVId } from './seventv-format';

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
  if (!isEmoteDimension(value.width) || !isEmoteDimension(value.height)) {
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
function readEmoteReply(reply: unknown, provider: EmoteProvider): CachedEmoteSet | undefined {
  if (!isRecord(reply) || reply.ok !== true || !isRecord(reply.value)) {
    return;
  }
  const { emotes, sevenTVChannel, expiresAt } = reply.value;
  if (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt)) {
    return;
  }
  if (expiresAt <= 0 || expiresAt > Date.now() + SET_REFRESH_MS) {
    return;
  }
  if (!Array.isArray(emotes) || !emotes.every((entry) => isEmote(entry, provider))) {
    return;
  }
  if (sevenTVChannel === undefined) {
    return { emotes, expiresAt };
  }
  if (provider === 'sevenTV' && isChannel(sevenTVChannel)) {
    return { emotes, sevenTVChannel, expiresAt };
  }
}

export async function requestEmoteSet(request: {
  provider: EmoteProvider;
  channelId?: string;
  refreshAfter?: number;
}): Promise<CachedEmoteSet | undefined> {
  const reply: unknown = await chrome.runtime.sendMessage({ type: 'load-emotes', ...request });
  return readEmoteReply(reply, request.provider);
}
