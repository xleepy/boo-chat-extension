import { ranges } from '@/entities/settings';
import { InputField } from '@/shared/ui/form-fields';
import type { SettingsFields } from '../model/form';

export function SettingNumber({
  settings,
  disabled,
  label,
  name,
  step = 1,
}: Omit<SettingsFields, 'message'> & { label: string; name: keyof typeof ranges; step?: number }) {
  const [min, max] = ranges[name];
  return (
    <InputField
      type="number"
      label={label}
      name={name}
      disabled={disabled}
      value={String(settings[name])}
      min={min}
      max={max}
      step={step}
    />
  );
}
