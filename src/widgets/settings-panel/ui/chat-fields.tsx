import { CheckboxField, FieldGroup, InputField } from '@/shared/ui/form-fields';
import { useI18n } from '@/shared/ui/i18n';
import type { SettingsFields } from '../model/form';
import { settingLabel } from '../model/setting-labels';
import { SettingCheckbox } from './setting-checkbox';
import { SettingColor } from './setting-color';
import { SettingNumber } from './setting-number';
import { SettingSelect } from './setting-select';

export function ChatFields(fields: SettingsFields) {
  const { message } = useI18n();
  const customStripeColor = fields.settings.stripeColor !== '';
  return (
    <>
      <FieldGroup label={message('settingsAppearance')}>
        <InputField
          label={settingLabel('fontFamily', message)}
          type="text"
          name="fontFamily"
          maxLength={80}
          placeholder={message('settingsTwitchDefault')}
          value={fields.settings.fontFamily}
          disabled={fields.disabled}
          layout="stacked"
        />
        <SettingNumber {...fields} name="fontSize" />
        <SettingNumber {...fields} name="chatWidth" />
        <SettingSelect {...fields} name="chatSide" />
        <SettingCheckbox {...fields} name="reverseChat" />
        <SettingCheckbox {...fields} name="stripeChat" />
        <CheckboxField
          label={message('settingsCustomStripeColor')}
          name="stripeColor"
          checked={customStripeColor}
          disabled={fields.disabled}
        />
        {customStripeColor && <SettingColor {...fields} name="stripeColor" />}
        <SettingCheckbox {...fields} name="showNameColors" />
        <SettingCheckbox {...fields} name="showLocalizedNames" />
        <SettingCheckbox {...fields} name="showBadges" />
        <SettingCheckbox {...fields} name="showVodTimestamps" />
      </FieldGroup>
      <FieldGroup label={message('settingsMessages')}>
        <SettingCheckbox {...fields} name="showReplies" />
        <SettingCheckbox {...fields} name="showPinned" />
        <SettingCheckbox {...fields} name="showCommunity" />
        <SettingCheckbox {...fields} name="autoClaimBonus" />
        <SettingCheckbox {...fields} name="copyMessages" />
        <SettingSelect {...fields} name="deletedMode" layout="stacked" />
        <SettingCheckbox {...fields} name="dimDeleted" />
      </FieldGroup>
    </>
  );
}
