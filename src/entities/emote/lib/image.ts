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

export function largeEmoteImage(
  emote: EmoteThumbnail,
  animated: boolean,
  onUnavailable: (image: HTMLImageElement) => void,
): HTMLImageElement {
  const fallback = emoteSource(emote, animated);
  const betterTTV = /^(https:\/\/cdn\.betterttv\.net\/emote\/[\da-f]{24}\/)2x(\.png)?$/i.exec(
    fallback,
  );
  let source = sevenTVLargeImageUrl(fallback) ?? fallback;
  if (betterTTV) {
    source = betterTTV[1] + '3x' + (betterTTV[2] ?? '');
  }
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
