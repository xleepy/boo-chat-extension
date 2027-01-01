import type { Emote, EmoteThumbnail } from '@/entities/emote';
import { emoteImage, largeEmoteImage } from '@/entities/emote';
import type { Settings } from '@/entities/settings';
import type { MessagePreviews } from '@/features/link-previews';
import { externalLink } from '../lib/external-link';
import { normalizeMessageText, REPEAT_MARKER } from '../lib/message-source';
import type { ChatTooltips } from './chat-tooltips';

function webUrl(text: string): URL | undefined {
  let address = text;
  if (/^www\./i.test(text)) {
    address = 'https://' + text;
  }
  if (!/^https?:\/\/\S+$/i.test(address)) {
    return;
  }
  const url = URL.parse(address);
  if (!url || !url.hostname) {
    return;
  }
  if (url.username || url.password) {
    return;
  }
  return url;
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
    if (hidden) {
      this.hidden.add(element);
    } else {
      this.hidden.delete(element);
    }
  }

  // Twitch can replace every class on a source while its replacement is still visible.
  restoreHiddenClass(element: Element): void {
    if (this.hidden.has(element) && !element.classList.contains('tcl-source-hidden')) {
      element.classList.add('tcl-source-hidden');
    }
  }

  overlay(host: Element, image: HTMLImageElement): void {
    this.overlayHosts.add(host);
    host.classList.add('tcl-overlay-host');
    host.append(this.mark(image));
  }

  clear(): void {
    for (const element of this.added) {
      element.remove();
    }
    for (const element of this.hidden) {
      element.classList.remove('tcl-source-hidden');
    }
    for (const element of this.overlayHosts) {
      element.classList.remove('tcl-overlay-host');
    }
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

type ChatWord = Word & ({ emote: Emote } | { url: URL });

type BracketBalance = Record<string, number>;

const bracketPairs = new Map([
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
]);
const leadingPunctuation = new Set([...bracketPairs.keys(), ...`"'<«“‘`]);
const emptyBracketBalance: Readonly<BracketBalance> = Object.fromEntries(
  bracketPairs.values().map((closing) => [closing, 0]),
);

// Each balance is the number of closing brackets minus the number of matching openings.
function countBracketBalance(text: string): BracketBalance {
  const balance = { ...emptyBracketBalance };
  for (const char of text) {
    const closing = bracketPairs.get(char);
    if (closing) {
      balance[closing]--;
    } else if (char in balance) {
      balance[char]++;
    }
  }
  return balance;
}

function splitPunctuation(token: string): Word {
  let start = 0;
  while (token[start] === REPEAT_MARKER || leadingPunctuation.has(token[start])) {
    start++;
  }
  let end = token.length;
  let balance: BracketBalance | undefined;
  while (end > start) {
    const last = token[end - 1];
    if (last in emptyBracketBalance) {
      // Scan the word only once, and only if its suffix contains a bracket.
      balance ??= countBracketBalance(token.slice(start, end));
      if (balance[last] <= 0) {
        break;
      }
      balance[last]--;
    } else if (last !== REPEAT_MARKER && !/[.,!*;:?"'>»”’]/u.test(last)) {
      break;
    }
    end--;
  }
  return {
    prefix: token.slice(0, start),
    content: token.slice(start, end),
    suffix: token.slice(end),
  };
}

function parseChatWord(token: string, emotes: ReadonlyMap<string, Emote>): ChatWord | undefined {
  const code = normalizeMessageText(token);
  const exact = emotes.get(code);
  const word = exact ? { prefix: '', content: code, suffix: '' } : splitPunctuation(code);
  const url = webUrl(word.content);
  if (url) {
    // The address is normalized, but the label and surrounding punctuation belong to Twitch.
    const label = token === code ? word : splitPunctuation(token);
    return { ...label, url };
  }
  const emote = exact ?? emotes.get(word.content);
  if (emote) {
    return { ...word, emote };
  }
}

interface EmoteComposition {
  base: HTMLImageElement;
  host: HTMLElement;
  source?: Emote;
  layers: { image: HTMLImageElement; source: Emote }[];
}

function nativeThumbnail(image: HTMLImageElement): EmoteThumbnail {
  return {
    code: image.alt,
    image: image.currentSrc || image.src,
    width: Number(image.getAttribute('width')) || image.width || 28,
    height: Number(image.getAttribute('height')) || image.height || 28,
  };
}

function nativeEmoteControl(image: HTMLImageElement, body: HTMLElement): HTMLElement {
  // The emote name can be a non-interactive span inside Twitch's focusable button.
  const button = image.closest('button');
  if (button && body.contains(button)) {
    return button;
  }
  const control = image.closest<HTMLElement>(
    '.chat-line__message--emote-button, [data-test-selector="emote-button"], [data-a-target="emote-name"]:not(img)',
  );
  return control && body.contains(control) ? control : image;
}

export class MessageRenderer {
  private currentEmote?: EmoteComposition;
  private lastSevenTV?: { emote: Emote; composition: EmoteComposition };

  constructor(
    private readonly settings: Settings,
    private readonly emotes: ReadonlyMap<string, Emote>,
    private readonly changes: MessageChanges,
    private readonly previews: MessagePreviews,
    private readonly tooltips?: Pick<ChatTooltips, 'bindEmote' | 'unbindEmote'>,
  ) {}

  renderPart(part: HTMLElement): void {
    if (part instanceof HTMLAnchorElement) {
      return this.existingLink(part);
    }
    if (part instanceof HTMLImageElement) {
      return this.nativeEmote(part);
    }
    const text = part.textContent;
    if (text) {
      this.fragment(part, text);
    }
  }

  private nativeEmote(image: HTMLImageElement): void {
    const host = image.parentElement;
    if (!host) {
      this.currentEmote = undefined;
      return;
    }
    this.currentEmote = { base: image, host, layers: [] };
  }

  private existingLink(anchor: HTMLAnchorElement): void {
    this.currentEmote = undefined;
    const url = webUrl(anchor.href);
    if (url) {
      this.addPreview(anchor, url);
    }
  }

  private fragment(source: HTMLElement, text: string): void {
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

      const word = parseChatWord(token, this.emotes);
      if (!word) {
        plainText += whitespace + token;
        whitespace = '';
        this.currentEmote = undefined;
        continue;
      }

      replacement ??= document.createElement('span');
      replacement.append(plainText);
      plainText = '';
      this.appendWord(replacement, word, whitespace);
      replacement.append(word.suffix);
      if (word.suffix) {
        this.currentEmote = undefined;
      }
      whitespace = '';
    }

    if (!replacement) {
      return;
    }
    replacement.append(plainText + whitespace);
    this.changes.setHidden(source, true);
    this.changes.insertAfter(source, replacement);
  }

  private appendWord(parent: HTMLElement, word: ChatWord, whitespace: string): void {
    if ('url' in word) {
      const anchor = externalLink(word.content, word.url.href);
      anchor.className = 'tcl-chat-link';
      parent.append(whitespace + word.prefix, anchor);
      this.addPreview(anchor, word.url);
      this.currentEmote = undefined;
      return;
    }
    if (this.currentEmote && word.emote.overlay && this.settings.zeroWidth && !word.prefix) {
      this.addOverlay(this.currentEmote, word.emote);
      return;
    }
    parent.append(whitespace + word.prefix, this.inlineEmote(word.emote));
  }

  showGiantEmote(body: HTMLElement): void {
    const selection = this.lastSevenTV;
    const container = body.parentElement;
    if (!selection || !container) {
      return;
    }

    const { emote, composition } = selection;
    const { base, layers, source, host } = composition;
    const inline = source ? host : nativeEmoteControl(base, body);
    const animated = this.settings.animatedEmotes;
    const setInlineHidden = (hidden: boolean) => {
      this.changes.setHidden(inline, hidden);
      for (const { image } of layers) {
        this.changes.setHidden(image, hidden);
      }
    };
    const block = document.createElement('span');
    block.className = 'tcl-giant-emote';
    const anchor = this.emoteAnchor(emote);
    if (base.alt !== emote.code) {
      anchor.setAttribute('aria-label', emote.code);
    }
    anchor.append(
      largeEmoteImage(source ?? nativeThumbnail(base), animated, () => {
        if (block.isConnected) {
          setInlineHidden(false);
          this.tooltips?.unbindEmote(anchor, inline);
          block.remove();
        }
      }),
    );
    if (layers.length) {
      anchor.classList.add('tcl-overlay-host');
    }
    for (const layer of layers) {
      const image = largeEmoteImage(layer.source, animated, (unavailable) => unavailable.remove());
      image.classList.add('tcl-emote-layer');
      anchor.append(image);
    }
    block.append(anchor);
    setInlineHidden(true);
    container.append(this.changes.mark(block));
  }

  private inlineEmote(emote: Emote): HTMLAnchorElement {
    const anchor = this.emoteAnchor(emote);
    const { tooltips } = this;
    const image = emoteImage(emote, this.settings.animatedEmotes);
    image.addEventListener(
      'error',
      () => {
        anchor.classList.remove('tcl-emote');
        image.replaceWith(document.createTextNode(emote.code));
        tooltips?.unbindEmote(anchor);
      },
      { once: true },
    );
    anchor.append(image);
    const composition = { base: image, host: anchor, source: emote, layers: [] };
    this.currentEmote = composition;
    this.selectGiantEmote(composition, emote);
    return anchor;
  }

  private emoteAnchor(emote: Emote): HTMLAnchorElement {
    const anchor = externalLink('', emote.page);
    anchor.className = 'tcl-emote';
    this.tooltips?.bindEmote(anchor, emote, this.settings.animatedEmotes);
    return anchor;
  }

  private addOverlay(composition: EmoteComposition, emote: Emote): void {
    const image = emoteImage(emote, this.settings.animatedEmotes);
    image.classList.add('tcl-emote-layer');
    image.addEventListener('error', () => image.remove(), { once: true });
    this.changes.overlay(composition.host, image);
    // The giant emote selected earlier in this message needs any later overlays
    // on the same composition, even when they come from another provider.
    composition.layers.push({ image, source: emote });
    this.selectGiantEmote(composition, emote);
  }

  private selectGiantEmote(composition: EmoteComposition, emote: Emote): void {
    if (emote.provider === 'sevenTV') {
      this.lastSevenTV = { composition, emote };
    }
  }

  private addPreview(anchor: HTMLAnchorElement, target: URL): void {
    this.previews.add(target, { anchor, mode: this.settings.mediaMode, changes: this.changes });
  }
}
