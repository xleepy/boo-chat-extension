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
    if (previous) emotes.set(change.id, { ...previous, code: change.code });
  }
}

function includesChange(emote: Emote | undefined, change: BetterTTVEmoteChange): boolean {
  if (change.kind === 'remove') return emote === undefined;
  if (change.kind === 'add') return emote?.code === change.emote.code;
  return emote?.code === change.code;
}

export class BetterTTVChannelChanges {
  private readonly pending = new Map<string, { change: BetterTTVEmoteChange; expiresAt: number }>();

  record(emotes: Emote[], change: BetterTTVEmoteChange): Emote[] {
    const next = indexEmotes(emotes);
    const previous = next.get(change.id);
    if (change.kind === 'rename' && previous) {
      change = { kind: 'add', id: change.id, emote: { ...previous, code: change.code } };
    }
    this.pending.set(change.id, { change, expiresAt: Date.now() + MAX_CACHE_AGE_MS });
    applyChange(next, change);
    return [...next.values()];
  }

  reconcile(emotes: Emote[]): Emote[] {
    if (!this.pending.size) return emotes;

    const next = indexEmotes(emotes);
    const now = Date.now();
    for (const [id, { change, expiresAt }] of this.pending) {
      if (now >= expiresAt || includesChange(next.get(id), change)) {
        this.pending.delete(id);
      } else {
        applyChange(next, change);
      }
    }
    return [...next.values()];
  }
}
