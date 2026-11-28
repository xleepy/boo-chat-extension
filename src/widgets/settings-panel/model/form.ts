import type { Translate } from '@/shared/i18n';
import type { SettingKey, Settings } from '@/entities/settings';

export const settingsTabs = [
  { id: 'general', label: 'settingsTabGeneral' },
  { id: 'emotes', label: undefined },
  { id: 'media', label: 'settingsTabLinks' },
  { id: 'chat', label: 'settingsTabChat' },
  { id: 'filters', label: 'settingsTabFilters' },
  { id: 'about', label: 'settingsTabAbout' },
] as const;

export type SettingsTab = (typeof settingsTabs)[number]['id'];

export const settingsNotices = {
  saved: 'settingsSaved',
  invalid: 'settingsInvalidValue',
  saveFailed: 'settingsSaveFailed',
  forgetFailed: 'settingsForgetFailed',
  unavailable: 'settingsUnavailable',
} as const;

export type SettingsNotice = keyof typeof settingsNotices;

export interface SettingsFields {
  settings: Settings;
  disabled: boolean;
  message: Translate;
}

export function inputValue(name: SettingKey, value: Settings[SettingKey]): string {
  return name === 'stripeColor' && value === '' ? '#352b44' : String(value);
}
