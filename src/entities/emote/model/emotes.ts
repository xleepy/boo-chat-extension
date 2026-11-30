export const emoteProviders = ['sevenTV', 'betterTTV'] as const;
export const emoteScopes = ['channel', 'global'] as const;

export type EmoteProvider = (typeof emoteProviders)[number];
export type EmoteScope = (typeof emoteScopes)[number];
export type EmoteSets<T> = Record<EmoteProvider, Record<EmoteScope, T>>;
export const emoteProviderNames: Record<EmoteProvider, string> = {
  sevenTV: '7TV',
  betterTTV: 'BetterTTV',
};

export function hasEmoteProvider(settings: Record<EmoteProvider, boolean>): boolean {
  return emoteProviders.some((provider) => settings[provider]);
}

export interface EmoteIdentity {
  provider: EmoteProvider;
  id: string;
  code: string;
}

export type EmoteSelection = EmoteIdentity | { code: string; provider?: never; id?: never };

export interface Emote extends EmoteIdentity {
  page: string;
  image: string;
  stillImage?: string;
  width: number;
  height: number;
  listed: boolean;
  overlay: boolean;
}

export interface SevenTVChannel {
  userId?: string;
  setId?: string;
}

export interface EmoteSet {
  emotes: Emote[];
  sevenTVChannel?: SevenTVChannel;
}

export type EmoteThumbnail = Pick<Emote, 'code' | 'image' | 'stillImage' | 'width' | 'height'>;

export function emoteSource(emote: Pick<Emote, 'image' | 'stillImage'>, animated: boolean): string {
  return animated ? emote.image : (emote.stillImage ?? emote.image);
}

export const SET_REFRESH_MS = 5 * 60_000;
