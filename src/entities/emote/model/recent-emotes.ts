import type { Emote, EmoteIdentity, EmoteProvider } from './emotes';
import { isRecord } from '@/shared/lib/validation';
import { isSevenTVId } from '../api/seventv-format';

const STORAGE_KEY = 'recentEmotes';
const LIMIT = 12;

type RecentEmote = Pick<EmoteIdentity, 'id' | 'code'>;
export type RecentEmotes = Record<EmoteProvider, readonly RecentEmote[]>;
export const emptyRecentEmotes: RecentEmotes = { sevenTV: [], betterTTV: [] };

function parseEntry(raw: unknown): RecentEmote | undefined {
  if (!isRecord(raw)) return;
  const { id, code } = raw;
  if (!isSevenTVId(id)) return;
  // eslint-disable-next-line no-control-regex -- Reject control characters in stored emote codes.
  if (typeof code !== 'string' || !/^[^\s\u0000-\u001f\u007f]{1,100}$/u.test(code)) return;
  return { id, code };
}

export function parseRecentSelection(raw: unknown): EmoteIdentity | undefined {
  if (!isRecord(raw) || (raw.provider !== 'sevenTV' && raw.provider !== 'betterTTV')) return;
  const entry = parseEntry(raw);
  if (entry) return { provider: raw.provider, ...entry };
}

function sameEntry(first: RecentEmote, second: RecentEmote): boolean {
  return first.id === second.id && first.code === second.code;
}

function parseList(raw: unknown): RecentEmote[] {
  const list: RecentEmote[] = [];
  if (!Array.isArray(raw)) return list;
  for (const value of raw) {
    const entry = parseEntry(value);
    if (entry && !list.some((previous) => sameEntry(previous, entry))) list.push(entry);
    if (list.length === LIMIT) break;
  }
  return list;
}

function parseHistory(raw: unknown): RecentEmotes {
  if (!isRecord(raw)) return emptyRecentEmotes;
  return { sevenTV: parseList(raw.sevenTV), betterTTV: parseList(raw.betterTTV) };
}

export function availableRecentEmotes(
  history: RecentEmotes,
  provider: EmoteProvider,
  byCode: ReadonlyMap<string, Emote>,
): Emote[] {
  const available: Emote[] = [];
  for (const entry of history[provider]) {
    const emote = byCode.get(entry.code);
    if (emote?.provider === provider && emote.id === entry.id) available.push(emote);
  }
  return available;
}

// The background worker serializes storage writes across tabs.
export async function saveRecentEmote({ provider, id, code }: EmoteIdentity): Promise<void> {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const history = parseHistory(stored[STORAGE_KEY]);
  const entry = { id, code };
  const list = history[provider];
  if (list[0] && sameEntry(list[0], entry)) return;
  const next = [entry, ...list.filter((previous) => !sameEntry(previous, entry))].slice(0, LIMIT);
  await chrome.storage.local.set({ [STORAGE_KEY]: { ...history, [provider]: next } });
}

export async function recordRecentEmote({ provider, id, code }: EmoteIdentity): Promise<void> {
  await chrome.runtime.sendMessage({ type: 'record-recent-emote', emote: { provider, id, code } });
}

export function watchRecentEmotes(onChange: (history: RecentEmotes) => void): void {
  let changed = false;
  chrome.storage.local.onChanged.addListener((changes) => {
    if (!(STORAGE_KEY in changes)) return;
    changed = true;
    onChange(parseHistory(changes[STORAGE_KEY].newValue));
  });
  void chrome.storage.local.get(STORAGE_KEY).then(
    (stored) => {
      if (!changed) onChange(parseHistory(stored[STORAGE_KEY]));
    },
    () => {},
  );
}
