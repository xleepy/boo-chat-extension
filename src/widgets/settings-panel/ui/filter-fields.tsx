import { maxLengths } from '@/entities/settings';
import { TextareaField } from '@/shared/ui/form-fields';
import { useI18n } from '@/shared/ui/i18n';
import type { SettingsFields } from '../model/form';
import { settingLabel } from '../model/setting-labels';
import { SettingCheckbox } from './setting-checkbox';
import { SettingColor } from './setting-color';
import { SettingNumber } from './setting-number';

function FilterHelp() {
  const { message } = useI18n();
  const examples = new Map([
    ['{username}', message('settingsFilterUsername')],
    ['{badge}', message('settingsFilterBadge')],
    ['{exactText}', message('settingsFilterExactText')],
    ['{channel}', message('settingsFilterChannel')],
  ]);
  return (
    <p id="filter-help">
      {message('settingsFilterHelp', [...examples.keys()])
        .split(/(\{\w+\})/g)
        .map((part, index) => {
          const example = examples.get(part);
          if (example === undefined) {
            return part;
          }
          return <code key={index}>{example}</code>;
        })}
    </p>
  );
}

export function FilterFields(fields: SettingsFields) {
  const { message } = useI18n();
  return (
    <>
      <FilterHelp />
      <TextareaField
        label={settingLabel('hideRules', message)}
        name="hideRules"
        rows={4}
        maxLength={maxLengths.filterRules}
        aria-describedby="filter-help"
        value={fields.settings.hideRules}
        disabled={fields.disabled}
      />
      <TextareaField
        label={settingLabel('highlightRules', message)}
        name="highlightRules"
        rows={4}
        maxLength={maxLengths.filterRules}
        aria-describedby="filter-help"
        value={fields.settings.highlightRules}
        disabled={fields.disabled}
      />
      <SettingCheckbox {...fields} name="highlightRepliesToMe" />
      <SettingColor {...fields} name="highlightColor" />
      <SettingNumber {...fields} name="highlightOpacity" step={5} />
    </>
  );
}
