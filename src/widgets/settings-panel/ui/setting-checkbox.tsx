import type { SettingKey, Settings } from '@/entities/settings';
import { CheckboxField } from '@/shared/ui/form-fields';
import { useI18n } from '@/shared/ui/i18n';
import type { SettingsFields } from '../model/form';
import { settingLabel } from '../model/setting-labels';

type CheckboxSetting = {
  [Key in SettingKey]: Settings[Key] extends boolean ? Key : never;
}[SettingKey];

export function SettingCheckbox({
  settings,
  disabled,
  name,
}: SettingsFields & { name: CheckboxSetting }) {
  const { message } = useI18n();
  return (
    <CheckboxField
      label={settingLabel(name, message)}
      name={name}
      disabled={disabled}
      checked={settings[name]}
    />
  );
}
