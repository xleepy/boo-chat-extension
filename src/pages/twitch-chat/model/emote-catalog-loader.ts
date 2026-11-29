import { defaults } from '@/entities/settings';
import { getChatChannel } from '@/shared/lib/twitch';
import type { ChatChannel, ChatRoute } from '@/shared/lib/twitch';
import { createEmoteCatalog, sameEmoteCatalog } from '@/entities/emote';
import { emoteProviders, emoteScopes, hasEmoteProvider, SET_REFRESH_MS } from '@/entities/emote';
import type {
  Emote,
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

interface EmoteSlot {
  emotes: Emote[];
  status: EmoteSetStatus;
  due: number;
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
  return { emotes: [], status: 'loading', due: 0 };
}

function startChannelLookup(): ChannelLookup {
  return { status: 'loading', deadline: Date.now() + CHANNEL_SETUP_MS, due: 0 };
}

async function askEmotes(
  provider: EmoteProvider,
  channelId?: string,
): Promise<Emote[] | undefined> {
  const reply: { ok?: boolean; value?: Emote[] } | undefined = await chrome.runtime.sendMessage({
    type: 'load-emotes',
    provider,
    channelId,
  });
  if (reply?.ok && Array.isArray(reply.value)) return reply.value;
}

export class EmoteCatalogLoader implements EmoteCatalogSource {
  private root?: HTMLElement;
  private route: ChatRoute = { key: '' };
  private channel?: ChatChannel;
  private channelLookup = startChannelLookup();
  private settings: EmoteCatalogSettings = defaults;
  private readonly sets: EmoteSets<EmoteSlot> = {
    sevenTV: { channel: emptySlot(), global: emptySlot() },
    betterTTV: { channel: emptySlot(), global: emptySlot() },
  };
  private snapshot: EmoteCatalogSnapshot = {
    catalog: createEmoteCatalog(undefined, this.sets, defaults),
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
      for (const provider of emoteProviders) this.sets[provider].channel = emptySlot();
    }
    if (!this.channel) this.channelLookup = startChannelLookup();
    if (routeChanged) this.publishCatalog();
    this.refresh();
  }

  updateSettings(settings: EmoteCatalogSettings): boolean {
    const previous = this.settings;
    const neededChannel = this.needsChannel;
    this.settings = settings;
    if (this.needsChannel && !neededChannel && !this.channel)
      this.channelLookup = startChannelLookup();
    const providersChanged = emoteProviders.some(
      (provider) => previous[provider] !== settings[provider],
    );
    const catalogChanged =
      (providersChanged || previous.unlistedEmotes !== settings.unlistedEmotes) &&
      this.publishCatalog();
    if (providersChanged) this.refresh();
    return catalogChanged;
  }

  retryFailed(): void {
    if (!this.channel && this.channelLookup.status === 'failed') {
      this.channelLookup = startChannelLookup();
    }
    for (const { slot } of this.availableSets()) {
      if (slot.status === 'failed') slot.due = 0;
    }
    this.refresh();
  }

  private get needsChannel(): boolean {
    return Boolean(this.route.key && (hasEmoteProvider(this.settings) || this.route.videoId));
  }

  private *availableSets(): Iterable<RequestedSet> {
    for (const provider of emoteProviders) {
      if (!this.settings[provider]) continue;
      yield { provider, scope: 'global', slot: this.sets[provider].global };
      if (this.channel) {
        yield {
          provider,
          scope: 'channel',
          slot: this.sets[provider].channel,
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
        if (set.slot.due <= now) void this.loadSet(set);
      }
      if (this.channelLogin !== this.snapshot.channelLogin) this.publishCatalog();
      else this.publish();
    }
    this.scheduleRefresh();
  };

  private resolveChannel(root: HTMLElement, now: number): void {
    const lookup = this.channelLookup;
    if (this.channel || !this.needsChannel || now < lookup.due) return;
    this.channel = getChatChannel(root, this.route);
    if (this.channel) return;

    if (now >= lookup.deadline) lookup.status = 'failed';
    lookup.due = now + (lookup.status === 'failed' ? RETRY_MS : CHANNEL_CHECK_MS);
  }

  private async loadSet({ provider, scope, slot, channelId }: RequestedSet): Promise<void> {
    slot.status = 'loading';
    slot.due = Infinity;
    const emotes = await askEmotes(provider, channelId).catch(() => undefined);
    // Channel slots are replaced on navigation. Global requests can finish across routes.
    if (this.sets[provider][scope] !== slot) return;

    if (emotes) {
      slot.emotes = emotes;
      slot.status = 'ready';
      slot.due = Date.now() + SET_REFRESH_MS;
      if (this.settings[provider]) this.publishCatalog();
    } else {
      slot.status = 'failed';
      slot.due = Date.now() + RETRY_MS;
      if (this.settings[provider]) this.publish();
    }
    this.scheduleRefresh();
  }

  private scheduleRefresh(): void {
    window.clearTimeout(this.refreshTimer);
    if (!this.root?.isConnected) return;

    let due = Infinity;
    if (!this.channel && this.needsChannel) due = this.channelLookup.due;
    for (const { slot } of this.availableSets()) due = Math.min(due, slot.due);
    if (Number.isFinite(due)) {
      this.refreshTimer = window.setTimeout(this.refresh, Math.max(50, due - Date.now()));
    }
  }

  private get channelLogin(): string | undefined {
    return this.channel?.login ?? this.route.login;
  }

  private readStatus(): EmoteSets<EmoteSetStatus> {
    const status = (slots: Record<EmoteScope, EmoteSlot>): Record<EmoteScope, EmoteSetStatus> => {
      let channel = slots.channel.status;
      if (!this.route.key) channel = 'ready';
      else if (!this.channel) channel = this.channelLookup.status;
      return { channel, global: slots.global.status };
    };
    return { sevenTV: status(this.sets.sevenTV), betterTTV: status(this.sets.betterTTV) };
  }

  private publishCatalog(): boolean {
    return this.publish(createEmoteCatalog(this.channelLogin, this.sets, this.settings));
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
    if (!catalogChanged && !channelChanged && !statusChanged) return false;

    this.snapshot = { catalog: catalogChanged ? catalog : previous.catalog, status, channelLogin };
    this.onUpdate({ catalogChanged, channelChanged });
    return catalogChanged;
  }
}
