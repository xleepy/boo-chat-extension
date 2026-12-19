import { isRecord } from '@/shared/lib/validation';
import { emoteImageDimension } from '../model/emotes';
import type { Emote } from '../model/emotes';

const CDN = 'https://cdn.frankerfacez.com/emote/';

export function readFrankerFaceZId(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value);
  }
}

export function isFrankerFaceZId(value: unknown): value is string {
  return typeof value === 'string' && readFrankerFaceZId(Number(value)) === value;
}

function readImages(urls: unknown, base: string) {
  if (!isRecord(urls)) {
    return;
  }

  const imageAt = (scale: number): string | undefined => {
    const expected = base + scale;
    if (urls[scale] === expected) {
      return expected;
    }
  };

  const image = imageAt(2) ?? imageAt(1);
  if (image) {
    return { image, largeImage: imageAt(4) };
  }
}

export function normalizeFrankerFaceZEmote(value: unknown): Emote | undefined {
  if (!isRecord(value) || value.modifier === true) {
    return;
  }
  const id = readFrankerFaceZId(value.id);
  if (!id) {
    return;
  }
  const code = value.name;
  if (typeof code !== 'string' || !/^[^\s\p{Cc}\p{Cs}]{1,100}$/u.test(code)) {
    return;
  }

  const base = CDN + id + '/';
  const still = readImages(value.urls, base);
  if (!still) {
    return;
  }
  const animated = readImages(value.animated, base + 'animated/');
  const primary = animated ?? still;
  const emote: Emote = {
    provider: 'ffz',
    id,
    code,
    page: 'https://www.frankerfacez.com/emoticon/' + id + '-' + encodeURIComponent(code),
    image: primary.image,
    largeImage: primary.largeImage,
    width: emoteImageDimension(value.width),
    height: emoteImageDimension(value.height),
    listed: true,
    hidden: value.hidden === true,
    overlay: false,
  };
  if (animated) {
    emote.stillImage = still.image;
    emote.largeStillImage = still.largeImage;
  }
  return emote;
}
