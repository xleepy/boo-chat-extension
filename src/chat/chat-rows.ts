import { currentLocale } from '../shared/i18n';
import type { Emote } from '../emotes/emotes';
import type { SettingKey, Settings } from '../settings/settings';
import { BODY, NATIVE_EMOTE, NATIVE_GIF, NOTICE, ROW, TEXT } from '../twitch/twitch-dom';
import { matchRule, readRules } from './filters';
import type { MessageText } from './filters';
import { MessagePreviews } from './link-previews';
import type { CreatePreviewRenderer } from './link-previews';
import { MessageChanges, MessageRenderer } from './message-content';

export const OWNED = '.tcl-owned';
const CHAT_LINK = 'a.link-fragment, a[data-a-target="chat-message-link"]';
const PART = [TEXT, NATIVE_EMOTE, CHAT_LINK, ':is(' + BODY + ') a'].join(', ');
const BADGE_IMAGE = 'img.chat-badge, [data-a-target="chat-badge"] img';
const USERNAME = '.chat-author__display-name, [data-a-target="chat-message-username"]';
const FRAME_BUDGET = 7;

const behaviorKeys: ReadonlySet<SettingKey> = new Set([
  'animatedEmotes', 'zeroWidth', 'mediaMode', 'hideNativeGifs',
  'copyMessages', 'deletedMode', 'hideRules', 'highlightRules', 'showLocalizedNames',
]);

interface RowState {
  readonly changes: MessageChanges;
  readonly previews: MessagePreviews;
  previewMessage?: MessageText;
  snapshot?: MessageText;
}

interface RowRenderContext {
  settings: Settings;
  emotes: ReadonlyMap<string, Emote>;
  channelLogin?: string;
}

function messageParts(row: HTMLElement, body: HTMLElement | null): HTMLElement[] {
  const parts = Array.from((body ?? row).querySelectorAll<HTMLElement>(PART)).filter(part => {
    if (part.closest(ROW) !== row || part.closest(OWNED) || part.closest(NOTICE)) return false;
    const anchor = part.closest('a');
    if (anchor && anchor !== part) return false;
    // Mention and badge links are Twitch UI, even when rendered in the message.
    if (part instanceof HTMLAnchorElement) {
      return part.matches(CHAT_LINK) || /^(?:https?:\/\/|www\.)/i.test(part.textContent?.trim() ?? '');
    }
    return !part.querySelector(PART);
  });
  if (!parts.length && body?.childElementCount === 0 && body.textContent) parts.push(body);
  return parts;
}

function originalBodyText(body: HTMLElement): string {
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!(node instanceof Element)) return NodeFilter.FILTER_ACCEPT;
      if (node.matches(OWNED + ', ' + NOTICE + ', [role="tooltip"]')) return NodeFilter.FILTER_REJECT;
      return node instanceof HTMLImageElement || node instanceof HTMLBRElement
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP;
    },
  });
  let text = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof HTMLImageElement) text += node.alt;
    else if (node instanceof HTMLBRElement) text += '\n';
    else text += node.textContent ?? '';
  }
  return text;
}

function messageInfo(row: HTMLElement, body: HTMLElement | null, parts: HTMLElement[]): MessageText {
  const author = row.querySelector<HTMLElement>(USERNAME);
  const text = body ? originalBodyText(body) : parts.map(part =>
    part instanceof HTMLImageElement ? part.alt : part.textContent ?? '').join('');
  return {
    text: text.trim().replace(/\u034f/g, ''),
    user: row.dataset.aUser ?? author?.dataset.aUser ?? author?.textContent?.trim() ?? '',
    badges: Array.from(row.querySelectorAll<HTMLImageElement>(BADGE_IMAGE), badge => badge.alt),
  };
}

function addCopyButton(row: HTMLElement, text: string, changes: MessageChanges): void {
  const action = document.createElement('span');
  action.className = 'tcl-copy-action';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tcl-copy';
  const icon = document.createElement('span');
  icon.className = 'tcl-copy-icon';
  icon.setAttribute('aria-hidden', 'true');
  const status = document.createElement('span');
  status.className = 'tcl-copy-status';
  status.setAttribute('role', 'status');
  let feedback: 'chatCopied' | 'chatCopyFailed' | undefined;

  function refreshFeedback(): void {
    const { message } = currentLocale;
    status.textContent = feedback ? message(feedback) : '';
    button.title = status.textContent || message('chatCopy');
  }

  changes.localize(() => {
    action.lang = currentLocale.language;
    button.setAttribute('aria-label', currentLocale.message('chatCopy'));
    refreshFeedback();
  });

  function resetFeedback(): void {
    feedback = undefined;
    icon.textContent = '';
    refreshFeedback();
  }

  button.addEventListener('pointerenter', resetFeedback);
  button.addEventListener('focus', resetFeedback);
  button.addEventListener('click', async event => {
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      icon.textContent = '✓';
      feedback = 'chatCopied';
    } catch {
      icon.textContent = '!';
      feedback = 'chatCopyFailed';
    }
    refreshFeedback();
  });
  button.append(icon);
  action.append(button, status);
  const nativeActions = row.querySelector(':scope > * > .chat-line__message-container + .chat-line__icons');
  changes.mark(action);
  if (nativeActions) {
    nativeActions.prepend(action);
    return;
  }
  row.append(action);
}

function addGifToggle(image: HTMLImageElement, changes: MessageChanges): void {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tcl-native-gif-toggle';
  if (image.alt) {
    button.textContent = image.alt;
  } else {
    changes.localize(() => {
      button.textContent = currentLocale.message('chatShowGif');
      button.lang = currentLocale.language;
    });
  }
  button.setAttribute('aria-expanded', 'false');
  let expanded = false;
  button.addEventListener('click', () => {
    expanded = !expanded;
    button.setAttribute('aria-expanded', String(expanded));
    changes.setHidden(image, !expanded);
  });

  changes.setHidden(image, true);
  changes.insertAfter(image.closest('a, button') ?? image, button);
}

function showLogin(row: HTMLElement, changes: MessageChanges): void {
  const name = row.querySelector<HTMLElement>('.chat-author__display-name');
  const login = row.querySelector<HTMLElement>('.chat-author__intl-login');
  if (!name || !login?.textContent) return;

  const replacement = document.createElement('span');
  replacement.className = 'tcl-login';
  replacement.textContent = login.textContent.replace(/[()]/g, '').trim();
  replacement.style.color = name.style.color;
  changes.setHidden(name, true);
  changes.setHidden(login, true);
  changes.insertAfter(name, replacement);
}

export function isOwnMutation(record: MutationRecord): boolean {
  const target = record.target instanceof Element ? record.target : record.target.parentElement;
  if (target?.closest(OWNED)) return true;
  if (record.type !== 'childList') return false;

  const changed = [...record.addedNodes, ...record.removedNodes];
  return changed.length > 0 && changed.every(node => node instanceof Element && node.matches(OWNED));
}

export class ChatRows {
  private root?: HTMLElement;
  private readonly rowStates = new Map<HTMLElement, RowState>();
  private readonly queue = new Set<HTMLElement>();
  private previewSites: ReadonlySet<string> = new Set();
  private readonly isPreviewSiteAllowed = (site: string): boolean => this.previewSites.has(site);
  private frame = 0;
  private hideRules = readRules('');
  private highlightRules = readRules('');

  constructor(
    private readonly context: () => RowRenderContext,
    private readonly createPreviewRenderer?: CreatePreviewRenderer,
  ) {}

  mount(root: HTMLElement | undefined): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    for (const row of this.rowStates.keys()) {
      this.releaseRow(row);
    }
    this.queue.clear();
    this.root = root;
  }

  updatePreviewSites(sites: ReadonlySet<string>): void {
    this.previewSites = sites;
    for (const { previews } of this.rowStates.values()) {
      previews.sync();
    }
  }

  refreshLabels(): void {
    for (const { changes, previews } of this.rowStates.values()) {
      changes.refreshLabels();
      previews.sync();
    }
  }

  releaseRemoved(container: Element): void {
    if (this.root?.contains(container)) {
      return;
    }
    if (container instanceof HTMLElement) {
      this.releaseRow(container);
    }
    for (const row of container.querySelectorAll<HTMLElement>(ROW)) {
      this.releaseRow(row);
    }
  }

  updateSettings(patch: Partial<Settings>): void {
    if (patch.hideRules !== undefined) this.hideRules = readRules(patch.hideRules);
    if (patch.highlightRules !== undefined) this.highlightRules = readRules(patch.highlightRules);
    const keys = Object.keys(patch) as SettingKey[];
    if (keys.some(key => behaviorKeys.has(key))) this.invalidate();
  }

  enqueue(row: HTMLElement): void {
    this.queue.add(row);
    this.requestFrame();
  }

  enqueueWithin(container: ParentNode): void {
    for (const row of container.querySelectorAll<HTMLElement>(ROW)) this.queue.add(row);
    this.requestFrame();
  }

  invalidate(): void {
    if (this.root) this.enqueueWithin(this.root);
  }

  private requestFrame(): void {
    if (!this.frame && this.queue.size) this.frame = requestAnimationFrame(() => this.flushRows());
  }

  private flushRows(): void {
    this.frame = 0;
    const deadline = performance.now() + FRAME_BUDGET;
    const context = this.context();
    for (const row of this.queue) {
      this.queue.delete(row);
      if (this.root?.contains(row)) this.renderRow(row, context);
      if (performance.now() >= deadline) break;
    }
    this.requestFrame();
  }

  private clearRow(row: HTMLElement): void {
    this.rowStates.get(row)?.changes.clear();
    row.classList.remove('tcl-row-hidden', 'tcl-row-deleted', 'tcl-row-highlighted');
    row.style.removeProperty('--tcl-line-highlight');
  }

  private releaseRow(row: HTMLElement): void {
    const state = this.rowStates.get(row);
    if (state) {
      this.clearRow(row);
      state.previews.clear();
      this.rowStates.delete(row);
    }
    this.queue.delete(row);
  }

  private renderRow(row: HTMLElement, context: RowRenderContext): void {
    this.clearRow(row);
    const state = this.rowStates.get(row) ?? {
      changes: new MessageChanges(),
      previews: new MessagePreviews(this.isPreviewSiteAllowed, this.createPreviewRenderer),
    };
    this.rowStates.set(row, state);
    try {
      this.renderMessage(row, state, context);
    } finally {
      state.previews.finish();
    }
  }

  private renderMessage(row: HTMLElement, state: RowState, { settings, emotes, channelLogin }: RowRenderContext): void {
    const { changes, previews } = state;
    const body = row.querySelector<HTMLElement>(BODY);
    const notice = row.querySelector<HTMLElement>(NOTICE);
    const parts = messageParts(row, body);
    const message = messageInfo(row, body, parts);
    if (!notice && message.text) state.snapshot = message;
    const saved = notice && state.snapshot?.user === message.user ? state.snapshot : undefined;
    const showDeleted = settings.deletedMode === 'show' || settings.deletedMode === 'highlight';
    const display = showDeleted && saved && !message.text ? saved : message;
    if (state.previewMessage?.text !== display.text || state.previewMessage.user !== display.user) {
      previews.clear();
      state.previewMessage = display;
    }

    if ((notice && settings.deletedMode === 'hide') || matchRule(this.hideRules, display, channelLogin)) {
      row.classList.add('tcl-row-hidden');
      return;
    }

    if (notice && showDeleted) row.classList.add('tcl-row-deleted');
    const highlight = matchRule(this.highlightRules, display, channelLogin);
    if (highlight || (notice && settings.deletedMode === 'highlight')) {
      row.classList.add('tcl-row-highlighted');
      if (highlight?.color) row.style.setProperty('--tcl-line-highlight', highlight.color);
    }

    const renderer = new MessageRenderer(settings, emotes, changes, previews);
    if (notice && display !== message) {
      const restored = document.createElement('span');
      restored.className = 'tcl-deleted-copy';
      const text = document.createElement('span');
      text.textContent = display.text;
      restored.append(text);
      changes.setHidden(notice, true);
      changes.insertAfter(notice, restored);
      renderer.fragment(text, display.text);
    }

    for (const part of parts) {
      if (part instanceof HTMLAnchorElement) renderer.existingLink(part);
      else if (part instanceof HTMLImageElement) renderer.nativeEmote(part);
      else if (part.textContent) renderer.fragment(part, part.textContent);
    }
    if (body && settings.hideNativeGifs) {
      for (const image of body.querySelectorAll<HTMLImageElement>(NATIVE_GIF)) {
        if (!image.closest(OWNED)) addGifToggle(image, changes);
      }
    }
    if (!settings.showLocalizedNames) showLogin(row, changes);
    if (settings.copyMessages && display.text) addCopyButton(row, display.text, changes);
  }
}
