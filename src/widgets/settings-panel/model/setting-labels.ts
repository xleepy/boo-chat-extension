import { emotePreferences } from '@/entities/settings';
import type { SettingKey, Settings } from '@/entities/settings';
import { languageNames } from '@/shared/i18n';
import type { MessageKey, Translate } from '@/shared/i18n';

type EmoteSetting = (typeof emotePreferences)[number]['key'];

const emoteLabels = Object.fromEntries(
  emotePreferences.map(({ key, labelKey }) => [key, labelKey]),
) as Record<EmoteSetting, MessageKey>;

const labelKeys = {
  ...emoteLabels,
  language: 'settingsLanguage',
  mediaMode: 'settingsMediaMode',
  blurPreviews: 'settingsBlurPreviews',
  zoomPreviews: 'settingsZoomPreviews',
  imageWidth: 'settingsImageWidth',
  imageHeight: 'settingsImageHeight',
  hideNativeGifs: 'settingsHideNativeGifs',
  fontFamily: 'settingsFontFamily',
  fontSize: 'settingsFontSize',
  chatWidth: 'settingsChatWidth',
  chatSide: 'settingsChatSide',
  reverseChat: 'settingsReverseChat',
  stripeChat: 'settingsStripeChat',
  stripeColor: 'settingsStripeColor',
  showNameColors: 'settingsNameColors',
  showLocalizedNames: 'settingsLocalizedNames',
  showBadges: 'settingsBadges',
  showReplies: 'settingsReplies',
  showPinned: 'settingsPinned',
  showCommunity: 'settingsCommunity',
  showVodTimestamps: 'settingsVodTimestamps',
  copyMessages: 'settingsCopyMessages',
  autoClaimBonus: 'settingsAutoClaimBonus',
  deletedMode: 'settingsDeletedMode',
  dimDeleted: 'settingsDimDeleted',
  hideRules: 'settingsHideRules',
  highlightRules: 'settingsHighlightRules',
  highlightRepliesToMe: 'settingsHighlightRepliesToMe',
  highlightColor: 'settingsHighlightColor',
  highlightOpacity: 'settingsHighlightOpacity',
} satisfies Record<SettingKey, MessageKey>;

type ChoiceSetting = 'mediaMode' | 'chatSide' | 'deletedMode';
export type SelectSetting = 'language' | ChoiceSetting;

const optionKeys = {
  mediaMode: {
    both: 'settingsMediaBoth',
    links: 'settingsMediaLinks',
    preview: 'settingsMediaPreview',
    hide: 'settingsMediaHide',
  },
  chatSide: {
    right: 'settingsChatRight',
    left: 'settingsChatLeft',
  },
  deletedMode: {
    twitch: 'settingsTwitchDefault',
    show: 'settingsDeletedShow',
    highlight: 'settingsDeletedHighlight',
    hide: 'settingsDeletedHide',
  },
} satisfies { [Name in ChoiceSetting]: Record<Settings[Name], MessageKey> };

function isSelectSetting(name: SettingKey): name is SelectSetting {
  return name === 'language' || Object.hasOwn(optionKeys, name);
}

export function settingLabel(name: SettingKey, message: Translate): string {
  return message(labelKeys[name]);
}

export function settingOptions(name: SelectSetting, message: Translate): Record<string, string> {
  if (name === 'language') {
    return { auto: message('settingsBrowserLanguage'), ...languageNames };
  }
  return Object.fromEntries(
    Object.entries(optionKeys[name]).map(([value, key]) => [value, message(key)]),
  );
}

export function settingValueLabel(
  name: SettingKey,
  value: Settings[SettingKey],
  message: Translate,
): string {
  if (typeof value === 'boolean') {
    if (value) {
      return message('settingsLegacyImportEnabled');
    }
    return message('settingsLegacyImportDisabled');
  }
  if (isSelectSetting(name)) {
    return settingOptions(name, message)[value];
  }
  if (value === '') {
    if (name === 'fontFamily') {
      return message('settingsTwitchDefault');
    }
    return message('settingsLegacyImportEmptyValue');
  }
  return String(value);
}
