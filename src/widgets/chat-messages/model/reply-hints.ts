import { BODY, ROW, TEXT } from '@/shared/lib/twitch';
import type { TooltipContent } from '../ui/chat-tooltip';

// Twitch highlights the viewer's name inside the quote with reply-line--mentioned.
const REPLY_LINE =
  '.reply-line, [class*="reply-line--"]:not(.reply-line--mentioned), .chat-line__reply';
const REPLY_AUTHOR = /^\s*[^@]*(@[\da-z_]{1,25})\s*[:：]\s*([\s\S]*)$/i;
const ACTION = 'button, a[href], [role="button"]';
const CONTROL = ACTION + ', [tabindex]';
export const REPLY_HINT = '[data-tcl-reply-hint]';

type ReplyContent = Extract<TooltipContent, { kind: 'reply' }>;

interface ReplyQuote {
  label: HTMLElement;
  visible: ReplyContent;
  content: ReplyContent;
  title: string | null;
  ownsTitle: boolean;
}

interface ReplyControl {
  trigger: HTMLElement;
  addedTabIndex: boolean;
}

interface ReplyHint {
  row: HTMLElement;
  quote: ReplyQuote;
  control: ReplyControl;
}

function parseReply(text: string): ReplyContent {
  const match = REPLY_AUTHOR.exec(text);
  if (match) {
    return { kind: 'reply', author: match[1], text: match[2] };
  }
  return { kind: 'reply', text };
}

function matchesMessage(visible: string, full: string): boolean {
  if (visible === full) {
    return true;
  }
  const prefix = visible.replace(/(?:…|\.\.\.)$/, '').trimEnd();
  return prefix.length > 0 && prefix !== visible && full.startsWith(prefix);
}

function replyContent(
  label: HTMLElement,
  visible: ReplyContent,
  title: string | null,
): ReplyContent {
  const text = title?.trim();
  if (!text) {
    return visible;
  }
  // With separate author and message spans, even a leading @mention belongs to the message.
  const first = label.firstElementChild;
  const separateAuthor = first?.nextElementSibling && first.textContent.trim() === visible.author;
  if (separateAuthor || (visible.author && matchesMessage(visible.text, text))) {
    return { ...visible, text };
  }
  const full = parseReply(text);
  if (full.author) {
    return full;
  }
  return { ...visible, text };
}

function savedTitle(previous: ReplyQuote, visible: ReplyContent): string | null {
  const { visible: old, content, title } = previous;
  if (old.author === visible.author && old.text === visible.text) {
    return title;
  }
  if (!title || !visible.author) {
    return null;
  }
  // Twitch can write a message-only title before replacing both the author and the excerpt.
  const message = title.trim();
  if (old.author !== visible.author && matchesMessage(old.text, message)) {
    return null;
  }
  if (matchesMessage(visible.text, message)) {
    return title;
  }
  // Older titles include a reply header. Both the author and the excerpt must still match.
  if (content.author === visible.author && matchesMessage(visible.text, content.text)) {
    return title;
  }
  return null;
}

function readQuote(label: HTMLElement, previous?: ReplyQuote): ReplyQuote {
  const visible = parseReply(label.textContent.trim());
  const suppressed =
    previous?.label === label && previous.ownsTitle && label.getAttribute('title') === '';
  let title = label.title || null;
  if (suppressed) {
    title = savedTitle(previous, visible);
  }
  if (label.matches(ACTION) && title && !REPLY_AUTHOR.test(title)) {
    title = null;
  }
  const content = replyContent(label, visible, title);
  return { label, visible, content, title, ownsTitle: suppressed || title !== null };
}

function findQuote(
  row: HTMLElement,
  read: (label: HTMLElement) => ReplyQuote,
): ReplyQuote | undefined {
  const line = row.querySelector<HTMLElement>(REPLY_LINE);
  if (line?.closest(ROW) === row) {
    return read(line.querySelector('p') ?? line);
  }

  // Twitch also renders a plain paragraph with the author in the text and only the message in title.
  for (const label of row.querySelectorAll<HTMLParagraphElement>('p[title]')) {
    if (label.closest(ROW) !== row || label.closest(BODY)) {
      continue;
    }
    // Some Twitch rows have text fragments without a message body wrapper.
    if (label.closest(TEXT) || label.querySelector(TEXT)) {
      continue;
    }
    const quote = read(label);
    if (quote.ownsTitle && quote.content.author) {
      return quote;
    }
  }
}

function restoreTitle(quote: ReplyQuote): void {
  const { label } = quote;
  if (!quote.ownsTitle || label.getAttribute('title') !== '') {
    return;
  }
  const title = savedTitle(quote, parseReply(label.textContent.trim()));
  if (title === null) {
    label.removeAttribute('title');
    return;
  }
  label.title = title;
}

function ownsTabIndex(control: ReplyControl): boolean {
  return control.addedTabIndex && control.trigger.getAttribute('tabindex') === '0';
}

function findTrigger(row: HTMLElement, label: HTMLElement, previous?: ReplyControl): HTMLElement {
  let control = label.closest<HTMLElement>(CONTROL);
  // A tabindex added by Boo must not hide a new button wrapped around the paragraph.
  if (
    previous &&
    control === previous.trigger &&
    ownsTabIndex(previous) &&
    !control.matches(ACTION)
  ) {
    control = control.parentElement?.closest<HTMLElement>(CONTROL) ?? null;
  }
  if (control && control !== row && control.closest(ROW) === row) {
    return control;
  }
  return label;
}

function bindControl(trigger: HTMLElement): ReplyControl {
  const addedTabIndex = !trigger.hasAttribute('tabindex') && trigger.tabIndex < 0;
  if (addedTabIndex) {
    trigger.tabIndex = 0;
  }
  trigger.setAttribute('data-tcl-reply-hint', '');
  return { trigger, addedTabIndex };
}

export class ReplyHints {
  private readonly byRow = new Map<HTMLElement, ReplyHint>();
  private readonly byLabel = new WeakMap<HTMLElement, ReplyHint>();
  private readonly byTrigger = new WeakMap<HTMLElement, ReplyHint>();
  private readonly hiddenLabels = new WeakMap<HTMLElement, HTMLElement>();
  private readonly readLabel = (label: HTMLElement) =>
    readQuote(label, this.byLabel.get(label)?.quote);

  update(row: HTMLElement, visible: boolean): void {
    if (!visible) {
      this.remove(row);
      // A standalone quote has no Twitch wrapper for the appearance rules to hide.
      const quote = findQuote(row, this.readLabel);
      if (quote) {
        const owner = this.byLabel.get(quote.label);
        if (owner) {
          this.remove(owner.row);
        }
        quote.label.setAttribute('data-tcl-reply-label', '');
        this.hiddenLabels.set(row, quote.label);
      }
      return;
    }
    this.releaseLabel(row);
    const quote = findQuote(row, this.readLabel);
    if (!quote || (!quote.content.author && !quote.content.text)) {
      this.remove(row);
      return;
    }

    const previous = this.claimQuote(row, quote.label);
    if (previous && previous.quote.label !== quote.label) {
      this.byLabel.delete(previous.quote.label);
      restoreTitle(previous.quote);
    }
    if (quote.ownsTitle && quote.label.title) {
      quote.label.title = '';
    }

    const trigger = findTrigger(row, quote.label, previous?.control);
    const owner = this.byTrigger.get(trigger);
    if (owner && owner !== previous) {
      // Twitch moved the button but replaced the label inside it.
      this.remove(owner.row);
    }
    const control = this.updateControl(trigger, previous?.control);
    const hint = { row, quote, control };
    this.byRow.set(row, hint);
    this.byLabel.set(quote.label, hint);
    this.byTrigger.set(trigger, hint);
  }

  content(trigger: HTMLElement): ReplyContent | undefined {
    return this.byTrigger.get(trigger)?.quote.content;
  }

  private claimQuote(row: HTMLElement, label: HTMLElement): ReplyHint | undefined {
    const hint = this.byLabel.get(label);
    if (!hint || hint.row === row) {
      return this.byRow.get(row);
    }
    // The destination may render first. Transfer the saved title and tab stop
    // before the previous row can restore them or detach the trigger.
    this.remove(row);
    this.byRow.delete(hint.row);
    return hint;
  }

  private releaseLabel(row: HTMLElement): void {
    const label = this.hiddenLabels.get(row);
    if (!label) {
      return;
    }
    this.hiddenLabels.delete(row);
    // A different row may already have claimed the same paragraph.
    const owner = label.closest<HTMLElement>(ROW);
    if (!owner || this.hiddenLabels.get(owner) !== label) {
      label.removeAttribute('data-tcl-reply-label');
    }
  }

  remove(row: HTMLElement): void {
    this.releaseLabel(row);
    const hint = this.byRow.get(row);
    if (!hint) {
      return;
    }
    restoreTitle(hint.quote);
    this.unbind(hint.control);
    this.byLabel.delete(hint.quote.label);
    this.byRow.delete(row);
  }

  private updateControl(trigger: HTMLElement, previous?: ReplyControl): ReplyControl {
    if (previous?.trigger === trigger) {
      return previous;
    }
    if (previous) {
      this.unbind(previous);
    }
    return bindControl(trigger);
  }

  private unbind(control: ReplyControl): void {
    const { trigger } = control;
    if (ownsTabIndex(control)) {
      trigger.removeAttribute('tabindex');
    }
    trigger.removeAttribute('data-tcl-reply-hint');
    this.byTrigger.delete(trigger);
  }
}
