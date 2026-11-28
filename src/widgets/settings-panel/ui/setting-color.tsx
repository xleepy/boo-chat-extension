import { InputField } from '@/shared/ui/form-fields';
import { inputValue } from '../model/form';
import type { SettingsFields } from '../model/form';

export function SettingColor({
  settings,
  disabled,
  label,
  name,
}: Omit<SettingsFields, 'message'> & { label: string; name: 'stripeColor' | 'highlightColor' }) {
  return (
    <InputField
      type="color"
      label={label}
      name={name}
      disabled={disabled}
      value={inputValue(name, settings[name])}
    />
  );
}
