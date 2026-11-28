import { emoteProviders } from '@/entities/emote';
import type {
  EmoteCatalog,
  EmoteGroup,
  EmoteProvider,
  EmoteScope,
  EmoteSelection,
  EmoteThumbnail,
  RecentEmotes,
} from '@/entities/emote';
import type { Settings } from '@/entities/settings';
import type { Translate } from '@/shared/i18n';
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

export interface PickerPage extends PickerGroup {
  nextOffset?: number;
}

export type TwitchCatalogResult = { status: 'ready'; groups: PickerGroup[] } | { status: 'failed' };

export interface TwitchCatalogRequest {
  readonly attempt: number;
  readonly result: Promise<TwitchCatalogResult>;
}

export interface PickerState {
  provider?: PickerProvider;
  scope?: EmoteScope;
  avatar?: string;
  query: string;
  limits: ReadonlyMap<PickerGroup['id'], number>;
  settings: Settings;
  catalog: EmoteCatalog;
  recentEmotes: RecentEmotes;
  message: Translate;
}

export type PickerStore = StoreApi<PickerState>;
