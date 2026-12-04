import type { Emote } from '@/entities/emote';
import { emoteImage, isSevenTVId, largeEmoteImage, sevenTVImageUrl } from '@/entities/emote';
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

interface EmoteComposition {
  base: HTMLImageElement;
  host: HTMLElement;
  inlineAnchor?: HTMLAnchorElement;
  layers: HTMLImageElement[];
}

function enlargedEmoteImage(
  source: HTMLImageElement,
  onUnavailable: (image: HTMLImageElement) => void,
): HTMLImageElement {
  return largeEmoteImage(
    {
      code: source.alt,
      image: source.currentSrc || source.src,
      width: Number(source.getAttribute('width')) || source.width || 28,
      height: Number(source.getAttribute('height')) || source.height || 28,
    },
    true,
    onUnavailable,
  );
}

export class MessageRenderer {
  private currentEmote?: EmoteComposition;
  private lastSevenTV?: { emote: Emote; composition: EmoteComposition };

  constructor(
    private readonly settings: Settings,
    private readonly emotes: ReadonlyMap<string, Emote>,
    private readonly changes: MessageChanges,
    private readonly previews: MessagePreviews,
    private readonly bindEmotePreview?: (
      anchor: HTMLAnchorElement,
      emote: Emote,
      animated: boolean,
    ) => void,
  ) {}

  nativeEmote(image: HTMLImageElement): void {
    const host = image.parentElement;
    if (!host) {
      this.currentEmote = undefined;
      return;
    }
    this.currentEmote = { base: image, host, layers: [] };
  }

  existingLink(anchor: HTMLAnchorElement): void {
    this.currentEmote = undefined;
    const url = webUrl(anchor.href);
    if (url) {
      this.addPreview(anchor, url);
    }
  }

  fragment(source: HTMLElement, text: string): void {
    let replacement: HTMLSpanElement | undefined;
    let plainText = '';
    let whitespace = '';

    for (const token of text.match(/\s+|\S+/gu) ?? []) {
      if (/\s/u.test(token)) {
        whitespace += token;
        if (token.includes('\n')) {
          this.currentEmote = undefined;
        }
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
        const composition = this.currentEmote;
        if (composition && emote?.overlay && this.settings.zeroWidth && !word.prefix) {
          this.addOverlay(composition, emote);
        } else {
          replacement.append(whitespace + word.prefix);
          if (emote) {
            replacement.append(this.inlineEmote(emote));
          } else if (url) {
            const anchor = link(word.content, url.href);
            anchor.className = 'tcl-chat-link';
            replacement.append(anchor);
            this.addPreview(anchor, url);
            this.currentEmote = undefined;
          }
        }
        replacement.append(word.suffix);
        if (word.suffix) {
          this.currentEmote = undefined;
        }
      } else {
        plainText += whitespace + token;
        this.currentEmote = undefined;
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
    const selection = this.lastSevenTV;
    const container = body.parentElement;
    if (!selection || !container) {
      return;
    }

    const { emote, composition } = selection;
    const { base, layers, inlineAnchor } = composition;
    let inline: HTMLElement = inlineAnchor ?? base;
    if (!inlineAnchor) {
      const control =
        base.closest<HTMLElement>(
          '.chat-line__message--emote-button, [data-test-selector="emote-button"], [data-a-target="emote-name"]:not(img)',
        ) ?? base.closest('button');
      if (control && body.contains(control)) {
        inline = control;
      }
    }
    const setInlineHidden = (hidden: boolean) => {
      this.changes.setHidden(inline, hidden);
      for (const layer of layers) {
        this.changes.setHidden(layer, hidden);
      }
    };
    const block = document.createElement('span');
    block.className = 'tcl-giant-emote';
    const anchor = this.emoteAnchor(emote);
    if (base.alt !== emote.code) {
      anchor.setAttribute('aria-label', emote.code);
    }
    anchor.append(
      enlargedEmoteImage(base, () => {
        if (block.isConnected) {
          block.remove();
          setInlineHidden(false);
        }
      }),
    );
    if (layers.length) {
      anchor.classList.add('tcl-overlay-host');
    }
    for (const layer of layers) {
      const image = enlargedEmoteImage(layer, (unavailable) => unavailable.remove());
      image.classList.add('tcl-emote-layer');
      anchor.append(image);
    }
    block.append(anchor);
    setInlineHidden(true);
    container.append(this.changes.mark(block));
  }

  private inlineEmote(emote: Emote): HTMLAnchorElement {
    const anchor = this.emoteAnchor(emote);
    const image = emoteImage(emote, this.settings.animatedEmotes);
    image.addEventListener(
      'error',
      () => {
        anchor.classList.remove('tcl-emote');
        anchor.removeAttribute('role');
        anchor.removeAttribute('aria-expanded');
        image.replaceWith(document.createTextNode(emote.code));
      },
      { once: true },
    );
    anchor.append(image);
    const composition = { base: image, host: anchor, inlineAnchor: anchor, layers: [] };
    this.currentEmote = composition;
    this.selectGiantEmote(composition, emote);
    return anchor;
  }

  private emoteAnchor(emote: Emote): HTMLAnchorElement {
    const anchor = link('', emote.page);
    anchor.className = 'tcl-emote';
    this.bindEmotePreview?.(anchor, emote, this.settings.animatedEmotes);
    return anchor;
  }

  private addOverlay(composition: EmoteComposition, emote: Emote): void {
    const image = emoteImage(emote, this.settings.animatedEmotes);
    image.classList.add('tcl-emote-layer');
    image.addEventListener('error', () => image.remove(), { once: true });
    this.changes.overlay(composition.host, image);
    composition.layers.push(image);
    this.selectGiantEmote(composition, emote);
  }

  private selectGiantEmote(composition: EmoteComposition, emote: Emote): void {
    if (emote.provider === 'sevenTV') {
      this.lastSevenTV = { composition, emote };
    }
  }

  private addPreview(anchor: HTMLAnchorElement, target: URL): void {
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
    this.previews.add({ target, image }, { anchor, mode, changes: this.changes });
  }
}
