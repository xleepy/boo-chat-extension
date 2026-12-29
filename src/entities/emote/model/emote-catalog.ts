import { emoteProviders, emoteScopes } from './emotes';
import type { Emote, EmoteProvider, EmoteScope, EmoteSet, EmoteSets } from './emotes';

export interface EmoteGroup {
  readonly id: EmoteProviderAndScope;
  readonly provider: EmoteProvider;
  readonly scope: EmoteScope;
  readonly channelLogin?: string;
  // Each code resolves to this emote in the catalog.
  readonly emotes: readonly Emote[];
}

type EmoteProviderAndScope = `${EmoteProvider}-${EmoteScope}`;
export type EmoteCatalogSettings = Record<EmoteProvider | 'unlistedEmotes', boolean>;

export interface EmoteCatalog {
  readonly byCode: ReadonlyMap<string, Emote>;
  // Only codes that can be offered in the picker, in display order.
  readonly groups: readonly EmoteGroup[];
}

export type EmoteSetStatus = 'loading' | 'ready' | 'failed';

export interface EmoteCatalogSnapshot {
  readonly catalog: EmoteCatalog;
  readonly status: EmoteSets<EmoteSetStatus>;
  readonly channelLogin?: string;
}

export interface EmoteCatalogSource {
  readonly current: EmoteCatalogSnapshot;
  retryFailed(): void;
}

export function createEmoteCatalog(
  channelLogin: string | undefined,
  sets: EmoteSets<EmoteSet>,
  settings: EmoteCatalogSettings,
): EmoteCatalog {
  const byCode = new Map<string, Emote>();
  const groups: EmoteGroup[] = [];

  // Channel aliases take priority over globals across all providers.
  for (const scope of emoteScopes) {
    const groupLogin = scope === 'channel' ? channelLogin : undefined;
    for (const provider of emoteProviders) {
      if (!settings[provider]) {
        continue;
      }

      const available: Emote[] = [];
      for (const emote of sets[provider][scope].emotes) {
        if (!settings.unlistedEmotes && !emote.listed) {
          continue;
        }
        if (byCode.has(emote.code)) {
          continue;
        }
        byCode.set(emote.code, emote);
        if (!emote.hidden) {
          available.push(emote);
        }
      }
      groups.push({
        id: `${provider}-${scope}`,
        provider,
        scope,
        channelLogin: groupLogin,
        emotes: available,
      });
    }
  }
  return { byCode, groups };
}

function sameChatEmote(first: Emote, second: Emote): boolean {
  if (first === second) {
    return true;
  }
  if (first.provider !== second.provider || first.id !== second.id || first.page !== second.page) {
    return false;
  }
  if (first.image !== second.image || first.stillImage !== second.stillImage) {
    return false;
  }
  if (first.largeImage !== second.largeImage || first.largeStillImage !== second.largeStillImage) {
    return false;
  }
  if (first.width !== second.width || first.height !== second.height) {
    return false;
  }
  return first.overlay === second.overlay;
}

// Worker replies clone every object. Compare the source list before filtering or resolving
// collisions, since a filtered alias can win after a settings change.
export function sameEmoteList(previous: readonly Emote[], next: readonly Emote[]): boolean {
  if (previous.length !== next.length) {
    return false;
  }
  return previous.every((emote, index) => {
    const other = next[index];
    const visibilityChanged = emote.listed !== other.listed || emote.hidden !== other.hidden;
    if (emote.code !== other.code || visibilityChanged) {
      return false;
    }
    return sameChatEmote(emote, other);
  });
}

// Ordering and visibility affect selection. Only a change to a resolved code affects chat.
export function compareEmoteCatalog(
  previous: EmoteCatalog,
  next: EmoteCatalog,
): 'unchanged' | 'selection' | 'messages' {
  if (previous.byCode.size !== next.byCode.size) {
    return 'messages';
  }
  for (const [code, emote] of previous.byCode) {
    const other = next.byCode.get(code);
    if (!other || !sameChatEmote(emote, other)) {
      return 'messages';
    }
  }
  if (previous.groups.length !== next.groups.length) {
    return 'selection';
  }
  const sameSelection = previous.groups.every((group, index) =>
    sameGroup(group, next.groups[index]),
  );
  return sameSelection ? 'unchanged' : 'selection';
}

function sameGroup(first: EmoteGroup, second: EmoteGroup): boolean {
  if (first.id !== second.id || first.channelLogin !== second.channelLogin) {
    return false;
  }
  if (first.emotes.length !== second.emotes.length) {
    return false;
  }
  return first.emotes.every((emote, index) => emote.code === second.emotes[index].code);
}
