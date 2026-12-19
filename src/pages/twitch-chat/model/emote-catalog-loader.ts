import { defaults } from '@/entities/settings';
import { getChatChannel } from '@/shared/lib/twitch';
import type { ChatChannel, ChatRoute } from '@/shared/lib/twitch';
import {
  ChatEmoteSets,
  createEmoteCatalog,
  emoteProviders,
  emoteScopes,
  hasEmoteProvider,
  mapEmoteProviders,
  readEmoteReply,
  sameEmoteCatalog,
  SET_REFRESH_MS,
} from '@/entities/emote';
import type {
  EmoteCatalogSettings,
  EmoteCatalogSnapshot,
  EmoteCatalogSource,
  EmoteProvider,
  EmoteScope,
  EmoteSet,
  EmoteSets,
  EmoteSetStatus,
} from '@/entities/emote';

const RETRY_MS = 30_000;
const CHANNEL_CHECK_MS = 250;
const CHANNEL_SETUP_MS = 8_000;
const CHANNEL_CHANGE_BATCH_MS = 500;

interface EmoteSlot {
  status: EmoteSetStatus;
  due: number;
  pending: boolean;
  // The worker can share a read if it began after this notification.
  refreshAfter?: number;
}

interface RequestedSet {
  provider: EmoteProvider;
  scope: EmoteScope;
  slot: EmoteSlot;
  channelId?: string;
}

interface ChannelLookup {
  status: 'loading' | 'failed';
  deadline: number;
  due: number;
}

function emptySlot(): EmoteSlot {
  return { status: 'loading', due: 0, pending: false };
}

function startChannelLookup(): ChannelLookup {
  return { status: 'loading', deadline: Date.now() + CHANNEL_SETUP_MS, due: 0 };
}

async function askEmotes(request: {
  provider: EmoteProvider;
  channelId?: string;
  refreshAfter?: number;
}): Promise<EmoteSet | undefined> {
  const reply: unknown = await chrome.runtime.sendMessage({
    type: 'load-emotes',
    ...request,
  });
  return readEmoteReply(reply, request.provider);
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
  private readonly slots: EmoteSets<EmoteSlot> = mapEmoteProviders(() => ({
    channel: emptySlot(),
    global: emptySlot(),
  }));
  private snapshot: EmoteCatalogSnapshot = {
    catalog: createEmoteCatalog(undefined, this.emoteSets.current, defaults),
    status: this.readStatus(),
  };
  private refreshTimer = 0;

  constructor(
    private readonly onUpdate: (update: {
      catalogChanged: boolean;
      channelChanged: boolean;
    }) => void,
  ) {}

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
        this.slots[provider].channel = emptySlot();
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

  updateSettings(settings: EmoteCatalogSettings): boolean {
    const previous = this.settings;
    const neededChannel = this.needsChannel;
    this.settings = settings;
    const channelRequiredNow = this.needsChannel && !neededChannel;
    if (channelRequiredNow && !this.channel) {
      this.channelLookup = startChannelLookup();
    }
    const providersChanged = emoteProviders.some(
      (provider) => previous[provider] !== settings[provider],
    );
    let catalogChanged = false;
    if (providersChanged || previous.unlistedEmotes !== settings.unlistedEmotes) {
      catalogChanged = this.publishCatalog();
    }
    if (providersChanged) {
      this.refresh();
    }
    return catalogChanged;
  }

  retryFailed(): void {
    if (!this.channel && this.channelLookup.status === 'failed') {
      this.channelLookup = startChannelLookup();
    }
    for (const { slot } of this.availableSets()) {
      if (slot.status === 'failed') {
        slot.due = 0;
      }
    }
    this.refresh();
  }

  private get needsChannel(): boolean {
    return Boolean(this.route.key && (hasEmoteProvider(this.settings) || this.route.videoId));
  }

  private *availableSets(): Iterable<RequestedSet> {
    for (const provider of emoteProviders) {
      if (!this.settings[provider]) {
        continue;
      }
      yield { provider, scope: 'global', slot: this.slots[provider].global };
      if (this.channel) {
        yield {
          provider,
          scope: 'channel',
          slot: this.slots[provider].channel,
          channelId: this.channel.id,
        };
      }
    }
  }

  private refresh = (): void => {
    const root = this.root;
    if (root?.isConnected) {
      const now = Date.now();
      this.resolveChannel(root, now);
      for (const set of this.availableSets()) {
        if (!set.slot.pending && set.slot.due <= now) {
          void this.loadSet(set);
        }
      }
      if (this.channelLogin !== this.snapshot.channelLogin) {
        this.publishCatalog();
      } else {
        this.publish();
      }
    }
    let activeChannelId: string | undefined;
    if (this.root?.isConnected) {
      activeChannelId = this.channel?.id;
    }
    this.emoteSets.watchChannel(activeChannelId, this.settings);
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
    }
    if (lookup.status === 'failed') {
      lookup.due = now + RETRY_MS;
    } else {
      lookup.due = now + CHANNEL_CHECK_MS;
    }
  }

  private async loadSet({ provider, scope, slot, channelId }: RequestedSet): Promise<void> {
    const hasChannelSnapshot = scope === 'channel' && slot.status === 'ready';
    if (!hasChannelSnapshot) {
      slot.status = 'loading';
    }
    const { refreshAfter } = slot;
    slot.refreshAfter = undefined;
    slot.pending = true;
    slot.due = Infinity;
    const result = await askEmotes({ provider, channelId, refreshAfter }).catch(() => undefined);
    // Channel slots are replaced on navigation. Global requests can finish across routes.
    if (this.slots[provider][scope] !== slot) {
      return;
    }

    slot.pending = false;
    if (!result) {
      if (!hasChannelSnapshot) {
        slot.status = 'failed';
      }
      slot.due = Math.min(slot.due, Date.now() + RETRY_MS);
      if (this.settings[provider]) {
        this.publish();
      }
      this.scheduleRefresh();
      return;
    }
    this.emoteSets.replace(provider, scope, result);
    slot.status = 'ready';
    slot.due = Math.min(slot.due, Date.now() + SET_REFRESH_MS);
    if (this.settings[provider]) {
      this.publishCatalog();
    }
    this.scheduleRefresh();
  }

  private queueChannelRefresh(provider: EmoteProvider): void {
    const slot = this.slots[provider].channel;
    const now = Date.now();
    const alreadyQueued = slot.refreshAfter !== undefined;
    slot.refreshAfter = now;
    if (alreadyQueued) {
      return;
    }
    slot.due = Math.min(slot.due, now + CHANNEL_CHANGE_BATCH_MS);
    this.scheduleRefresh();
  }

  private scheduleRefresh(): void {
    window.clearTimeout(this.refreshTimer);
    if (!this.root?.isConnected) {
      return;
    }

    let due = Infinity;
    if (!this.channel && this.needsChannel) {
      due = this.channelLookup.due;
    }
    for (const { slot } of this.availableSets()) {
      if (!slot.pending) {
        due = Math.min(due, slot.due);
      }
    }
    if (Number.isFinite(due)) {
      this.refreshTimer = window.setTimeout(this.refresh, Math.max(50, due - Date.now()));
    }
  }

  private get channelLogin(): string | undefined {
    return this.channel?.login ?? this.route.login;
  }

  private readStatus(): EmoteSets<EmoteSetStatus> {
    return mapEmoteProviders((provider) => {
      const slots = this.slots[provider];
      let channel = slots.channel.status;
      if (!this.route.key) {
        channel = 'ready';
      } else if (!this.channel) {
        channel = this.channelLookup.status;
      }
      return { channel, global: slots.global.status };
    });
  }

  private publishCatalog(): boolean {
    return this.publish(
      createEmoteCatalog(this.channelLogin, this.emoteSets.current, this.settings),
    );
  }

  private publish(catalog = this.snapshot.catalog): boolean {
    const previous = this.snapshot;
    const channelLogin = this.channelLogin;
    const channelChanged = channelLogin !== previous.channelLogin;
    const catalogChanged =
      catalog !== previous.catalog && !sameEmoteCatalog(previous.catalog, catalog);
    const status = this.readStatus();
    const statusChanged = emoteProviders.some((provider) =>
      emoteScopes.some((scope) => status[provider][scope] !== previous.status[provider][scope]),
    );
    const dataChanged = catalogChanged || channelChanged;
    if (!dataChanged && !statusChanged) {
      return false;
    }

    let nextCatalog = previous.catalog;
    if (catalogChanged) {
      nextCatalog = catalog;
    }
    this.snapshot = { catalog: nextCatalog, status, channelLogin };
    this.onUpdate({ catalogChanged, channelChanged });
    return catalogChanged;
  }
}
