import { isBetterTTVId } from '../api/betterttv-format';
import { isFrankerFaceZId } from '../api/frankerfacez-format';
import { isSevenTVId } from '../api/seventv-format';
import { isEmoteCode } from './emotes';
import type { EmoteIdentity, EmoteProvider } from './emotes';

const validId = { sevenTV: isSevenTVId, betterTTV: isBetterTTVId, ffz: isFrankerFaceZId };

export function hasEmoteCodeAndId(
  value: Record<string, unknown>,
  provider: EmoteProvider,
): value is Record<string, unknown> & Pick<EmoteIdentity, 'id' | 'code'> {
  if (!validId[provider](value.id)) {
    return false;
  }
  return isEmoteCode(value.code);
}
