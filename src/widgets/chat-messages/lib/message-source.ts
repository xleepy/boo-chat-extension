import { BODY, NATIVE_EMOTE, NATIVE_GIF, NOTICE, ROW, TEXT } from '@/shared/lib/twitch';
import { USERNAME } from './chat-author';
import type { MessageText } from './filters';

export const OWNED = '.tcl-owned';
// Twitch can append a combining grapheme joiner to a repeated message.
export const REPEAT_MARKER = '\u034f';
const CHAT_LINK = 'a.link-fragment, a[data-a-target="chat-message-link"]';
const PART = [TEXT, NATIVE_EMOTE, CHAT_LINK, ':is(' + BODY + ') a'].join(', ');
const BADGE_IMAGE = 'img.chat-badge, [data-a-target="chat-badge"] img';

// Ignore changes made by Boo's controls and ordinary emote resolution changes.
export function chatMutationTarget(record: MutationRecord): Element | null {
  // The chat also observes control discovery outside message rows.
  if (record.attributeName === 'data-test-selector') {
    return null;
  }
  const target = record.target instanceof Element ? record.target : record.target.parentElement;
  if (!target || target.closest(OWNED)) {
    return null;
  }
  // Badge filters depend on alt. Changing a badge image does not change the message.
  if (record.attributeName === 'src' && target.matches(BADGE_IMAGE) && !target.closest(BODY)) {
    return null;
  }
  if (record.attributeName === 'srcset' && !target.matches(NATIVE_GIF)) {
    return null;
  }
  if (record.attributeName === 'title' && target.getAttribute('title') === '') {
    return null;
  }
  if (record.type === 'childList') {
    const changed = [...record.addedNodes, ...record.removedNodes];
    if (changed.length && changed.every((node) => node instanceof Element && node.matches(OWNED))) {
      return null;
    }
  }
  return target;
}

function messageParts(row: HTMLElement, body: HTMLElement | null): HTMLElement[] {
  const parts = Array.from((body ?? row).querySelectorAll<HTMLElement>(PART)).filter((part) => {
    if (part.closest(ROW) !== row) {
      return false;
    }
    if (part.closest(OWNED) || part.closest(NOTICE)) {
      return false;
    }
    const anchor = part.closest('a');
    if (anchor && anchor !== part) {
      return false;
    }
    // Mention and badge links are Twitch UI, even when rendered in the message.
    if (part instanceof HTMLAnchorElement) {
      return (
        part.matches(CHAT_LINK) || /^(?:https?:\/\/|www\.)/i.test(part.textContent?.trim() ?? '')
      );
    }
    return !part.querySelector(PART);
  });
  if (parts.length || body?.childElementCount !== 0) {
    return parts;
  }
  if (body.textContent) {
    parts.push(body);
  }
  return parts;
}

function originalBodyText(
  body: HTMLElement,
  omittedImages?: ReadonlySet<HTMLImageElement>,
): string {
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!(node instanceof Element)) {
        return NodeFilter.FILTER_ACCEPT;
      }
      if (node.matches(OWNED + ', ' + NOTICE + ', [role="tooltip"]')) {
        return NodeFilter.FILTER_REJECT;
      }
      if (node instanceof HTMLImageElement || node instanceof HTMLBRElement) {
        return NodeFilter.FILTER_ACCEPT;
      }
      return NodeFilter.FILTER_SKIP;
    },
  });
  let text = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof HTMLImageElement) {
      if (!omittedImages?.has(node)) {
        text += node.alt;
      }
    } else if (node instanceof HTMLBRElement) {
      text += '\n';
    } else {
      text += node.textContent ?? '';
    }
  }
  return text;
}

export function normalizeMessageText(text: string): string {
  return text.trim().replaceAll(REPEAT_MARKER, '');
}

function messagePartText(part: HTMLElement): string {
  if (part instanceof HTMLImageElement) {
    return part.alt;
  }
  return part.textContent ?? '';
}

export interface MessageSource {
  row: HTMLElement;
  body: HTMLElement | null;
  notice: HTMLElement | null;
  parts: HTMLElement[];
  message: MessageText;
}

export function readMessage(row: HTMLElement, body: HTMLElement | null): MessageSource {
  const notice = row.querySelector<HTMLElement>(NOTICE);
  const parts = messageParts(row, body);
  const author = row.querySelector<HTMLElement>(USERNAME);
  const text = body ? originalBodyText(body) : parts.map(messagePartText).join('');
  const message = {
    text: normalizeMessageText(text),
    user: row.dataset.aUser ?? author?.dataset.aUser ?? author?.textContent?.trim() ?? '',
    badges: Array.from(row.querySelectorAll<HTMLImageElement>(BADGE_IMAGE), (badge) => badge.alt),
  };
  return { row, body, notice, parts, message };
}

export function readNativeGifs(row: HTMLElement, body: HTMLElement) {
  const images = new Set(
    [...body.querySelectorAll<HTMLImageElement>(NATIVE_GIF)].filter(
      (image) => image.closest(ROW) === row && !image.closest(OWNED),
    ),
  );
  if (!images.size) {
    return;
  }
  // GIF descriptions can change independently of the message and its source images.
  const text = normalizeMessageText(originalBodyText(body, images));
  return { images, text };
}
