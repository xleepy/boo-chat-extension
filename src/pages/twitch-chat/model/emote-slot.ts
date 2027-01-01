import type {
  CachedEmoteSet,
  ChatEmoteSets,
  EmoteProvider,
  EmoteScope,
  EmoteSetStatus,
} from '@/entities/emote';

export const RETRY_MS = 30_000;
const CHANNEL_CHANGE_BATCH_MS = 500;

interface ChannelNotification {
  readonly refreshAfter: number;
}

// Each provider and scope has its own schedule, including while a read is in flight.
export class EmoteSlot {
  private loadStatus: EmoteSetStatus = 'loading';
  private nextRead = 0;
  private notification?: ChannelNotification;
  private activeRead?: { notification?: ChannelNotification };

  constructor(
    readonly provider: EmoteProvider,
    readonly scope: EmoteScope,
  ) {}

  get status(): EmoteSetStatus {
    return this.loadStatus;
  }

  get due(): number {
    return this.nextRead;
  }

  get pending(): boolean {
    return this.activeRead !== undefined;
  }

  retryFailed(): void {
    if (this.loadStatus === 'failed') {
      this.nextRead = 0;
    }
  }

  // Return whether the loader needs to bring its timer forward.
  notify(): boolean {
    const now = Date.now();
    // A clock rollback can make a read between two events look newer than both.
    // In that case require a fresh read at dispatch until the worker confirms it.
    const rollback = this.notification && now < this.notification.refreshAfter;
    this.notification = { refreshAfter: rollback ? Infinity : now };
    const due = performance.now() + CHANNEL_CHANGE_BATCH_MS;
    if (this.nextRead <= due) {
      return false;
    }
    this.nextRead = due;
    return true;
  }

  beginRead(): number | undefined {
    // A confirmed channel snapshot stays available while a refresh is pending or fails.
    if (this.scope !== 'channel' || this.loadStatus !== 'ready') {
      this.loadStatus = 'loading';
    }
    const { notification } = this;
    this.activeRead = { notification };
    this.nextRead = Infinity;
    // Clamp only the outgoing timestamp in case a clock rollback is temporary.
    return notification && Math.min(notification.refreshAfter, Date.now());
  }

  finishRead(result: CachedEmoteSet | undefined, sets: ChatEmoteSets): boolean {
    const read = this.activeRead;
    this.activeRead = undefined;
    // Local delays use elapsed time. Keep any earlier deadline from a live event.
    const delay = result ? result.expiresAt - Date.now() : RETRY_MS;
    this.nextRead = Math.min(this.nextRead, performance.now() + delay);
    if (!result) {
      if (this.loadStatus !== 'ready') {
        this.loadStatus = 'failed';
      }
      return false;
    }

    // Distinct notifications can arrive in the same millisecond.
    if (this.notification === read?.notification) {
      this.notification = undefined;
    }
    const changed = sets.replace(this.provider, this.scope, result);
    this.loadStatus = 'ready';
    return changed;
  }
}
