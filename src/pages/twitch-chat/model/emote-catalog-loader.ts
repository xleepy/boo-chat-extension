import { defaults } from '@/entities/settings';
import { getChatChannel } from '@/shared/lib/twitch';
import type { ChatChannel, ChatRoute } from '@/shared/lib/twitch';
import {
  ChatEmoteSets,
  compareEmoteCatalog,
  createEmoteCatalog,
  emoteProviders,
  hasEmoteProvider,
  mapEmoteProviders,
  requestEmoteSet,
} from '@/entities/emote';
import type {
  EmoteCatalogSettings,
  EmoteCatalogSnapshot,
  EmoteCatalogSource,
  EmoteProvider,
  EmoteScope,
  EmoteSets,
  EmoteSetStatus,
} from '@/entities/emote';

const RETRY_MS = 30_000;
const CHANNEL_CHECK_MS = 250;
const CHANNEL_SETUP_MS = 8_000;
const CHANNEL_CHANGE_BATCH_MS = 500;

type CatalogUpdate = 'status' | 'selection' | 'messages';

interface EmoteSlot {
  readonly provider: EmoteProvider;
  readonly scope: EmoteScope;
  status: EmoteSetStatus;
  due: number;
  pending: boolean;
  // The worker can share a read if it began after this notification.
  notification?: { readonly refreshAfter: number };
}

interface ChannelLookup {
  status: 'loading' | 'failed';
  deadline: number;
  due: number;
}

function emptySlot(provider: EmoteProvider, scope: EmoteScope): EmoteSlot {
  return { provider, scope, status: 'loading', due: 0, pending: false };
}

function startChannelLookup(): ChannelLookup {
  return { status: 'loading', deadline: performance.now() + CHANNEL_SETUP_MS, due: 0 };
}

export class EmoteCatalogLoader implements EmoteCatalogSource {
  private root?: HTMLElement;
  private route: ChatRoute = { key: '' };
  private channel?: ChatChannel;
  private channelLookup = startChannelLookup();
  private settings: EmoteCatalogSettings = defaults;
  private readonly emoteSets = new ChatEmoteSets({
    onChannelRefresh: (provider) => this.queueChannelRefresh(provider),
    onLiveChange: () => {
      if (this.root?.isConnected) {
        this.publishCatalog();
      }
    },
  });
  private readonly slots = mapEmoteProviders((provider) => ({
    channel: emptySlot(provider, 'channel'),
    global: emptySlot(provider, 'global'),
  }));
  private snapshot: EmoteCatalogSnapshot = {
    catalog: createEmoteCatalog(undefined, this.emoteSets.current, defaults),
    status: this.readStatus(),
  };
  private refreshTimer = 0;

  constructor(private readonly onUpdate: (change: CatalogUpdate) => void) {}

  get current(): EmoteCatalogSnapshot {
    return this.snapshot;
  }

  mount(root: HTMLElement | undefined, route: ChatRoute): void {
    const routeChanged = this.route.key !== route.key;
    this.root = root;
    this.route = route;
    if (routeChanged) {
      this.channel = undefined;
      this.emoteSets.resetChannel();
      for (const provider of emoteProviders) {
        this.slots[provider].channel = emptySlot(provider, 'channel');
      }
    }
    if (!this.channel) {
      this.channelLookup = startChannelLookup();
    }
    if (routeChanged) {
      this.publishCatalog();
    }
    this.refresh();
  }

  updateSettings(settings: EmoteCatalogSettings): void {
    const previous = this.settings;
    const neededChannel = this.needsChannel;
    this.settings = settings;
    const providersChanged = emoteProviders.some(
      (provider) => previous[provider] !== settings[provider],
    );
    if (!providersChanged && previous.unlistedEmotes === settings.unlistedEmotes) {
      return;
    }
    const startLookup = !neededChannel && this.needsChannel;
    if (startLookup && !this.channel) {
      this.channelLookup = startChannelLookup();
    }
    this.publishCatalog();
    if (providersChanged) {
      this.refresh();
    }
  }

  retryFailed(): void {
    if (!this.channel && this.channelLookup.status === 'failed') {
      this.channelLookup = startChannelLookup();
    }
    for (const slot of this.availableSets()) {
      if (slot.status === 'failed') {
        slot.due = 0;
      }
    }
    this.refresh();
  }

  private get needsChannel(): boolean {
    return Boolean(this.route.key && (hasEmoteProvider(this.settings) || this.route.videoId));
  }

  private *availableSets(): Iterable<EmoteSlot> {
    for (const provider of emoteProviders) {
      if (!this.settings[provider]) {
        continue;
      }
      const { global, channel } = this.slots[provider];
      if (!global.pending) {
        yield global;
      }
      if (this.channel && !channel.pending) {
        yield channel;
      }
    }
  }

  private refresh = (): void => {
    const root = this.root;
    if (!root?.isConnected) {
      window.clearTimeout(this.refreshTimer);
      this.emoteSets.watchChannel(undefined, this.settings);
      return;
    }

    const now = performance.now();
    this.resolveChannel(root, now);
    for (const slot of this.availableSets()) {
      if (slot.due <= now) {
        void this.loadSet(slot);
      }
    }
    if (this.channelLogin !== this.snapshot.channelLogin) {
      this.publishCatalog();
    } else {
      this.publishStatus();
    }
    this.emoteSets.watchChannel(this.channel?.id, this.settings);
    this.scheduleRefresh();
  };

  private resolveChannel(root: HTMLElement, now: number): void {
    const lookup = this.channelLookup;
    if (this.channel || !this.needsChannel) {
      return;
    }
    if (now < lookup.due) {
      return;
    }
    this.channel = getChatChannel(root, this.route);
    if (this.channel) {
      return;
    }

    if (now >= lookup.deadline) {
      lookup.status = 'failed';
      lookup.due = now + RETRY_MS;
    } else {
      lookup.due = now + CHANNEL_CHECK_MS;
    }
  }

  private async loadSet(slot: EmoteSlot): Promise<void> {
    const { provider, scope, notification } = slot;
    const channelId = scope === 'channel' ? this.channel?.id : undefined;
    const hasChannelSnapshot = scope === 'channel' && slot.status === 'ready';
    if (!hasChannelSnapshot) {
      slot.status = 'loading';
    }
    slot.pending = true;
    slot.due = Infinity;
    let result;
    try {
      result = await requestEmoteSet({
        provider,
        channelId,
        // Clamp only the outgoing timestamp in case a clock rollback is temporary.
        refreshAfter: notification && Math.min(notification.refreshAfter, Date.now()),
      });
    } catch {
      // A lost worker reply follows the same retry schedule as an invalid snapshot.
      result = undefined;
    }
    // Channel slots are replaced on navigation. Global requests can finish across routes.
    if (this.slots[provider][scope] !== slot) {
      return;
    }

    slot.pending = false;
    // Only the worker protocol uses wall-clock timestamps. Schedule local waits by elapsed time.
    const delay = result ? result.expiresAt - Date.now() : RETRY_MS;
    // A live notification received during the request can require an earlier follow-up.
    slot.due = Math.min(slot.due, performance.now() + delay);
    let emotesChanged = false;
    if (result) {
      // Keep later notifications even if they arrived in the same millisecond.
      if (slot.notification === notification) {
        slot.notification = undefined;
      }
      emotesChanged = this.emoteSets.replace(provider, scope, result);
      slot.status = 'ready';
    } else if (!hasChannelSnapshot) {
      slot.status = 'failed';
    }
    this.scheduleRefresh();
    if (!this.settings[provider]) {
      return;
    }
    if (emotesChanged) {
      this.publishCatalog();
    } else {
      this.publishStatus();
    }
  }

  private queueChannelRefresh(provider: EmoteProvider): void {
    const slot = this.slots[provider].channel;
    const now = Date.now();
    // A clock rollback can make a read between two events look newer than both.
    // In that case require a fresh read at dispatch until the worker confirms it.
    const rollback = slot.notification && now < slot.notification.refreshAfter;
    slot.notification = { refreshAfter: rollback ? Infinity : now };
    const due = performance.now() + CHANNEL_CHANGE_BATCH_MS;
    if (slot.due <= due) {
      return;
    }
    slot.due = due;
    this.scheduleRefresh();
  }

  private scheduleRefresh(): void {
    window.clearTimeout(this.refreshTimer);
    if (!this.root?.isConnected) {
      return;
    }

    const findingChannel = !this.channel && this.needsChannel;
    let due = findingChannel ? this.channelLookup.due : Infinity;
    for (const slot of this.availableSets()) {
      due = Math.min(due, slot.due);
    }
    if (Number.isFinite(due)) {
      const delay = Math.ceil(due - performance.now());
      this.refreshTimer = window.setTimeout(this.refresh, Math.max(50, delay));
    }
  }

  private get channelLogin(): string | undefined {
    return this.channel?.login ?? this.route.login;
  }

  private readStatus(previous?: EmoteSets<EmoteSetStatus>): EmoteSets<EmoteSetStatus> {
    const status = mapEmoteProviders((provider) => {
      const slots = this.slots[provider];
      let channel = slots.channel.status;
      if (!this.route.key) {
        channel = 'ready';
      } else if (!this.channel) {
        channel = this.channelLookup.status;
      }
      const global = slots.global.status;
      const current = previous?.[provider];
      if (current?.channel === channel && current.global === global) {
        return current;
      }
      return { channel, global };
    });
    if (previous && emoteProviders.every((provider) => status[provider] === previous[provider])) {
      return previous;
    }
    return status;
  }

  private publishCatalog(): void {
    const channelLogin = this.channelLogin;
    const catalog = createEmoteCatalog(channelLogin, this.emoteSets.current, this.settings);
    // Channel-specific filters also apply when all emote providers are disabled.
    const channelChanged = channelLogin !== this.snapshot.channelLogin;
    const change = channelChanged
      ? 'messages'
      : compareEmoteCatalog(this.snapshot.catalog, catalog);
    if (change === 'unchanged') {
      this.publishStatus();
      return;
    }
    this.snapshot = { catalog, status: this.readStatus(this.snapshot.status), channelLogin };
    this.onUpdate(change);
  }

  private publishStatus(): void {
    const previous = this.snapshot.status;
    const status = this.readStatus(previous);
    if (status !== previous) {
      this.snapshot = { ...this.snapshot, status };
      this.onUpdate('status');
    }
  }
}
