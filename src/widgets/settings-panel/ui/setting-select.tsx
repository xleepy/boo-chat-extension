import { SelectField } from '@/shared/ui/form-fields';
import type { FieldLayout } from '@/shared/ui/form-fields';
import { useI18n } from '@/shared/ui/i18n';
import type { SettingsFields } from '../model/form';
import { settingLabel, settingOptions } from '../model/setting-labels';
import type { SelectSetting } from '../model/setting-labels';

interface SettingSelectProps extends SettingsFields {
  name: SelectSetting;
  layout?: FieldLayout;
}

export function SettingSelect({ settings, disabled, name, layout }: SettingSelectProps) {
  const { message } = useI18n();
  const options = Object.entries(settingOptions(name, message)).map(([value, label]) => {
    let language: string | undefined;
    if (name === 'language' && value !== 'auto') {
      language = value;
    }
    return { value, label, language };
  });
  return (
    <SelectField
      label={settingLabel(name, message)}
      name={name}
      disabled={disabled}
      layout={layout}
      value={settings[name]}
      options={options}
    />
  );
}
