import { emoteProviderNames, largeEmoteImage } from '@/entities/emote';
import type { Emote } from '@/entities/emote';
import { chatAuthorColor } from '../lib/chat-author';
import { externalLink } from '../lib/external-link';

export type TooltipContent =
  | { kind: 'copy'; text: string }
  | { kind: 'reply'; author?: string; text: string }
  | { kind: 'emote'; emote: Emote; animated: boolean };

export const TOOLTIP_ID = 'tcl-chat-tooltip';

function renderEmote(
  body: HTMLDivElement,
  { emote, animated }: Extract<TooltipContent, { kind: 'emote' }>,
): void {
  const preview = largeEmoteImage(emote, animated, (image) => image.remove());
  preview.alt = '';
  // The catalog can supply default dimensions until we know the actual image size.
  preview.addEventListener('load', () => {
    const ratio = preview.naturalWidth / preview.naturalHeight;
    preview.style.setProperty('--tcl-preview-ratio', String(ratio));
  });
  const name = document.createElement('strong');
  name.className = 'tcl-chat-tooltip-name';
  name.textContent = emote.code;
  const providerName = emoteProviderNames[emote.provider];
  const provider = externalLink(providerName, emote.page);
  provider.className = 'tcl-chat-tooltip-provider';
  provider.setAttribute('aria-label', providerName + ' · ' + emote.code);
  body.replaceChildren(preview, name, provider);
}

export class ChatTooltip {
  readonly element = document.createElement('div');
  private readonly body = document.createElement('div');

  constructor(private readonly chat: HTMLElement) {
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
      this.renderText(content);
    }
    if (!this.element.isConnected) {
      document.body.append(this.element);
    }
  }

  private renderText(content: Exclude<TooltipContent, { kind: 'emote' }>): void {
    this.body.textContent = content.text;
    if (content.kind !== 'reply' || !content.author) {
      return;
    }
    const author = document.createElement('strong');
    author.className = 'tcl-chat-tooltip-author';
    author.textContent = content.author;
    this.body.prepend(author);
    this.refreshAuthorColor();
  }

  refreshAuthorColor(): void {
    const author = this.body.querySelector<HTMLElement>('.tcl-chat-tooltip-author');
    if (author) {
      author.style.color = chatAuthorColor(this.chat, author.textContent.slice(1));
    }
  }

  focusEmoteLink(): void {
    this.body.querySelector<HTMLAnchorElement>('.tcl-chat-tooltip-provider')?.focus();
  }

  scrollByKey(key: string): boolean {
    const page = this.body.clientHeight;
    if (this.body.scrollHeight <= page) {
      return false;
    }
    const line = parseFloat(getComputedStyle(this.body).lineHeight);
    switch (key) {
      case 'ArrowUp':
        this.body.scrollTop -= line;
        return true;
      case 'ArrowDown':
        this.body.scrollTop += line;
        return true;
      case 'PageUp':
        this.body.scrollTop -= page;
        return true;
      case 'PageDown':
        this.body.scrollTop += page;
        return true;
      default:
        return false;
    }
  }

  hide(): void {
    this.element.remove();
    this.body.replaceChildren();
  }

  position(anchor: HTMLElement): boolean {
    const target = anchor.getBoundingClientRect();
    const frame = this.chat.getBoundingClientRect();
    const inset = 6;
    const gap = 8;
    const left = Math.max(inset, frame.left + inset);
    const right = Math.min(document.documentElement.clientWidth, frame.right) - inset;
    const top = Math.max(inset, frame.top + inset);
    const bottom = Math.min(window.innerHeight, frame.bottom) - inset;
    const availableWidth = right - left;
    if (availableWidth < 28) {
      return false;
    }
    if (!target.width || !target.height) {
      return false;
    }
    if (target.right < left || target.left > right) {
      return false;
    }
    if (target.bottom < top || target.top > bottom) {
      return false;
    }

    this.element.style.maxWidth = `${availableWidth}px`;
    const above = target.top - top - gap;
    const below = bottom - target.bottom - gap;
    // Removing maxHeight to measure the full text would reset the reader's scroll position.
    const borderHeight = this.element.offsetHeight - this.body.offsetHeight;
    const height = this.body.scrollHeight + borderHeight;
    const preferBelow = this.element.dataset.kind === 'emote';
    const emoteFitsBelow = below >= height && preferBelow;
    const useSpaceBelow = above < height && below >= above;
    let side = 'above';
    let availableHeight = above;
    if (emoteFitsBelow || useSpaceBelow) {
      side = 'below';
      availableHeight = below;
    }
    if (availableHeight < 28) {
      return false;
    }
    this.body.style.maxHeight = `${availableHeight - borderHeight}px`;
    const width = this.element.offsetWidth;
    const center = target.left + target.width / 2;
    const x = Math.max(left, Math.min(center - width / 2, right - width));
    let y: number;
    if (side === 'below') {
      y = target.bottom + gap;
    } else {
      y = target.top - gap - this.element.offsetHeight;
    }
    this.element.dataset.side = side;
    this.element.style.left = `${x}px`;
    this.element.style.top = `${y}px`;
    this.element.style.setProperty(
      '--tcl-tooltip-arrow-x',
      `${Math.max(10, Math.min(center - x, width - 10))}px`,
    );
    return true;
  }
}
