import { betterTTVLargeImageUrl } from '../api/betterttv-format';
import { sevenTVLargeImageUrl } from '../api/seventv-format';
import { emoteSource } from '../model/emotes';
import type { EmoteSelection, EmoteThumbnail } from '../model/emotes';

type ImageEmote = EmoteThumbnail & EmoteSelection;

// A 7TV asset can outlive its emote ID. Only the original image, including a
// size fallback applied here, carries the identity used to update recent emotes.
const rendered = new WeakMap<HTMLImageElement, { selection: EmoteSelection; source: string }>();

function setImageSource(image: HTMLImageElement, selection: EmoteSelection, source: string): void {
  image.src = source;
  rendered.set(image, { selection, source: image.src });
}

export function emoteImageSelection(image: HTMLImageElement): EmoteSelection | undefined {
  const original = rendered.get(image);
  if (original) {
    return original.source === image.src ? original.selection : { code: original.selection.code };
  }
  // Copies and foreign images may offer a code, but cannot identify its provider.
  const code = image.dataset.tclCode;
  if (code && image.classList.contains('tcl-emote-image')) {
    return { code };
  }
}

function createImage(emote: ImageEmote, source: string): HTMLImageElement {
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
  setImageSource(image, emote, source);
  return image;
}

export function emoteImage(emote: ImageEmote, animated: boolean): HTMLImageElement {
  return createImage(emote, emoteSource(emote, animated));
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

export function largeEmoteImage(
  emote: ImageEmote,
  animated: boolean,
  onUnavailable: (image: HTMLImageElement) => void,
): HTMLImageElement {
  const { fallback, large } = emoteImageSources(emote, animated);
  let source = large ?? fallback;
  const image = createImage(emote, source);
  image.addEventListener('error', () => {
    if (source !== fallback) {
      source = fallback;
      setImageSource(image, emote, fallback);
      return;
    }
    onUnavailable(image);
  });
  return image;
}
