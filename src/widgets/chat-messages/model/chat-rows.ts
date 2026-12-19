import type { Emote } from '@/entities/emote';
import type { PreviewSitePurpose, PreviewSites } from '@/entities/preview-site';
import type { SettingKey, Settings } from '@/entities/settings';
import type { LocaleStore } from '@/shared/i18n';
import {
  BODY,
  NATIVE_EMOTE,
  NATIVE_GIF,
  NOTICE,
  PINNED_MESSAGE,
  ROW,
  TEXT,
  isTwitchGiantEmoteReward,
} from '@/shared/lib/twitch';
import { USERNAME } from '../lib/chat-author';
import { matchRule, readRules } from '../lib/filters';
import type { MessageText } from '../lib/filters';
import { MessagePreviews } from '@/features/link-previews';
import { ChatTooltips } from './chat-tooltips';
import { CopyActions } from './copy-actions';
import { GifToggles } from './message-actions';
import { MessageChanges, MessageRenderer } from './message-content';

export const OWNED = '.tcl-owned';
const CHAT_LINK = 'a.link-fragment, a[data-a-target="chat-message-link"]';
const PART = [TEXT, NATIVE_EMOTE, CHAT_LINK, ':is(' + BODY + ') a'].join(', ');
const BADGE_IMAGE = 'img.chat-badge, [data-a-target="chat-badge"] img';
const FRAME_BUDGET = 7;

const behaviorKeys: ReadonlySet<SettingKey> = new Set([
  'animatedEmotes',
  'zeroWidth',
  'mediaMode',
  'hideNativeGifs',
  'copyMessages',
  'showReplies',
  'deletedMode',
  'hideRules',
  'highlightRules',
  'showLocalizedNames',
]);

interface RowState {
  readonly changes: MessageChanges;
  readonly previews: MessagePreviews;
  gifs?: GifToggles;
  gifMessage?: Pick<MessageText, 'text' | 'user'>;
  previewMessage?: MessageText;
  snapshot?: MessageText;
}

interface RowRenderContext {
  settings: Settings;
  emotes: ReadonlyMap<string, Emote>;
  channelLogin?: string;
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

function normalizeMessageText(text: string): string {
  return text.trim().replace(/\u034f/g, '');
}

function messagePartText(part: HTMLElement): string {
  if (part instanceof HTMLImageElement) {
    return part.alt;
  }
  return part.textContent ?? '';
}

function messageInfo(
  row: HTMLElement,
  body: HTMLElement | null,
  parts: HTMLElement[],
): MessageText {
  const author = row.querySelector<HTMLElement>(USERNAME);
  let text: string;
  if (body) {
    text = originalBodyText(body);
  } else {
    text = parts.map(messagePartText).join('');
  }
  return {
    text: normalizeMessageText(text),
    user: row.dataset.aUser ?? author?.dataset.aUser ?? author?.textContent?.trim() ?? '',
    badges: Array.from(row.querySelectorAll<HTMLImageElement>(BADGE_IMAGE), (badge) => badge.alt),
  };
}

function showLogin(row: HTMLElement, changes: MessageChanges): void {
  const name = row.querySelector<HTMLElement>('.chat-author__display-name');
  const login = row.querySelector<HTMLElement>('.chat-author__intl-login');
  if (!name || !login?.textContent) {
    return;
  }

  const replacement = document.createElement('span');
  replacement.className = 'tcl-login';
  replacement.textContent = login.textContent.replace(/[()]/g, '').trim();
  replacement.style.color = name.style.color;
  changes.setHidden(name, true);
  changes.setHidden(login, true);
  changes.insertAfter(name, replacement);
}

// Ignore changes inside Boo's controls and insertions or removals of just those controls.
export function chatMutationTarget(record: MutationRecord): Element | null {
  let target: Element | null;
  if (record.target instanceof Element) {
    target = record.target;
  } else {
    target = record.target.parentElement;
  }
  if (!target || target.closest(OWNED)) {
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

export class ChatRows {
  private root?: HTMLElement;
  private copyActions?: CopyActions;
  private tooltips?: ChatTooltips;
  private readonly rowStates = new Map<HTMLElement, RowState>();
  private readonly queue = new Set<HTMLElement>();
  private readonly previewSites: PreviewSites = {
    image: new Set(),
    link: new Set(),
    headers: new Set(),
    background: new Set(),
  };
  private readonly isPreviewSiteAllowed = (purpose: PreviewSitePurpose, site: string): boolean =>
    this.previewSites[purpose].has(site);
  private frame = 0;
  private hideRules = readRules('');
  private highlightRules = readRules('');

  constructor(
    private readonly locale: LocaleStore,
    private readonly context: () => RowRenderContext,
  ) {}

  mount(root: HTMLElement | undefined): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    for (const row of this.rowStates.keys()) {
      this.releaseRow(row);
    }
    this.tooltips?.dispose();
    this.queue.clear();
    this.root = root;
    if (!root) {
      this.copyActions = undefined;
      this.tooltips = undefined;
      return;
    }
    this.copyActions = new CopyActions(root, this.locale);
    this.tooltips = new ChatTooltips(root);
  }

  updatePreviewSites(patch: Partial<PreviewSites>): void {
    Object.assign(this.previewSites, patch);
    for (const { previews } of this.rowStates.values()) {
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
    if (patch.showNameColors !== undefined) {
      this.tooltips?.refreshAuthorColor();
    }
    if (patch.hideRules !== undefined) {
      this.hideRules = readRules(patch.hideRules);
    }
    if (patch.highlightRules !== undefined) {
      this.highlightRules = readRules(patch.highlightRules);
    }
    const keys = Object.keys(patch) as SettingKey[];
    if (keys.some((key) => behaviorKeys.has(key))) {
      this.invalidate();
    }
  }

  enqueue(row: HTMLElement): void {
    this.queue.add(row);
    this.requestFrame();
  }

  // Twitch can add or remove a nested message role without replacing any nodes.
  updateRowBoundary(element: HTMLElement): void {
    if (!element.matches(ROW)) {
      this.releaseRow(element);
      return;
    }
    const wrapper = element.parentElement?.closest<HTMLElement>(ROW);
    if (!wrapper) {
      return;
    }
    // A prior text mutation may have queued the inner row first. Release the old
    // owner now so its cleanup cannot undo the inner row's changes after render.
    if (wrapper.querySelector(BODY)?.closest(ROW) === element) {
      this.releaseRow(wrapper);
      return;
    }
    this.enqueue(wrapper);
  }

  enqueueWithin(container: HTMLElement): void {
    if (container.matches(ROW)) {
      this.queue.add(container);
    }
    for (const row of container.querySelectorAll<HTMLElement>(ROW)) {
      this.queue.add(row);
    }
    this.requestFrame();
  }

  invalidate(): void {
    if (this.root) {
      this.enqueueWithin(this.root);
    }
  }

  updateReplyTooltip(row: HTMLElement, showReplies = this.context().settings.showReplies): void {
    if (this.rowStates.has(row)) {
      this.tooltips?.updateReply(row, showReplies && !row.classList.contains('tcl-row-hidden'));
    }
  }

  private requestFrame(): void {
    if (!this.frame && this.queue.size) {
      this.frame = requestAnimationFrame(() => this.flushRows());
    }
  }

  private flushRows(): void {
    this.frame = 0;
    const deadline = performance.now() + FRAME_BUDGET;
    const context = this.context();
    for (const row of this.queue) {
      this.queue.delete(row);
      if (this.root?.contains(row)) {
        this.renderRow(row, context);
      }
      if (performance.now() >= deadline) {
        break;
      }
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
      this.tooltips?.release(row);
      this.copyActions?.remove(row);
      this.clearRow(row);
      state.previews.clear();
      state.gifs?.clear();
      this.rowStates.delete(row);
    }
    this.queue.delete(row);
  }

  private renderRow(row: HTMLElement, context: RowRenderContext): void {
    // A pin can wrap another row. Only the closest row owns the message and its controls.
    const body = row.querySelector<HTMLElement>(BODY);
    if (body && body.closest(ROW) !== row) {
      this.releaseRow(row);
      return;
    }
    const focused = document.activeElement;
    this.clearRow(row);
    const state = this.rowStates.getOrInsertComputed(row, () => ({
      changes: new MessageChanges(),
      previews: new MessagePreviews(this.isPreviewSiteAllowed, this.locale),
    }));
    try {
      const textToCopy = this.renderMessage(row, body, state, context);
      this.copyActions?.update(row, textToCopy);
      this.updateReplyTooltip(row, context.settings.showReplies);
    } finally {
      state.previews.finish();
    }
    // Rebuilding a text fragment detaches even a reused preview. Restore only the same control.
    if (!(focused instanceof HTMLElement) || !row.contains(focused)) {
      return;
    }
    if (document.activeElement === document.body) {
      focused.focus({ preventScroll: true });
    }
  }

  private renderMessage(
    row: HTMLElement,
    body: HTMLElement | null,
    state: RowState,
    { settings, emotes, channelLogin }: RowRenderContext,
  ): string | undefined {
    const { changes, previews } = state;
    const notice = row.querySelector<HTMLElement>(NOTICE);
    const parts = messageParts(row, body);
    const message = messageInfo(row, body, parts);
    if (!notice && message.text) {
      state.snapshot = message;
    }
    const showDeleted = settings.deletedMode === 'show' || settings.deletedMode === 'highlight';
    const showDeletedRow = notice !== null && showDeleted;
    let display = message;
    if (showDeletedRow && !message.text) {
      const saved = state.snapshot;
      if (saved && saved.user === message.user) {
        display = saved;
      }
    }
    if (state.previewMessage?.text !== display.text || state.previewMessage.user !== display.user) {
      previews.clear();
      state.previewMessage = display;
    }

    const hideDeleted = notice !== null && settings.deletedMode === 'hide';
    if (hideDeleted || matchRule(this.hideRules, display, channelLogin)) {
      state.gifs?.clear();
      row.classList.add('tcl-row-hidden');
      return;
    }

    if (showDeletedRow) {
      row.classList.add('tcl-row-deleted');
    }
    const highlight = matchRule(this.highlightRules, display, channelLogin);
    const highlightDeleted = notice !== null && settings.deletedMode === 'highlight';
    if (highlight || highlightDeleted) {
      row.classList.add('tcl-row-highlighted');
      if (highlight?.color) {
        row.style.setProperty('--tcl-line-highlight', highlight.color);
      }
    }

    let messageSettings = settings;
    if (row.closest(PINNED_MESSAGE)) {
      messageSettings = { ...settings, mediaMode: 'links' };
    }
    const renderer = new MessageRenderer(
      messageSettings,
      emotes,
      changes,
      previews,
      this.tooltips?.bindEmote,
    );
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
      if (part instanceof HTMLAnchorElement) {
        renderer.existingLink(part);
      } else if (part instanceof HTMLImageElement) {
        renderer.nativeEmote(part);
      } else if (part.textContent) {
        renderer.fragment(part, part.textContent);
      }
    }
    if (body && isTwitchGiantEmoteReward(row)) {
      renderer.showGiantEmote(body);
    }
    if (body && settings.hideNativeGifs) {
      this.updateGifs(row, body, state, display.user);
    } else {
      state.gifs?.clear();
    }
    if (!settings.showLocalizedNames) {
      showLogin(row, changes);
    }
    if (settings.copyMessages) {
      return display.text;
    }
  }

  private updateGifs(row: HTMLElement, body: HTMLElement, state: RowState, user: string): void {
    const images = new Set(
      [...body.querySelectorAll<HTMLImageElement>(NATIVE_GIF)].filter(
        (image) => image.closest(ROW) === row && !image.closest(OWNED),
      ),
    );
    if (!images.size) {
      state.gifs?.clear();
      return;
    }

    // GIF descriptions can change independently of the message and its source images.
    const text = normalizeMessageText(originalBodyText(body, images));
    const previous = state.gifMessage;
    if (previous?.text !== text || previous.user !== user) {
      state.gifs?.clear();
      state.gifMessage = { text, user };
    }
    state.gifs ??= new GifToggles(state.changes, this.locale);
    state.gifs.update(images);
  }
}
