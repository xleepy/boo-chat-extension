import { betterTTVLargeImageUrl } from '../api/betterttv-format';
import { sevenTVLargeImageUrl } from '../api/seventv-format';
import { emoteSource } from '../model/emotes';
import type { EmoteThumbnail } from '../model/emotes';

export function emoteImage(emote: EmoteThumbnail, animated: boolean): HTMLImageElement {
  const image = document.createElement('img');
  image.className = 'tcl-emote-image';
  image.alt = emote.code;
  image.dataset.tclCode = emote.code;
  image.width = emote.width;
  image.height = emote.height;
  image.style.setProperty('--tcl-asset-width', String(emote.width));
  image.style.setProperty('--tcl-asset-height', String(emote.height));
  image.decoding = 'async';
  image.referrerPolicy = 'no-referrer';
  image.src = emoteSource(emote, animated);
  return image;
}

function emoteImageSources(emote: EmoteThumbnail, animated: boolean) {
  const fallback = emoteSource(emote, animated);
  let large = emote.largeImage;
  if (!animated && emote.stillImage) {
    large = emote.largeStillImage;
  }
  large ??= sevenTVLargeImageUrl(fallback) ?? betterTTVLargeImageUrl(fallback);
  return { fallback, large };
}

export function matchesEmoteImage(emote: EmoteThumbnail, source: string): boolean {
  for (const animated of [true, false]) {
    const { fallback, large } = emoteImageSources(emote, animated);
    if (source === fallback || source === large) {
      return true;
    }
  }
  return false;
}

export function largeEmoteImage(
  emote: EmoteThumbnail,
  animated: boolean,
  onUnavailable: (image: HTMLImageElement) => void,
): HTMLImageElement {
  const { fallback, large } = emoteImageSources(emote, animated);
  let source = large ?? fallback;
  const image = emoteImage({ ...emote, image: source }, true);
  image.addEventListener('error', () => {
    if (source !== fallback) {
      source = fallback;
      image.src = fallback;
      return;
    }
    onUnavailable(image);
  });
  return image;
}
