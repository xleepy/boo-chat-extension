import type { Emote } from '@/entities/emote';
import { emoteImage, isSevenTVId, sevenTVImageUrl, sevenTVLargeImageUrl } from '@/entities/emote';
import type { Settings } from '@/entities/settings';
import type { MessagePreviews } from '@/features/link-previews';

export function webUrl(text: string): URL | undefined {
  const address = /^www\./i.test(text) ? 'https://' + text : text;
  if (!/^https?:\/\/[^\s]+$/i.test(address)) return;

  try {
    const url = new URL(address);
    if (
      url.username ||
      url.password ||
      !url.hostname ||
      !['http:', 'https:'].includes(url.protocol)
    )
      return;
    return url;
  } catch {
    return undefined;
  }
}

function imageLinkUrl(url: URL): string | undefined {
  const { hostname, pathname } = url;
  const name = pathname.split('/').filter(Boolean).at(-1) ?? '';

  if (hostname === '7tv.app' || hostname === 'www.7tv.app') {
    if (/^\/emotes\/[^/]+\/?$/.test(pathname) && isSevenTVId(name)) {
      return sevenTVImageUrl(name);
    }
  }

  if (
    (hostname === 'imgur.com' || hostname === 'www.imgur.com') &&
    /^\/[a-z0-9]+\/?$/i.test(pathname)
  ) {
    return 'https://i.imgur.com/' + name + '.jpg';
  }

  if (hostname === 'giphy.com' || hostname.endsWith('.giphy.com')) {
    const giphyId =
      pathname.match(/\/media\/(?:v1\.[^/]+\/)?([a-z0-9]+)(?:\/|$)/i)?.[1] ??
      pathname.match(/^\/embed\/([a-z0-9]+)\/?$/i)?.[1] ??
      (pathname.startsWith('/gifs/') ? name.split('-').at(-1) : undefined);
    if (giphyId && /^[a-z0-9]+$/i.test(giphyId)) return 'https://i.giphy.com/' + giphyId + '.webp';
  }

  const imageFile = /\.(?:avif|apng|bmp|gif|jfif|jpe?g|png|tiff?|webp)$/i.test(pathname);
  const kappa =
    (hostname === 'kappa.lol' || hostname.endsWith('.kappa.lol')) &&
    /^\/[a-z0-9_-]+\/?$/i.test(pathname);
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
  private readonly disposals = new Set<() => void>();

  insertAfter(source: Node, element: HTMLElement): void {
    this.mark(element);
    source.parentNode?.insertBefore(element, source.nextSibling);
  }

  mark<T extends HTMLElement>(element: T): T {
    element.classList.add('tcl-owned');
    this.added.add(element);
    return element;
  }

  onClear(dispose: () => void): void {
    this.disposals.add(dispose);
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
    for (const dispose of this.disposals) dispose();
    this.disposals.clear();
    for (const element of this.added) element.remove();
    for (const element of this.hidden) element.classList.remove('tcl-source-hidden');
    for (const element of this.overlayHosts) element.classList.remove('tcl-overlay-host');
    this.added.clear();
    this.hidden.clear();
    this.overlayHosts.clear();
  }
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
    const unbalanced =
      opening !== undefined && content.split(last).length > content.split(opening).length;
    if (!unbalanced && !/[.,!*;:?"'>»”’]/u.test(last)) break;
    suffix = last + suffix;
    content = content.slice(0, -1);
  }
  return { prefix, content, suffix };
}

export class MessageRenderer {
  private overlayHost?: Element;
  private lastSevenTV?: { anchor: HTMLAnchorElement; image: HTMLImageElement };

  constructor(
    private readonly settings: Settings,
    private readonly emotes: ReadonlyMap<string, Emote>,
    private readonly changes: MessageChanges,
    private readonly previews: MessagePreviews,
  ) {}

  nativeEmote(image: HTMLImageElement): void {
    this.overlayHost = image.parentElement ?? undefined;
  }

  existingLink(anchor: HTMLAnchorElement): void {
    this.overlayHost = undefined;
    const url = webUrl(anchor.href);
    if (url) {
      this.addPreview(anchor, url, anchor);
    }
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
      const rawWord = exactEmote
        ? { prefix: '', content: token, suffix: '' }
        : splitPunctuation(token);
      const url = webUrl(rawWord.content);
      const word = !url && !exactEmote && code !== token ? splitPunctuation(code) : rawWord;
      const emote = url ? undefined : (exactEmote ?? this.emotes.get(word.content));
      if (emote || url) {
        replacement ??= document.createElement('span');
        replacement.append(plainText);
        plainText = '';
        const overlay =
          this.settings.zeroWidth && !word.prefix && emote?.overlay ? this.overlayHost : undefined;
        if (overlay && emote) {
          const image = emoteImage(emote, this.settings.animatedEmotes);
          image.classList.add('tcl-emote-layer');
          image.addEventListener('error', () => image.remove(), { once: true });
          this.changes.overlay(overlay, image);
        } else {
          replacement.append(whitespace + word.prefix);
          if (emote) {
            const anchor = this.inlineEmote(emote);
            replacement.append(anchor);
            this.overlayHost = anchor;
          } else if (url) {
            const anchor = link(word.content, url.href);
            anchor.className = 'tcl-chat-link';
            replacement.append(anchor);
            this.addPreview(anchor, url, source);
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

  showGiantEmote(body: HTMLElement): void {
    const emote = this.lastSevenTV;
    const container = body.parentElement;
    if (!emote || !container) {
      return;
    }

    const { anchor, image } = emote;
    const largeImage = sevenTVLargeImageUrl(image.src);
    if (largeImage) {
      image.src = largeImage;
    }
    const block = document.createElement('span');
    block.className = 'tcl-giant-emote';
    block.append(anchor);
    container.append(this.changes.mark(block));
  }

  private inlineEmote(emote: Emote): HTMLAnchorElement {
    const anchor = link('', emote.page);
    anchor.className = 'tcl-emote';
    anchor.title = emote.code;
    const image = emoteImage(emote, this.settings.animatedEmotes);
    const inlineImage = image.src;
    image.addEventListener('error', () => {
      if (image.src !== inlineImage) {
        image.src = inlineImage;
        return;
      }
      anchor.classList.remove('tcl-emote');
      image.replaceWith(document.createTextNode(emote.code));
    });
    anchor.append(image);
    if (emote.provider === 'sevenTV') {
      this.lastSevenTV = { anchor, image };
    }
    return anchor;
  }

  private addPreview(anchor: HTMLAnchorElement, target: URL, node: HTMLElement): void {
    const mode = this.settings.mediaMode;
    if (mode === 'links') {
      return;
    }
    const imageUrl = imageLinkUrl(target);
    if (mode === 'hide') {
      if (imageUrl) {
        this.changes.setHidden(anchor, true);
      }
      return;
    }

    let image: URL | undefined;
    if (imageUrl) {
      image = new URL(imageUrl);
      if (/\.avif$/i.test(image.pathname)) {
        return;
      }
    } else {
      const hasFileExtension = /\.[^/]+\/*$/.test(target.pathname);
      if (target.protocol !== 'https:' || hasFileExtension) {
        return;
      }
    }
    this.previews.add({ node, target, image }, { anchor, mode, changes: this.changes });
  }
}
