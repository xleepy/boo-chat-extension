import { FieldGroup, InputField } from '@/shared/ui/form-fields';
import type { SettingsFields } from '../model/form';
import { SettingCheckbox } from './setting-checkbox';
import { SettingColor } from './setting-color';
import { SettingNumber } from './setting-number';
import { SettingSelect } from './setting-select';

export function ChatFields(fields: SettingsFields) {
  const { message } = useI18n();
  return (
    <>
      <FieldGroup label={message('settingsAppearance')}>
        <InputField
          label={message('settingsFontFamily')}
          type="text"
          name="fontFamily"
          maxLength={80}
          placeholder={message('settingsTwitchDefault')}
          value={fields.settings.fontFamily}
          disabled={fields.disabled}
          layout="stacked"
        />
        <SettingNumber {...fields} label={message('settingsFontSize')} name="fontSize" />
        <SettingNumber {...fields} label={message('settingsChatWidth')} name="chatWidth" />
        <SettingSelect
          {...fields}
          label={message('settingsChatSide')}
          name="chatSide"
          labels={{
            right: message('settingsChatRight'),
            left: message('settingsChatLeft'),
          }}
        />
        <SettingCheckbox {...fields} label={message('settingsReverseChat')} name="reverseChat" />
        <SettingCheckbox {...fields} label={message('settingsStripeChat')} name="stripeChat" />
        <SettingColor {...fields} label={message('settingsStripeColor')} name="stripeColor" />
        <SettingCheckbox {...fields} label={message('settingsNameColors')} name="showNameColors" />
        <SettingCheckbox
          {...fields}
          label={message('settingsLocalizedNames')}
          name="showLocalizedNames"
        />
        <SettingCheckbox {...fields} label={message('settingsBadges')} name="showBadges" />
        <SettingCheckbox
          {...fields}
          label={message('settingsVodTimestamps')}
          name="showVodTimestamps"
        />
      </FieldGroup>
      <FieldGroup label={message('settingsMessages')}>
        <SettingCheckbox {...fields} label={message('settingsReplies')} name="showReplies" />
        <SettingCheckbox {...fields} label={message('settingsPinned')} name="showPinned" />
        <SettingCheckbox {...fields} label={message('settingsCommunity')} name="showCommunity" />
        <SettingCheckbox
          {...fields}
          label={message('settingsAutoClaimBonus')}
          name="autoClaimBonus"
        />
        <SettingCheckbox {...fields} label={message('settingsCopyMessages')} name="copyMessages" />
        <SettingSelect
          {...fields}
          label={message('settingsDeletedMode')}
          name="deletedMode"
          labels={{
            twitch: message('settingsTwitchDefault'),
            show: message('settingsDeletedShow'),
            highlight: message('settingsDeletedHighlight'),
            hide: message('settingsDeletedHide'),
          }}
          layout="stacked"
        />
        <SettingCheckbox {...fields} label={message('settingsDimDeleted')} name="dimDeleted" />
      </FieldGroup>
    </>
  );
}
import { useI18n } from '@/shared/ui/i18n';
