import { InputField } from '@/shared/ui/form-fields';
import { useI18n } from '@/shared/ui/i18n';
import { inputValue } from '../model/form';
import type { SettingsFields } from '../model/form';
import { settingLabel } from '../model/setting-labels';

export function SettingColor({
  settings,
  disabled,
  name,
}: SettingsFields & { name: 'stripeColor' | 'highlightColor' }) {
  const { message } = useI18n();
  return (
    <InputField
      type="color"
      label={settingLabel(name, message)}
      name={name}
      disabled={disabled}
      value={inputValue(name, settings[name])}
    />
  );
}
