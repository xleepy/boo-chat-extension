import type { SettingKey, Settings } from '@/entities/settings';
import { CheckboxField } from '@/shared/ui/form-fields';
import type { SettingsFields } from '../model/form';

type CheckboxSetting = {
  [Key in SettingKey]: Settings[Key] extends boolean ? Key : never;
}[SettingKey];

export function SettingCheckbox({
  settings,
  disabled,
  label,
  name,
}: Omit<SettingsFields, 'message'> & { label: string; name: CheckboxSetting }) {
  return <CheckboxField label={label} name={name} disabled={disabled} checked={settings[name]} />;
}
