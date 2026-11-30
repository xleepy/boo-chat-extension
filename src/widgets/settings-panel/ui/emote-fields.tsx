import { emotePreferences } from '@/entities/settings';
import type { SettingsFields } from '../model/form';
import { SettingCheckbox } from './setting-checkbox';
import { SettingNumber } from './setting-number';

export function EmoteFields(fields: SettingsFields) {
  return emotePreferences.map((preference) => {
    if ('step' in preference) {
      return (
        <SettingNumber
          {...fields}
          key={preference.key}
          name={preference.key}
          step={preference.step}
        />
      );
    }
    return <SettingCheckbox {...fields} key={preference.key} name={preference.key} />;
  });
}
