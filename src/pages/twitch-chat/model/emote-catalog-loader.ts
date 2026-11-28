import { defaults } from '@/entities/settings';
import { getChatChannel } from '@/shared/lib/twitch';
import type { ChatChannel, ChatRoute } from '@/shared/lib/twitch';
import { createEmoteCatalog, sameEmoteCatalog } from '@/entities/emote';
import type { EmoteCatalog, EmoteCatalogSettings } from '@/entities/emote';
import { emoteProviders, emoteScopes, hasEmoteProvider, SET_REFRESH_MS } from '@/entities/emote';
import type { Emote, EmoteProvider, EmoteSets } from '@/entities/emote';

const RETRY_MS = 30_000;
const CHAT_SETUP_MS = 1100;

interface EmoteSlot {
  emotes: Emote[];
  due: number;
}

interface CatalogSnapshot {
  catalog: EmoteCatalog;
  channelLogin?: string;
}

function emptySlot(): EmoteSlot {
  return { emotes: [], due: 0 };
}

async function askEmotes(provider: EmoteProvider, channelId?: string): Promise<Emote[]> {
  const reply: { ok?: boolean; value?: Emote[] } | undefined = await chrome.runtime.sendMessage({
    type: 'load-emotes',
    provider,
    channelId,
  });
  if (!reply?.ok || !Array.isArray(reply.value)) throw new Error('Emote catalogue unavailable');
  return reply.value;
}

export class EmoteCatalogLoader {
  private root?: HTMLElement;
  private route: ChatRoute = { key: '' };
  private channel?: ChatChannel;
  private settings: EmoteCatalogSettings = defaults;
  private readonly sets: EmoteSets<EmoteSlot> = {
    sevenTV: { channel: emptySlot(), global: emptySlot() },
    betterTTV: { channel: emptySlot(), global: emptySlot() },
  };
  private snapshot: CatalogSnapshot = {
    catalog: createEmoteCatalog(undefined, this.sets, defaults),
  };
  private requestVersion = 0;
  private refreshTimer = 0;

  constructor(private readonly onUpdate: (update: { catalogChanged: boolean }) => void) {}

  get current(): Readonly<CatalogSnapshot> {
    return this.snapshot;
  }

  mount(root: HTMLElement | undefined, route: ChatRoute): void {
    this.root = root;
    this.route = route;
    this.channel = undefined;
    for (const provider of emoteProviders) this.sets[provider].channel = emptySlot();
    this.publish();
    this.restart();
  }

  updateSettings(settings: EmoteCatalogSettings): boolean {
    const previous = this.settings;
    this.settings = settings;
    const providersChanged = emoteProviders.some(
      (provider) => previous[provider] !== settings[provider],
    );
    const catalogChanged =
      (providersChanged || previous.unlistedEmotes !== settings.unlistedEmotes) && this.publish();
    if (providersChanged) this.restart();
    return catalogChanged;
  }

  private restart(): void {
    const version = ++this.requestVersion;
    window.clearTimeout(this.refreshTimer);
    if (this.root) void this.refresh(version);
  }

  private async refresh(version: number): Promise<void> {
    const root = this.root;
    if (!root) return;
    const isCurrent = () => version === this.requestVersion && root.isConnected;
    if (!isCurrent()) return;

    const needsChannel = Boolean(
      this.route.key && (hasEmoteProvider(this.settings) || this.route.videoId),
    );
    if (!this.channel && needsChannel) {
      this.channel = getChatChannel(root, this.route);
      if (this.channel && !this.route.login) this.publish();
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
        requests.push(
          askEmotes(provider, channelId).then(
            (emotes) => {
              if (!isCurrent()) return;
              slot.emotes = emotes;
              slot.due = Date.now() + SET_REFRESH_MS;
              this.publish();
            },
            () => {
              if (isCurrent()) slot.due = Date.now() + RETRY_MS;
            },
          ),
        );
      }
    }

    await Promise.all(requests);
    if (!isCurrent()) return;

    const retryChannel = !this.channel && needsChannel ? Date.now() + CHAT_SETUP_MS : Infinity;
    const due = Math.min(retryChannel, ...activeSlots.map((slot) => slot.due));
    if (Number.isFinite(due)) {
      this.refreshTimer = window.setTimeout(
        () => void this.refresh(version),
        Math.max(50, due - Date.now()),
      );
    }
  }

  private publish(): boolean {
    const channelLogin = this.channel?.login ?? this.route.login;
    const catalog = createEmoteCatalog(channelLogin, this.sets, this.settings);
    const catalogChanged = !sameEmoteCatalog(this.snapshot.catalog, catalog);
    if (!catalogChanged && channelLogin === this.snapshot.channelLogin) return false;

    this.snapshot = { catalog: catalogChanged ? catalog : this.snapshot.catalog, channelLogin };
    this.onUpdate({ catalogChanged });
    return catalogChanged;
  }
}
