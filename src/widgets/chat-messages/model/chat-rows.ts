import type { Emote } from '@/entities/emote';
import { changedPreviewSites } from '@/entities/preview-site';
import type { PreviewSitePurpose, PreviewSites } from '@/entities/preview-site';
import type { SettingKey, Settings } from '@/entities/settings';
import { MessagePreviews } from '@/features/link-previews';
import type { LocaleStore } from '@/shared/i18n';
import {
  BODY,
  NATIVE_GIF,
  PINNED_MESSAGE,
  ROW,
  getTwitchMessageId,
  isTwitchGiantEmoteReward,
} from '@/shared/lib/twitch';
import { matchRule, readRules } from '../lib/filters';
import type { MessageText } from '../lib/filters';
import { chatMutationTarget, OWNED, readMessage, readNativeGifs } from '../lib/message-source';
import type { MessageSource } from '../lib/message-source';
import { ChatTooltips } from './chat-tooltips';
import { CopyActions } from './copy-actions';
import { GifToggles } from './message-actions';
import { MessageChanges, MessageRenderer } from './message-content';

const FRAME_BUDGET = 7;

const contentKeys: ReadonlySet<SettingKey> = new Set([
  'animatedEmotes',
  'zeroWidth',
  'mediaMode',
  'hideNativeGifs',
  'deletedMode',
  'hideRules',
  'highlightRules',
  'showLocalizedNames',
]);

type RowMessage = Readonly<Pick<MessageText, 'text' | 'user'> & { id?: string }>;

interface RowState {
  readonly changes: MessageChanges;
  readonly previews: MessagePreviews;
  gifs?: GifToggles;
  gifMessage?: RowMessage;
  visibleMessage?: RowMessage;
  snapshot?: { id: string; message: MessageText };
}

type RowUpdate = 'message' | 'gifs' | 'controls';

function reconcileMessage(previous: RowMessage | undefined, current: RowMessage) {
  if (previous?.text !== current.text || previous.user !== current.user) {
    return { message: current, changed: true };
  }
  // Twitch can briefly omit the ID while rebuilding the same message.
  if (current.id === undefined) {
    return { message: previous, changed: false };
  }
  return { message: current, changed: previous.id !== undefined && previous.id !== current.id };
}

interface RowRenderContext {
  settings: Settings;
  emotes: ReadonlyMap<string, Emote>;
  channelLogin?: string;
}

interface VisibleMessage {
  message: MessageText;
  deleted: boolean;
  restored: boolean;
  highlighted: boolean;
  color?: string;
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

function restoreDeletedMessage(notice: HTMLElement, message: string, changes: MessageChanges) {
  const restored = document.createElement('span');
  restored.className = 'tcl-deleted-copy';
  const text = document.createElement('span');
  text.textContent = message;
  restored.append(text);
  changes.setHidden(notice, true);
  changes.insertAfter(notice, restored);
  return text;
}

export class ChatRows {
  private root?: HTMLElement;
  private routeKey = '';
  private copyActions?: CopyActions;
  private tooltips?: ChatTooltips;
  // Update these private maps per row to avoid copying the whole chat on every DOM change.
  // Releasing a row disposes its controls and drops any queued render.
  private readonly rowStates = new Map<HTMLElement, RowState>();
  private readonly retainedMessages = new WeakMap<HTMLElement, { id: string; routeKey: string }>();
  private readonly queue = new Map<HTMLElement, RowUpdate>();
  private previewSites: PreviewSites = {
    image: new Set(),
    link: new Set(),
    headers: new Set(),
    background: new Set(),
  };
  private readonly isPreviewSiteAllowed = (purpose: PreviewSitePurpose, site: string): boolean =>
    this.previewSites[purpose].has(site);
  private frame = 0;
  private fullScanPending = false;
  private hideRules = readRules('');
  private highlightRules = readRules('');

  constructor(
    private readonly locale: LocaleStore,
    private readonly context: () => RowRenderContext,
  ) {}

  mount(root: HTMLElement | undefined, routeKey = ''): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.fullScanPending = false;
    for (const [row, state] of this.rowStates) {
      // On navigation Twitch can leave the old text in place through the next scan.
      // Remember the owner without carrying the text over to another channel.
      if (state.snapshot) {
        this.retainedMessages.set(row, { id: state.snapshot.id, routeKey: this.routeKey });
      }
      this.releaseRow(row);
    }
    this.tooltips?.dispose();
    this.queue.clear();
    this.root = root;
    this.routeKey = routeKey;
    if (!root) {
      this.copyActions = undefined;
      this.tooltips = undefined;
      return;
    }
    this.copyActions = new CopyActions(root, this.locale);
    this.tooltips = new ChatTooltips(root);
  }

  updatePreviewSites(patch: Partial<PreviewSites>): void {
    const changed = changedPreviewSites(this.previewSites, patch);
    if (!changed.size) {
      return;
    }
    this.previewSites = { ...this.previewSites, ...patch };
    for (const { previews } of this.rowStates.values()) {
      previews.sync(changed);
    }
  }

  private changedRowRole(target: Node): boolean {
    if (!(target instanceof HTMLElement)) {
      return false;
    }
    if (target.matches(ROW)) {
      // A text edit can queue the new row before its wrapper relinquishes ownership.
      return !this.rowStates.has(target);
    }
    return this.rowStates.has(target) || this.queue.has(target);
  }

  private updateSourceClass(target: Node): void {
    if (!(target instanceof HTMLElement)) {
      return;
    }
    const row = target.closest<HTMLElement>(ROW);
    if (!row || !this.root?.contains(row)) {
      return;
    }
    const state = this.rowStates.get(row);
    if (!state?.visibleMessage || this.queue.get(row) === 'message') {
      return;
    }
    state.changes.restoreHiddenClass(target);
    if (!(target instanceof HTMLImageElement) || target.closest(OWNED)) {
      return;
    }
    // Toggling our own visibility class leaves the image in the same set.
    const hasToggle = state.gifs?.has(target) ?? false;
    if (hasToggle === target.matches(NATIVE_GIF)) {
      return;
    }
    if (this.context().settings.hideNativeGifs && row.querySelector(BODY)?.contains(target)) {
      this.queue.set(row, 'gifs');
    }
  }

  handleMutations(records: readonly MutationRecord[]): void {
    for (const record of records) {
      if (record.attributeName === 'class' && !this.changedRowRole(record.target)) {
        this.updateSourceClass(record.target);
        continue;
      }
      const element = chatMutationTarget(record);
      if (!element) {
        continue;
      }
      // MutationObserver can still report edits inside a detached subtree. Release any
      // rows removed from it, but never queue the detached target for another frame.
      for (const node of record.removedNodes) {
        if (node instanceof Element) {
          this.releaseRemoved(node);
        }
      }
      if (!this.root?.contains(element)) {
        continue;
      }
      const boundary = record.attributeName === 'data-a-target' || record.attributeName === 'class';
      if (boundary && element instanceof HTMLElement) {
        this.updateRowBoundary(element);
      }
      const row = element.closest<HTMLElement>(ROW);
      if (row && record.attributeName === 'title') {
        this.updateReplyTooltip(row);
        continue;
      }
      if (row) {
        this.enqueue(row);
      }
      for (const node of record.addedNodes) {
        if (node instanceof HTMLElement && !node.closest(OWNED)) {
          this.enqueueWithin(node);
        }
      }
    }
    this.requestFrame();
  }

  releaseRemoved(container: Element): void {
    if (this.root?.contains(container)) {
      return;
    }
    if (container instanceof HTMLElement) {
      this.releaseRow(container);
    }
    // A removed subtree can already have lost Twitch's row classes. Check its nodes by
    // identity so that both rendered and still-queued rows are released, even in a hidden tab.
    for (const node of container.querySelectorAll('*')) {
      if (!(node instanceof HTMLElement)) {
        continue;
      }
      if (this.rowStates.has(node) || this.queue.has(node)) {
        this.releaseRow(node);
      }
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
    if (keys.some((key) => contentKeys.has(key))) {
      this.invalidate();
      return;
    }
    if (patch.copyMessages !== undefined || patch.showReplies !== undefined) {
      for (const row of this.rowStates.keys()) {
        // Message and GIF updates already refresh these controls.
        this.queue.getOrInsert(row, 'controls');
      }
      this.requestFrame();
    }
  }

  enqueue(row: HTMLElement): void {
    this.queue.set(row, 'message');
    this.requestFrame();
  }

  // Twitch can add or remove a nested message role without replacing any nodes.
  private updateRowBoundary(element: HTMLElement): void {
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

  private enqueueWithin(container: HTMLElement): void {
    if (container.matches(ROW)) {
      this.queue.set(container, 'message');
    }
    for (const row of container.querySelectorAll<HTMLElement>(ROW)) {
      this.queue.set(row, 'message');
    }
  }

  invalidate(): void {
    if (!this.root) {
      return;
    }
    // Mounting the chat and publishing its catalog can both request a scan in the same frame.
    this.fullScanPending = true;
    this.requestFrame();
  }

  updateReplyTooltip(row: HTMLElement, showReplies = this.context().settings.showReplies): void {
    const state = this.rowStates.get(row);
    if (state) {
      this.tooltips?.updateReply(row, showReplies && state.visibleMessage !== undefined);
    }
  }

  private updateControls(row: HTMLElement, settings: Settings): void {
    const message = this.rowStates.get(row)?.visibleMessage;
    this.copyActions?.update(row, settings.copyMessages ? message?.text : undefined);
    this.updateReplyTooltip(row, settings.showReplies);
  }

  private requestFrame(): void {
    const hasWork = this.fullScanPending || this.queue.size > 0;
    if (!this.frame && hasWork) {
      this.frame = requestAnimationFrame(() => this.flushRows());
    }
  }

  private flushRows(): void {
    this.frame = 0;
    const deadline = performance.now() + FRAME_BUDGET;
    if (this.fullScanPending && this.root) {
      this.fullScanPending = false;
      this.enqueueWithin(this.root);
    }
    const context = this.context();
    for (const [row, update] of this.queue) {
      this.queue.delete(row);
      if (this.root?.contains(row)) {
        this.applyUpdate(row, update, context);
      }
      if (performance.now() >= deadline) {
        break;
      }
    }
    this.requestFrame();
  }

  private applyUpdate(row: HTMLElement, update: RowUpdate, context: RowRenderContext): void {
    if (update === 'message') {
      return this.renderRow(row, context);
    }
    if (update === 'gifs' && context.settings.hideNativeGifs) {
      const state = this.rowStates.get(row);
      const body = row.querySelector<HTMLElement>(BODY);
      if (state && body) {
        this.updateGifs(row, body, state, 'class');
      }
    }
    this.updateControls(row, context.settings);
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
      const source = readMessage(row, body);
      const id = getTwitchMessageId(row);
      state.snapshot = this.readSnapshot(source, id, state.snapshot);
      const display = this.resolveMessage(source, state.snapshot?.message, context);
      if (display) {
        const { text, user } = display.message;
        const next = reconcileMessage(state.visibleMessage, { text, user, id });
        state.visibleMessage = next.message;
        if (next.changed) {
          state.previews.clear();
          this.copyActions?.reset(row);
        }
        this.renderMessage(source, display, state, context);
      } else {
        state.visibleMessage = undefined;
        state.gifs?.clear();
        row.classList.add('tcl-row-hidden');
      }
      this.updateControls(row, context.settings);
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

  private readSnapshot(
    { row, message, notice }: MessageSource,
    id: string | undefined,
    previous: RowState['snapshot'],
  ): RowState['snapshot'] {
    if (!id || !message.user.trim() || (notice && !previous)) {
      return;
    }
    const retained = this.retainedMessages.get(row);
    if (retained?.id === id && retained.routeKey !== this.routeKey) {
      return;
    }
    if (!notice && message.text) {
      return { id, message };
    }
    if (previous?.id === id && previous.message.user === message.user) {
      return previous;
    }
  }

  private resolveMessage(
    { message, notice }: MessageSource,
    snapshot: MessageText | undefined,
    { settings, channelLogin }: RowRenderContext,
  ): VisibleMessage | undefined {
    if (notice && settings.deletedMode === 'hide') {
      return;
    }
    const showDeleted = settings.deletedMode === 'show' || settings.deletedMode === 'highlight';
    const deleted = notice !== null && showDeleted;
    const restored = deleted && !message.text && snapshot !== undefined;
    const display = restored ? snapshot : message;
    if (matchRule(this.hideRules, display, channelLogin)) {
      return;
    }
    const highlight = matchRule(this.highlightRules, display, channelLogin);
    const highlightDeleted = deleted && settings.deletedMode === 'highlight';
    return {
      message: display,
      deleted,
      restored,
      highlighted: highlight !== undefined || highlightDeleted,
      color: highlight?.color,
    };
  }

  private renderMessage(
    { row, body, notice, parts }: MessageSource,
    display: VisibleMessage,
    state: RowState,
    { settings, emotes }: RowRenderContext,
  ): void {
    if (display.deleted) {
      row.classList.add('tcl-row-deleted');
    }
    if (display.highlighted) {
      row.classList.add('tcl-row-highlighted');
      if (display.color) {
        row.style.setProperty('--tcl-line-highlight', display.color);
      }
    }

    const { changes, previews } = state;
    let messageSettings = settings;
    if (row.closest(PINNED_MESSAGE)) {
      messageSettings = { ...settings, mediaMode: 'links' };
    }
    const renderer = new MessageRenderer(messageSettings, emotes, changes, previews, this.tooltips);
    if (notice && display.restored) {
      const text = restoreDeletedMessage(notice, display.message.text, changes);
      renderer.renderPart(text);
    }

    for (const part of parts) {
      renderer.renderPart(part);
    }
    if (body && isTwitchGiantEmoteReward(row)) {
      renderer.showGiantEmote(body);
    }
    if (body && settings.hideNativeGifs) {
      this.updateGifs(row, body, state, 'message');
    } else {
      state.gifs?.clear();
    }
    if (!settings.showLocalizedNames) {
      showLogin(row, changes);
    }
  }

  private updateGifs(
    row: HTMLElement,
    body: HTMLElement,
    state: RowState,
    change: 'class' | 'message',
  ): void {
    const message = state.visibleMessage;
    const gifs = readNativeGifs(row, body);
    if (!message || !gifs) {
      state.gifs?.clear();
      state.gifMessage = undefined;
      return;
    }

    const { text, images } = gifs;
    if (change === 'class' && state.gifMessage) {
      // Only the set of omitted descriptions changed. Keep the last known ID and controls.
      state.gifMessage = { ...state.gifMessage, text };
    } else {
      const next = reconcileMessage(state.gifMessage, { text, user: message.user, id: message.id });
      if (next.changed) {
        state.gifs?.clear();
      }
      state.gifMessage = next.message;
    }
    state.gifs ??= new GifToggles(state.changes, this.locale);
    state.gifs.update(images);
  }
}
