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
