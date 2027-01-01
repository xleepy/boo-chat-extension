import { emoteProviders } from '@/entities/emote';
import type {
  EmoteCatalogSnapshot,
  EmoteGroup,
  EmoteProvider,
  EmoteScope,
  EmoteSelection,
  EmoteThumbnail,
  RecentEmotes,
} from '@/entities/emote';
import type { Settings } from '@/entities/settings';
import type { TwitchEmoteSection } from '@/shared/lib/twitch';
import type { StoreApi } from 'zustand/vanilla';

export const pickerProviders = [...emoteProviders, 'twitch'] as const;
export const GROUP_PAGE_SIZE = 24;

export type PickerProvider = (typeof pickerProviders)[number];
export type PickerEmote = EmoteThumbnail & EmoteSelection & { locked?: boolean };
export interface PickerGroup {
  id: EmoteGroup['id'] | `twitch-${TwitchEmoteSection}` | `${PickerProvider}-recent`;
  scope: TwitchEmoteSection;
  provider?: EmoteProvider;
  channelLogin?: string;
  emotes: readonly PickerEmote[];
}

export interface PageEnd {
  readonly group: PickerGroup['id'];
  readonly offset: number;
}

export function pageLimit(limits: PickerState['limits'], group: PickerGroup['id']): number {
  return limits.get(group) ?? GROUP_PAGE_SIZE;
}

export type TwitchCatalog =
  | { status: 'loading' }
  | { status: 'ready'; groups: readonly PickerGroup[] }
  | { status: 'failed' };

export interface PickerState {
  provider?: PickerProvider;
  scope?: EmoteScope;
  avatar?: string;
  query: string;
  limits: ReadonlyMap<PickerGroup['id'], number>;
  settings: Settings;
  emotes: EmoteCatalogSnapshot;
  recentEmotes: RecentEmotes;
  twitchCatalog?: TwitchCatalog;
}

export type PickerStore = StoreApi<PickerState>;

export function pickerScope({ scope, provider }: PickerState): EmoteScope {
  if (scope) {
    return scope;
  }
  if (provider === 'betterTTV') {
    return 'global';
  }
  return 'channel';
}
