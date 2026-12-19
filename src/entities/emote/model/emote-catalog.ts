import { emoteProviders, emoteScopes } from './emotes';
import type { Emote, EmoteProvider, EmoteScope, EmoteSets } from './emotes';

export interface EmoteGroup {
  id: EmoteProviderAndScope;
  provider: EmoteProvider;
  scope: EmoteScope;
  channelLogin?: string;
  // Each code resolves to this emote in the catalog.
  emotes: readonly Emote[];
}

type EmoteProviderAndScope = `${EmoteProvider}-${EmoteScope}`;
export type EmoteCatalogSettings = Record<EmoteProvider | 'unlistedEmotes', boolean>;

export interface EmoteCatalog {
  byCode: ReadonlyMap<string, Emote>;
  // Only codes that can be offered in the picker, in display order.
  groups: readonly EmoteGroup[];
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
  sets: EmoteSets<{ emotes: readonly Emote[] }>,
  settings: EmoteCatalogSettings,
): EmoteCatalog {
  const byCode = new Map<string, Emote>();
  const groups: EmoteGroup[] = [];

  // Channel aliases take priority over globals across all providers.
  for (const scope of emoteScopes) {
    let groupLogin: string | undefined;
    if (scope === 'channel') {
      groupLogin = channelLogin;
    }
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

function sameEmote(first: Emote, second: Emote): boolean {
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

export function sameEmoteCatalog(previous: EmoteCatalog, next: EmoteCatalog): boolean {
  if (previous.groups.length !== next.groups.length || previous.byCode.size !== next.byCode.size) {
    return false;
  }
  for (const [code, emote] of previous.byCode) {
    const other = next.byCode.get(code);
    if (!other || !sameEmote(emote, other)) {
      return false;
    }
  }
  return previous.groups.every((group, index) => {
    const other = next.groups[index];
    if (group.id !== other.id || group.channelLogin !== other.channelLogin) {
      return false;
    }
    if (group.emotes.length !== other.emotes.length) {
      return false;
    }
    return group.emotes.every((emote, emoteIndex) => emote.code === other.emotes[emoteIndex].code);
  });
}
