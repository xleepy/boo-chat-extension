import { ranges } from '@/entities/settings';
import { InputField } from '@/shared/ui/form-fields';
import { useI18n } from '@/shared/ui/i18n';
import type { SettingsFields } from '../model/form';
import { settingLabel } from '../model/setting-labels';

export function SettingNumber({
  settings,
  disabled,
  name,
  step = 1,
}: SettingsFields & { name: keyof typeof ranges; step?: number }) {
  const { message } = useI18n();
  const [min, max] = ranges[name];
  return (
    <InputField
      type="number"
      label={settingLabel(name, message)}
      name={name}
      disabled={disabled}
      value={String(settings[name])}
      min={min}
      max={max}
      step={step}
    />
  );
}
