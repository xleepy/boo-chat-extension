import { BODY, ROW } from '@/shared/lib/twitch';
import type { TooltipContent } from '../ui/chat-tooltip';

const REPLY_LINE = '.reply-line, [class*="reply-line--"], .chat-line__reply';
const REPLY_AUTHOR = /^\s*[^@]*(@[\da-z_]{1,25})\s*[:：]\s*([\s\S]*)$/i;
const CONTROL = 'button, a[href], [role="button"], [tabindex]';
export const REPLY_HINT = '[data-tcl-reply-hint]';

type ReplyContent = Extract<TooltipContent, { kind: 'reply' }>;

interface ReplyHint {
  label: HTMLElement;
  trigger: HTMLElement;
  visibleText: string;
  title: string | null;
  ownsTitle: boolean;
  addedTabIndex: boolean;
}

function findLabel(row: HTMLElement, previous: ReplyHint | undefined): HTMLElement | undefined {
  const quote = row.querySelector<HTMLElement>(REPLY_LINE);
  if (quote?.closest(ROW) === row) {
    if (quote.matches('p')) {
      return quote;
    }
    return quote.querySelector<HTMLElement>('p') ?? quote;
  }
  // Some Twitch rows only mark the reply with the quoted paragraph's title.
  const titled = Array.from(row.querySelectorAll<HTMLElement>('p[title]')).find(
    (element) =>
      element.closest(ROW) === row && !element.closest(BODY) && REPLY_AUTHOR.test(element.title),
  );
  if (titled) {
    return titled;
  }
  if (previous?.label.closest(ROW) === row) {
    return previous.label;
  }
}

export class ReplyHints {
  private readonly byRow = new Map<HTMLElement, ReplyHint>();
  private readonly byTrigger = new WeakMap<HTMLElement, ReplyHint>();

  update(row: HTMLElement, visible: boolean): void {
    const previous = this.byRow.get(row);
    const label = visible ? findLabel(row, previous) : undefined;
    const visibleText = label?.textContent?.trim() ?? '';
    const nativeTitle = label?.getAttribute('title');
    let title = nativeTitle || null;
    if (label?.matches('button, a[href], [role="button"]') && title && !REPLY_AUTHOR.test(title)) {
      title = null;
    }
    if (!label || (!title && !visibleText)) {
      this.remove(row);
      return;
    }

    let hint = previous;
    if (hint?.label !== label) {
      this.remove(row);
      const control = label.closest<HTMLElement>(CONTROL);
      let trigger = label;
      if (control?.closest(ROW) === row && control !== row) {
        trigger = control;
      }
      const addedTabIndex = !trigger.hasAttribute('tabindex') && trigger.tabIndex < 0;
      if (addedTabIndex) {
        trigger.tabIndex = 0;
      }
      trigger.setAttribute('data-tcl-reply-hint', '');
      hint = { label, trigger, visibleText, title, ownsTitle: false, addedTabIndex };
      this.byRow.set(row, hint);
      this.byTrigger.set(trigger, hint);
    } else {
      if (nativeTitle !== '' || visibleText !== hint.visibleText) {
        hint.title = title;
      }
      hint.visibleText = visibleText;
    }
    if (title !== null) {
      // An empty title also masks an ancestor's tooltip while pointing at the quote.
      label.title = '';
      hint.ownsTitle = true;
    }
  }

  content(trigger: HTMLElement): ReplyContent | undefined {
    const hint = this.byTrigger.get(trigger);
    if (!hint) {
      return;
    }
    const text = hint.title?.trim() || hint.visibleText;
    const match = REPLY_AUTHOR.exec(text);
    if (match?.[2]) {
      return { kind: 'reply', author: match[1], text: match[2] };
    }
    return { kind: 'reply', text };
  }

  remove(row: HTMLElement): void {
    const hint = this.byRow.get(row);
    if (!hint) {
      return;
    }
    const { label, trigger, title, ownsTitle, addedTabIndex } = hint;
    if (ownsTitle && label.getAttribute('title') === '') {
      if (title === null) {
        label.removeAttribute('title');
      } else {
        label.title = title;
      }
    }
    if (addedTabIndex && trigger.getAttribute('tabindex') === '0') {
      trigger.removeAttribute('tabindex');
    }
    trigger.removeAttribute('data-tcl-reply-hint');
    this.byRow.delete(row);
    this.byTrigger.delete(trigger);
  }
}
