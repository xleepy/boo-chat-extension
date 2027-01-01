import type { PreviewSiteChange } from '@/entities/preview-site';
import type { SettingKey, Settings } from '@/entities/settings';

export const settingsTabs = [
  { id: 'general', label: 'settingsTabGeneral' },
  { id: 'emotes', label: 'emoteMenu' },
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
  unconfirmed: 'settingsSaveUnconfirmed',
  forgetFailed: 'settingsForgetFailed',
  linkModeChanged: 'settingsLinkModeChanged',
} as const;

export type SettingsNotice = keyof typeof settingsNotices;
export type SaveTarget = SettingKey | PreviewSiteChange;
export interface SaveProblem {
  readonly operation: number;
  readonly target: SaveTarget;
  readonly notice: 'saveFailed' | 'forgetFailed' | 'unconfirmed' | 'linkModeChanged';
}

function siteControl(change: PreviewSiteChange) {
  if (change.action === 'set-link-mode' || change.purpose === 'headers') {
    return 'link';
  }
  return change.purpose;
}

// Forgetting a whole site also resolves errors for its individual controls.
export function replacesSave(target: SaveTarget, previous: SaveTarget): boolean {
  if (typeof target === 'string' || typeof previous === 'string') {
    return target === previous;
  }
  if (target.site !== previous.site) {
    return false;
  }
  const control = siteControl(target);
  return control === 'all' || control === siteControl(previous);
}

export interface SettingsFields {
  settings: Settings;
  disabled: boolean;
}
