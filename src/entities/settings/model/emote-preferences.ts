import type { MessageKey } from '@/shared/i18n';
import type { SettingKey } from './settings';

export const emotePreferences = [
  { key: 'sevenTV', labelKey: 'settingsSevenTV' },
  { key: 'betterTTV', labelKey: 'settingsBetterTTV' },
  { key: 'ffz', labelKey: 'settingsFrankerFaceZ' },
  { key: 'animatedEmotes', labelKey: 'settingsAnimatedEmotes' },
  { key: 'zeroWidth', labelKey: 'settingsZeroWidth' },
  { key: 'unlistedEmotes', labelKey: 'settingsUnlistedEmotes' },
  { key: 'emoteScale', labelKey: 'settingsEmoteScale', step: 0.25 },
  { key: 'emoteMargin', labelKey: 'settingsEmoteMargin', step: 0.1 },
  { key: 'emoteMenu', labelKey: 'settingsEmoteMenu' },
  { key: 'autocomplete', labelKey: 'settingsAutocomplete' },
  { key: 'emoteDraftPreview', labelKey: 'settingsEmoteDraftPreview' },
  { key: 'preferEmotes', labelKey: 'settingsPreferEmotes' },
  { key: 'insertOnRightClick', labelKey: 'settingsInsertOnRightClick' },
] as const satisfies readonly { key: SettingKey; labelKey: MessageKey; step?: number }[];

export const emoteSettingKeys: ReadonlySet<SettingKey> = new Set(
  emotePreferences.map((preference) => preference.key),
);
