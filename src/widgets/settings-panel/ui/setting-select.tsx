import { SelectField } from '@/shared/ui/form-fields';
import type { FieldLayout } from '@/shared/ui/form-fields';
import type { SettingsFields } from '../model/form';

interface SettingSelectProps extends Omit<SettingsFields, 'message'> {
  label: string;
  name: 'language' | 'mediaMode' | 'chatSide' | 'deletedMode';
  labels: Record<string, string>;
  layout?: FieldLayout;
}

export function SettingSelect({
  settings,
  disabled,
  label,
  name,
  labels,
  layout,
}: SettingSelectProps) {
  const options = Object.entries(labels).map(([value, label]) => {
    let language: string | undefined;
    if (name === 'language' && value !== 'auto') language = value;
    return { value, label, language };
  });
  return (
    <SelectField
      label={label}
      name={name}
      disabled={disabled}
      layout={layout}
      value={settings[name]}
      options={options}
    />
  );
}
