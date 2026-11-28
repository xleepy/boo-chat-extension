import { TextareaField } from '@/shared/ui/form-fields';
import type { Translate } from '@/shared/i18n';
import type { SettingsFields } from '../model/form';
import { SettingColor } from './setting-color';
import { SettingNumber } from './setting-number';

function FilterHelp({ message }: { message: Translate }) {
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
          if (example === undefined) return part;
          return <code key={index}>{example}</code>;
        })}
    </p>
  );
}

export function FilterFields({ message, ...fields }: SettingsFields) {
  return (
    <>
      <FilterHelp message={message} />
      <TextareaField
        label={message('settingsHideRules')}
        name="hideRules"
        rows={4}
        maxLength={12000}
        aria-describedby="filter-help"
        value={fields.settings.hideRules}
        disabled={fields.disabled}
      />
      <TextareaField
        label={message('settingsHighlightRules')}
        name="highlightRules"
        rows={4}
        maxLength={12000}
        aria-describedby="filter-help"
        value={fields.settings.highlightRules}
        disabled={fields.disabled}
      />
      <SettingColor {...fields} label={message('settingsHighlightColor')} name="highlightColor" />
      <SettingNumber
        {...fields}
        label={message('settingsHighlightOpacity')}
        name="highlightOpacity"
        step={5}
      />
    </>
  );
}
