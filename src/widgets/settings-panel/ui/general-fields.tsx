import { languageNames } from '@/shared/i18n';
import type { SettingsFields } from '../model/form';
import { SettingSelect } from './setting-select';

export function GeneralFields({ message, ...fields }: SettingsFields) {
  return (
    <SettingSelect
      {...fields}
      label={message('settingsLanguage')}
      name="language"
      labels={{ auto: message('settingsBrowserLanguage'), ...languageNames }}
    />
  );
}
