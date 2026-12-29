import type { Emote } from './emotes';

// BetterTTV's cached endpoint can serve a 300s response for another 600s while revalidating.
const MAX_CACHE_AGE_MS = 15 * 60_000;

export type BetterTTVEmoteChange = { id: string } & (
  { kind: 'add'; emote: Emote } | { kind: 'rename'; code: string } | { kind: 'remove' }
);

function indexEmotes(emotes: readonly Emote[]): Map<string, Emote> {
  return new Map(emotes.map((emote) => [emote.id, emote]));
}

function updatedEmotes(
  previous: readonly Emote[],
  next: ReadonlyMap<string, Emote>,
): readonly Emote[] {
  const unchanged =
    next.size === previous.length &&
    next.values().every((emote, index) => emote === previous[index]);
  return unchanged ? previous : [...next.values()];
}

function renameEmote(emote: Emote, code: string): Emote {
  return emote.code === code ? emote : { ...emote, code };
}

function applyChange(emotes: Map<string, Emote>, change: BetterTTVEmoteChange): void {
  switch (change.kind) {
    case 'add':
      emotes.set(change.id, change.emote);
      return;
    case 'remove':
      emotes.delete(change.id);
      return;
    case 'rename': {
      const previous = emotes.get(change.id);
      if (previous) {
        emotes.set(change.id, renameEmote(previous, change.code));
      }
      return;
    }
  }
}

function includesChange(emote: Emote | undefined, change: BetterTTVEmoteChange): boolean {
  switch (change.kind) {
    case 'add':
      return emote?.code === change.emote.code;
    case 'remove':
      return emote === undefined;
    case 'rename':
      return emote?.code === change.code;
  }
}

export class BetterTTVChannelChanges {
  // Keep live changes until the API catches up or the cache expires. Only this
  // channel's tracker edits the pending entries, never the published sets.
  private readonly pending = new Map<string, { change: BetterTTVEmoteChange; expiresAt: number }>();

  // Socket events can outlive a REST outage. Skip scans until an entry could expire.
  private nextExpiry = Infinity;

  private dropExpired(now: number): void {
    if (now < this.nextExpiry) {
      return;
    }
    this.nextExpiry = Infinity;
    for (const [id, { expiresAt }] of this.pending) {
      if (expiresAt <= now) {
        this.pending.delete(id);
      } else {
        this.nextExpiry = Math.min(this.nextExpiry, expiresAt);
      }
    }
  }

  record(emotes: readonly Emote[], change: BetterTTVEmoteChange): readonly Emote[] {
    const now = Date.now();
    this.dropExpired(now);
    const next = indexEmotes(emotes);
    const pending = this.pending.get(change.id);
    let pendingChange = change;
    if (change.kind === 'rename' && pending?.change.kind === 'add') {
      const emote = renameEmote(pending.change.emote, change.code);
      pendingChange = { ...pending.change, emote };
    }
    const expiresAt = now + MAX_CACHE_AGE_MS;
    this.pending.set(change.id, { change: pendingChange, expiresAt });
    this.nextExpiry = Math.min(this.nextExpiry, expiresAt);
    applyChange(next, pendingChange);
    return updatedEmotes(emotes, next);
  }

  reconcile(emotes: readonly Emote[]): readonly Emote[] {
    this.dropExpired(Date.now());
    if (!this.pending.size) {
      return emotes;
    }

    const next = indexEmotes(emotes);
    for (const [id, { change, expiresAt }] of this.pending) {
      const emote = next.get(id);
      if (includesChange(emote, change)) {
        this.pending.delete(id);
        continue;
      }
      if (change.kind === 'add' && emote) {
        // The API now includes the emote. Only its alias still needs to be reconciled.
        const rename: BetterTTVEmoteChange = { kind: 'rename', id, code: change.emote.code };
        this.pending.set(id, { change: rename, expiresAt });
        applyChange(next, rename);
        continue;
      }
      applyChange(next, change);
    }
    return updatedEmotes(emotes, next);
  }
}
