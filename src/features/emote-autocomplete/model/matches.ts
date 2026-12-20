import type { Emote, EmoteCatalog, EmoteThumbnail } from '@/entities/emote';
import type { TwitchMatch } from '../lib/native-completion';
import type { Suggestion } from './suggestion';

const LIMIT = 8;

// Tab needs only the first match. The suggestion list stops when it has enough unique codes.
export function* externalMatches(catalog: EmoteCatalog, prefix: string): Iterable<Emote> {
  for (const group of catalog.groups) {
    for (const emote of group.emotes) {
      if (emote.code.toLowerCase().startsWith(prefix)) {
        yield emote;
      }
    }
  }
}

interface SuggestionSources {
  external: Iterable<Emote>;
  twitch: Iterable<TwitchMatch>;
  preferEmotes: boolean;
}

function* inPriorityOrder({
  external,
  twitch,
  preferEmotes,
}: SuggestionSources): Iterable<Suggestion> {
  if (preferEmotes) {
    yield* external;
  }

  const substrings: EmoteThumbnail[] = [];
  for (const { emote, startsWithPrefix } of twitch) {
    if (startsWithPrefix) {
      yield emote;
    } else {
      substrings.push(emote);
    }
  }
  if (!preferEmotes) {
    yield* external;
  }
  yield* substrings;
}

export function findSuggestions(sources: SuggestionSources): Suggestion[] {
  const matches = new Map<string, Suggestion>();
  for (const emote of inPriorityOrder(sources)) {
    matches.getOrInsert(emote.code, emote);
    if (matches.size === LIMIT) {
      break;
    }
  }
  return [...matches.values()];
}
