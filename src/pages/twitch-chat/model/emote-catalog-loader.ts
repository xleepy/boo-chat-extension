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
  EmoteSets,
  EmoteSetStatus,
} from '@/entities/emote';
import { EmoteSlot, RETRY_MS } from './emote-slot';

const CHANNEL_CHECK_MS = 250;
const CHANNEL_SETUP_MS = 8_000;

type CatalogUpdate = 'status' | 'selection' | 'messages';

interface ChannelLookup {
  status: 'loading' | 'failed';
  deadline: number;
  due: number;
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
    channel: new EmoteSlot(provider, 'channel'),
    global: new EmoteSlot(provider, 'global'),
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
        this.slots[provider].channel = new EmoteSlot(provider, 'channel');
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
      slot.retryFailed();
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
    const { provider, scope } = slot;
    const channelId = scope === 'channel' ? this.channel?.id : undefined;
    let result;
    try {
      const refreshAfter = slot.beginRead();
      result = await requestEmoteSet({ provider, channelId, refreshAfter });
    } catch {
      // A lost worker reply follows the same retry schedule as an invalid snapshot.
      result = undefined;
    }
    // Channel slots are replaced on navigation. Global requests can finish across routes.
    if (this.slots[provider][scope] !== slot) {
      return;
    }

    const emotesChanged = slot.finishRead(result, this.emoteSets);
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
    if (this.slots[provider].channel.notify()) {
      this.scheduleRefresh();
    }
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
