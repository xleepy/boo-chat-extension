export const emoteProviders = ['sevenTV', 'betterTTV'] as const;
export const emoteScopes = ['channel', 'global'] as const;

export type EmoteProvider = (typeof emoteProviders)[number];
export type EmoteScope = (typeof emoteScopes)[number];
export type EmoteSets<T> = Record<EmoteProvider, Record<EmoteScope, T>>;

export function hasEmoteProvider(settings: Record<EmoteProvider, boolean>): boolean {
  return emoteProviders.some(provider => settings[provider]);
}

export interface Emote {
  id: string;
  code: string;
  page: string;
  image: string;
  stillImage?: string;
  width: number;
  height: number;
  listed: boolean;
  overlay: boolean;
}

export const SET_REFRESH_MS = 5 * 60_000;
