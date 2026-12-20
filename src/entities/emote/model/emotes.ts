// Within a scope, the first provider with a matching code wins.
export const emoteProviders = ['sevenTV', 'betterTTV', 'ffz'] as const;
export const emoteScopes = ['channel', 'global'] as const;

export type EmoteProvider = (typeof emoteProviders)[number];
export type EmoteScope = (typeof emoteScopes)[number];
export type EmoteSets<T> = {
  readonly [provider in EmoteProvider]: Readonly<Record<EmoteScope, T>>;
};
export const emoteProviderNames: Record<EmoteProvider, string> = {
  sevenTV: '7TV',
  betterTTV: 'BetterTTV',
  ffz: 'FrankerFaceZ',
};

export function isEmoteProvider(value: unknown): value is EmoteProvider {
  return emoteProviders.some((provider) => provider === value);
}

export function isEmoteCode(value: unknown): value is string {
  return typeof value === 'string' && /^[^\s\p{Cc}\p{Cs}]{1,100}$/u.test(value);
}

export function mapEmoteProviders<T>(
  create: (provider: EmoteProvider) => T,
): Record<EmoteProvider, T> {
  const entries = emoteProviders.map((provider) => [provider, create(provider)] as const);
  return Object.fromEntries(entries) as Record<EmoteProvider, T>;
}

export function hasEmoteProvider(settings: Record<EmoteProvider, boolean>): boolean {
  return emoteProviders.some((provider) => settings[provider]);
}

export interface EmoteIdentity {
  readonly provider: EmoteProvider;
  readonly id: string;
  readonly code: string;
}

export type EmoteSelection = EmoteIdentity | { code: string; provider?: never; id?: never };

export interface Emote extends EmoteIdentity {
  readonly page: string;
  readonly image: string;
  readonly stillImage?: string;
  readonly largeImage?: string;
  readonly largeStillImage?: string;
  readonly width: number;
  readonly height: number;
  readonly listed: boolean;
  // Hidden codes still render in chat when typed, but aren't offered for selection.
  readonly hidden?: boolean;
  readonly overlay: boolean;
}

export interface SevenTVChannel {
  userId?: string;
  setId?: string;
}

export interface EmoteSet {
  readonly emotes: readonly Emote[];
  readonly sevenTVChannel?: SevenTVChannel;
}

export interface CachedEmoteSet extends EmoteSet {
  expiresAt: number;
}

export type EmoteThumbnail = Pick<
  Emote,
  'code' | 'image' | 'stillImage' | 'largeImage' | 'largeStillImage' | 'width' | 'height'
>;

export function isEmoteDimension(value: unknown): value is number {
  return typeof value === 'number' && value > 0 && value <= 512;
}

export function emoteImageDimension(value: unknown): number {
  if (isEmoteDimension(value) && Number.isInteger(value)) {
    return value;
  }
  return 28;
}

export function emoteSource(emote: Pick<Emote, 'image' | 'stillImage'>, animated: boolean): string {
  if (animated) {
    return emote.image;
  }
  return emote.stillImage ?? emote.image;
}

export const SET_REFRESH_MS = 5 * 60_000;
