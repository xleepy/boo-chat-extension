import { maxLengths } from '@/entities/settings';
import type { MessageKey } from '@/shared/i18n';
import type { ChatPauseMode } from '@/shared/lib/twitch';
import { CheckboxField, FieldGroup, InputField, SelectField } from '@/shared/ui/form-fields';
import { useI18n } from '@/shared/ui/i18n';
import type { ChatPauseFieldValue } from '../model/chat-pause';
import type { SettingsFields } from '../model/form';
import { settingLabel } from '../model/setting-labels';
import { SettingCheckbox } from './setting-checkbox';
import { SettingColor } from './setting-color';
import { SettingNumber } from './setting-number';
import { SettingSelect } from './setting-select';

const pauseLabels = {
  SCROLL_ONLY: 'settingsPauseScroll',
  MOUSEOVER: 'settingsPauseHover',
  ALTKEY: 'settingsPauseAlt',
  MOUSEOVER_ALTKEY: 'settingsPauseHoverAlt',
} satisfies Record<ChatPauseMode, MessageKey>;

function ChatPauseField({ mode }: { mode: ChatPauseFieldValue }) {
  const { message } = useI18n();
  if (mode === 'twitch-menu') {
    return null;
  }
  if (mode === 'open-in-chat') {
    return <p className="settings-chat-pause-hint">{message('settingsPauseHint')}</p>;
  }
  const options = Object.entries(pauseLabels).map(([value, key]) => ({
    value,
    label: message(key),
  }));
  return (
    <SelectField
      name="chatPauseSetting"
      label={message('settingsChatPause')}
      value={mode}
      options={options}
      disabled={false}
      layout="stacked"
    />
  );
}

export function ChatFields({
  chatPause,
  ...fields
}: SettingsFields & { chatPause: ChatPauseFieldValue }) {
  const { message } = useI18n();
  const customStripeColor = fields.settings.stripeColor !== '';
  return (
    <>
      <FieldGroup label={message('settingsAppearance')}>
        <InputField
          label={settingLabel('fontFamily', message)}
          type="text"
          name="fontFamily"
          maxLength={maxLengths.fontFamily}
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
        <ChatPauseField mode={chatPause} />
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
