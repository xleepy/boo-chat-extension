import { emotePreferences } from '@/entities/settings';
import type { SettingsFields } from '../model/form';
import { SettingCheckbox } from './setting-checkbox';
import { SettingNumber } from './setting-number';

export function EmoteFields({ message, ...fields }: SettingsFields) {
  return emotePreferences.map((preference) => {
    const label = message(preference.labelKey);
    if ('step' in preference) {
      return (
        <SettingNumber
          {...fields}
          key={preference.key}
          label={label}
          name={preference.key}
          step={preference.step}
        />
      );
    }
    return <SettingCheckbox {...fields} key={preference.key} label={label} name={preference.key} />;
  });
}
