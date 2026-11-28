import { languageNames } from '@/shared/i18n';
import { useI18n } from '@/shared/ui/i18n';
import type { SettingsFields } from '../model/form';
import { SettingSelect } from './setting-select';

export function GeneralFields(fields: SettingsFields) {
  const { message } = useI18n();
  return (
    <SettingSelect
      {...fields}
      label={message('settingsLanguage')}
      name="language"
      labels={{ auto: message('settingsBrowserLanguage'), ...languageNames }}
    />
  );
}
