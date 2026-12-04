import { emoteProviderNames, largeEmoteImage } from '@/entities/emote';
import type { Emote } from '@/entities/emote';

export type TooltipContent =
  | { kind: 'copy'; text: string }
  | { kind: 'reply'; author?: string; text: string }
  | { kind: 'emote'; emote: Emote; animated: boolean };

export const TOOLTIP_ID = 'tcl-chat-tooltip';

function renderEmote(
  body: HTMLDivElement,
  { emote, animated }: Extract<TooltipContent, { kind: 'emote' }>,
): void {
  const preview = document.createElement('div');
  preview.className = 'tcl-chat-tooltip-image';
  const image = largeEmoteImage(emote, animated, (unavailable) => {
    unavailable.remove();
    preview.hidden = true;
  });
  image.alt = '';
  preview.append(image);
  const name = document.createElement('strong');
  name.className = 'tcl-chat-tooltip-name';
  name.textContent = emote.code;
  const provider = document.createElement('span');
  provider.className = 'tcl-chat-tooltip-provider';
  provider.textContent = emoteProviderNames[emote.provider];
  body.replaceChildren(preview, name, provider);
}

export class ChatTooltip {
  readonly element = document.createElement('div');
  private readonly body = document.createElement('div');

  constructor() {
    this.element.id = TOOLTIP_ID;
    this.element.className = 'tcl-chat-tooltip tcl-owned';
    this.element.dir = 'auto';
    this.body.className = 'tcl-chat-tooltip-body';
    this.element.append(this.body);
  }

  show(content: TooltipContent): void {
    this.element.dataset.kind = content.kind;
    if (content.kind === 'emote') {
      this.element.setAttribute('role', 'group');
      renderEmote(this.body, content);
    } else {
      this.element.setAttribute('role', 'tooltip');
      this.body.textContent = content.text;
      if (content.kind === 'reply' && content.author) {
        const author = document.createElement('strong');
        author.className = 'tcl-chat-tooltip-author';
        author.textContent = content.author;
        this.body.prepend(author);
      }
    }
    if (!this.element.isConnected) {
      document.body.append(this.element);
    }
  }

  hide(): void {
    this.element.remove();
    this.body.replaceChildren();
  }

  position(anchor: HTMLElement, chat: HTMLElement): boolean {
    const target = anchor.getBoundingClientRect();
    const frame = chat.getBoundingClientRect();
    const inset = 6;
    const gap = 8;
    const left = Math.max(inset, frame.left + inset);
    const right = Math.min(document.documentElement.clientWidth, frame.right) - inset;
    const top = Math.max(inset, frame.top + inset);
    const bottom = Math.min(window.innerHeight, frame.bottom) - inset;
    if (
      right - left < 28 ||
      !target.width ||
      !target.height ||
      target.right < left ||
      target.left > right ||
      target.bottom < top ||
      target.top > bottom
    ) {
      return false;
    }

    this.element.style.maxWidth = `${right - left}px`;
    this.body.style.maxHeight = '';
    const above = target.top - top - gap;
    const below = bottom - target.bottom - gap;
    const height = this.element.offsetHeight;
    const preferBelow = this.element.dataset.kind === 'emote';
    const placeBelow = (below >= height && preferBelow) || (above < height && below >= above);
    const availableHeight = placeBelow ? below : above;
    if (availableHeight < 28) {
      return false;
    }
    this.body.style.maxHeight = `${availableHeight - 2}px`;
    const width = this.element.offsetWidth;
    const center = target.left + target.width / 2;
    const x = Math.max(left, Math.min(center - width / 2, right - width));
    const y = placeBelow ? target.bottom + gap : target.top - gap - this.element.offsetHeight;
    this.element.dataset.side = placeBelow ? 'below' : 'above';
    this.element.style.left = `${x}px`;
    this.element.style.top = `${y}px`;
    this.element.style.setProperty(
      '--tcl-tooltip-arrow-x',
      `${Math.max(10, Math.min(center - x, width - 10))}px`,
    );
    return true;
  }
}
