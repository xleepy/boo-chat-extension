import { emoteProviders, emoteScopes } from './emotes';
import type { Emote, EmoteProvider, EmoteScope, EmoteSets } from './emotes';

export interface EmoteGroup {
  id: EmoteProviderAndScope;
  provider: EmoteProvider;
  scope: EmoteScope;
  channelLogin?: string;
  // Members include aliases shadowed by a higher-priority provider or scope.
  members: readonly Emote[];
  emotes: readonly Emote[];
}

type EmoteProviderAndScope = `${EmoteProvider}-${EmoteScope}`;
export type EmoteCatalogSettings = Record<EmoteProvider | 'unlistedEmotes', boolean>;

export interface EmoteCatalog {
  byCode: ReadonlyMap<string, Emote>;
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

  // Channel aliases take priority over globals, with 7TV first within each scope.
  for (const scope of emoteScopes) {
    for (const provider of emoteProviders) {
      if (!settings[provider]) continue;

      let members = sets[provider][scope].emotes;
      if (!settings.unlistedEmotes) {
        members = members.filter((emote) => emote.listed);
      }
      const available: Emote[] = [];
      for (const emote of members) {
        if (byCode.has(emote.code)) {
          continue;
        }
        byCode.set(emote.code, emote);
        available.push(emote);
      }
      groups.push({
        id: `${provider}-${scope}`,
        provider,
        scope,
        channelLogin: scope === 'channel' ? channelLogin : undefined,
        members,
        emotes: available,
      });
    }
  }
  return { byCode, groups };
}

function sameEmote(first: Emote, second: Emote): boolean {
  return (
    first.code === second.code &&
    first.id === second.id &&
    first.page === second.page &&
    first.image === second.image &&
    first.stillImage === second.stillImage &&
    first.width === second.width &&
    first.height === second.height &&
    first.overlay === second.overlay
  );
}

export function sameEmoteCatalog(previous: EmoteCatalog, next: EmoteCatalog): boolean {
  if (previous.groups.length !== next.groups.length) return false;
  return previous.groups.every((group, index) => {
    const other = next.groups[index];
    return (
      group.id === other.id &&
      group.channelLogin === other.channelLogin &&
      group.members.length === other.members.length &&
      group.members.every((emote, emoteIndex) => sameEmote(emote, other.members[emoteIndex]))
    );
  });
}
