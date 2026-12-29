import { watchBetterTTVChannel } from '../api/betterttv';
import { watchSevenTVChannel } from '../api/seventv-events';
import { BetterTTVChannelChanges } from './betterttv-channel-changes';
import { sameEmoteList } from './emote-catalog';
import { emoteProviders, mapEmoteProviders } from './emotes';
import type {
  Emote,
  EmoteProvider,
  EmoteScope,
  EmoteSet,
  EmoteSets,
  SevenTVChannel,
} from './emotes';

export class ChatEmoteSets {
  private sets: EmoteSets<EmoteSet> = mapEmoteProviders(() => ({
    channel: { emotes: [] },
    global: { emotes: [] },
  }));
  private sevenTVEnabled = false;
  private sevenTVChannel?: SevenTVChannel;
  private sevenTVWatch?: { channel: SevenTVChannel; stop: () => void };
  private betterTTVWatch?: { channelId: string; stop: () => void };
  private betterTTVChanges = new BetterTTVChannelChanges();

  constructor(
    private readonly callbacks: {
      onChannelRefresh: (provider: EmoteProvider) => void;
      onLiveChange: () => void;
    },
  ) {}

  get current(): EmoteSets<EmoteSet> {
    return this.sets;
  }

  // Only list changes require a catalog rebuild. A new 7TV subscription can have the same emotes.
  replace(
    provider: EmoteProvider,
    scope: EmoteScope,
    { emotes, sevenTVChannel }: EmoteSet,
  ): boolean {
    const isBetterTTVChannel = scope === 'channel' && provider === 'betterTTV';
    const next = isBetterTTVChannel ? this.betterTTVChanges.reconcile(emotes) : emotes;
    const emotesChanged = !sameEmoteList(this.sets[provider][scope].emotes, next);
    if (emotesChanged) {
      this.updateEmotes(provider, scope, next);
    }
    if (scope === 'channel' && provider === 'sevenTV') {
      this.updateSevenTVChannel(sevenTVChannel);
    }
    return emotesChanged;
  }

  private updateSevenTVChannel(sevenTVChannel: SevenTVChannel | undefined): void {
    const previous = this.sevenTVChannel;
    const sameSubscription =
      previous?.userId === sevenTVChannel?.userId && previous?.setId === sevenTVChannel?.setId;
    if (sameSubscription) {
      return;
    }
    this.sevenTVChannel = sevenTVChannel;
    this.syncSevenTVWatch();
  }

  watchChannel(channelId: string | undefined, enabled: Record<EmoteProvider, boolean>): void {
    this.sevenTVEnabled = channelId !== undefined && enabled.sevenTV;
    this.syncSevenTVWatch();
    if (enabled.betterTTV) {
      this.syncBetterTTVWatch(channelId);
    } else {
      this.syncBetterTTVWatch(undefined);
    }
  }

  resetChannel(): void {
    this.sevenTVChannel = undefined;
    this.sevenTVEnabled = false;
    this.syncSevenTVWatch();
    this.syncBetterTTVWatch(undefined);
    this.betterTTVChanges = new BetterTTVChannelChanges();
    for (const provider of emoteProviders) {
      if (this.sets[provider].channel.emotes.length) {
        this.updateEmotes(provider, 'channel', []);
      }
    }
  }

  private updateEmotes(provider: EmoteProvider, scope: EmoteScope, emotes: readonly Emote[]): void {
    const sets = this.sets[provider];
    this.sets = {
      ...this.sets,
      [provider]: { ...sets, [scope]: { emotes } },
    };
  }

  private syncSevenTVWatch(): void {
    const channel = this.sevenTVChannel;
    const watch = this.sevenTVWatch;
    if (this.sevenTVEnabled && watch && watch.channel === channel) {
      return;
    }
    watch?.stop();
    this.sevenTVWatch = undefined;
    if (!this.sevenTVEnabled || !channel) {
      return;
    }
    const stop = watchSevenTVChannel(channel, () => this.callbacks.onChannelRefresh('sevenTV'));
    this.sevenTVWatch = { channel, stop };
  }

  private syncBetterTTVWatch(channelId: string | undefined): void {
    if (this.betterTTVWatch?.channelId === channelId) {
      return;
    }
    this.betterTTVWatch?.stop();
    this.betterTTVWatch = undefined;
    if (channelId) {
      const stop = watchBetterTTVChannel(channelId, {
        onJoin: () => this.callbacks.onChannelRefresh('betterTTV'),
        onChange: (change) => {
          const current = this.sets.betterTTV.channel.emotes;
          const next = this.betterTTVChanges.record(current, change);
          if (next === current) {
            return;
          }
          this.updateEmotes('betterTTV', 'channel', next);
          this.callbacks.onLiveChange();
        },
      });
      this.betterTTVWatch = { channelId, stop };
    }
  }
}
