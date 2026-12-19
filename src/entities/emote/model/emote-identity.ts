import { isBetterTTVId } from '../api/betterttv-format';
import { isFrankerFaceZId } from '../api/frankerfacez-format';
import { isSevenTVId } from '../api/seventv-format';
import type { EmoteIdentity, EmoteProvider } from './emotes';

const validId = { sevenTV: isSevenTVId, betterTTV: isBetterTTVId, ffz: isFrankerFaceZId };

export function isEmoteCode(value: unknown): value is string {
  return typeof value === 'string' && /^[^\s\p{Cc}\p{Cs}]{1,100}$/u.test(value);
}

export function hasEmoteCodeAndId(
  value: Record<string, unknown>,
  provider: EmoteProvider,
): value is Record<string, unknown> & Pick<EmoteIdentity, 'id' | 'code'> {
  if (!validId[provider](value.id)) {
    return false;
  }
  return isEmoteCode(value.code);
}
