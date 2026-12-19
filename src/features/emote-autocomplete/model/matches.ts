import type { Emote, EmoteCatalog, EmoteThumbnail } from '@/entities/emote';
import type { Suggestion } from './suggestion';

const LIMIT = 8;

// Tab needs only the first match. The suggestion list stops when it has enough unique codes.
export function* externalMatches(catalog: EmoteCatalog, prefix: string): Iterable<Emote> {
  for (const emote of catalog.byCode.values()) {
    if (!emote.hidden && emote.code.toLowerCase().startsWith(prefix)) {
      yield emote;
    }
  }
}

function uniqueSuggestions(...sources: Iterable<Suggestion>[]): Suggestion[] {
  const matches = new Map<string, Suggestion>();
  for (const source of sources) {
    for (const emote of source) {
      matches.getOrInsert(emote.code, emote);
      if (matches.size === LIMIT) {
        return [...matches.values()];
      }
    }
  }
  return [...matches.values()];
}

export function findSuggestions({
  prefix,
  catalog,
  twitch,
  preferEmotes,
}: {
  prefix: string;
  catalog: EmoteCatalog;
  twitch: Iterable<EmoteThumbnail>;
  preferEmotes: boolean;
}): Suggestion[] {
  const prefixes: EmoteThumbnail[] = [];
  const substrings: EmoteThumbnail[] = [];
  for (const emote of twitch) {
    // Twitch can still show options for the previous query.
    const index = emote.code.toLowerCase().indexOf(prefix);
    if (index === 0) {
      prefixes.push(emote);
    } else if (index > 0) {
      substrings.push(emote);
    }
  }

  const external = externalMatches(catalog, prefix);
  if (preferEmotes) {
    return uniqueSuggestions(external, prefixes, substrings);
  }
  return uniqueSuggestions(prefixes, external, substrings);
}
