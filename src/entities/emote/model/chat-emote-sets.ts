import { watchBetterTTVChannel } from '../api/betterttv';
import { watchSevenTVChannel } from '../api/seventv-events';
import { BetterTTVChannelChanges } from './betterttv-channel-changes';
import { emoteProviders } from './emotes';
import type {
  Emote,
  EmoteProvider,
  EmoteScope,
  EmoteSet,
  EmoteSets,
  SevenTVChannel,
} from './emotes';

export class ChatEmoteSets {
  private readonly sets: EmoteSets<{ emotes: Emote[] }> = {
    sevenTV: { channel: { emotes: [] }, global: { emotes: [] } },
    betterTTV: { channel: { emotes: [] }, global: { emotes: [] } },
  };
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

  get current(): EmoteSets<{ readonly emotes: readonly Emote[] }> {
    return this.sets;
  }

  replace(provider: EmoteProvider, scope: EmoteScope, { emotes, sevenTVChannel }: EmoteSet): void {
    const set = this.sets[provider][scope];
    if (scope === 'global') {
      set.emotes = emotes;
      return;
    }
    if (provider === 'betterTTV') {
      set.emotes = this.betterTTVChanges.reconcile(emotes);
      return;
    }
    set.emotes = emotes;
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
      this.sets[provider].channel.emotes = [];
    }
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
          const set = this.sets.betterTTV.channel;
          set.emotes = this.betterTTVChanges.record(set.emotes, change);
          this.callbacks.onLiveChange();
        },
      });
      this.betterTTVWatch = { channelId, stop };
    }
  }
}
