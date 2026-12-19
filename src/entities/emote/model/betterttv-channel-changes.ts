import type { Emote } from './emotes';

// BetterTTV's cached endpoint can serve a 300s response for another 600s while revalidating.
const MAX_CACHE_AGE_MS = 15 * 60_000;

export type BetterTTVEmoteChange = { id: string } & (
  { kind: 'add'; emote: Emote } | { kind: 'rename'; code: string } | { kind: 'remove' }
);

function indexEmotes(emotes: Emote[]): Map<string, Emote> {
  return new Map(emotes.map((emote) => [emote.id, emote]));
}

function applyChange(emotes: Map<string, Emote>, change: BetterTTVEmoteChange): void {
  if (change.kind === 'add') {
    emotes.set(change.id, change.emote);
  } else if (change.kind === 'remove') {
    emotes.delete(change.id);
  } else {
    const previous = emotes.get(change.id);
    if (previous) {
      emotes.set(change.id, { ...previous, code: change.code });
    }
  }
}

function includesChange(emote: Emote | undefined, change: BetterTTVEmoteChange): boolean {
  if (change.kind === 'remove') {
    return emote === undefined;
  }
  if (change.kind === 'add') {
    return emote?.code === change.emote.code;
  }
  return emote?.code === change.code;
}

export class BetterTTVChannelChanges {
  private readonly pending = new Map<string, { change: BetterTTVEmoteChange; expiresAt: number }>();

  record(emotes: Emote[], change: BetterTTVEmoteChange): Emote[] {
    const now = Date.now();
    const next = indexEmotes(emotes);
    const pending = this.pending.get(change.id);
    let pendingChange = change;
    if (change.kind === 'rename' && pending?.change.kind === 'add' && pending.expiresAt > now) {
      pendingChange = { ...pending.change, emote: { ...pending.change.emote, code: change.code } };
    }
    this.pending.set(change.id, { change: pendingChange, expiresAt: now + MAX_CACHE_AGE_MS });
    applyChange(next, pendingChange);
    return [...next.values()];
  }

  reconcile(emotes: Emote[]): Emote[] {
    if (!this.pending.size) {
      return emotes;
    }

    const next = indexEmotes(emotes);
    const now = Date.now();
    for (const [id, { change, expiresAt }] of this.pending) {
      const emote = next.get(id);
      if (now >= expiresAt || includesChange(emote, change)) {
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
    return [...next.values()];
  }
}
