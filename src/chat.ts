import { ChannelPointCollector } from './chat/channel-points';
import { installChatSettingsEntry } from './settings/chat-settings';
import { EmoteComposer } from './emotes/composer/composer';
import { createEmoteCatalog, sameEmoteCatalog } from './emotes/emote-catalog';
import { emoteSettingKeys } from './settings/emote-preferences';
import { matchRule, readRules } from './chat/filters';
import type { MessageText } from './chat/filters';
import { readLegacySettings } from './settings/legacy-settings';
import { MessageChanges, MessageRenderer } from './chat/message-content';
import { emoteProviders, emoteScopes, hasEmoteProvider, SET_REFRESH_MS } from './emotes/emotes';
import type { Emote, EmoteProvider, EmoteSets } from './emotes/emotes';
import { defaults, readSettings, watchSettings } from './settings/settings';
import type { Settings, SettingKey } from './settings/settings';
import { BODY, CHAT_ROOT, EDITOR, NATIVE_EMOTE, NATIVE_GIF, NOTICE, ROW, TEXT, chatRoute, getChatChannel } from './twitch/twitch-dom';
import type { ChatChannel, ChatRoute } from './twitch/twitch-dom';

const OWNED = '.tcl-owned';
const CHAT_LINK = 'a.link-fragment, a[data-a-target="chat-message-link"]';
const PART = [TEXT, NATIVE_EMOTE, CHAT_LINK, ':is(' + BODY + ') a'].join(', ');
const BADGE_IMAGE = 'img.chat-badge, [data-a-target="chat-badge"] img';
const USERNAME = '.chat-author__display-name, [data-a-target="chat-message-username"]';
const RETRY_MS = 30_000;
const CHAT_SETUP_MS = 1100;
const FRAME_BUDGET = 7;

const behaviorKeys: ReadonlySet<SettingKey> = new Set([
  'animatedEmotes', 'zeroWidth', 'mediaMode', 'hideNativeGifs',
  'copyMessages', 'deletedMode', 'hideRules', 'highlightRules', 'showLocalizedNames',
]);

interface RowState {
  changes: MessageChanges;
  snapshot?: MessageText;
}

interface EmoteSlot {
  emotes: Emote[];
  due: number;
}

function emptySlot(): EmoteSlot {
  return { emotes: [], due: 0 };
}

function applyAppearance(settings: Settings): void {
  const { classList, style } = document.documentElement;
  const flags = {
    'tcl-preview-blur': settings.blurPreviews,
    'tcl-preview-zoom': settings.zoomPreviews,
    'tcl-chat-width': settings.chatWidth > 0,
    'tcl-chat-left': settings.chatSide === 'left',
    'tcl-chat-reversed': settings.reverseChat,
    'tcl-chat-striped': settings.stripeChat,
    'tcl-no-name-colors': !settings.showNameColors,
    'tcl-no-badges': !settings.showBadges,
    'tcl-no-replies': !settings.showReplies,
    'tcl-no-pin': !settings.showPinned,
    'tcl-no-community': !settings.showCommunity,
    'tcl-no-vod-times': !settings.showVodTimestamps,
    'tcl-dim-deleted': settings.dimDeleted,
    'tcl-custom-font': Boolean(settings.fontFamily),
    'tcl-custom-font-size': settings.fontSize > 0,
  };
  for (const [name, enabled] of Object.entries(flags)) classList.toggle(name, enabled);

  style.setProperty('--tcl-emote-scale', String(settings.emoteScale));
  style.setProperty('--tcl-emote-margin', settings.emoteMargin + 'rem');
  style.setProperty('--tcl-tooltip-scale', String(1 + settings.tooltipScale));
  style.setProperty('--tcl-image-width', settings.imageWidth + 'px');
  style.setProperty('--tcl-image-height', settings.imageHeight + 'px');
  style.setProperty('--tcl-highlight', settings.highlightColor);
  style.setProperty('--tcl-highlight-opacity', settings.highlightOpacity + '%');
  style.setProperty('--tcl-chat-width', Math.max(220, settings.chatWidth) + 'px');
  style.setProperty('--tcl-font-size', Math.max(8, settings.fontSize) + 'px');
  if (settings.fontFamily) {
    const generic = /^(system-ui|serif|sans-serif|monospace|cursive|fantasy)$/i.test(settings.fontFamily);
    style.setProperty('--tcl-font', generic ? settings.fontFamily : '"' + settings.fontFamily + '", sans-serif');
  } else {
    style.removeProperty('--tcl-font');
  }
  if (settings.stripeColor) style.setProperty('--tcl-stripe', settings.stripeColor);
  else style.removeProperty('--tcl-stripe');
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
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tcl-copy';
  button.textContent = 'Копировать';
  button.setAttribute('aria-label', 'Копировать сообщение');
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Скопировано';
    } catch {
      button.textContent = 'Не удалось скопировать';
    }
  });
  row.append(changes.mark(button));
}

function addGifToggle(image: HTMLImageElement, changes: MessageChanges): void {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tcl-native-gif-toggle';
  button.textContent = image.alt || 'Показать GIF';
  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', () => {
    const hide = button.getAttribute('aria-expanded') === 'true';
    button.setAttribute('aria-expanded', String(!hide));
    changes.setHidden(image, hide);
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

function isOwnMutation(record: MutationRecord): boolean {
  const target = record.target instanceof Element ? record.target : record.target.parentElement;
  if (target?.closest(OWNED)) return true;
  if (record.type !== 'childList') return false;

  const changed = [...record.addedNodes, ...record.removedNodes];
  return changed.length > 0 && changed.every(node => node instanceof Element && node.matches(OWNED));
}

async function askEmotes(provider: EmoteProvider, channelId?: string): Promise<Emote[]> {
  const reply: { ok?: boolean; value?: Emote[] } | undefined = await chrome.runtime.sendMessage({ type: 'load-emotes', provider, channelId });
  if (!reply?.ok || !Array.isArray(reply.value)) throw new Error('Emote catalogue unavailable');
  return reply.value;
}

class Chat {
  private root?: HTMLElement;
  private route: ChatRoute = { key: '' };
  private channel?: ChatChannel;
  private settings = defaults;
  private hideRules = readRules('');
  private highlightRules = readRules('');
  private readonly sets: EmoteSets<EmoteSlot> = {
    sevenTV: { channel: emptySlot(), global: emptySlot() },
    betterTTV: { channel: emptySlot(), global: emptySlot() },
  };
  private catalog = createEmoteCatalog(undefined, this.sets, defaults);
  private hostObserver = new MutationObserver(records => {
    if (this.root?.isConnected) return;
    if (this.root || records.some(record => Array.from(record.addedNodes).some(node =>
      node instanceof Element && (node.matches(CHAT_ROOT) || node.querySelector(CHAT_ROOT))))) this.syncRoot();
  });
  private rowObserver = new MutationObserver(records => this.onChatChange(records));
  private rowStates = new WeakMap<HTMLElement, RowState>();
  private queue = new Set<HTMLElement>();
  private frame = 0;
  private requestVersion = 0;
  private refreshTimer = 0;
  private composer = new EmoteComposer(() => this.settings, () => this.catalog);
  private points = new ChannelPointCollector();

  async start(): Promise<void> {
    this.settings = await readSettings();
    this.updateSettings(this.settings);
    watchSettings(patch => this.updateSettings(patch));

    this.syncRoot();
    installChatSettingsEntry();
    this.hostObserver.observe(document.body, { childList: true, subtree: true });
    window.navigation?.addEventListener('currententrychange', () => this.syncRoot());
    window.addEventListener('popstate', () => this.syncRoot());

    try {
      const legacy = readLegacySettings(window.localStorage);
      if (Object.keys(legacy).length) await chrome.runtime.sendMessage({ type: 'import-settings', settings: legacy });
    } catch {
      // Chrome can restrict site storage in embedded or private contexts.
    }
  }

  private syncRoot(): void {
    const route = chatRoute(location.pathname);
    if (this.root?.isConnected && this.route.key === route.key) return;

    const next = document.querySelector<HTMLElement>(CHAT_ROOT);
    if (!next && !this.root) return;
    this.rowObserver.disconnect();

    if (this.root) {
      for (const row of this.root.querySelectorAll<HTMLElement>(ROW)) this.clearRow(row);
    }
    this.queue.clear();
    this.rowStates = new WeakMap();
    // Twitch may reuse the editor between channels. Dismiss the previous channel's picker.
    if (next === this.root) this.composer.mount(undefined);
    this.root = next ?? undefined;
    this.route = route;
    this.channel = undefined;
    for (const provider of emoteProviders) this.sets[provider].channel = emptySlot();

    this.composer.mount(this.root);
    this.points.mount(this.root, this.settings.autoClaimBonus);
    this.publishCatalog();
    if (this.root) {
      this.rowObserver.observe(this.root, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['data-a-target', 'data-a-user', 'href', 'aria-label'],
      });
      this.enqueueAll();
    }
    this.restartCatalog();
  }

  private updateSettings(patch: Partial<Settings>): void {
    const before = this.settings;
    this.settings = { ...before, ...patch };
    applyAppearance(this.settings);

    if ('hideRules' in patch) this.hideRules = readRules(this.settings.hideRules);
    if ('highlightRules' in patch) this.highlightRules = readRules(this.settings.highlightRules);
    if ('autoClaimBonus' in patch) this.points.mount(this.root, this.settings.autoClaimBonus);
    if (emoteProviders.some(provider => before[provider] !== this.settings[provider])) this.restartCatalog();
    const affectsCatalog = 'unlistedEmotes' in patch || emoteProviders.some(provider => provider in patch);
    const catalogChanged = affectsCatalog && this.publishCatalog();
    const keys = Object.keys(patch) as SettingKey[];
    if (keys.some(key => behaviorKeys.has(key))) this.enqueueAll();
    if (!catalogChanged && keys.some(key => emoteSettingKeys.has(key))) this.composer.refresh();
  }

  private restartCatalog(): void {
    const version = ++this.requestVersion;
    window.clearTimeout(this.refreshTimer);
    if (this.root) void this.refreshCatalog(version);
  }

  private async refreshCatalog(version: number): Promise<void> {
    const root = this.root;
    const current = () => version === this.requestVersion && root?.isConnected;
    if (!root || !current()) return;

    const needsChannel = Boolean(this.route.key && (hasEmoteProvider(this.settings) || this.route.videoId));
    if (!this.channel && needsChannel) {
      this.channel = getChatChannel(root, this.route);
      if (this.channel && !this.route.login) this.publishCatalog();
    }

    const requests: Promise<void>[] = [];
    const activeSlots: EmoteSlot[] = [];
    const now = Date.now();
    for (const provider of emoteProviders) {
      if (!this.settings[provider]) continue;
      for (const scope of emoteScopes) {
        const channelId = scope === 'channel' ? this.channel?.id : undefined;
        if (scope === 'channel' && !channelId) continue;

        const slot = this.sets[provider][scope];
        activeSlots.push(slot);
        if (now < slot.due) continue;
        requests.push(askEmotes(provider, channelId).then(emotes => {
          if (!current()) return;
          slot.emotes = emotes;
          slot.due = Date.now() + SET_REFRESH_MS;
          this.publishCatalog();
        }, () => {
          if (current()) slot.due = Date.now() + RETRY_MS;
        }));
      }
    }

    await Promise.all(requests);
    if (!current()) return;

    const retryChannel = !this.channel && needsChannel ? Date.now() + CHAT_SETUP_MS : Infinity;
    const due = Math.min(retryChannel, ...activeSlots.map(slot => slot.due));
    if (Number.isFinite(due)) {
      this.refreshTimer = window.setTimeout(() => void this.refreshCatalog(version), Math.max(50, due - Date.now()));
    }
  }

  private publishCatalog(): boolean {
    const next = createEmoteCatalog(this.channel?.login ?? this.route.login, this.sets, this.settings);
    if (sameEmoteCatalog(this.catalog, next)) return false;

    this.catalog = next;
    this.composer.refresh();
    this.enqueueAll();
    return true;
  }

  private onChatChange(records: MutationRecord[]): void {
    let editorChanged = false;
    for (const record of records) {
      if (isOwnMutation(record)) continue;
      const element = record.target instanceof Element ? record.target : record.target.parentElement;
      const row = element?.closest<HTMLElement>(ROW);
      if (row) this.queue.add(row);

      for (const node of record.addedNodes) {
        if (!(node instanceof HTMLElement) || node.closest(OWNED)) continue;
        if (node.matches(ROW)) this.queue.add(node);
        else if (!row) {
          for (const child of node.querySelectorAll<HTMLElement>(ROW)) this.queue.add(child);
        }
        if (!row && (node.matches(EDITOR) || node.querySelector(EDITOR))) editorChanged = true;
        if (!row && this.settings.autoClaimBonus) this.points.discover(node);
      }
      if (!row && record.removedNodes.length) editorChanged = true;
    }
    if (editorChanged) this.composer.mount(this.root);
    this.requestFrame();
  }

  private enqueueAll(): void {
    for (const row of this.root?.querySelectorAll<HTMLElement>(ROW) ?? []) this.queue.add(row);
    this.requestFrame();
  }

  private requestFrame(): void {
    if (!this.frame && this.queue.size) this.frame = requestAnimationFrame(() => this.flushRows());
  }

  private flushRows(): void {
    this.frame = 0;
    const deadline = performance.now() + FRAME_BUDGET;
    for (const row of this.queue) {
      this.queue.delete(row);
      if (this.root?.contains(row)) this.renderRow(row);
      if (performance.now() >= deadline) break;
    }
    this.requestFrame();
  }

  private clearRow(row: HTMLElement): void {
    this.rowStates.get(row)?.changes.clear();
    row.classList.remove('tcl-row-hidden', 'tcl-row-deleted', 'tcl-row-highlighted');
    row.style.removeProperty('--tcl-line-highlight');
  }

  private renderRow(row: HTMLElement): void {
    this.clearRow(row);
    const state = this.rowStates.get(row) ?? { changes: new MessageChanges() };
    this.rowStates.set(row, state);
    const { changes } = state;
    const body = row.querySelector<HTMLElement>(BODY);
    const notice = row.querySelector<HTMLElement>(NOTICE);
    const parts = messageParts(row, body);
    const message = messageInfo(row, body, parts);
    if (!notice && message.text) state.snapshot = message;
    const saved = notice && state.snapshot?.user === message.user ? state.snapshot : undefined;
    const showDeleted = this.settings.deletedMode === 'show' || this.settings.deletedMode === 'highlight';
    const display = showDeleted && saved && !message.text ? saved : message;

    const login = this.channel?.login ?? this.route.login;
    if ((notice && this.settings.deletedMode === 'hide') || matchRule(this.hideRules, display, login)) {
      row.classList.add('tcl-row-hidden');
      return;
    }

    if (notice && showDeleted) row.classList.add('tcl-row-deleted');
    const highlight = matchRule(this.highlightRules, display, login);
    if (highlight || (notice && this.settings.deletedMode === 'highlight')) {
      row.classList.add('tcl-row-highlighted');
      if (highlight?.color) row.style.setProperty('--tcl-line-highlight', highlight.color);
    }

    const renderer = new MessageRenderer(this.settings, this.catalog.byCode, changes);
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
    if (body && this.settings.hideNativeGifs) {
      for (const image of body.querySelectorAll<HTMLImageElement>(NATIVE_GIF)) {
        if (!image.closest(OWNED)) addGifToggle(image, changes);
      }
    }
    if (!this.settings.showLocalizedNames) showLogin(row, changes);
    if (this.settings.copyMessages && display.text) addCopyButton(row, display.text, changes);
  }
}

void new Chat().start().catch(error => console.warn('Twitch 7TV Lite:', error));
