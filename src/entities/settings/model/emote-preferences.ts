import type { MessageKey } from '@/shared/i18n';
import type { SettingKey } from './settings';

export const emotePreferences = [
  { key: 'sevenTV', labelKey: 'settingsSevenTV' },
  { key: 'betterTTV', labelKey: 'settingsBetterTTV' },
  { key: 'animatedEmotes', labelKey: 'settingsAnimatedEmotes' },
  { key: 'zeroWidth', labelKey: 'settingsZeroWidth' },
  { key: 'unlistedEmotes', labelKey: 'settingsUnlistedEmotes' },
  { key: 'emoteScale', labelKey: 'settingsEmoteScale', step: 0.25 },
  { key: 'emoteMargin', labelKey: 'settingsEmoteMargin', step: 0.1 },
  { key: 'tooltipScale', labelKey: 'settingsTooltipScale', step: 0.25 },
  { key: 'emoteMenu', labelKey: 'settingsEmoteMenu' },
  { key: 'autocomplete', labelKey: 'settingsAutocomplete' },
  { key: 'preferEmotes', labelKey: 'settingsPreferEmotes' },
  { key: 'insertOnRightClick', labelKey: 'settingsInsertOnRightClick' },
] as const satisfies readonly { key: SettingKey; labelKey: MessageKey; step?: number }[];

export const emoteSettingKeys: ReadonlySet<SettingKey> = new Set(
  emotePreferences.map((preference) => preference.key),
);
