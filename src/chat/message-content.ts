import { emoteSource } from '../emotes/emotes';
import type { Emote, EmoteThumbnail } from '../emotes/emotes';
import { isSetId } from '../emotes/providers/seventv';
import type { Settings } from '../settings/settings';

export function webUrl(text: string): URL | undefined {
  const address = /^www\./i.test(text) ? 'https://' + text : text;
  if (!/^https?:\/\/[^\s]+$/i.test(address)) return;

  try {
    const url = new URL(address);
    if (url.username || url.password || !url.hostname || !['http:', 'https:'].includes(url.protocol)) return;
    return url;
  } catch {
    return undefined;
  }
}

export function previewUrl(url: URL): string | undefined {
  const { hostname, pathname } = url;
  const name = pathname.split('/').filter(Boolean).at(-1) ?? '';

  if (hostname === '7tv.app' || hostname === 'www.7tv.app') {
    if (/^\/emotes\/[^/]+\/?$/.test(pathname) && isSetId(name)) {
      return 'https://cdn.7tv.app/emote/' + name + '/2x.webp';
    }
  }

  if ((hostname === 'imgur.com' || hostname === 'www.imgur.com') && /^\/[a-z0-9]+\/?$/i.test(pathname)) {
    return 'https://i.imgur.com/' + name + '.jpg';
  }

  if (hostname === 'giphy.com' || hostname.endsWith('.giphy.com')) {
    const giphyId = pathname.match(/\/media\/(?:v1\.[^/]+\/)?([a-z0-9]+)(?:\/|$)/i)?.[1]
      ?? pathname.match(/^\/embed\/([a-z0-9]+)\/?$/i)?.[1]
      ?? (pathname.startsWith('/gifs/') ? name.split('-').at(-1) : undefined);
    if (giphyId && /^[a-z0-9]+$/i.test(giphyId)) return 'https://i.giphy.com/' + giphyId + '.webp';
  }

  const imageFile = /\.(?:avif|apng|bmp|gif|jfif|jpe?g|png|tiff?|webp)$/i.test(pathname);
  const kappa = (hostname === 'kappa.lol' || hostname.endsWith('.kappa.lol')) && /^\/[a-z0-9_-]+\/?$/i.test(pathname);
  if ((imageFile || kappa) && url.protocol === 'https:') return url.href;
}

function link(text: string, href: string): HTMLAnchorElement {
  const anchor = document.createElement('a');
  anchor.textContent = text;
  anchor.href = href;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  return anchor;
}

export class MessageChanges {
  private readonly added = new Set<Element>();
  private readonly hidden = new Set<Element>();
  private readonly overlayHosts = new Set<Element>();

  insertAfter(source: Node, element: HTMLElement): void {
    this.mark(element);
    source.parentNode?.insertBefore(element, source.nextSibling);
  }

  mark<T extends HTMLElement>(element: T): T {
    element.classList.add('tcl-owned');
    this.added.add(element);
    return element;
  }

  setHidden(element: Element, hidden: boolean): void {
    element.classList.toggle('tcl-source-hidden', hidden);
    if (hidden) this.hidden.add(element);
    else this.hidden.delete(element);
  }

  overlay(host: Element, image: HTMLImageElement): void {
    this.overlayHosts.add(host);
    host.classList.add('tcl-overlay-host');
    host.append(this.mark(image));
  }

  clear(): void {
    for (const element of this.added) element.remove();
    for (const element of this.hidden) element.classList.remove('tcl-source-hidden');
    for (const element of this.overlayHosts) element.classList.remove('tcl-overlay-host');
    this.added.clear();
    this.hidden.clear();
    this.overlayHosts.clear();
  }
}

export function addPreview(
  source: HTMLAnchorElement,
  target: URL,
  settings: Settings,
  changes: MessageChanges,
): void {
  if (settings.mediaMode === 'links') return;

  const imageUrl = previewUrl(target);
  if (!imageUrl) return;
  if (settings.mediaMode === 'hide') {
    changes.setHidden(source, true);
    return;
  }

  const preview = link('', webUrl(source.href)?.href ?? target.href);
  preview.className = 'tcl-preview';
  preview.setAttribute('aria-label', 'Открыть изображение');
  const image = document.createElement('img');
  image.alt = 'Превью изображения';
  image.loading = 'lazy';
  image.decoding = 'async';
  image.referrerPolicy = 'no-referrer';

  if (settings.mediaMode === 'preview') {
    image.addEventListener('load', () => {
      if (preview.isConnected) changes.setHidden(source, true);
    }, { once: true });
  }
  image.addEventListener('error', () => preview.remove(), { once: true });

  preview.append(image);
  changes.insertAfter(source, preview);
  image.src = imageUrl;
}

export function emoteImage(emote: EmoteThumbnail, settings: Settings): HTMLImageElement {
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
  image.src = emoteSource(emote, settings.animatedEmotes);
  return image;
}

interface Word {
  prefix: string;
  content: string;
  suffix: string;
}

function splitPunctuation(token: string): Word {
  const prefix = token.match(/^[("'[{<«“‘]+/u)?.[0] ?? '';
  let content = token.slice(prefix.length);
  let suffix = '';

  while (content.length) {
    const last = content.slice(-1);
    const opening = { ')': '(', ']': '[', '}': '{' }[last as ')' | ']' | '}'];
    const unbalanced = opening !== undefined && content.split(last).length > content.split(opening).length;
    if (!unbalanced && !/[.,!*;:?"'>»”’]/u.test(last)) break;
    suffix = last + suffix;
    content = content.slice(0, -1);
  }
  return { prefix, content, suffix };
}

export class MessageRenderer {
  private overlayHost?: Element;

  constructor(
    private readonly settings: Settings,
    private readonly emotes: ReadonlyMap<string, Emote>,
    private readonly changes: MessageChanges,
  ) {}

  nativeEmote(image: HTMLImageElement): void {
    this.overlayHost = image.parentElement ?? undefined;
  }

  existingLink(anchor: HTMLAnchorElement): void {
    this.overlayHost = undefined;
    const url = webUrl(anchor.href);
    if (url) addPreview(anchor, url, this.settings, this.changes);
  }

  fragment(source: HTMLElement, text: string): void {
    let replacement: HTMLSpanElement | undefined;
    let plainText = '';
    let whitespace = '';

    for (const token of text.match(/\s+|\S+/gu) ?? []) {
      if (/\s/u.test(token)) {
        whitespace += token;
        if (token.includes('\n')) this.overlayHost = undefined;
        continue;
      }

      // Twitch can append a combining grapheme joiner to a repeated message.
      const code = token.replaceAll('\u034f', '');
      const exactEmote = this.emotes.get(code);
      const rawWord = exactEmote ? { prefix: '', content: token, suffix: '' } : splitPunctuation(token);
      const url = webUrl(rawWord.content);
      const word = !url && !exactEmote && code !== token ? splitPunctuation(code) : rawWord;
      const emote = url ? undefined : exactEmote ?? this.emotes.get(word.content);
      if (emote || url) {
        replacement ??= document.createElement('span');
        replacement.append(plainText);
        plainText = '';
        const overlay = this.settings.zeroWidth && !word.prefix && emote?.overlay ? this.overlayHost : undefined;
        if (overlay && emote) {
          const image = emoteImage(emote, this.settings);
          image.classList.add('tcl-emote-layer');
          image.addEventListener('error', () => image.remove(), { once: true });
          this.changes.overlay(overlay, image);
        } else {
          replacement.append(whitespace + word.prefix);
          if (emote) {
            const anchor = link('', emote.page);
            anchor.className = 'tcl-emote';
            anchor.title = emote.code;
            const image = emoteImage(emote, this.settings);
            image.addEventListener('error', () => {
              anchor.classList.remove('tcl-emote');
              image.replaceWith(document.createTextNode(emote.code));
            }, { once: true });
            anchor.append(image);
            replacement.append(anchor);
            this.overlayHost = anchor;
          } else if (url) {
            const anchor = link(word.content, url.href);
            anchor.className = 'tcl-chat-link';
            replacement.append(anchor);
            addPreview(anchor, url, this.settings, this.changes);
            this.overlayHost = undefined;
          }
        }
        replacement.append(word.suffix);
        if (word.suffix) this.overlayHost = undefined;
      } else {
        plainText += whitespace + token;
        this.overlayHost = undefined;
      }
      whitespace = '';
    }

    if (replacement) {
      replacement.append(plainText + whitespace);
      this.changes.setHidden(source, true);
      this.changes.insertAfter(source, replacement);
    }
  }
}
